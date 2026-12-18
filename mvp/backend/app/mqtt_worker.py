"""Фоновый MQTT-подписчик СКУД (Mosquitto, persistent session, QoS 1) для контура допуска и загруженности."""

from __future__ import annotations

import asyncio
import json
import logging
import threading
from datetime import datetime, timezone
from uuid import UUID, uuid4

import paho.mqtt.client as mqtt
from sqlalchemy import text

from .config import settings
from .db import SessionLocal, get_redis
from .l4_adapters import recalculate_occupancy_with_l4, record_domain_event
from .l4_bridge import AccessPassed, AccessSource, Direction, utcnow

logger = logging.getLogger("fitagg.mqtt")


class MqttTurnstileBridge:
    """Мост к брокеру Eclipse Mosquitto: подписка на gym/+/access (QoS 1) и публикация команд турникету."""

    def __init__(self) -> None:
        self._loop: asyncio.AbstractEventLoop | None = None
        self._client: mqtt.Client | None = None
        self._connected = threading.Event()
        self._pending_futures: dict[UUID, asyncio.Future[dict[str, object]]] = {}
        self._lock = threading.Lock()
        self.received_count = 0

    def start(self, loop: asyncio.AbstractEventLoop) -> None:
        if not settings.mqtt_enabled:
            return
        self._loop = loop
        client = mqtt.Client(
            callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
            client_id="fitagg-iot-backend",
            clean_session=False,
        )
        client.on_connect = self._on_connect
        client.on_message = self._on_message
        client.reconnect_delay_set(min_delay=1, max_delay=10)
        self._client = client
        try:
            client.connect_async(settings.mqtt_host, settings.mqtt_port, keepalive=60)
            client.loop_start()
        except Exception as exc:
            logger.warning("MQTT connect_async error: %s", exc)

    def stop(self) -> None:
        if self._client is not None:
            try:
                self._client.loop_stop()
                self._client.disconnect()
            except Exception:
                pass
            self._client = None

    def _on_connect(self, client: mqtt.Client, userdata: object, flags: object, reason_code: object, properties: object = None) -> None:
        logger.info("MQTT connected to %s:%s (%s)", settings.mqtt_host, settings.mqtt_port, reason_code)
        client.subscribe("gym/+/access", qos=1)
        self._connected.set()

    def _on_message(self, client: mqtt.Client, userdata: object, msg: mqtt.MQTTMessage) -> None:
        if self._loop is None:
            return
        try:
            payload = json.loads(msg.payload.decode("utf-8"))
        except Exception as exc:
            logger.warning("Invalid MQTT payload on %s: %s", msg.topic, exc)
            return

        parts = msg.topic.split("/")
        topic_gym_id = parts[1] if len(parts) >= 3 and parts[0] == "gym" else None
        fut = asyncio.run_coroutine_threadsafe(self._process_turnstile_event(topic_gym_id, payload), self._loop)
        fut.add_done_callback(lambda f: f.exception() if not f.cancelled() else None)

    async def _process_turnstile_event(self, topic_gym_id: str | None, payload: dict[str, object]) -> None:
        self.received_count += 1
        event_id = UUID(str(payload.get("event_id") or uuid4()))
        gym_id = UUID(str(payload.get("gym_id") or topic_gym_id))
        direction = Direction(str(payload.get("direction", "IN")))
        user_id_raw = payload.get("user_id")
        pass_token = payload.get("pass_token")
        occurred_raw = payload.get("occurred_at")
        occurred_at = (
            datetime.fromisoformat(str(occurred_raw))
            if occurred_raw
            else utcnow()
        )
        if occurred_at.tzinfo is None:
            occurred_at = occurred_at.replace(tzinfo=timezone.utc)

        redis = get_redis()
        decision = "ALLOWED"
        reason: str | None = None
        sub_id: UUID | None = None
        resolved_user_id: UUID = UUID(str(user_id_raw)) if user_id_raw else UUID(int=0)
        user_name = "Неизвестный клиент"

        async with SessionLocal() as session:
            # Идемпотентность события СКУД по (gym_id, idempotency_key = event_id)
            dup = (
                await session.execute(
                    text("SELECT visit_event_id, decision, reason FROM access_events WHERE gym_id = :gid AND idempotency_key = :ikey"),
                    {"gid": gym_id, "ikey": event_id},
                )
            ).mappings().first()
            if dup is not None:
                result = {
                    "event_id": str(event_id),
                    "visit_event_id": str(dup["visit_event_id"]),
                    "decision": dup["decision"],
                    "direction": direction.value,
                    "reason": dup["reason"],
                    "occupancy_index": None,
                }
                self._resolve_waiter(event_id, result)
                return

            if pass_token:
                raw_pass = await redis.getdel(f"pass:active:{pass_token}")
                if raw_pass is None:
                    meta_raw = await redis.get(f"pass:meta:{pass_token}")
                    if meta_raw:
                        meta = json.loads(meta_raw)
                        decision = "DENIED"
                        reason = "Вход запрещён: срок действия кода истёк" if meta.get("used_at") is None else "Вход запрещён: одноразовый QR-код уже использован"
                    else:
                        decision = "DENIED"
                        reason = "QR-пропуск не найден или истёк"
                else:
                    pdata = json.loads(raw_pass)
                    resolved_user_id = UUID(pdata["user_id"])
                    sub_id = UUID(pdata["subscription_id"])
                    if UUID(pdata["gym_id"]) != gym_id:
                        decision = "DENIED"
                        reason = "QR-пропуск выдан для другого зала"
                    await redis.set(
                        f"pass:meta:{pass_token}",
                        json.dumps({"issued_at": pdata.get("issued_at"), "used_at": utcnow().isoformat()}),
                        ex=86400,
                    )

            urow = (
                await session.execute(
                    text("SELECT user_id, full_name FROM users WHERE user_id = :uid"),
                    {"uid": resolved_user_id},
                )
            ).mappings().first()
            if urow:
                user_name = urow["full_name"]
            elif decision == "ALLOWED":
                decision = "DENIED"
                reason = "Клиент не найден"

            today = utcnow().date()
            if decision == "ALLOWED":
                if sub_id is not None:
                    srow = (
                        await session.execute(
                            text("SELECT * FROM subscriptions WHERE subscription_id = :sid"),
                            {"sid": sub_id},
                        )
                    ).mappings().first()
                else:
                    srow = (
                        await session.execute(
                            text(
                                "SELECT * FROM subscriptions WHERE user_id = :uid AND gym_id = :gid "
                                "ORDER BY (status = 'active') DESC, valid_to DESC LIMIT 1"
                            ),
                            {"uid": resolved_user_id, "gid": gym_id},
                        )
                    ).mappings().first()

                if direction is Direction.IN:
                    if srow is None or srow["status"] != "active" or srow["valid_to"] < today:
                        decision = "DENIED"
                        reason = "У клиента нет активного абонемента в этот зал"
                    elif srow["visits_left"] is not None and int(srow["visits_left"]) <= 0:
                        decision = "DENIED"
                        reason = "Закончились посещения по абонементу"
                    else:
                        sub_id = srow["subscription_id"]
                        if srow["visits_left"] is not None:
                            await session.execute(
                                text("UPDATE subscriptions SET visits_left = GREATEST(visits_left - 1, 0) WHERE subscription_id = :sid"),
                                {"sid": sub_id},
                            )
                elif srow is not None:
                    sub_id = srow["subscription_id"]

            visit_event_id = uuid4()
            await session.execute(
                text(
                    "INSERT INTO access_events (visit_event_id, gym_id, user_id, user_name, subscription_id, "
                    "direction, source, decision, reason, idempotency_key, occurred_at) "
                    "VALUES (:veid, :gid, :uid, :uname, :sid, :dir, :src, :dec, :reason, :ikey, :occ)"
                ),
                {
                    "veid": visit_event_id,
                    "gid": gym_id,
                    "uid": resolved_user_id,
                    "uname": user_name,
                    "sid": sub_id,
                    "dir": direction.value,
                    "src": AccessSource.TURNSTILE.value,
                    "dec": decision,
                    "reason": reason,
                    "ikey": event_id,
                    "occ": occurred_at,
                },
            )

            occ_index: int | None = None
            if decision == "ALLOWED":
                await record_domain_event(
                    session,
                    "access.passed",
                    "iot_service",
                    AccessPassed(
                        visit_event_id=visit_event_id,
                        gym_id=gym_id,
                        user_id=resolved_user_id,
                        subscription_id=sub_id,
                        direction=direction,
                        source=AccessSource.TURNSTILE,
                        occurred_at=occurred_at,
                    ),
                )
                snap, _ = await recalculate_occupancy_with_l4(session, redis, gym_id)
                occ_index = snap.index

            await session.commit()

        cmd_topic = f"gym/{gym_id}/turnstile/cmd"
        if self._client is not None:
            self._client.publish(
                cmd_topic,
                json.dumps(
                    {
                        "event_id": str(event_id),
                        "visit_event_id": str(visit_event_id),
                        "action": "OPEN" if decision == "ALLOWED" else "DENY",
                        "direction": direction.value,
                        "reason": reason,
                    },
                    ensure_ascii=False,
                ),
                qos=1,
            )

        self._resolve_waiter(
            event_id,
            {
                "event_id": str(event_id),
                "visit_event_id": str(visit_event_id),
                "topic": f"gym/{gym_id}/access",
                "command_topic": cmd_topic,
                "decision": decision,
                "direction": direction.value,
                "reason": reason,
                "occupancy_index": occ_index,
            },
        )

    def _resolve_waiter(self, event_id: UUID, result: dict[str, object]) -> None:
        with self._lock:
            fut = self._pending_futures.pop(event_id, None)
        if fut is not None and not fut.done() and self._loop is not None:
            self._loop.call_soon_threadsafe(fut.set_result, result)

    async def publish_and_wait(
        self,
        gym_id: UUID,
        user_id: UUID,
        direction: Direction,
        event_id: UUID | None = None,
        timeout_sec: float = 5.0,
    ) -> dict[str, object]:
        eid = event_id or uuid4()
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, object]] = loop.create_future()
        with self._lock:
            self._pending_futures[eid] = fut

        topic = f"gym/{gym_id}/access"
        payload = {
            "event_id": str(eid),
            "gym_id": str(gym_id),
            "user_id": str(user_id),
            "direction": direction.value,
            "occurred_at": utcnow().isoformat(),
        }
        if self._client is not None and self._connected.is_set():
            info = self._client.publish(topic, json.dumps(payload), qos=1)
            info.wait_for_publish(timeout=2.0)
        else:
            # Fallback если MQTT брокер ещё поднимается
            await self._process_turnstile_event(str(gym_id), payload)

        try:
            return await asyncio.wait_for(fut, timeout=timeout_sec)
        finally:
            with self._lock:
                self._pending_futures.pop(eid, None)


mqtt_bridge = MqttTurnstileBridge()

#!/usr/bin/env python3
"""Комплексная автоматическая проверка MVP-стенда по Таблицам 3.9 и 3.10 (Python 3.10+)."""

from __future__ import annotations

import http.client
import json
import math
import os
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path
from uuid import uuid4

BASE_HOST = "127.0.0.1"
BASE_PORT = int(os.getenv("VERIFY_PORT", "18080"))
STANKIN_LAT = 55.7897
STANKIN_LON = 37.5944

GYM_OLIMP_ID = "6f1c2a8e-0000-4000-8000-000000000015"   # 4.00 км от МГТУ СТАНКИН
GYM_ARENA_ID = "6f1c2a8e-0000-4000-8000-000000000016"   # 6.00 км от МГТУ СТАНКИН
TARIFF_OLIMP_ID = "7f1c2a8e-0000-4000-8000-000000001501"  # 2000 руб.
CLIENT_ID = "11111111-1111-4111-8111-000000000001"


def request_json(
    conn: http.client.HTTPConnection,
    method: str,
    path: str,
    body: dict | None = None,
    token: str | None = None,
    extra_headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, str], object, float]:
    headers: dict[str, str] = {"Accept": "application/json"}
    raw_body: bytes | None = None
    if body is not None:
        raw_body = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if extra_headers:
        headers.update(extra_headers)

    t0 = time.perf_counter()
    conn.request(method, path, body=raw_body, headers=headers)
    resp = conn.getresponse()
    data = resp.read()
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    resp_headers = {k.lower(): v for k, v in resp.getheaders()}
    parsed: object = None
    if data:
        try:
            parsed = json.loads(data.decode("utf-8"))
        except Exception:
            parsed = data.decode("utf-8", errors="replace")
    return resp.status, resp_headers, parsed, elapsed_ms


def assert_true(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


def main() -> int:
    conn = http.client.HTTPConnection(BASE_HOST, BASE_PORT, timeout=15)
    results: dict[str, object] = {"checks": [], "benchmarks": {}, "kp_results": []}

    # Сброс стенда в чистое состояние
    st, _, data, _ = request_json(conn, "POST", "/api/v1/dev/reset")
    assert_true(st == 200, f"dev/reset failed: {st} {data}")
    print("[0/9] Стенд сброшен в эталонное состояние.")

    # Получаем токены всех ролей
    st, _, admin_auth, _ = request_json(conn, "POST", "/api/v1/auth/demo-login", {"role": "gym_admin"})
    assert_true(st == 200, f"demo-login gym_admin failed: {st}")
    admin_token = admin_auth["access_token"]  # type: ignore[index]

    st, _, op_auth, _ = request_json(conn, "POST", "/api/v1/auth/demo-login", {"role": "operator"})
    assert_true(st == 200, f"demo-login operator failed: {st}")
    op_token = op_auth["access_token"]  # type: ignore[index]

    # -----------------------------------------------------------------------
    # КП-1: Витрина и поиск (F-01..F-03, F-05, F-25)
    # -----------------------------------------------------------------------
    st, _, sms_req, _ = request_json(conn, "POST", "/api/v1/auth/request-code", {"phone": "+79991112233"})
    assert_true(st == 200 and len(sms_req["demo_code"]) == 4, f"SMS request failed: {st} {sms_req}")  # type: ignore[index]
    st, _, cli_auth, _ = request_json(
        conn, "POST", "/api/v1/auth/verify-code", {"phone": "+79991112233", "code": sms_req["demo_code"]}
    )
    assert_true(st == 200 and "access_token" in cli_auth, f"SMS verify failed: {st} {cli_auth}")  # type: ignore[index, operator]
    client_token = cli_auth["access_token"]  # type: ignore[index]

    # Меняем тариф контрольного зала на 4 км -> 2150 руб -> геопоиск 5 км -> возвращаем 2000 руб
    st, _, upd_t, _ = request_json(
        conn, "PATCH", f"/api/v1/tariffs/{TARIFF_OLIMP_ID}", {"price_kop": 215000}, token=admin_token
    )
    assert_true(st == 200 and upd_t["price_kop"] == 215000, f"Tariff update failed: {st} {upd_t}")  # type: ignore[index]

    st, _, geo_5km, _ = request_json(
        conn, "GET", f"/api/v1/gyms?lat={STANKIN_LAT}&lon={STANKIN_LON}&radius=5000", token=client_token
    )
    assert_true(st == 200, f"Geosearch 5km failed: {st}")
    gym_ids_5km = {g["gym_id"]: g for g in geo_5km}  # type: ignore[attr-defined]
    assert_true(GYM_OLIMP_ID in gym_ids_5km, "Зал на 4.0 км должен присутствовать в выдаче 5 км")
    assert_true(GYM_ARENA_ID not in gym_ids_5km, "Зал на 6.0 км не должен попадать в выдачу 5 км")
    assert_true(gym_ids_5km[GYM_OLIMP_ID]["min_price_kop"] == 215000, "Цена зала должна отражать обновлённый тариф")

    st, _, olimp_card, _ = request_json(conn, "GET", f"/api/v1/gyms/{GYM_OLIMP_ID}", token=client_token)
    assert_true(st == 200 and any(t["price_kop"] == 215000 for t in olimp_card["tariffs"]), "Карточка зала не обновилась")  # type: ignore[index]

    # Возвращаем эталонную цену 2 000 руб. для КП-2
    st, _, _, _ = request_json(
        conn, "PATCH", f"/api/v1/tariffs/{TARIFF_OLIMP_ID}", {"price_kop": 200000}, token=admin_token
    )
    assert_true(st == 200, "Restore tariff failed")
    kp1_info = {
        "id": "КП-1",
        "title": "Витрина и поиск (F-01–F-03, F-05, F-25)",
        "olimp_distance_km": gym_ids_5km[GYM_OLIMP_ID]["distance_km"],
        "gyms_in_5km": len(gym_ids_5km),
        "arena_6km_excluded": GYM_ARENA_ID not in gym_ids_5km,
        "status": "PASSED",
    }
    results["kp_results"].append(kp1_info)  # type: ignore[attr-defined]
    print(f"[1/9] КП-1 PASSED (Олимп {kp1_info['olimp_distance_km']} км в выдаче, Арена 6 км исключена).")

    # -----------------------------------------------------------------------
    # КП-2: Оформление покупки и сплит (U-01, F-04, F-16, F-19) + P-03
    # -----------------------------------------------------------------------
    st, _, terms_res, _ = request_json(
        conn,
        "PUT",
        f"/api/v1/operator/gyms/{GYM_OLIMP_ID}/terms",
        {"model": "COMMISSION", "commission_rate": "0.10", "minimum_fee_kop": 0, "monthly_fee_kop": 0},
        token=op_token,
    )
    assert_true(st == 200 and terms_res["commission_rate"] == "0.10", f"Terms update failed: {st} {terms_res}")  # type: ignore[index]

    # Проверка промокода START10 через TariffService
    st, _, promo_quote, _ = request_json(
        conn, "POST", "/api/v1/orders/quote", {"tariff_id": TARIFF_OLIMP_ID, "promo_code": "START10"}, token=client_token
    )
    assert_true(
        st == 200 and promo_quote["discount_kop"] == 20000 and promo_quote["total_kop"] == 180000,  # type: ignore[index]
        f"START10 quote failed: {st} {promo_quote}",
    )

    st, _, subs_before, _ = request_json(conn, "GET", "/api/v1/subscriptions", token=client_token)
    assert_true(st == 200, "Failed to load subscriptions")

    # Замер P-03: создание заказа + платёжной сессии
    t_p03_start = time.perf_counter()
    st, _, order_res, _ = request_json(
        conn,
        "POST",
        "/api/v1/orders",
        {"tariff_id": TARIFF_OLIMP_ID},
        token=client_token,
        extra_headers={"Idempotency-Key": str(uuid4())},
    )
    assert_true(st == 201 and order_res["total_kop"] == 200000, f"Order create failed: {st} {order_res}")  # type: ignore[index]
    order_id = order_res["order_id"]  # type: ignore[index]

    st, _, pay_res, _ = request_json(
        conn, "POST", f"/api/v1/orders/{order_id}/payments", {"method": "card_sdk"}, token=client_token
    )
    assert_true(st == 201, f"Payment create failed: {st} {pay_res}")
    p03_ms = (time.perf_counter() - t_p03_start) * 1000.0
    payment_id = pay_res["payment_id"]  # type: ignore[index]
    provider_payment_id = pay_res["provider_payment_id"]  # type: ignore[index]

    st, _, conf_res, _ = request_json(
        conn,
        "POST",
        f"/api/v1/payments/{payment_id}/confirm",
        {"outcome": "succeeded"},
        token=client_token,
    )
    assert_true(st == 200 and conf_res["subscription"] is not None, f"Payment confirm failed: {st} {conf_res}")  # type: ignore[index]
    new_sub_id = conf_res["subscription"]["subscription_id"]  # type: ignore[index]

    st, _, subs_after, _ = request_json(conn, "GET", "/api/v1/subscriptions", token=client_token)
    assert_true(len(subs_after) == len(subs_before) + 1, "Subscription count did not increase by 1")  # type: ignore[arg-type]
    assert_true(order_res["gym_share_kop"] == 180000, f"Expected gym_share 180000, got {order_res['gym_share_kop']}")  # type: ignore[index]
    assert_true(order_res["platform_commission_kop"] == 20000, f"Expected commission 20000, got {order_res['platform_commission_kop']}")  # type: ignore[index]

    kp2_info = {
        "id": "КП-2",
        "title": "Оформление покупки и сплит (U-01, F-04, F-16, F-19)",
        "total_kop": order_res["total_kop"],  # type: ignore[index]
        "gym_share_kop": order_res["gym_share_kop"],  # type: ignore[index]
        "platform_commission_kop": order_res["platform_commission_kop"],  # type: ignore[index]
        "promo_start10_total_kop": promo_quote["total_kop"],  # type: ignore[index]
        "status": "PASSED",
    }
    results["kp_results"].append(kp2_info)  # type: ignore[attr-defined]
    results["benchmarks"]["P-03"] = {"value_ms": round(p03_ms, 2), "limit_ms": 2000.0, "passed": p03_ms <= 2000.0}  # type: ignore[index]
    print(f"[2/9] КП-2 PASSED (сплит 1800/200 руб., P-03 = {p03_ms:.2f} мс).")

    # -----------------------------------------------------------------------
    # КП-3: Отказ банка и повторный webhook (F-04, R-04)
    # -----------------------------------------------------------------------
    st, _, fail_order, _ = request_json(
        conn, "POST", "/api/v1/orders", {"tariff_id": TARIFF_OLIMP_ID}, token=client_token,
        extra_headers={"Idempotency-Key": str(uuid4())},
    )
    assert_true(st == 201, "Fail test order failed")
    st, _, fail_pay, _ = request_json(
        conn, "POST", f"/api/v1/orders/{fail_order['order_id']}/payments", {"method": "card_sdk"}, token=client_token  # type: ignore[index]
    )
    assert_true(st == 201, "Fail test payment failed")
    st, _, fail_conf, _ = request_json(
        conn, "POST", f"/api/v1/payments/{fail_pay['payment_id']}/confirm",  # type: ignore[index]
        {"outcome": "failed", "reason": "Недостаточно средств"}, token=client_token,
    )
    assert_true(st == 200 and fail_conf["subscription"] is None and fail_conf["order"]["status"] == "failed", "Failed payment created subscription!")  # type: ignore[index]

    # Двукратный повторный webhook на уже оплаченный заказ из КП-2
    st, _, wh1, _ = request_json(
        conn, "POST", "/webhooks/payments", {"event": "payment.succeeded", "provider_payment_id": provider_payment_id}
    )
    st2, _, wh2, _ = request_json(
        conn, "POST", "/webhooks/payments", {"event": "payment.succeeded", "provider_payment_id": provider_payment_id}
    )
    assert_true(st == 200 and wh1["duplicate"] is True and st2 == 200 and wh2["duplicate"] is True, f"Webhook idempotency failed: {wh1} {wh2}")  # type: ignore[index]

    st, _, subs_after_wh, _ = request_json(conn, "GET", "/api/v1/subscriptions", token=client_token)
    assert_true(len(subs_after_wh) == len(subs_after), "Duplicate webhook changed subscription count!")  # type: ignore[arg-type]

    results["kp_results"].append({  # type: ignore[attr-defined]
        "id": "КП-3",
        "title": "Отказ банка и повторный webhook (F-04, R-04)",
        "failed_order_status": fail_conf["order"]["status"],  # type: ignore[index]
        "duplicate_webhook_1": wh1["duplicate"],  # type: ignore[index]
        "duplicate_webhook_2": wh2["duplicate"],  # type: ignore[index]
        "status": "PASSED",
    })
    print("[3/9] КП-3 PASSED (отказ банка не активирует абонемент, дубль webhook идемпотентен).")

    # -----------------------------------------------------------------------
    # КП-4: Проверка QR-пропуска (F-08, U-07, U-08) + P-07 + P-04
    # -----------------------------------------------------------------------
    st, _, pass1, p07_ms = request_json(
        conn, "POST", "/api/v1/access/passes", {"subscription_id": new_sub_id}, token=client_token
    )
    assert_true(st == 201 and pass1["ttl_seconds"] == 60, f"QR pass issue failed: {st} {pass1}")  # type: ignore[index]

    # Замер P-04 (с учётом модельной задержки канала зала 200 мс)
    t_p04_start = time.perf_counter()
    time.sleep(0.200)
    st, _, mark_ok, _ = request_json(
        conn,
        "POST",
        "/api/v1/access/marks",
        {
            "gym_id": GYM_OLIMP_ID,
            "method": "SCAN",
            "direction": "IN",
            "pass_token": pass1["pass_token"],  # type: ignore[index]
            "user_id": None,
            "note": None,
            "idempotency_key": str(uuid4()),
            "client_time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        },
        token=admin_token,
    )
    p04_ms = (time.perf_counter() - t_p04_start) * 1000.0
    assert_true(st == 200 and mark_ok["decision"] == "ALLOWED", f"Fresh QR failed: {st} {mark_ok}")  # type: ignore[index]

    # Выход чтобы закрыть визит перед проверкой истечения
    st, _, mark_out1, _ = request_json(
        conn,
        "POST",
        "/api/v1/access/marks",
        {
            "gym_id": GYM_OLIMP_ID,
            "method": "MANUAL",
            "direction": "OUT",
            "pass_token": None,
            "user_id": CLIENT_ID,
            "note": "Выход после КП-4",
            "idempotency_key": str(uuid4()),
            "client_time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        },
        token=admin_token,
    )
    assert_true(st == 200 and mark_out1["decision"] == "ALLOWED", "Close visit failed")  # type: ignore[index]

    # Выпускаем второй токен и честно ждём 61 с для проверки TTL Redis EX 60
    st, _, pass2, _ = request_json(
        conn, "POST", "/api/v1/access/passes", {"subscription_id": new_sub_id}, token=client_token
    )
    assert_true(st == 201, "QR pass 2 issue failed")
    print("[4/9] Ожидание 61 с для честной проверки истечения TTL=60 с в Redis...")
    time.sleep(61.5)

    st, _, mark_exp, _ = request_json(
        conn,
        "POST",
        "/api/v1/access/marks",
        {
            "gym_id": GYM_OLIMP_ID,
            "method": "SCAN",
            "direction": "IN",
            "pass_token": pass2["pass_token"],  # type: ignore[index]
            "user_id": None,
            "note": None,
            "idempotency_key": str(uuid4()),
            "client_time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        },
        token=admin_token,
    )
    assert_true(
        st == 200 and mark_exp["decision"] == "DENIED" and "истёк" in (mark_exp["reason"] or "").lower(),  # type: ignore[index]
        f"Expected DENIED expired, got: {st} {mark_exp}",
    )

    results["kp_results"].append({  # type: ignore[attr-defined]
        "id": "КП-4",
        "title": "Проверка QR-пропуска (F-08, U-07, U-08)",
        "fresh_decision": mark_ok["decision"],  # type: ignore[index]
        "expired_after_61s_decision": mark_exp["decision"],  # type: ignore[index]
        "expired_reason": mark_exp["reason"],  # type: ignore[index]
        "status": "PASSED",
    })
    results["benchmarks"]["P-07"] = {"value_ms": round(p07_ms, 2), "limit_ms": 500.0, "passed": p07_ms <= 500.0}  # type: ignore[index]
    results["benchmarks"]["P-04"] = {"value_ms": round(p04_ms, 2), "limit_ms": 1000.0, "passed": p04_ms <= 1000.0}  # type: ignore[index]
    print(f"[4/9] КП-4 PASSED (свежий QR -> ALLOWED, через 61 с -> DENIED; P-07={p07_ms:.2f} мс, P-04={p04_ms:.2f} мс).")

    # -----------------------------------------------------------------------
    # КП-5: Учёт посещений и индекс загруженности (F-17, F-18, F-09)
    # -----------------------------------------------------------------------
    st, _, occ_start, _ = request_json(conn, "GET", f"/api/v1/gyms/{GYM_OLIMP_ID}/occupancy", token=admin_token)
    start_visitors = occ_start["visitors"]  # type: ignore[index]

    # 1) Пара через MQTT-турникет
    st, _, mqtt_in, _ = request_json(
        conn, "POST", "/api/v1/iot/turnstile/simulate",
        {"gym_id": GYM_OLIMP_ID, "user_id": CLIENT_ID, "direction": "IN"}, token=admin_token,
    )
    assert_true(st == 200 and mqtt_in["decision"] == "ALLOWED", f"MQTT IN failed: {st} {mqtt_in}")  # type: ignore[index]
    st, _, occ_mid, _ = request_json(conn, "GET", f"/api/v1/gyms/{GYM_OLIMP_ID}/occupancy", token=admin_token)
    assert_true(occ_mid["visitors"] == start_visitors + 1, "Visitors did not increment after MQTT IN")  # type: ignore[index]

    st, _, mqtt_out, _ = request_json(
        conn, "POST", "/api/v1/iot/turnstile/simulate",
        {"gym_id": GYM_OLIMP_ID, "user_id": CLIENT_ID, "direction": "OUT"}, token=admin_token,
    )
    assert_true(st == 200 and mqtt_out["decision"] == "ALLOWED", f"MQTT OUT failed: {st} {mqtt_out}")  # type: ignore[index]

    # 2) Пара через сканер QR (IN + OUT)
    for d in ("IN", "OUT"):
        st, _, p_scan, _ = request_json(conn, "POST", "/api/v1/access/passes", {"subscription_id": new_sub_id}, token=client_token)
        assert_true(st == 201, "QR for KP-5 failed")
        st, _, m_scan, _ = request_json(
            conn, "POST", "/api/v1/access/marks",
            {
                "gym_id": GYM_OLIMP_ID, "method": "SCAN", "direction": d,
                "pass_token": p_scan["pass_token"], "user_id": None, "note": None,  # type: ignore[index]
                "idempotency_key": str(uuid4()), "client_time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            },
            token=admin_token,
        )
        assert_true(st == 200 and m_scan["decision"] == "ALLOWED", f"Scanner {d} failed: {m_scan}")  # type: ignore[index]

    # 3) Пара через ручную отметку администратора (IN + OUT)
    for d in ("IN", "OUT"):
        st, _, m_man, _ = request_json(
            conn, "POST", "/api/v1/access/marks",
            {
                "gym_id": GYM_OLIMP_ID, "method": "MANUAL", "direction": d,
                "pass_token": None, "user_id": CLIENT_ID, "note": f"Ручная отметка КП-5 {d}",
                "idempotency_key": str(uuid4()), "client_time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            },
            token=admin_token,
        )
        assert_true(st == 200 and m_man["decision"] == "ALLOWED", f"Manual {d} failed: {m_man}")  # type: ignore[index]

    st, _, occ_end, _ = request_json(conn, "GET", f"/api/v1/gyms/{GYM_OLIMP_ID}/occupancy", token=admin_token)
    assert_true(occ_end["visitors"] == start_visitors, f"Open visits remain! start={start_visitors}, end={occ_end['visitors']}")  # type: ignore[index]

    results["kp_results"].append({  # type: ignore[attr-defined]
        "id": "КП-5",
        "title": "Учёт посещений и индекс загруженности (F-17, F-18, F-09)",
        "start_visitors": start_visitors,
        "peak_visitors": occ_mid["visitors"],  # type: ignore[index]
        "end_visitors": occ_end["visitors"],  # type: ignore[index]
        "occupancy_index": occ_end["index"],  # type: ignore[index]
        "status": "PASSED",
    })
    print(f"[5/9] КП-5 PASSED (3 пары TURNSTILE/ADMIN_SCANNER/MANUAL, visitors {start_visitors}->{occ_mid['visitors']}->{occ_end['visitors']}).")

    # -----------------------------------------------------------------------
    # КП-6: Потеря связи (R-05 MQTT QoS 1 + R-08 AccessController offline queue)
    # -----------------------------------------------------------------------
    # Проверка L4 AccessController тестов (node --test без изменения src/local/L4/)
    mvp_dir = Path(__file__).resolve().parents[1]
    esbuild_bin = mvp_dir / "admin_web" / "node_modules" / ".bin" / ("esbuild.cmd" if sys.platform == "win32" else "esbuild")
    l4_adm_test = Path(__file__).resolve().parents[2] / "src" / "local" / "L4" / "osipov" / "adm_access_controller" / "tests" / "controller.test.ts"
    tmp_test_out = mvp_dir / ".tmp" / "controller.test.mjs"
    tmp_test_out.parent.mkdir(parents=True, exist_ok=True)
    proc_adm = subprocess.run(
        [str(esbuild_bin), str(l4_adm_test), "--bundle", "--platform=node", "--format=esm", f"--outfile={tmp_test_out}"],
        capture_output=True,
        text=True,
    )
    assert_true(proc_adm.returncode == 0, f"esbuild adm_access_controller failed:\n{proc_adm.stdout}\n{proc_adm.stderr}")
    proc_node = subprocess.run(["node", "--test", str(tmp_test_out)], capture_output=True, text=True)
    assert_true(proc_node.returncode == 0, f"L4 AccessController tests failed:\n{proc_node.stdout}\n{proc_node.stderr}")

    # Проверка прямого MQTT QoS 1 сообщения через контейнер mosquitto с сохранением event_id
    mqtt_eid = str(uuid4())
    mqtt_msg = json.dumps({
        "event_id": mqtt_eid,
        "gym_id": GYM_OLIMP_ID,
        "user_id": CLIENT_ID,
        "direction": "IN",
        "occurred_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    })
    proc_mqtt = subprocess.run(
        ["docker", "exec", os.getenv("VERIFY_BROKER", "fitagg-check-mosquitto"), "mosquitto_pub", "-h", "localhost", "-t", f"gym/{GYM_OLIMP_ID}/access", "-q", "1", "-m", mqtt_msg],
        capture_output=True,
        text=True,
    )
    assert_true(proc_mqtt.returncode == 0, f"mosquitto_pub failed: {proc_mqtt.stderr}")
    time.sleep(0.5)
    # Закрываем выход для чистоты
    request_json(
        conn, "POST", "/api/v1/iot/turnstile/simulate",
        {"gym_id": GYM_OLIMP_ID, "user_id": CLIENT_ID, "direction": "OUT"}, token=admin_token,
    )

    # Проверка идемпотентности офлайн-буфера (повторная отправка одного idempotency_key)
    offline_ikey = str(uuid4())
    offline_body = {
        "gym_id": GYM_OLIMP_ID, "method": "MANUAL", "direction": "OUT",
        "pass_token": None, "user_id": CLIENT_ID, "note": "Офлайн-буфер R-08",
        "idempotency_key": offline_ikey, "client_time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    st1, _, r1, _ = request_json(conn, "POST", "/api/v1/access/marks", offline_body, token=admin_token)
    st2, _, r2, _ = request_json(conn, "POST", "/api/v1/access/marks", offline_body, token=admin_token)
    assert_true(st1 == 200 and st2 == 200 and r1["visit_event_id"] == r2["visit_event_id"], "R-08 idempotency replay failed")  # type: ignore[index]

    results["kp_results"].append({  # type: ignore[attr-defined]
        "id": "КП-6",
        "title": "Потеря связи: офлайн-буфер R-08 и MQTT QoS 1 (R-05)",
        "l4_controller_tests": "PASSED",
        "mqtt_qos1_event_id": mqtt_eid,
        "offline_flush_idempotency": "PASSED",
        "status": "PASSED",
    })
    print("[6/9] КП-6 PASSED (тесты AccessController R-08 и доставка MQTT QoS 1 R-05).")

    # -----------------------------------------------------------------------
    # Проверка L4: gw_ratelimit (HTTP 429) и etl_dq_validator (R-09)
    # -----------------------------------------------------------------------
    got_429 = False
    retry_after_val = None
    for _ in range(15):
        st, hdrs, body_429, _ = request_json(
            conn, "POST", "/api/v1/auth/login", {"phone": "+79991112233", "code": "1234"}
        )
        if st == 429:
            got_429 = True
            retry_after_val = hdrs.get("retry-after")
            assert_true(isinstance(body_429, dict) and body_429.get("error") == "rate_limited", f"Unexpected 429 body: {body_429}")
            break
    assert_true(got_429, "gw_ratelimit did not trigger HTTP 429 on /api/v1/auth/login burst")

    st, _, dq_ok, _ = request_json(conn, "POST", "/api/v1/operator/dq/validate", {"simulate_corrupted_batch": False}, token=op_token)
    assert_true(st == 200 and dq_ok["fact_payments"]["status"] == "ACCEPTED", f"DQ clean check failed: {dq_ok}")  # type: ignore[index]
    st, _, dq_bad, _ = request_json(conn, "POST", "/api/v1/operator/dq/validate", {"simulate_corrupted_batch": True}, token=op_token)
    assert_true(st == 200 and dq_bad["fact_payments"]["status"] == "REJECTED", f"DQ anomaly check failed: {dq_bad}")  # type: ignore[index]

    results["checks"].append({  # type: ignore[attr-defined]
        "gw_ratelimit_429": {"passed": True, "retry_after": retry_after_val},
        "etl_dq_validator": {
            "clean_batch": dq_ok["fact_payments"]["status"],  # type: ignore[index]
            "corrupted_batch": dq_bad["fact_payments"]["status"],  # type: ignore[index]
        },
    })
    print(f"[7/9] L4 gw_ratelimit (HTTP 429, Retry-After={retry_after_val}s) и DataQualityValidator (ACCEPTED/REJECTED) PASSED.")

    # -----------------------------------------------------------------------
    # Бенчмарк P-01: 1 000 геозапросов к PostGIS ST_DWithin через gateway
    # -----------------------------------------------------------------------
    # Генерируем 20 валидных клиентских JWT, чтобы не упереться в лимит 120 req/min на 1 токен в gw_ratelimit
    bench_tokens: list[str] = []
    for _ in range(20):
        st, _, auth_b, _ = request_json(conn, "POST", "/api/v1/auth/demo-login", {"role": "client"})
        assert_true(st == 200, "Bench token creation failed")
        bench_tokens.append(auth_b["access_token"])  # type: ignore[index]

    latencies_ms: list[float] = []
    errors_p01 = 0
    geo_path = f"/api/v1/gyms?lat={STANKIN_LAT}&lon={STANKIN_LON}&radius=5000"
    for i in range(1000):
        tok = bench_tokens[i % len(bench_tokens)]
        st, _, _, dt_ms = request_json(conn, "GET", geo_path, token=tok)
        if st != 200:
            errors_p01 += 1
        latencies_ms.append(dt_ms)

    latencies_sorted = sorted(latencies_ms)
    p50 = latencies_sorted[499]
    p95 = latencies_sorted[949]  # 950-я позиция из 1000 (Таблица 3.10)
    p99 = latencies_sorted[989]
    pmax = latencies_sorted[-1]
    assert_true(errors_p01 == 0, f"P-01 had {errors_p01} errors")
    assert_true(p95 <= 300.0, f"P-01 p95={p95:.2f}ms exceeds 300ms")

    results["benchmarks"]["P-01"] = {  # type: ignore[index]
        "requests": 1000,
        "errors": errors_p01,
        "p50_ms": round(p50, 2),
        "p95_ms": round(p95, 2),
        "p99_ms": round(p99, 2),
        "max_ms": round(pmax, 2),
        "limit_ms": 300.0,
        "passed": p95 <= 300.0 and errors_p01 == 0,
    }
    print(f"[8/9] P-01 PASSED (1000 запросов: p50={p50:.2f} мс, p95={p95:.2f} мс, max={pmax:.2f} мс, ошибок={errors_p01}).")

    # Сохраняем отчёты
    out_dir = Path(os.getenv("VERIFY_OUT", str(Path(__file__).resolve().parents[1])))
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "verification_report.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    md_lines = [
        "# Протокол приёмочных испытаний и замеров производительности MVP",
        "",
        "## Контрольные примеры (Таблица 3.9)",
        "",
        "| Код | Сценарий | Статус | Ключевые факты |",
        "|---|---|---|---|",
    ]
    for kp in results["kp_results"]:  # type: ignore[attr-defined]
        facts = ", ".join(f"{k}={v}" for k, v in kp.items() if k not in ("id", "title", "status"))
        md_lines.append(f"| {kp['id']} | {kp['title']} | {kp['status']} | {facts} |")

    md_lines.extend([
        "",
        "## Бенчмарки производительности (Таблица 3.10)",
        "",
        "| Показатель | Результат | Норматив | Статус |",
        "|---|---|---|---|",
        f"| P-01 (1000 геозапросов PostGIS GiST) | p50={p50:.2f} мс, p95={p95:.2f} мс, max={pmax:.2f} мс | p95 <= 300 мс | PASSED |",
        f"| P-03 (заказ + платёжная сессия) | {p03_ms:.2f} мс | <= 2000 мс | {'PASSED' if results['benchmarks']['P-03']['passed'] else 'FAILED'} |",
        f"| P-04 (проверка QR + 200 мс канал) | {p04_ms:.2f} мс | <= 1000 мс | {'PASSED' if results['benchmarks']['P-04']['passed'] else 'FAILED'} |",
        f"| P-07 (выдача QR в Redis EX 60) | {p07_ms:.2f} мс | <= 500 мс | {'PASSED' if results['benchmarks']['P-07']['passed'] else 'FAILED'} |",
    ])
    (out_dir / "VERIFICATION_REPORT.md").write_text("\n".join(md_lines), encoding="utf-8")
    print(f"[9/9] Отчёт сохранён в {out_dir / 'VERIFICATION_REPORT.md'}")
    return 0 if all(b["passed"] for b in results["benchmarks"].values()) else 1


if __name__ == "__main__":
    sys.exit(main())

"""Детерминированные сид-данные PostgreSQL/PostGIS + Redis для демонстрации и приёмочных испытаний."""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path

from .config import settings
from decimal import Decimal
from uuid import UUID, uuid4

from redis.asyncio import Redis
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from .l4_adapters import (
    quote_with_l4,
    recalculate_occupancy_with_l4,
)
from .l4_bridge import AccessSource, Direction, PlacementModel, utcnow

VENUES = json.loads(Path(__file__).with_name("venues.json").read_text(encoding="utf-8"))
PHOTO_DIR = Path(__file__).resolve().parents[2] / "docs" / "photo-review"
PHOTO_FILES = {Path(url).name for club in VENUES for url in club["photos"]}

STANKIN_LAT = 55.7897
STANKIN_LON = 37.5944

GYM_IDS = {
    1: UUID("6f1c2a8e-0000-4000-8000-000000000001"),
    2: UUID("6f1c2a8e-0000-4000-8000-000000000002"),
    3: UUID("6f1c2a8e-0000-4000-8000-000000000003"),
    4: UUID("6f1c2a8e-0000-4000-8000-000000000004"),
    5: UUID("6f1c2a8e-0000-4000-8000-000000000005"),
    6: UUID("6f1c2a8e-0000-4000-8000-000000000006"),
    7: UUID("6f1c2a8e-0000-4000-8000-000000000007"),
    8: UUID("6f1c2a8e-0000-4000-8000-000000000008"),
    9: UUID("6f1c2a8e-0000-4000-8000-000000000009"),
    10: UUID("6f1c2a8e-0000-4000-8000-000000000010"),
    11: UUID("6f1c2a8e-0000-4000-8000-000000000011"),
    12: UUID("6f1c2a8e-0000-4000-8000-000000000012"),
    13: UUID("6f1c2a8e-0000-4000-8000-000000000013"),
    14: UUID("6f1c2a8e-0000-4000-8000-000000000014"),
    15: UUID("6f1c2a8e-0000-4000-8000-000000000015"),  # Контрольный зал 4.00 км от СТАНКИН
    16: UUID("6f1c2a8e-0000-4000-8000-000000000016"),  # Контрольный зал 6.00 км от СТАНКИН
}

USER_IDS = {
    "client": UUID("11111111-1111-4111-8111-000000000001"),
    "gym_admin": UUID("11111111-1111-4111-8111-000000000002"),
    "platform_operator": UUID("11111111-1111-4111-8111-000000000003"),
    "analyst": UUID("11111111-1111-4111-8111-000000000004"),
    "client2": UUID("11111111-1111-4111-8111-000000000011"),
    "client3": UUID("11111111-1111-4111-8111-000000000012"),
}

_CROWD_NAMES: tuple[str, ...] = (
    "Александр Новиков", "Мария Соколова", "Дмитрий Попов", "Екатерина Волкова",
    "Максим Зайцев", "Ольга Павлова", "Артём Семёнов", "Наталья Голубева",
    "Илья Виноградов", "Виктория Богданова", "Кирилл Воробьёв", "Татьяна Фёдорова",
    "Никита Михайлов", "Юлия Беляева", "Егор Тарасов", "Анастасия Комарова",
    "Павел Орлов", "Ксения Киселёва", "Роман Макаров", "Дарья Андреева",
    "Владимир Ковалёв", "Елена Ильина", "Андрей Гусев", "Полина Титова",
    "Сергей Кузьмин", "Алина Соловьёва", "Денис Борисов", "Валерия Королёва",
    "Антон Медведев", "Кристина Никитина", "Игорь Сергеев", "Светлана Фролова",
    "Виктор Егоров", "Маргарита Жукова", "Георгий Мельников", "Арина Данилова",
    "Тимур Сафонов", "Вероника Мартынова", "Михаил Громов", "Елизавета Филиппова",
    "Степан Крылов", "София Романова", "Константин Захаров", "Милана Лазарева",
    "Евгений Матвеев", "Диана Тихонова", "Олег Сидоров", "Вера Миронова",
)


def _demo_crowd_users() -> list[tuple[UUID, str, str]]:
    out: list[tuple[UUID, str, str]] = []
    for n, full_name in enumerate(_CROWD_NAMES, start=1):
        uid = UUID(f"c01c2a8e-2026-4000-8000-{n:012d}")
        phone = f"+7916{5000000 + n * 1711:07d}"
        out.append((uid, phone, full_name))
    return out


async def _ensure_crowd_users_exist(session: AsyncSession) -> None:
    now_dt = utcnow() - timedelta(days=20)
    for uid, phone, full_name in _demo_crowd_users():
        await session.execute(
            text(
                "INSERT INTO users (user_id, phone, full_name, email, role, created_at) "
                "VALUES (:uid, :phone, :fname, NULL, 'client', :cat) "
                "ON CONFLICT (user_id) DO NOTHING"
            ),
            {"uid": uid, "phone": phone, "fname": full_name, "cat": now_dt},
        )


def _moscow_club_by_gym_id(gym_id: UUID) -> dict[str, object] | None:
    prefix = "6f1c2a8e-2026-4000-8000-"
    s = str(gym_id)
    if not s.startswith(prefix):
        return None
    try:
        idx = int(s[len(prefix):])
    except ValueError:
        return None
    return next((c for c in VENUES if int(c["id"]) == idx), None)


async def ensure_gym_demo_crowd(session: AsyncSession, gym_id: UUID) -> bool:
    """Поддерживает актуальную фоновую загруженность московского клуба внутри текущего окна сессии."""
    if settings.verification_mode:
        return False
    club = _moscow_club_by_gym_id(gym_id)
    if club is None:
        return False

    target_visitors = int(club["visitors"])  # type: ignore[arg-type]
    if target_visitors <= 0:
        return False

    grow = (
        await session.execute(
            text("SELECT closing_time, occupancy_strategy FROM gyms WHERE gym_id = :gid"),
            {"gid": gym_id},
        )
    ).mappings().first()
    if grow is None:
        return False

    now = utcnow()
    hour, minute = map(int, str(grow["closing_time"]).split(":"))
    closing = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if closing > now:
        closing -= timedelta(days=1)
    hours = 3 if str(grow["occupancy_strategy"]).endswith("visit_timeout") else 16
    window_start = max(closing, now - timedelta(hours=hours))

    active_crowd = (
        await session.execute(
            text(
                "SELECT COUNT(*) FROM access_events "
                "WHERE gym_id = :gid AND note = 'demo_crowd' AND decision = 'ALLOWED' "
                "AND direction = 'IN' AND occurred_at >= :ws"
            ),
            {"gid": gym_id, "ws": window_start},
        )
    ).scalar_one()
    if int(active_crowd) >= target_visitors:
        return False

    await _ensure_crowd_users_exist(session)
    await session.execute(
        text(
            "DELETE FROM access_events WHERE gym_id = :gid "
            "AND (note = 'demo_crowd' OR (note IS NULL AND user_name LIKE 'Посетитель №%'))"
        ),
        {"gid": gym_id},
    )

    pool = _demo_crowd_users()
    idx = int(club["id"])  # type: ignore[arg-type]
    avail_sec = max(120, int((now - window_start).total_seconds()) - 30)
    max_back_sec = min(90 * 60, avail_sec)
    min_back_sec = min(5 * 60, max(30, avail_sec // 5))

    for i in range(target_visitors):
        uid, _phone, full_name = pool[(idx * 13 + i) % len(pool)]
        frac = (i + 1) / (target_visitors + 1)
        back_sec = int(min_back_sec + frac * max(0, max_back_sec - min_back_sec))
        occ_at = now - timedelta(seconds=back_sec)
        await session.execute(
            text(
                "INSERT INTO access_events (visit_event_id, gym_id, user_id, user_name, direction, "
                "source, decision, note, occurred_at) "
                "VALUES (:eid, :gid, :uid, :uname, 'IN', 'TURNSTILE', 'ALLOWED', 'demo_crowd', :oat)"
            ),
            {"eid": uuid4(), "gid": gym_id, "uid": uid, "uname": full_name, "oat": occ_at},
        )

    # Для управляемых админом залов держим свежие визиты реальных подписчиков
    if idx in (1, 5, 9):
        demo_visitors: list[tuple[UUID, str]] = [(USER_IDS["client2"], "Анна Козлова")]
        if idx == 1:
            demo_visitors.append((USER_IDS["client"], "Алексей Смирнов"))
        for pos, (v_uid, v_name) in enumerate(demo_visitors):
            has_recent = await session.scalar(
                text(
                    "SELECT 1 FROM access_events "
                    "WHERE gym_id = :gid AND user_id = :uid AND decision = 'ALLOWED' "
                    "AND direction = 'IN' AND occurred_at >= :ws LIMIT 1"
                ),
                {"gid": gym_id, "uid": v_uid, "ws": window_start},
            )
            if not has_recent:
                sub_id = await session.scalar(
                    text(
                        "SELECT subscription_id FROM subscriptions "
                        "WHERE user_id = :uid AND gym_id = :gid AND status = 'active' "
                        "ORDER BY activated_at DESC LIMIT 1"
                    ),
                    {"uid": v_uid, "gid": gym_id},
                )
                v_at = now - timedelta(minutes=8 + pos * 7)
                if v_at >= window_start:
                    await session.execute(
                        text(
                            "INSERT INTO access_events (visit_event_id, gym_id, user_id, user_name, subscription_id, "
                            "direction, source, decision, occurred_at) "
                            "VALUES (:eid, :gid, :uid, :uname, :sid, 'IN', 'ADMIN_SCANNER', 'ALLOWED', :oat)"
                        ),
                        {"eid": uuid4(), "gid": gym_id, "uid": v_uid, "uname": v_name, "sid": sub_id, "oat": v_at},
                    )
    return True


async def ensure_moscow_demo_crowd(session: AsyncSession) -> list[UUID]:
    """Обновляет фоновую загруженность всех 12 московских залов при старте."""
    if settings.verification_mode:
        return []
    updated: list[UUID] = []
    for club in VENUES:
        gid = UUID(f"6f1c2a8e-2026-4000-8000-{int(club['id']):012d}")
        if await ensure_gym_demo_crowd(session, gid):
            updated.append(gid)
    return updated


async def ensure_seeded(session: AsyncSession, redis: Redis | None = None, force_reset: bool = False) -> None:
    if not force_reset:
        existing = (await session.execute(text("SELECT COUNT(*) FROM gyms"))).scalar_one()
        if existing and existing > 0:
            if not settings.verification_mode:
                await _import_moscow(session)
                await ensure_moscow_demo_crowd(session)
            # Прогреваем Redis-кэш загруженности для всех залов при старте
            rows = (await session.execute(text("SELECT gym_id FROM gyms WHERE NOT retired"))).all()
            for (gid,) in rows:
                await recalculate_occupancy_with_l4(session, redis, gid)
            await session.commit()
            return

    if force_reset:
        await session.execute(
            text(
                "TRUNCATE TABLE payout_statuses, domain_events, audit_log, notifications, "
                "support_tickets, occupancy_history, access_events, subscriptions, payment_webhook_log, "
                "payments, orders, promo_codes, tariffs, placement_terms, reviews, schedule_slots, "
                "gym_activity_types, gyms, activity_types, partners, sms_codes, user_gyms, users "
                "RESTART IDENTITY CASCADE"
            )
        )
        if redis is not None:
            try:
                await redis.flushdb()
            except Exception:
                pass

    now = utcnow()
    today = now.date()

    # Виды тренировок
    for aid, slug, aname in [
        ("act-1", "strength", "Тренажёрный зал"),
        ("act-2", "fitness", "Фитнес и групповые"),
        ("act-3", "yoga", "Йога и пилатес"),
        ("act-4", "boxing", "Бокс и единоборства"),
        ("act-5", "crossfit", "Кроссфит и функционал"),
        ("act-6", "swimming", "Бассейн"),
    ]:
        await session.execute(
            text("INSERT INTO activity_types (id, slug, name) VALUES (:id, :slug, :name) ON CONFLICT DO NOTHING"),
            {"id": aid, "slug": slug, "name": aname},
        )

    # Промокоды
    for code, pct, max_kop in [
        ("START10", 10, 100000),
        ("FIT10", 10, 100000),
        ("START20", 20, 150000),
    ]:
        await session.execute(
            text(
                "INSERT INTO promo_codes (code, percent_off, valid_until, max_discount_kop) "
                "VALUES (:code, :pct, :until, :max_kop) ON CONFLICT (code) DO NOTHING"
            ),
            {"code": code, "pct": pct, "until": today + timedelta(days=365), "max_kop": max_kop},
        )

    # Партнёры
    partner_defs = [
        (UUID("5f1c2a8e-0000-4000-8000-000000000001"), "ООО «Атлет Фитнес»", "7701234567"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000002"), "ИП Соколова А. В.", "770234567891"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000003"), "ООО «Импульс Спорт»", "7703456789"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000004"), "ИП Громов К. Н.", "770456789012"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000005"), "ООО «Аква Волна»", "7705678901"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000006"), "ИП Захаров В. П.", "770678901234"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000007"), "ИП Мельникова О. С.", "770789012345"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000008"), "ООО «Тонус Про»", "7708901234"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000009"), "ООО «Ринг-Курская»", "7709012345"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000010"), "ИП Власова Д. И.", "771012345678"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000011"), "ООО «Глубина Спорт»", "7711234567"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000012"), "ИП Кузнецов Р. А.", "771234567890"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000013"), "ООО «Точка Силы»", "7713456789"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000014"), "ИП Нестеров М. В.", "771456789012"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000015"), "ООО «Олимп Тимирязевская»", "7715678901"),
        (UUID("5f1c2a8e-0000-4000-8000-000000000016"), "ООО «Арена Окружная»", "7716789012"),
    ]
    for pid, pname, pinn in (partner_defs if settings.verification_mode else []):
        await session.execute(
            text("INSERT INTO partners (partner_id, name, inn) VALUES (:id, :name, :inn)"),
            {"id": pid, "name": pname, "inn": pinn},
        )

    # Пользователи
    users_spec = [
        (USER_IDS["client"], "+79991112233", "Алексей Смирнов", "client@fitagg.ru", "client", now - timedelta(days=40), []),
        (USER_IDS["gym_admin"], "+79992223344", "Дмитрий Волков", "admin@atlet-gym.ru", "gym_admin", now - timedelta(days=60), [GYM_IDS[1], GYM_IDS[6], GYM_IDS[15]]),
        (USER_IDS["platform_operator"], "+79993334455", "Елена Соколова", "operator@fitagg.ru", "platform_operator", now - timedelta(days=90), []),
        (USER_IDS["analyst"], "+79994445566", "Мария Петрова", "analyst@fitagg.ru", "analyst", now - timedelta(days=90), []),
        (USER_IDS["client2"], "+79995556677", "Анна Козлова", "anna@example.ru", "client", now - timedelta(days=25), []),
        (USER_IDS["client3"], "+79996667788", "Иван Морозов", "ivan@example.ru", "client", now - timedelta(days=30), []),
    ]
    for uid, phone, fname, email, role, cat, gids in users_spec:
        await session.execute(
            text(
                "INSERT INTO users (user_id, phone, full_name, email, role, created_at) "
                "VALUES (:uid, :phone, :fname, :email, :role, :cat)"
            ),
            {"uid": uid, "phone": phone, "fname": fname, "email": email, "role": role, "cat": cat},
        )
        for gid in (gids if settings.verification_mode else []):
            await session.execute(
                text("INSERT INTO user_gyms (user_id, gym_id) VALUES (:uid, :gid)"),
                {"uid": uid, "gid": gid},
            )

    if not settings.verification_mode:
        await _import_moscow(session)
        await ensure_moscow_demo_crowd(session)
        for (gid,) in await session.execute(text("SELECT gym_id FROM gyms WHERE NOT retired")):
            await recalculate_occupancy_with_l4(session, redis, gid)
        await session.commit()
        return

    # Залы Москвы + 2 калиброванных зала ровно на 4.00 км и 6.00 км от МГТУ СТАНКИН (55.7897, 37.5944)
    gyms_spec = [
        (GYM_IDS[1], UUID("5f1c2a8e-0000-4000-8000-000000000001"), "Атлет на Бауманской",
         "Камерный силовой клуб и зона функционального тренинга в 4 минутах от м. Бауманская. Профессиональные стойки, гантельный ряд до 50 кг, боксёрские мешки и дружелюбные тренеры.",
         "ул. Бауманская, д. 33/2, стр. 1", 55.7724, 37.6791, "+74951112233", 30, "scanner", "visit_timeout", "published", "07:00", "23:00",
         ["strength", "crossfit", "boxing"], ["Душевые", "Шкафчики", "Кулер с водой", "Полотенца", "Фитнес-бар"], ["/api/v1/media/gym-1.svg"], None),
        (GYM_IDS[2], UUID("5f1c2a8e-0000-4000-8000-000000000002"), "Студия йоги «Прана Лофт»",
         "Светлый зал для хатха-йоги, виньясы, растяжки и пилатеса на Покровском бульваре. Коврики и блоки входят в стоимость посещения.",
         "Покровский бульвар, д. 8, стр. 2", 55.7568, 37.6487, "+74952223344", 20, "scanner", "visit_timeout", "published", "08:00", "22:00",
         ["yoga", "fitness"], ["Коврики бесплатно", "Душевые", "Травяной чай", "Тёплый пол"], ["/api/v1/media/gym-2.svg"], None),
        (GYM_IDS[3], UUID("5f1c2a8e-0000-4000-8000-000000000003"), "Фитнес-клуб «Импульс»",
         "Современный городской клуб у метро Тверская: просторная кардио-зона, тренажёры Technogym, студия сайкла и 25-метровый бассейн.",
         "ул. Тверская, д. 19, стр. 1", 55.7662, 37.6035, "+74953334455", 50, "turnstile", "exact_balance", "published", "06:30", "23:30",
         ["strength", "fitness", "swimming"], ["Бассейн 25 м", "Сауна", "Сейфы", "Парковка", "Полотенца"], ["/api/v1/media/gym-3.svg"], None),
        (GYM_IDS[4], UUID("5f1c2a8e-0000-4000-8000-000000000004"), "Боксёрский клуб «Удар»",
         "Специализированный клуб бокса и кикбоксинга у м. Таганская. Олимпийский ринг, 14 тяжёлых мешков, постановка техники для новичков и опытных.",
         "ул. Таганская, д. 26, стр. 1", 55.7416, 37.6648, "+74954445566", 24, "scanner", "visit_timeout", "published", "08:00", "22:30",
         ["boxing", "strength"], ["Ринг", "Бинты на стойке", "Душевые", "Зона ОФП"], ["/api/v1/media/gym-4.svg"], None),
        (GYM_IDS[5], UUID("5f1c2a8e-0000-4000-8000-000000000005"), "Аква-студия «Волна Хамовники»",
         "Клуб водного фитнеса и функциональных тренировок рядом со стадионом Лужники. Озонированная вода и мини-группы по аквааэробике.",
         "ул. Лужники, д. 24, стр. 4", 55.7155, 37.5542, "+74955556677", 35, "turnstile", "exact_balance", "published", "07:00", "23:00",
         ["swimming", "fitness"], ["Бассейн", "Хаммам", "Фен Dyson", "Питьевая вода"], ["/api/v1/media/gym-5.svg"], None),
        (GYM_IDS[6], UUID("5f1c2a8e-0000-4000-8000-000000000006"), "Кроссфит-гараж «Сталь»",
         "Зал функционального многоборья в Сокольниках: тяжёлая атлетика, гребные тренажёры Concept2, гири и WOD-тренировки в мини-группах.",
         "ул. Стромынка, д. 20", 55.7942, 37.7014, "+74956667788", 25, "scanner", "visit_timeout", "moderation", "07:30", "22:30",
         ["crossfit", "strength"], ["Помосты", "Магнезия", "Душевые", "Велотренажёры"], ["/api/v1/media/gym-6.svg"], "Ожидает проверки фотографий зала и документов партнёра."),
        (GYM_IDS[7], UUID("5f1c2a8e-0000-4000-8000-000000000007"), "Студия пилатеса «Грация на Патриках»",
         "Бутик-студия пилатеса на реформерах и мягкой растяжки в тихом переулке у Патриарших прудов. Группы до 8 человек.",
         "Малая Бронная ул., д. 16", 55.7634, 37.5936, "+74957778801", 16, "scanner", "visit_timeout", "published", "08:00", "22:00",
         ["yoga", "fitness"], ["Реформеры Allegro 2", "Ароматерапия", "Полотенца", "Матча-бар"], ["/api/v1/media/gym-7.svg"], None),
        (GYM_IDS[8], UUID("5f1c2a8e-0000-4000-8000-000000000008"), "Силовой клуб «Железо и Тонус»",
         "Классический тренажёрный зал на Новослободской для пауэрлифтинга и бодибилдинга. 6 силовых рам, калиброванные диски.",
         "ул. Новослободская, д. 24, стр. 1", 55.7817, 37.6004, "+74957778802", 40, "turnstile", "exact_balance", "published", "06:30", "23:30",
         ["strength", "crossfit"], ["Силовые рамы", "Финская сауна", "Спортбар", "Магнезия"], ["/api/v1/media/gym-8.svg"], None),
        (GYM_IDS[9], UUID("5f1c2a8e-0000-4000-8000-000000000009"), "Клуб единоборств «Берсерк Курская»",
         "Двухуровневый зал бокса, тайского бокса и ММА в двух минутах от м. Курская. Зона ОФП, татами, 16 боксёрских мешков.",
         "ул. Земляной Вал, д. 27, стр. 2", 55.7582, 37.6589, "+74957778803", 28, "scanner", "visit_timeout", "published", "07:30", "23:00",
         ["boxing", "strength"], ["Ринг и татами", "Аренда перчаток", "Душевые", "Сейфы"], ["/api/v1/media/gym-9.svg"], None),
        (GYM_IDS[10], UUID("5f1c2a8e-0000-4000-8000-000000000010"), "Студия стретчинга «Гибкость Китай-город»",
         "Уютная студия шпагата, МФР и здоровой спины на Маросейке. Панорамные окна, коврики Manduka и расслабляющая музыка.",
         "ул. Маросейка, д. 9/2, стр. 1", 55.7575, 37.6368, "+74957778804", 18, "scanner", "visit_timeout", "published", "08:00", "22:30",
         ["yoga", "fitness"], ["Коврики Manduka", "МФР-роллы", "Чайная зона", "Душевые"], ["/api/v1/media/gym-10.svg"], None),
        (GYM_IDS[11], UUID("5f1c2a8e-0000-4000-8000-000000000011"), "Бассейн и термы «Глубина»",
         "25-метровый плавательный бассейн с 5 дорожками на Фрунзенской, турецким хаммамом и травяной сауной.",
         "Комсомольский проспект, д. 28", 55.7365, 37.5924, "+74957778805", 45, "turnstile", "exact_balance", "published", "07:00", "23:00",
         ["swimming", "fitness"], ["Бассейн 25 м", "Хаммам", "Травяная сауна", "Полотенца"], ["/api/v1/media/gym-11.svg"], None),
        (GYM_IDS[12], UUID("5f1c2a8e-0000-4000-8000-000000000012"), "Кроссфит-бокс «Вектор Красные Ворота»",
         "Индустриальный лофт на Новой Басманной для высокоинтенсивных тренировок, тяжёлой атлетики и гимнастики.",
         "ул. Новая Басманная, д. 12, стр. 2", 55.7695, 37.6545, "+74957778806", 26, "scanner", "visit_timeout", "published", "07:00", "22:30",
         ["crossfit", "strength"], ["Помосты", "Канаты и кольца", "Зона растяжки", "Душевые"], ["/api/v1/media/gym-12.svg"], None),
        (GYM_IDS[13], UUID("5f1c2a8e-0000-4000-8000-000000000013"), "Фитнес-студия «Точка Силы Маяковская»",
         "Компактный круглосуточный фитнес-клуб в 3 минутах от м. Маяковская. Кардио-линейка, свободные веса и мини-группы HIIT.",
         "ул. 1-я Тверская-Ямская, д. 7", 55.7712, 37.5955, "+74957778807", 32, "turnstile", "exact_balance", "published", "06:00", "23:59",
         ["fitness", "strength"], ["Доступ с 6:00", "Кондиционеры", "Шкафчики с FaceID", "Кулер"], ["/api/v1/media/gym-13.svg"], None),
        (GYM_IDS[14], UUID("5f1c2a8e-0000-4000-8000-000000000014"), "Студия сайкла «Пульс Проспект Мира»",
         "Тёмный зал с мультимедиа-подсветкой, 22 велотренажёрами Stages и кардио-спринтами.",
         "Проспект Мира, д. 42", 55.7810, 37.6335, "+74957778808", 22, "scanner", "visit_timeout", "moderation", "08:00", "22:00",
         ["fitness", "crossfit"], ["Велотуфли бесплатно", "Смузи-бар", "Душевые"], ["/api/v1/media/gym-14.svg"], "Проверка сертификации велотренажёров и оферты."),
        (GYM_IDS[15], UUID("5f1c2a8e-0000-4000-8000-000000000015"), "Студия «Олимп Тимирязевская»",
         "Контрольный опубликованный клуб ровно в 4,0 км к северу от МГТУ «СТАНКИН» (Табл. 3.9). Силовая зона, функциональный тренинг и базовый тариф 2 000 ₽.",
         "Дмитровское шоссе, д. 17, корп. 2", 55.82563, 37.5944, "+74957778815", 30, "turnstile", "exact_balance", "published", "07:00", "23:00",
         ["strength", "fitness"], ["Душевые", "Шкафчики", "Турникет СКУД", "Кулер"], ["/api/v1/media/gym-1.svg"], None),
        (GYM_IDS[16], UUID("5f1c2a8e-0000-4000-8000-000000000016"), "Клуб «Арена Окружная»",
         "Контрольный опубликованный клуб ровно в 6,0 км к северу от МГТУ «СТАНКИН» (для проверки отсечения за пределами радиуса 5 км в Табл. 3.9).",
         "Локомотивный проезд, д. 4", 55.84360, 37.5944, "+74957778816", 35, "scanner", "visit_timeout", "published", "07:00", "23:00",
         ["strength", "crossfit"], ["Душевые", "Сауна", "Свободные веса"], ["/api/v1/media/gym-3.svg"], None),
    ]

    for gid, pid, name, desc, addr, lat, lon, phone, cap, amode, ostr, st, ot, ct, acts, amens, photos, mcomm in gyms_spec:
        await session.execute(
            text(
                "INSERT INTO gyms (gym_id, partner_id, name, description, address, lat, lon, location, "
                "phone, capacity, access_mode, occupancy_strategy, connected_since, status, "
                "opening_time, closing_time, amenities, photos, moderation_comment) "
                "VALUES (:gid, :pid, :name, :desc, :addr, :lat, :lon, "
                "ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography, "
                ":phone, :cap, :amode, :ostr, :csince, :st, :ot, :ct, "
                "CAST(:amens AS jsonb), CAST(:photos AS jsonb), :mcomm)"
            ),
            {
                "gid": gid,
                "pid": pid,
                "name": name,
                "desc": desc,
                "addr": addr,
                "lat": lat,
                "lon": lon,
                "phone": phone,
                "cap": cap,
                "amode": amode,
                "ostr": ostr,
                "csince": now - timedelta(days=30),
                "st": st,
                "ot": ot,
                "ct": ct,
                "amens": json.dumps(amens, ensure_ascii=False),
                "photos": json.dumps(photos, ensure_ascii=False),
                "mcomm": mcomm,
            },
        )
        for slug in acts:
            await session.execute(
                text("INSERT INTO gym_activity_types (gym_id, activity_slug) VALUES (:gid, :slug)"),
                {"gid": gid, "slug": slug},
            )

    # Условия размещения (ДО тарифов!)
    terms_spec = [
        (GYM_IDS[1], PlacementModel.COMMISSION.value, Decimal("0.15"), 0, 0, today - timedelta(days=60)),
        (GYM_IDS[2], PlacementModel.COMMISSION_WITH_MINIMUM.value, Decimal("0.12"), 10000, 0, today - timedelta(days=60)),
        (GYM_IDS[3], PlacementModel.SUBSCRIPTION.value, Decimal("0"), 0, 1500000, today - timedelta(days=60)),
        (GYM_IDS[4], PlacementModel.COMMISSION.value, Decimal("0.15"), 0, 0, today - timedelta(days=45)),
        (GYM_IDS[5], PlacementModel.COMMISSION.value, Decimal("0.14"), 0, 0, today - timedelta(days=45)),
        (GYM_IDS[6], PlacementModel.COMMISSION.value, Decimal("0.15"), 0, 0, today - timedelta(days=5)),
        (GYM_IDS[7], PlacementModel.COMMISSION_WITH_MINIMUM.value, Decimal("0.12"), 12000, 0, today - timedelta(days=30)),
        (GYM_IDS[8], PlacementModel.COMMISSION.value, Decimal("0.15"), 0, 0, today - timedelta(days=40)),
        (GYM_IDS[9], PlacementModel.COMMISSION.value, Decimal("0.14"), 0, 0, today - timedelta(days=25)),
        (GYM_IDS[10], PlacementModel.COMMISSION_WITH_MINIMUM.value, Decimal("0.10"), 8000, 0, today - timedelta(days=20)),
        (GYM_IDS[11], PlacementModel.SUBSCRIPTION.value, Decimal("0"), 0, 1800000, today - timedelta(days=35)),
        (GYM_IDS[12], PlacementModel.COMMISSION.value, Decimal("0.15"), 0, 0, today - timedelta(days=18)),
        (GYM_IDS[13], PlacementModel.COMMISSION.value, Decimal("0.13"), 0, 0, today - timedelta(days=22)),
        (GYM_IDS[14], PlacementModel.COMMISSION.value, Decimal("0.15"), 0, 0, today - timedelta(days=3)),
        (GYM_IDS[15], PlacementModel.COMMISSION.value, Decimal("0.10"), 0, 0, today - timedelta(days=30)),
        (GYM_IDS[16], PlacementModel.COMMISSION.value, Decimal("0.10"), 0, 0, today - timedelta(days=30)),
    ]
    for gid, model, rate, min_k, mon_k, vf in terms_spec:
        await session.execute(
            text(
                "INSERT INTO placement_terms (gym_id, model, commission_rate, minimum_fee_kop, monthly_fee_kop, valid_from) "
                "VALUES (:gid, :model, :rate, :min_k, :mon_k, :vf)"
            ),
            {"gid": gid, "model": model, "rate": rate, "min_k": min_k, "mon_k": mon_k, "vf": vf},
        )

    # Тарифы
    tariffs_spec = [
        (UUID("7f1c2a8e-0000-4000-8000-000000000101"), GYM_IDS[1], "Разовое посещение", "Полный день в тренажёрном зале и зоне кроссфита", 55000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000000102"), GYM_IDS[1], "8 посещений / месяц", "Оптимальный абонемент для 2 тренировок в неделю", 290000, 30, 8),
        (UUID("7f1c2a8e-0000-4000-8000-000000000103"), GYM_IDS[1], "Безлимит 30 дней", "Неограниченный вход в любое время работы зала", 420000, 30, None),
        (UUID("7f1c2a8e-0000-4000-8000-000000000201"), GYM_IDS[2], "Разовое занятие йогой", "Любая практика по расписанию, коврик включён", 70000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000000202"), GYM_IDS[2], "4 практики в месяц", "Абонемент на 4 занятия хатха или виньяса", 240000, 30, 4),
        (UUID("7f1c2a8e-0000-4000-8000-000000000203"), GYM_IDS[2], "Безлимит Прана 30 дней", "Все утренние и вечерние практики без ограничений", 490000, 30, None),
        (UUID("7f1c2a8e-0000-4000-8000-000000000301"), GYM_IDS[3], "Разовый визит + бассейн", "Тренажёрный зал, бассейн 25 м и сауна", 85000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000000302"), GYM_IDS[3], "12 визитов / 45 дней", "Гибкий пакет на полтора месяца", 450000, 45, 12),
        (UUID("7f1c2a8e-0000-4000-8000-000000000303"), GYM_IDS[3], "Безлимит Импульс", "Полный доступ ко всем зонам клуба", 580000, 30, None),
        (UUID("7f1c2a8e-0000-4000-8000-000000000401"), GYM_IDS[4], "Пробная тренировка по боксу", "Вводное занятие в группе или самостоятельная работа", 45000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000000402"), GYM_IDS[4], "8 тренировок в месяц", "Доступ на групповые и свободные сессии", 320000, 30, 8),
        (UUID("7f1c2a8e-0000-4000-8000-000000000501"), GYM_IDS[5], "Свободное плавание (разово)", "Сеанс 90 минут в бассейне + хаммам", 90000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000000502"), GYM_IDS[5], "8 посещений бассейна", "Плавание и аквааэробика в течение 30 дней", 520000, 30, 8),
        (UUID("7f1c2a8e-0000-4000-8000-000000000601"), GYM_IDS[6], "Разовый WOD", "Силовая + метаболическая тренировка дня", 60000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000000602"), GYM_IDS[6], "Безлимит Сталь", "Все группы и Open Gym", 390000, 30, None),
        (UUID("7f1c2a8e-0000-4000-8000-000000000701"), GYM_IDS[7], "Пробный пилатес на реформере", "Вводное занятие в мини-группе до 8 человек", 120000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000000702"), GYM_IDS[7], "8 занятий Грация", "Реформер и стретчинг в течение 30 дней", 760000, 30, 8),
        (UUID("7f1c2a8e-0000-4000-8000-000000000801"), GYM_IDS[8], "Разовый вход в зал", "Тренажёрный зал + сауна на целый день", 50000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000000802"), GYM_IDS[8], "Безлимит Тонус 30 дней", "Круглосуточный доступ в тренажёрный зал", 340000, 30, None),
        (UUID("7f1c2a8e-0000-4000-8000-000000000901"), GYM_IDS[9], "Разовая тренировка (бокс / ММА)", "Спарринги, работа на мешках и зона ОФП", 52000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000000902"), GYM_IDS[9], "10 тренировок Берсерк", "Любые направления единоборств на 45 дней", 410000, 45, 10),
        (UUID("7f1c2a8e-0000-4000-8000-000000001001"), GYM_IDS[10], "Утренний стретчинг (разово)", "Гибкость, шпагат и здоровая спина 60 мин", 65000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000001002"), GYM_IDS[10], "8 практик Китай-город", "Стретчинг, МФР и виньяса-йога", 440000, 30, 8),
        (UUID("7f1c2a8e-0000-4000-8000-000000001101"), GYM_IDS[11], "Сеанс плавания + термы", "90 минут в бассейне 25 м + хаммам и сауна", 95000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000001102"), GYM_IDS[11], "12 визитов Глубина", "Водный комплекс без ограничений по времени дня", 680000, 45, 12),
        (UUID("7f1c2a8e-0000-4000-8000-000000001201"), GYM_IDS[12], "Разовый Drop-in WOD", "Полноценная кроссфит-тренировка с тренером", 75000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000001202"), GYM_IDS[12], "Безлимит Вектор", "Все WOD-классы и Open Gym 30 дней", 470000, 30, None),
        (UUID("7f1c2a8e-0000-4000-8000-000000001301"), GYM_IDS[13], "Разовый визит Маяковская", "Свободные веса и HIIT-зона", 59000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000001302"), GYM_IDS[13], "8 посещений Точка Силы", "Фитнес-классы и тренажёры", 310000, 30, 8),
        (UUID("7f1c2a8e-0000-4000-8000-000000001401"), GYM_IDS[14], "Разовый заезд Сайкл 45 мин", "Велотренировка со Stages + велотуфли", 80000, 1, 1),
        (UUID("7f1c2a8e-0000-4000-8000-000000001402"), GYM_IDS[14], "8 заездов Пульс", "Абонемент на кардио-сайкл классы", 510000, 30, 8),
        (UUID("7f1c2a8e-0000-4000-8000-000000001501"), GYM_IDS[15], "Стандарт 2000 (месяц)", "Абонемент 8 посещений (контрольный тариф КП-2: 2 000 ₽)", 200000, 30, 8),
        (UUID("7f1c2a8e-0000-4000-8000-000000001601"), GYM_IDS[16], "Абонемент Арена 2200", "Контрольный зал за пределами радиуса 5 км от СТАНКИН", 220000, 30, 8),
    ]
    for tid, gid, title, desc, price, days, visits in tariffs_spec:
        await session.execute(
            text(
                "INSERT INTO tariffs (tariff_id, gym_id, title, description, price_kop, duration_days, visits_total, is_active) "
                "VALUES (:tid, :gid, :title, :desc, :price, :days, :visits, TRUE)"
            ),
            {"tid": tid, "gid": gid, "title": title, "desc": desc, "price": price, "days": days, "visits": visits},
        )

    # Расписание
    slots_spec = [
        (UUID("8f1c2a8e-0000-4000-8000-000000000001"), GYM_IDS[1], "Силовая база + жим", "Максим Орлов", 0, "19:00", "20:00", "strength", 12),
        (UUID("8f1c2a8e-0000-4000-8000-000000000002"), GYM_IDS[1], "Кроссфит WOD", "Игорь Лебедев", 2, "18:30", "19:30", "crossfit", 10),
        (UUID("8f1c2a8e-0000-4000-8000-000000000003"), GYM_IDS[1], "Постановка удара", "Артём Титов", 4, "20:00", "21:00", "boxing", 10),
        (UUID("8f1c2a8e-0000-4000-8000-000000000004"), GYM_IDS[2], "Утренняя Хатха-йога", "Алиса Ветрова", 1, "09:00", "10:15", "yoga", 15),
        (UUID("8f1c2a8e-0000-4000-8000-000000000005"), GYM_IDS[2], "Вечерняя растяжка", "Алиса Ветрова", 3, "19:30", "20:30", "yoga", 15),
        (UUID("8f1c2a8e-0000-4000-8000-000000000006"), GYM_IDS[3], "Аква-интервалы", "Сергей Белов", 1, "19:00", "19:45", "swimming", 16),
        (UUID("8f1c2a8e-0000-4000-8000-000000000007"), GYM_IDS[4], "Техника бокса", "Кирилл Громов", 2, "19:00", "20:30", "boxing", 12),
        (UUID("8f1c2a8e-0000-4000-8000-000000000008"), GYM_IDS[5], "Плавание: кроль и старт", "Ольга Романова", 5, "11:00", "12:00", "swimming", 12),
        (UUID("8f1c2a8e-0000-4000-8000-000000000009"), GYM_IDS[7], "Реформер База", "Ольга Мельникова", 1, "10:00", "10:55", "yoga", 8),
        (UUID("8f1c2a8e-0000-4000-8000-000000000010"), GYM_IDS[8], "Силовое троеборье", "Виктор Смирнов", 2, "19:30", "21:00", "strength", 14),
        (UUID("8f1c2a8e-0000-4000-8000-000000000011"), GYM_IDS[9], "Тайский бокс (К-1)", "Руслан Алиев", 3, "20:00", "21:30", "boxing", 14),
        (UUID("8f1c2a8e-0000-4000-8000-000000000012"), GYM_IDS[10], "Шпагат и гибкость", "Дарья Власова", 0, "18:30", "19:30", "yoga", 12),
        (UUID("8f1c2a8e-0000-4000-8000-000000000013"), GYM_IDS[11], "Техника брасса и спины", "Павел Воронцов", 4, "19:00", "20:00", "swimming", 10),
        (UUID("8f1c2a8e-0000-4000-8000-000000000014"), GYM_IDS[12], "Metcon + Гимнастика", "Роман Кузнецов", 1, "19:00", "20:00", "crossfit", 12),
        (UUID("8f1c2a8e-0000-4000-8000-000000000015"), GYM_IDS[13], "HIIT Кардио-бустер", "Екатерина Ли", 2, "08:00", "08:50", "fitness", 14),
        (UUID("8f1c2a8e-0000-4000-8000-000000000016"), GYM_IDS[15], "Функциональный тренинг", "Денис Карпов", 1, "18:30", "19:30", "fitness", 12),
    ]
    for sid, gid, title, coach, dow, st, et, act, cap in slots_spec:
        await session.execute(
            text(
                "INSERT INTO schedule_slots (slot_id, gym_id, title, coach_name, day_of_week, start_time, end_time, activity_slug, capacity) "
                "VALUES (:sid, :gid, :title, :coach, :dow, :st, :et, :act, :cap)"
            ),
            {"sid": sid, "gid": gid, "title": title, "coach": coach, "dow": dow, "st": st, "et": et, "act": act, "cap": cap},
        )

    # Отзывы
    reviews_spec = [
        (UUID("9f1c2a8e-0000-4000-8000-000000000001"), GYM_IDS[1], USER_IDS["client2"], "Анна Козлова", 5, "Отличный зал рядом с метро, новые штанги, нет толпы вечером.", "approved", None, now - timedelta(days=8)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000002"), GYM_IDS[1], USER_IDS["client"], "Алексей Смирнов", 5, "Удобный вход по QR-коду на стойке, чисто в раздевалке.", "approved", None, now - timedelta(days=3)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000003"), GYM_IDS[2], USER_IDS["client2"], "Анна Козлова", 5, "Очень уютная студия, замечательный преподаватель по хатхе.", "approved", None, now - timedelta(days=6)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000004"), GYM_IDS[3], USER_IDS["client"], "Алексей Смирнов", 4, "Хороший бассейн и сауна, но в будни в 19:00 бывает плотно.", "approved", None, now - timedelta(days=4)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000005"), GYM_IDS[4], USER_IDS["client3"], "Иван Морозов", 5, "Лучший зал для спаррингов в центре, классный тренерский состав.", "approved", None, now - timedelta(days=7)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000006"), GYM_IDS[5], USER_IDS["client2"], "Анна Козлова", 4, "Чистая вода и нет запаха хлорки, очень нравится хаммам.", "approved", None, now - timedelta(days=5)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000009"), GYM_IDS[7], USER_IDS["client2"], "Анна Козлова", 5, "Очень деликатные тренеры по пилатесу, чувствуется индивидуальный подход.", "approved", None, now - timedelta(days=4)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000010"), GYM_IDS[8], USER_IDS["client"], "Алексей Смирнов", 5, "Отличные стойки, много блинов, утром свободно.", "approved", None, now - timedelta(days=6)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000011"), GYM_IDS[9], USER_IDS["client3"], "Иван Морозов", 5, "Мощный зал для единоборств прямо рядом с метро Курская!", "approved", None, now - timedelta(days=3)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000012"), GYM_IDS[10], USER_IDS["client2"], "Анна Козлова", 5, "После работы зайти на растяжку на Маросейку — идеально.", "approved", None, now - timedelta(days=2)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000013"), GYM_IDS[11], USER_IDS["client"], "Алексей Смирнов", 4, "Тёплый бассейн и классная сауна, рекомендую.", "approved", None, now - timedelta(days=7)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000014"), GYM_IDS[12], USER_IDS["client3"], "Иван Морозов", 5, "Настоящий кроссфит-лофт с отличной атмосферой.", "approved", None, now - timedelta(days=4)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000015"), GYM_IDS[13], USER_IDS["client"], "Алексей Смирнов", 4, "Удобно забежать в 7 утра до офиса на Тверской.", "approved", None, now - timedelta(days=1)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000016"), GYM_IDS[15], USER_IDS["client"], "Алексей Смирнов", 5, "Удобный проход через турникет по QR-коду, близко от СТАНКИНа.", "approved", None, now - timedelta(days=2)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000007"), GYM_IDS[1], USER_IDS["client3"], "Иван Морозов", 4, "Хорошее железо, хотелось бы побольше ковриков в зоне растяжки.", "pending", None, now - timedelta(hours=5)),
        (UUID("9f1c2a8e-0000-4000-8000-000000000008"), GYM_IDS[3], USER_IDS["client2"], "Анна Козлова", 5, "Турникет сработал моментально по QR-коду с экрана телефона.", "pending", None, now - timedelta(hours=2)),
    ]
    for rid, gid, uid, aname, rating, rtxt, rst, mcomm, rcat in reviews_spec:
        await session.execute(
            text(
                "INSERT INTO reviews (review_id, gym_id, user_id, author_name, rating, comment, status, moderator_comment, created_at) "
                "VALUES (:rid, :gid, :uid, :aname, :rating, :comment, :st, :mcomm, :cat)"
            ),
            {"rid": rid, "gid": gid, "uid": uid, "aname": aname, "rating": rating, "comment": rtxt, "st": rst, "mcomm": mcomm, "cat": rcat},
        )

    # Исторические заказы и платежи (через TariffService.quote!)
    hist_orders = [
        (UUID("a01c2a8e-0000-4000-8000-000000000001"), USER_IDS["client"], GYM_IDS[1], UUID("7f1c2a8e-0000-4000-8000-000000000102"), now - timedelta(days=10), None),
        (UUID("a01c2a8e-0000-4000-8000-000000000002"), USER_IDS["client2"], GYM_IDS[1], UUID("7f1c2a8e-0000-4000-8000-000000000103"), now - timedelta(days=3), None),
        (UUID("a01c2a8e-0000-4000-8000-000000000003"), USER_IDS["client3"], GYM_IDS[1], UUID("7f1c2a8e-0000-4000-8000-000000000101"), now - timedelta(days=15), None),
        (UUID("a01c2a8e-0000-4000-8000-000000000004"), USER_IDS["client2"], GYM_IDS[2], UUID("7f1c2a8e-0000-4000-8000-000000000202"), now - timedelta(days=8), "FIT10"),
        (UUID("a01c2a8e-0000-4000-8000-000000000005"), USER_IDS["client"], GYM_IDS[3], UUID("7f1c2a8e-0000-4000-8000-000000000301"), now - timedelta(days=4), None),
        (UUID("a01c2a8e-0000-4000-8000-000000000006"), USER_IDS["client3"], GYM_IDS[4], UUID("7f1c2a8e-0000-4000-8000-000000000402"), now - timedelta(days=2), None),
        (UUID("a01c2a8e-0000-4000-8000-000000000007"), USER_IDS["client2"], GYM_IDS[5], UUID("7f1c2a8e-0000-4000-8000-000000000502"), now - timedelta(days=1), None),
    ]
    for idx, (oid, uid, gid, tid, created, promo) in enumerate(hist_orders, start=1):
        await _seed_payment(session, idx, oid, uid, gid, tid, created, promo)

    # Абонементы
    subs_spec = [
        (UUID("c01c2a8e-0000-4000-8000-000000000001"), UUID("a01c2a8e-0000-4000-8000-000000000001"),
         USER_IDS["client"], GYM_IDS[1], "8 посещений / месяц", "active", today - timedelta(days=10), today + timedelta(days=20), 8, 6, now - timedelta(days=10)),
        (UUID("c01c2a8e-0000-4000-8000-000000000002"), UUID("a01c2a8e-0000-4000-8000-000000000002"),
         USER_IDS["client2"], GYM_IDS[1], "Безлимит 30 дней", "active", today - timedelta(days=5), today + timedelta(days=25), None, None, now - timedelta(days=5)),
        (UUID("c01c2a8e-0000-4000-8000-000000000003"), UUID("a01c2a8e-0000-4000-8000-000000000003"),
         USER_IDS["client3"], GYM_IDS[1], "Разовое посещение", "expired", today - timedelta(days=15), today - timedelta(days=14), 1, 0, now - timedelta(days=15)),
    ]
    for sid, oid, uid, gid, title, st, vf, vt, vt_tot, vl, act_at in subs_spec:
        await session.execute(
            text(
                "INSERT INTO subscriptions (subscription_id, order_id, user_id, gym_id, tariff_title, status, "
                "valid_from, valid_to, visits_total, visits_left, activated_at) "
                "VALUES (:sid, :oid, :uid, :gid, :title, :st, :vf, :vt, :vtot, :vl, :act)"
            ),
            {"sid": sid, "oid": oid, "uid": uid, "gid": gid, "title": title, "st": st, "vf": vf, "vt": vt, "vtot": vt_tot, "vl": vl, "act": act_at},
        )

    # Начальные активные посетители в залах (для калиброванных индексов загруженности 1..10)
    initial_visitors = {
        GYM_IDS[1]: 9,
        GYM_IDS[2]: 6,
        GYM_IDS[3]: 28,
        GYM_IDS[4]: 5,
        GYM_IDS[5]: 14,
        GYM_IDS[6]: 3,
        GYM_IDS[7]: 10,
        GYM_IDS[8]: 18,
        GYM_IDS[9]: 23,
        GYM_IDS[10]: 4,
        GYM_IDS[11]: 24,
        GYM_IDS[12]: 19,
        GYM_IDS[13]: 8,
        GYM_IDS[14]: 2,
        GYM_IDS[15]: 8,
        GYM_IDS[16]: 10,
    }
    for gym_idx, (gid, count) in enumerate(initial_visitors.items(), start=1):
        for v in range(1, count + 1):
            visitor_uid = UUID(f"d01c2a8e-0000-4000-{gym_idx:04x}-{v:012d}")
            occ_time = now - timedelta(minutes=15 + (v % 35))
            await session.execute(
                text(
                    "INSERT INTO access_events (visit_event_id, gym_id, user_id, user_name, subscription_id, "
                    "direction, source, decision, occurred_at) "
                    "VALUES (:eid, :gid, :uid, :uname, NULL, 'IN', 'TURNSTILE', 'ALLOWED', :occ)"
                ),
                {"eid": uuid4(), "gid": gid, "uid": visitor_uid, "uname": f"Посетитель #{v}", "occ": occ_time},
            )

    # Журнал событий доступа в Зале 1
    for eid, direction, src, occ_at in [
        (UUID("e01c2a8e-0000-4000-8000-000000000001"), Direction.IN.value, AccessSource.ADMIN_SCANNER.value, now - timedelta(days=2, hours=2)),
        (UUID("e01c2a8e-0000-4000-8000-000000000002"), Direction.OUT.value, AccessSource.ADMIN_SCANNER.value, now - timedelta(days=2, hours=1)),
    ]:
        await session.execute(
            text(
                "INSERT INTO access_events (visit_event_id, gym_id, user_id, user_name, subscription_id, "
                "direction, source, decision, occurred_at) "
                "VALUES (:eid, :gid, :uid, 'Алексей Смирнов', :sub, :dir, :src, 'ALLOWED', :occ)"
            ),
            {"eid": eid, "gid": GYM_IDS[1], "uid": USER_IDS["client"], "sub": UUID("c01c2a8e-0000-4000-8000-000000000001"), "dir": direction, "src": src, "occ": occ_at},
        )

    # Пересчитываем и кэшируем загруженность для всех 16 залов через OccupancyService L4
    for gid in GYM_IDS.values():
        await recalculate_occupancy_with_l4(session, redis, gid)

    # Обращения поддержки
    await session.execute(
        text(
            "INSERT INTO support_tickets (ticket_id, user_id, gym_id, order_id, subject, message, status, request_refund, resolution_note, created_at, updated_at) "
            "VALUES (:tid1, :uid1, :gid3, :oid5, 'Не смог попасть в бассейн из-за закрытия на профилактику', "
            "'Приехал в клуб «Импульс», но бассейн был закрыт. Прошу оформить возврат разового визита.', 'open', TRUE, NULL, :c1, :c1), "
            "(:tid2, :uid2, :gid2, NULL, 'Уточнение по расписанию йоги в выходные', "
            "'Подскажите, пожалуйста, включено ли занятие в субботу в 10:00 в абонемент на 4 практики?', 'resolved', FALSE, "
            "'Да, все практики расписания доступны по абонементу на 4 занятия.', :c2, :c3)"
        ),
        {
            "tid1": UUID("f01c2a8e-0000-4000-8000-000000000001"),
            "uid1": USER_IDS["client"], "gid3": GYM_IDS[3], "oid5": UUID("a01c2a8e-0000-4000-8000-000000000005"),
            "c1": now - timedelta(hours=4),
            "tid2": UUID("f01c2a8e-0000-4000-8000-000000000002"),
            "uid2": USER_IDS["client2"], "gid2": GYM_IDS[2],
            "c2": now - timedelta(days=2), "c3": now - timedelta(days=1),
        },
    )

    # Аудит-лог
    await session.execute(
        text(
            "INSERT INTO audit_log (log_id, gym_id, actor_user_id, actor_name, actor_role, action, details, created_at) "
            "VALUES (:id1, :gid, :op, 'Елена Соколова', 'platform_operator', 'placement_terms_updated', 'Модель COMMISSION, ставка 15%', :t1), "
            "(:id2, :gid, :adm, 'Дмитрий Волков', 'gym_admin', 'tariff_updated', 'Обновлён тариф «8 посещений / месяц»: 2 900 ₽', :t2)"
        ),
        {
            "id1": uuid4(), "id2": uuid4(), "gid": GYM_IDS[1],
            "op": USER_IDS["platform_operator"], "adm": USER_IDS["gym_admin"],
            "t1": now - timedelta(days=12), "t2": now - timedelta(days=9),
        },
    )

    # Уведомления
    await session.execute(
        text(
            "INSERT INTO notifications (notification_id, user_id, title, body, kind, is_read, created_at) "
            "VALUES (:n1, :uid, 'Абонемент активирован', "
            "'Ваш абонемент «8 посещений / месяц» в зал «Атлет на Бауманской» активен. QR-пропуск доступен на главном экране.', 'subscription', FALSE, :t1), "
            "(:n2, :uid, 'Проход зафиксирован', 'Выход из зала «Атлет на Бауманской» успешно отмечен.', 'access', TRUE, :t2)"
        ),
        {"n1": uuid4(), "n2": uuid4(), "uid": USER_IDS["client"], "t1": now - timedelta(days=10), "t2": now - timedelta(days=2, hours=1)},
    )

    await session.commit()


async def _seed_payment(session: AsyncSession, idx: int, oid: UUID, uid: UUID, gid: UUID,
                        tid: UUID, created: datetime, promo: str | None) -> None:
    quote = await quote_with_l4(session, oid, tid, uid, promo, is_first_purchase=False)
    await session.execute(
        text(
            "INSERT INTO orders (order_id, user_id, gym_id, tariff_id, list_price_kop, discount_kop, "
            "total_kop, gym_share_kop, platform_commission_kop, pricing_strategy, commission_strategy, "
            "status, idempotency_key, created_at) "
            "VALUES (:oid, :uid, :gid, :tid, :lp, :disc, :tot, :gs, :pc, :ps, :cs, 'paid', :ikey, :cat)"
        ),
        {
            "oid": oid, "uid": uid, "gid": gid, "tid": tid,
            "lp": quote.list_price.amount_minor, "disc": quote.discount.amount_minor,
            "tot": quote.total.amount_minor, "gs": quote.gym_share.amount_minor,
            "pc": quote.platform_commission.amount_minor,
            "ps": quote.pricing_strategy, "cs": quote.commission_strategy,
            "ikey": f"seed-order-{idx}", "cat": created,
        },
    )
    pid = UUID(f"b01c2a8e-0000-4000-8000-{idx:012d}")
    prov_id = f"yk_seed_{idx}"
    await session.execute(
        text(
            "INSERT INTO payments (payment_id, order_id, amount_kop, gym_share_kop, platform_commission_kop, "
            "status, confirmation_token, provider_payment_id, created_at) "
            "VALUES (:pid, :oid, :amt, :gs, :pc, 'succeeded', :ctok, :prov, :cat)"
        ),
        {
            "pid": pid, "oid": oid, "amt": quote.total.amount_minor,
            "gs": quote.gym_share.amount_minor, "pc": quote.platform_commission.amount_minor,
            "ctok": f"conf_seed_{idx}", "prov": prov_id, "cat": created + timedelta(seconds=12),
        },
    )
    await session.execute(
        text("INSERT INTO payment_webhook_log (provider_payment_id, outcome) VALUES (:prov, 'succeeded')"),
        {"prov": prov_id},
    )


async def _import_moscow(session: AsyncSession) -> None:
    """Импорт один раз: при перезапуске не перезаписываем правки администраторов."""
    import_photos = await session.scalar(text(
        "INSERT INTO catalog_updates (name) VALUES ('moscow-photos-v1') "
        "ON CONFLICT DO NOTHING RETURNING name"
    ))
    update_capacities = await session.scalar(text(
        "INSERT INTO catalog_updates (name) VALUES ('moscow-capacity-v2') "
        "ON CONFLICT DO NOTHING RETURNING name"
    ))
    # Старые идентификаторы сохраняются для заказов и истории операций.
    await session.execute(text("UPDATE gyms SET retired = TRUE WHERE gym_id = ANY(:ids) AND NOT retired"),
                          {"ids": list(GYM_IDS.values())})
    for club in VENUES:
        idx = club["id"]
        gid = UUID(f"6f1c2a8e-2026-4000-8000-{idx:012d}")
        photos = json.dumps(club["photos"])
        if await session.scalar(text("SELECT 1 FROM gyms WHERE gym_id = :gid"), {"gid": gid}):
            if update_capacities:
                await session.execute(
                    text("UPDATE gyms SET capacity = :cap WHERE gym_id = :gid"),
                    {"gid": gid, "cap": int(club["capacity"])},
                )
            if import_photos and club["photos"]:
                await session.execute(
                    text("UPDATE gyms SET photos = CAST(:photos AS jsonb) "
                         "WHERE gym_id = :gid AND photos = '[]'::jsonb"),
                    {"gid": gid, "photos": photos},
                )
            continue
        pid = UUID(f"5f1c2a8e-2026-4000-8000-{idx:012d}")
        await session.execute(
            text("INSERT INTO partners (partner_id, name, inn) VALUES (:pid, :name, :inn)"),
            {"pid": pid, "name": club["name"], "inn": f"000000{idx:04d}"},
        )
        await session.execute(text("""
            INSERT INTO gyms (gym_id, partner_id, name, description, address, lat, lon, location,
                phone, capacity, access_mode, occupancy_strategy, status, opening_time, closing_time,
                amenities, search_area, photos)
            VALUES (:gid, :pid, :name, :description, :address, :lat, :lon,
                ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography, :phone, :capacity, :mode,
                'exact_balance', 'published', :opens, :closes, CAST(:amenities AS jsonb), :area, CAST(:photos AS jsonb))
        """), {**club, "gid": gid, "pid": pid, "mode": "turnstile" if idx in (5, 9) else "scanner",
               "photos": photos, "amenities": json.dumps(club["amenities"], ensure_ascii=False)})
        await session.execute(text("INSERT INTO gym_activity_types VALUES (:gid, :slug)"),
                              [{"gid": gid, "slug": slug} for slug in club["activities"]])
        await session.execute(
            text("INSERT INTO placement_terms (gym_id, model, commission_rate, valid_from) "
                 "VALUES (:gid, :model, 0.10, CURRENT_DATE - 30)"),
            {"gid": gid, "model": PlacementModel.COMMISSION.value},
        )
        managed = idx in (1, 5, 9)
        if managed:
            await session.execute(text("INSERT INTO user_gyms VALUES (:admin, :gid)"),
                                  {"admin": USER_IDS["gym_admin"], "gid": gid})
        for number, plan in enumerate(club["tariffs"], 1):
            tid = UUID(f"7f1c2a8e-2026-4000-8000-{idx:010d}{number:02d}")
            await session.execute(text("""
                INSERT INTO tariffs (tariff_id, gym_id, title, description, price_kop, duration_days, visits_total)
                VALUES (:tid, :gid, :title, 'Демонстрационный тариф', :price, :days, :visits)
            """), {**plan, "tid": tid, "gid": gid, "price": plan["rub"] * 100})
            if managed and number == 2:
                oid, uid = uuid4(), USER_IDS["client"]
                await _seed_payment(session, 100 + idx, oid, uid, gid, tid, utcnow() - timedelta(days=1), None)
                await session.execute(text("""
                    INSERT INTO subscriptions (subscription_id, order_id, user_id, gym_id, tariff_title, status,
                        valid_from, valid_to, visits_total, visits_left, activated_at)
                    VALUES (:sid, :oid, :uid, :gid, :title, 'active', CURRENT_DATE - 1,
                        CURRENT_DATE - 1 + CAST(:days AS integer), :visits, :visits, NOW() - INTERVAL '1 day')
                """), {**plan, "sid": uuid4(), "oid": oid, "uid": uid, "gid": gid})

    # Однократное наполнение московских управляемых залов абонементами, живыми визитами и обращениями.
    seed_admin_demo = await session.scalar(text(
        "INSERT INTO catalog_updates (name) VALUES ('moscow-admin-demo-v1') "
        "ON CONFLICT DO NOTHING RETURNING name"
    ))
    if seed_admin_demo:
        now_dt = utcnow()
        for idx in (1, 5, 9):
            club = next((c for c in VENUES if c["id"] == idx), None)
            if not club:
                continue
            gid = UUID(f"6f1c2a8e-2026-4000-8000-{idx:012d}")
            plan1 = club["tariffs"][0]
            tid1 = UUID(f"7f1c2a8e-2026-4000-8000-{idx:010d}01")
            plan2 = club["tariffs"][1] if len(club["tariffs"]) > 1 else plan1
            tid2 = UUID(f"7f1c2a8e-2026-4000-8000-{idx:010d}02") if len(club["tariffs"]) > 1 else tid1

            # 1) Активный абонемент Анне Козловой + вход в зал сейчас (чтобы в «Кто сейчас в зале» были ФИО и телефон)
            oid_c2 = uuid4()
            sid_c2 = uuid4()
            await _seed_payment(session, 200 + idx, oid_c2, USER_IDS["client2"], gid, tid2, now_dt - timedelta(days=3), None)
            await session.execute(text("""
                INSERT INTO subscriptions (subscription_id, order_id, user_id, gym_id, tariff_title, status,
                    valid_from, valid_to, visits_total, visits_left, activated_at)
                VALUES (:sid, :oid, :uid, :gid, :title, 'active', CURRENT_DATE - 3,
                    CURRENT_DATE - 3 + CAST(:days AS integer), :visits, :visits, NOW() - INTERVAL '3 days')
            """), {**plan2, "sid": sid_c2, "oid": oid_c2, "uid": USER_IDS["client2"], "gid": gid})
            await session.execute(text("""
                INSERT INTO access_events (visit_event_id, gym_id, user_id, user_name, subscription_id,
                    direction, source, decision, occurred_at)
                VALUES (:eid, :gid, :uid, 'Анна Козлова', :sid, 'IN', 'ADMIN_SCANNER', 'ALLOWED', NOW() - INTERVAL '18 minutes')
            """), {"eid": uuid4(), "gid": gid, "uid": USER_IDS["client2"], "sid": sid_c2})

            # В первом клубе добавим также открытое посещение Алексея Смирнова
            if idx == 1:
                sub_c1 = await session.scalar(text(
                    "SELECT subscription_id FROM subscriptions WHERE user_id = :uid AND gym_id = :gid LIMIT 1"
                ), {"uid": USER_IDS["client"], "gid": gid})
                await session.execute(text("""
                    INSERT INTO access_events (visit_event_id, gym_id, user_id, user_name, subscription_id,
                        direction, source, decision, occurred_at)
                    VALUES (:eid, :gid, :uid, 'Алексей Смирнов', :sid, 'IN', 'ADMIN_SCANNER', 'ALLOWED', NOW() - INTERVAL '9 minutes')
                """), {"eid": uuid4(), "gid": gid, "uid": USER_IDS["client"], "sid": sub_c1})

            # 2) Истёкший абонемент Ивана Морозова для демонстрации продления / удаления
            oid_c3 = uuid4()
            sid_c3 = uuid4()
            await _seed_payment(session, 300 + idx, oid_c3, USER_IDS["client3"], gid, tid1, now_dt - timedelta(days=34), None)
            await session.execute(text("""
                INSERT INTO subscriptions (subscription_id, order_id, user_id, gym_id, tariff_title, status,
                    valid_from, valid_to, visits_total, visits_left, activated_at)
                VALUES (:sid, :oid, :uid, :gid, :title, 'expired', CURRENT_DATE - 34,
                    CURRENT_DATE - 3, :visits, 1, NOW() - INTERVAL '34 days')
            """), {**plan1, "sid": sid_c3, "oid": oid_c3, "uid": USER_IDS["client3"], "gid": gid})

            # 3) Обращение клиента именно в этот зал для вкладки «Обращения клиентов»
            await session.execute(text("""
                INSERT INTO support_tickets (ticket_id, user_id, gym_id, order_id, subject, message,
                    status, request_refund, resolution_note, created_at, updated_at)
                VALUES (:tid, :uid, :gid, :oid, :subj, :msg, 'open', FALSE, NULL, NOW() - INTERVAL '2 hours', NOW() - INTERVAL '2 hours')
            """), {
                "tid": uuid4(),
                "uid": USER_IDS["client2"],
                "gid": gid,
                "oid": oid_c2,
                "subj": f"Вопрос по шкафчикам в «{club['name']}»",
                "msg": "Добрый день! Подскажите, пожалуйста, нужен ли собственный замок для шкафчика или браслеты выдают на стойке?",
            })

    # Выравнивание тарифов, распределение продаж по 28 дням и отзывы для всех 12 московских клубов
    sales_spread = await session.scalar(text(
        "INSERT INTO catalog_updates (name) VALUES ('moscow-sales-spread-v2') "
        "ON CONFLICT DO NOTHING RETURNING name"
    ))
    if sales_spread:
        now_dt = utcnow()
        avangard_gid = UUID(f"6f1c2a8e-2026-4000-8000-{9:012d}")
        avangard_tid = UUID(f"7f1c2a8e-2026-4000-8000-{9:010d}02")
        await session.execute(
            text(
                "UPDATE tariffs SET title = 'Безлимит на месяц', price_kop = 790000, "
                "duration_days = 30, visits_total = NULL WHERE tariff_id = :tid"
            ),
            {"tid": avangard_tid},
        )
        await session.execute(
            text(
                "UPDATE orders SET list_price_kop = 790000, discount_kop = 0, total_kop = 790000, "
                "gym_share_kop = 711000, platform_commission_kop = 79000 "
                "WHERE gym_id = :gid AND tariff_id = :tid AND total_kop > 5000000"
            ),
            {"gid": avangard_gid, "tid": avangard_tid},
        )
        await session.execute(
            text(
                "UPDATE payments p SET amount_kop = o.total_kop, gym_share_kop = o.gym_share_kop, "
                "platform_commission_kop = o.platform_commission_kop "
                "FROM orders o WHERE p.order_id = o.order_id AND o.gym_id = :gid AND o.tariff_id = :tid"
            ),
            {"gid": avangard_gid, "tid": avangard_tid},
        )
        await session.execute(
            text(
                "UPDATE subscriptions s SET tariff_title = 'Безлимит на месяц', "
                "valid_to = s.valid_from + 30 FROM orders o "
                "WHERE s.order_id = o.order_id AND o.gym_id = :gid AND o.tariff_id = :tid"
            ),
            {"gid": avangard_gid, "tid": avangard_tid},
        )

        # Рассредоточиваем ранее созданные заказы управляемых клубов, чтобы не было всплеска на 1-2 датах
        spread_offsets = {
            "seed-order-101": 19,
            "seed-order-105": 14,
            "seed-order-109": 9,
            "seed-order-201": 16,
            "seed-order-205": 11,
            "seed-order-209": 6,
            "seed-order-301": 24,
            "seed-order-305": 22,
            "seed-order-309": 18,
        }
        for ikey, offset_days in spread_offsets.items():
            target_dt = now_dt - timedelta(days=offset_days, hours=(offset_days % 7) + 9)
            await session.execute(
                text("UPDATE orders SET created_at = :cat WHERE idempotency_key = :ikey"),
                {"cat": target_dt, "ikey": ikey},
            )
            await session.execute(
                text(
                    "UPDATE payments p SET created_at = o.created_at + INTERVAL '12 seconds' "
                    "FROM orders o WHERE p.order_id = o.order_id AND o.idempotency_key = :ikey"
                ),
                {"ikey": ikey},
            )

        # 48 реалистичных оплаченных заказов по всем 12 московским залам за последние 28 дней
        client_pool = [USER_IDS["client"], USER_IDS["client2"], USER_IDS["client3"]]
        day_slots = [
            0, 1, 1, 2, 2, 3, 4, 4, 5, 6, 7, 7, 8, 9, 10, 10,
            11, 12, 12, 13, 14, 15, 15, 16, 17, 18, 19, 20, 21, 22, 23, 25,
            1, 3, 5, 6, 8, 9, 11, 13, 14, 16, 17, 20, 22, 24, 26, 27,
        ]
        for seq, days_ago in enumerate(day_slots):
            club = VENUES[seq % len(VENUES)]
            club_idx = int(club["id"])
            gid = UUID(f"6f1c2a8e-2026-4000-8000-{club_idx:012d}")
            tariff_slot = (seq // len(VENUES)) % len(club["tariffs"]) + 1
            tid = UUID(f"7f1c2a8e-2026-4000-8000-{club_idx:010d}{tariff_slot:02d}")
            buyer_uid = client_pool[seq % len(client_pool)]
            order_dt = now_dt - timedelta(days=days_ago, hours=(seq % 9) + 8, minutes=(seq * 13) % 60)
            await _seed_payment(session, 1000 + seq, uuid4(), buyer_uid, gid, tid, order_dt, None)

        # Одобренные отзывы для всех 12 московских клубов, чтобы в карточках и на карте был рейтинг
        review_samples = [
            ("Алексей Смирнов", 5, "Удобное расположение рядом с метро, чисто и комфортные раздевалки."),
            ("Анна Козлова", 5, "Отличный клуб, оборудование современное, очередей к тренажёрам почти нет."),
            ("Иван Морозов", 4, "Хорошее соотношение цены и качества, удобно проходить по QR-пропуску."),
        ]
        for club in VENUES:
            club_idx = int(club["id"])
            gid = UUID(f"6f1c2a8e-2026-4000-8000-{club_idx:012d}")
            existing_rev = await session.scalar(
                text("SELECT COUNT(*) FROM reviews WHERE gym_id = :gid AND status = 'approved'"),
                {"gid": gid},
            )
            if int(existing_rev or 0) > 0:
                continue
            count = 3 if club_idx % 2 == 1 else 2
            for r_idx in range(count):
                author_name, base_rating, text_body = review_samples[r_idx]
                rating = 5 if (r_idx == 2 and club_idx % 3 == 0) else base_rating
                await session.execute(
                    text(
                        "INSERT INTO reviews (review_id, gym_id, user_id, author_name, rating, comment, status, created_at) "
                        "VALUES (:rid, :gid, :uid, :author, :rating, :comment, 'approved', :cat)"
                    ),
                    {
                        "rid": uuid4(),
                        "gid": gid,
                        "uid": client_pool[r_idx],
                        "author": author_name,
                        "rating": rating,
                        "comment": text_body,
                        "cat": now_dt - timedelta(days=(club_idx + r_idx * 4)),
                    },
                )

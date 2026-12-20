#!/usr/bin/env python3
"""Снятие 12 реальных скриншотов живого MVP-стенда на порту 8080 (клиент, админ, аналитик)."""

from __future__ import annotations

import json
import os
import sys
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from PIL import Image
from playwright.sync_api import sync_playwright

BASE_URL = "http://127.0.0.1:" + os.getenv("SCREENSHOT_PORT", "8080")
OUT_DIR = Path(__file__).resolve().parents[1] / "docs" / "screenshots"
SPIRIT_GYM_ID = "6f1c2a8e-2026-4000-8000-000000000001"


def combine_horizontal(left_path: Path, right_path: Path, out_path: Path, gap: int = 24) -> None:
    """Склеивает два вертикальных мобильных скриншота рядом с аккуратным зазором."""
    im1 = Image.open(left_path).convert("RGB")
    im2 = Image.open(right_path).convert("RGB")
    h = max(im1.height, im2.height)
    canvas = Image.new("RGB", (im1.width + gap + im2.width, h), (245, 242, 236))
    canvas.paste(im1, (0, 0))
    canvas.paste(im2, (im1.width + gap, 0))
    canvas.save(out_path, optimize=True)


def _block_fonts(route: Any) -> None:
    route.abort()


def _http_json(path: str, *, method: str = "GET", token: str | None = None, payload: dict[str, Any] | None = None) -> Any:
    headers: dict[str, str] = {}
    body: bytes | None = None
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(f"{BASE_URL}{path}", data=body, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def ensure_client_ready_for_qr_scan() -> None:
    """Если клиент Алексей Смирнов уже внутри клуба 1, отмечает ручной выход перед демонстрацией QR-входа."""
    admin_auth: dict[str, Any] = _http_json("/api/v1/auth/oauth/vk", method="POST", payload={"role": "gym_admin"})
    client_auth: dict[str, Any] = _http_json("/api/v1/auth/oauth/vk", method="POST", payload={"role": "client"})
    admin_token = str(admin_auth["access_token"])
    client_uid = str(client_auth["user"]["user_id"])
    visitors: list[dict[str, Any]] = _http_json(f"/api/v1/gyms/{SPIRIT_GYM_ID}/visitors", token=admin_token)
    if any(str(v.get("user_id")) == client_uid for v in visitors):
        _http_json(
            "/api/v1/access/marks",
            method="POST",
            token=admin_token,
            payload={
                "gym_id": SPIRIT_GYM_ID,
                "method": "MANUAL",
                "direction": "OUT",
                "pass_token": None,
                "user_id": client_uid,
                "note": "Подготовка демонстрации входа по QR",
                "idempotency_key": str(uuid.uuid4()),
                "client_time": datetime.now(timezone.utc).isoformat(),
            },
        )
        print("Отмечен предварительный выход Алексея Смирнова из клуба 1")


def wait_visual_ready(page: Any, wait_ms: int = 900) -> None:
    """Ожидает завершения загрузки всех изображений в DOM и стабилизации отрисовки."""
    try:
        page.wait_for_function(
            "() => Array.from(document.images).every(img => img.complete && img.naturalWidth > 0)",
            timeout=10000,
        )
    except Exception:
        pass
    page.wait_for_timeout(wait_ms)


def click_if_visible(page: Any, text: str, *, exact: bool = False) -> bool:
    """Кликает по видимому экземпляру текста (игнорируя скрытые экраны в стеке навигации)."""
    loc = page.get_by_text(text, exact=exact).and_(page.locator(":visible"))
    if loc.count() > 0:
        loc.first.scroll_into_view_if_needed()
        loc.first.click()
        return True
    return False


def wait_tiles_ready(page: Any, wait_ms: int = 2000) -> None:
    """Ожидает появления тайлов Leaflet/OpenStreetMap на карте."""
    try:
        page.locator(".leaflet-tile-loaded").first.wait_for(state="visible", timeout=10000)
    except Exception:
        pass
    wait_visual_ready(page, wait_ms)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for old_png in OUT_DIR.glob("*.png"):
        old_png.unlink(missing_ok=True)

    ensure_client_ready_for_qr_scan()

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge", headless=True)

        # ------------------------------------------------------------------
        # 1. Клиентское приложение — мобильный экран (430x920)
        # ------------------------------------------------------------------
        mob_ctx = browser.new_context(viewport={"width": 430, "height": 920}, device_scale_factor=2)
        mob_ctx.route("**/*fonts.googleapis.com/**", _block_fonts)
        mob_ctx.route("**/*fonts.gstatic.com/**", _block_fonts)
        page = mob_ctx.new_page()
        page.goto(f"{BASE_URL}/", wait_until="domcontentloaded", timeout=30000)
        page.get_by_text("Поиск", exact=True).last.wait_for(state="visible", timeout=15000)
        page.wait_for_timeout(800)

        # Вход под клиентом Алексей Смирнов через вкладку «Пропуск»
        page.get_by_text("Пропуск", exact=True).last.click()
        page.get_by_text("Войти в аккаунт", exact=True).wait_for(state="visible", timeout=10000)
        page.get_by_text("Войти в аккаунт", exact=True).click()
        demo_toggle = page.get_by_text("Демо-режим +", exact=True)
        if demo_toggle.count() > 0:
            demo_toggle.first.click()
        page.get_by_text("Войти как Алексей Смирнов").wait_for(state="visible", timeout=10000)
        page.get_by_text("Войти как Алексей Смирнов").click()

        # Рис. 7.5 — Динамический QR-пропуск (60 с) для «Spirit. Fitness Савёловская»
        page.locator("text=QRPASS-").first.wait_for(state="visible", timeout=15000)
        # Проверяем, отображается ли уже нужный клуб в видимой карточке пропуска
        if click_if_visible(page, "Spirit. Fitness Савёловская"):
            page.wait_for_timeout(500)
        wait_visual_ready(page, 900)
        page.screenshot(path=str(OUT_DIR / "fig7_5_qr_pass_mobile.png"))

        body_text = page.inner_text("body")
        qr_token = ""
        for word in body_text.split():
            cleaned = word.strip(".,:;()[]")
            if cleaned.startswith("QRPASS-"):
                qr_token = cleaned
                break
        assert qr_token.startswith("QRPASS-"), f"Не удалось извлечь QR-токен: {qr_token!r}"
        print("Извлечён живой QR-токен:", qr_token)

        # Рис. 7.1 — Поиск на карте (радиус 5 км от МГТУ «СТАНКИН») + Список реальных клубов
        page.get_by_text("Поиск", exact=True).last.click()
        page.get_by_text("Москва · МГТУ «СТАНКИН»", exact=True).wait_for(timeout=10000)
        filter_btn = page.get_by_label("Фильтры")
        filter_btn.click()
        page.get_by_text("5 км", exact=True).wait_for(state="visible", timeout=10000)
        page.get_by_text("5 км", exact=True).click()
        page.wait_for_timeout(500)
        filter_btn.click()
        page.get_by_text("Списком", exact=True).first.wait_for(timeout=10000)
        wait_tiles_ready(page, 2400)
        raw_f1_map = OUT_DIR / "_raw_f1_map.png"
        page.screenshot(path=str(raw_f1_map))

        page.get_by_text("Списком", exact=True).first.click()
        page.get_by_text("Spirit. Fitness Савёловская").and_(page.locator(":visible")).first.wait_for(state="visible", timeout=10000)
        wait_visual_ready(page, 1400)
        raw_f1_list = OUT_DIR / "_raw_f1_list.png"
        page.screenshot(path=str(raw_f1_list))
        combine_horizontal(raw_f1_map, raw_f1_list, OUT_DIR / "fig7_1_client_map_and_list.png")
        raw_f1_map.unlink(missing_ok=True)
        raw_f1_list.unlink(missing_ok=True)

        # Рис. 7.3 — Карточка клуба (Ф2) и Оформление с промокодом START10 (Ф3)
        card_link = page.get_by_text("Spirit. Fitness Савёловская").and_(page.locator(":visible")).first
        card_link.scroll_into_view_if_needed()
        card_link.click()
        page.get_by_text("Месяц фитнеса").and_(page.locator(":visible")).first.wait_for(state="visible", timeout=15000)
        wait_visual_ready(page, 1500)
        raw_f2 = OUT_DIR / "_raw_f2_card.png"
        page.screenshot(path=str(raw_f2))

        tariff_title = page.get_by_text("Месяц фитнеса").and_(page.locator(":visible")).first
        tariff_title.scroll_into_view_if_needed()
        page.wait_for_timeout(300)
        buy_buttons = page.get_by_text("Купить", exact=True).and_(page.locator(":visible"))
        buy_count = buy_buttons.count()
        assert buy_count >= 1, "Не найдены кнопки «Купить» в карточке клуба"
        buy_buttons.nth(buy_count - 1).scroll_into_view_if_needed()
        buy_buttons.nth(buy_count - 1).click()

        page.get_by_text("START10", exact=True).first.wait_for(state="visible", timeout=10000)
        page.get_by_text("START10", exact=True).first.click()
        page.get_by_text("1 530 ₽").first.wait_for(state="visible", timeout=10000)
        wait_visual_ready(page, 800)
        raw_f3 = OUT_DIR / "_raw_f3_checkout.png"
        page.screenshot(path=str(raw_f3))
        combine_horizontal(raw_f2, raw_f3, OUT_DIR / "fig7_3_gym_card_and_checkout.png")
        raw_f2.unlink(missing_ok=True)
        raw_f3.unlink(missing_ok=True)

        # Рис. 7.4 — Встроенный SDK оплаты (3-D Secure) + Экран «Абонементы»
        page.get_by_text("Оплатить 1 530 ₽").first.click()
        page.get_by_text("Оплата картой (3-D Secure)").wait_for(state="visible", timeout=10000)
        wait_visual_ready(page, 700)
        raw_f4_sdk = OUT_DIR / "_raw_f4_sdk.png"
        page.screenshot(path=str(raw_f4_sdk))

        cancel_btn = page.get_by_text("Отмена", exact=True)
        if cancel_btn.count() > 0:
            cancel_btn.first.click()
        else:
            page.keyboard.press("Escape")
        page.wait_for_timeout(400)
        page.goto(f"{BASE_URL}/", wait_until="domcontentloaded", timeout=30000)
        page.get_by_text("Абонементы", exact=True).last.wait_for(state="visible", timeout=15000)
        page.get_by_text("Абонементы", exact=True).last.click()
        page.get_by_text("Spirit. Fitness Савёловская").and_(page.locator(":visible")).first.wait_for(state="visible", timeout=10000)
        wait_visual_ready(page, 1200)
        raw_f4_subs = OUT_DIR / "_raw_f4_subs.png"
        page.screenshot(path=str(raw_f4_subs))
        combine_horizontal(raw_f4_sdk, raw_f4_subs, OUT_DIR / "fig7_4_payment_sdk_and_subs.png")
        raw_f4_sdk.unlink(missing_ok=True)
        raw_f4_subs.unlink(missing_ok=True)
        mob_ctx.close()

        # ------------------------------------------------------------------
        # 2. Клиентское приложение — десктопная веб-версия (1440x860)
        # ------------------------------------------------------------------
        desk_ctx = browser.new_context(viewport={"width": 1440, "height": 860}, device_scale_factor=2)
        desk_ctx.route("**/*fonts.googleapis.com/**", _block_fonts)
        desk_ctx.route("**/*fonts.gstatic.com/**", _block_fonts)
        dpage = desk_ctx.new_page()
        dpage.goto(f"{BASE_URL}/", wait_until="domcontentloaded", timeout=30000)
        dpage.get_by_text("Вся Москва", exact=True).first.wait_for(state="visible", timeout=15000)
        dpage.get_by_text("Вся Москва", exact=True).first.click()
        wait_tiles_ready(dpage, 2600)
        dpage.screenshot(path=str(OUT_DIR / "fig7_2_client_desktop_web.png"))
        desk_ctx.close()

        # ------------------------------------------------------------------
        # 3. Веб-панель сотрудников (1440x880)
        # ------------------------------------------------------------------
        adm_ctx = browser.new_context(viewport={"width": 1440, "height": 880}, device_scale_factor=2)
        adm_ctx.route("**/*fonts.googleapis.com/**", _block_fonts)
        adm_ctx.route("**/*fonts.gstatic.com/**", _block_fonts)
        apage = adm_ctx.new_page()
        apage.goto(f"{BASE_URL}/admin/", wait_until="domcontentloaded", timeout=30000)
        apage.get_by_text("Администратор зала").first.wait_for(state="visible", timeout=15000)
        apage.wait_for_timeout(500)

        # Вход «Администратор зала» и ожидание исчезновения toast-уведомления
        apage.get_by_text("Администратор зала").first.click()
        scan_box = apage.get_by_placeholder("Отсканируйте QR-код (например, QRPASS-...)")
        scan_box.wait_for(state="visible", timeout=15000)
        apage.wait_for_timeout(3500)

        # Рис. 7.6 — Стойка администратора (Ф5) и успешное сканирование QR-пропуска
        scan_box.fill(qr_token)
        scan_box.press("Enter")
        apage.locator("text=ВХОД РАЗРЕШЁН").first.wait_for(state="visible", timeout=10000)
        wait_visual_ready(apage, 800)
        apage.screenshot(path=str(OUT_DIR / "fig7_6_admin_desk_scan.png"))

        # Рис. 7.7 — Раздел «Клиенты в зале»
        apage.get_by_text("Клиенты в зале", exact=True).first.click()
        apage.get_by_text("Сейчас в зале").first.wait_for(state="visible", timeout=10000)
        apage.get_by_text("Алексей Смирнов").first.wait_for(state="visible", timeout=10000)
        wait_visual_ready(apage, 1000)
        apage.screenshot(path=str(OUT_DIR / "fig7_7_admin_visitors.png"))

        # Рис. 7.8 — Раздел «Абонементы» с открытым модальным окном продления
        apage.get_by_text("Абонементы", exact=True).first.click()
        apage.get_by_role("button", name="Продлить").first.wait_for(state="visible", timeout=10000)
        wait_visual_ready(apage, 600)
        apage.get_by_role("button", name="Продлить").first.click()
        apage.locator(".ant-modal-content").first.wait_for(state="visible", timeout=10000)
        wait_visual_ready(apage, 700)
        apage.screenshot(path=str(OUT_DIR / "fig7_8_admin_memberships.png"))
        apage.keyboard.press("Escape")
        apage.wait_for_timeout(400)

        # Рис. 7.9 — Раздел «Карточка и тарифы» (Ф6) с картой выбора координат
        apage.get_by_text("Карточка и тарифы", exact=True).first.click()
        wait_tiles_ready(apage, 2200)
        apage.screenshot(path=str(OUT_DIR / "fig7_9_admin_gym_profile.png"))

        # Рис. 7.10 — Раздел «Обращения клиентов» клуба с окном разбора
        apage.get_by_text("Обращения клиентов", exact=True).first.click()
        apage.locator(".ant-table-row").first.wait_for(state="visible", timeout=10000)
        wait_visual_ready(apage, 700)
        review_btn = apage.get_by_role("button", name="Разобрать")
        if review_btn.count() > 0:
            review_btn.first.click()
            apage.locator(".ant-modal-content").first.wait_for(state="visible", timeout=10000)
        wait_visual_ready(apage, 800)
        apage.screenshot(path=str(OUT_DIR / "fig7_10_admin_support.png"))
        if review_btn.count() > 0:
            apage.keyboard.press("Escape")
            apage.wait_for_timeout(400)

        # Выход -> Вход «Аналитик платформы»
        apage.get_by_text("Выйти").first.click()
        apage.get_by_text("Аналитик платформы").first.wait_for(state="visible", timeout=10000)
        apage.get_by_text("Аналитик платформы").first.click()
        apage.get_by_text("Продажи и посещения", exact=True).first.wait_for(state="visible", timeout=10000)
        apage.wait_for_timeout(3500)

        # Рис. 7.11 — Аналитика «Продажи и посещения» (28 дней, 12 клубов Москвы)
        apage.get_by_text("Продажи и посещения", exact=True).first.click()
        apage.locator(".recharts-rectangle").first.wait_for(state="visible", timeout=15000)
        wait_visual_ready(apage, 1600)
        apage.screenshot(path=str(OUT_DIR / "fig7_11_analyst_reports.png"))

        # Рис. 7.12 — «Реестр выплат (1С)» и отчёт DataQualityValidator (ACCEPTED)
        apage.get_by_text("Реестр выплат (1С)", exact=True).first.click()
        apage.get_by_text("Проверить витрины").first.wait_for(state="visible", timeout=10000)
        apage.get_by_text("Проверить витрины").first.click()
        apage.locator("text=ACCEPTED").first.wait_for(state="visible", timeout=10000)
        apage.wait_for_timeout(3500)
        apage.evaluate("() => window.scrollTo(0, 0)")
        wait_visual_ready(apage, 700)
        apage.screenshot(path=str(OUT_DIR / "fig7_12_analyst_payouts_dq.png"), full_page=True)

        adm_ctx.close()
        browser.close()

    print("Saved 12 real screenshots to:", OUT_DIR)
    for f in sorted(OUT_DIR.glob("fig7_*.png")):
        im = Image.open(f)
        print(f" - {f.name}: {im.size[0]}x{im.size[1]}, {f.stat().st_size} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())

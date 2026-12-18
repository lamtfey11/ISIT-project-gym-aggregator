#!/usr/bin/env python3
"""Снятие реальных скриншотов работающего MVP-стенда (Ф1–Ф6, Leaflet, MQTT, DQ)."""

from __future__ import annotations

import json
import os
import sys
import urllib.request
from pathlib import Path
from typing import Any

from PIL import Image
from playwright.sync_api import sync_playwright

BASE_URL = "http://127.0.0.1:" + os.getenv("VERIFY_PORT", "18080")
OUT_DIR = Path(__file__).resolve().parents[1] / "docs" / "screenshots"


def combine_horizontal(left_path: Path, right_path: Path, out_path: Path, gap: int = 24) -> None:
    im1 = Image.open(left_path).convert("RGB")
    im2 = Image.open(right_path).convert("RGB")
    h = max(im1.height, im2.height)
    canvas = Image.new("RGB", (im1.width + gap + im2.width, h), (245, 242, 236))
    canvas.paste(im1, (0, 0))
    canvas.paste(im2, (im1.width + gap, 0))
    canvas.save(out_path, optimize=True)


def _block_fonts(route: Any) -> None:
    route.abort()


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Сбросим БД в чистое состояние перед скриншотами
    req = urllib.request.Request(f"{BASE_URL}/api/v1/dev/reset", method="POST")
    with urllib.request.urlopen(req, timeout=15) as resp:
        assert resp.status == 200

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge", headless=True)

        # ------------------------------------------------------------------
        # 1. Клиентское приложение (мобильный viewport 430x920)
        # ------------------------------------------------------------------
        mob_ctx = browser.new_context(viewport={"width": 430, "height": 920}, device_scale_factor=2)
        mob_ctx.route("**/*fonts.googleapis.com/**", _block_fonts)
        mob_ctx.route("**/*fonts.gstatic.com/**", _block_fonts)
        page = mob_ctx.new_page()
        page.goto(f"{BASE_URL}/", wait_until="domcontentloaded", timeout=30000)
        page.get_by_text("Поиск", exact=True).last.wait_for(state="visible", timeout=15000)
        page.wait_for_timeout(800)

        # Переходим на вкладку «Пропуск» -> «Войти в аккаунт» -> «Войти как Алексей Смирнов»
        page.get_by_text("Пропуск", exact=True).last.click()
        page.get_by_text("Войти в аккаунт", exact=True).wait_for(state="visible", timeout=10000)
        page.get_by_text("Войти в аккаунт", exact=True).click()
        page.get_by_text("Демо-режим +", exact=True).click()
        page.get_by_text("Войти как Алексей Смирнов").wait_for(state="visible", timeout=10000)
        page.get_by_text("Войти как Алексей Смирнов").click()

        # Ждём появления 60-с QR-пропуска (QRPASS-...) и снимаем Ф4
        page.locator("text=QRPASS-").first.wait_for(state="visible", timeout=15000)
        page.wait_for_timeout(800)
        f4_path = OUT_DIR / "fig7_3_f4_qr_pass.png"
        page.screenshot(path=str(f4_path))

        # Извлекаем свежий QR-токен со страницы для проверки на стойке Ф5
        body_text = page.inner_text("body")
        qr_token = ""
        for word in body_text.split():
            if word.startswith("QRPASS-"):
                qr_token = word.strip(".,:;()[]")
                break
        assert qr_token.startswith("QRPASS-"), f"Не удалось извлечь QR-токен: {qr_token!r}"

        # Переходим на Ф1 «Поиск» -> выбираем МГТУ «СТАНКИН» + радиус 5 км + «На карте»
        page.get_by_text("Поиск", exact=True).last.click()
        page.get_by_text("Москва · МГТУ «СТАНКИН»", exact=True).wait_for(timeout=10000)
        filter_btn = page.get_by_label("Фильтры")
        filter_btn.click()
        page.get_by_text("5 км", exact=True).wait_for(state="visible", timeout=10000)
        page.get_by_text("5 км", exact=True).click()
        page.wait_for_timeout(600)
        filter_btn.click()
        page.wait_for_timeout(400)

        # Карта открыта по умолчанию, ждём загрузки тайлов Leaflet и круга радиуса 5 км
        page.get_by_text("Списком", exact=True).first.wait_for(timeout=10000)
        page.wait_for_timeout(2500)
        f1_path = OUT_DIR / "fig7_1_f1_map_search.png"
        page.screenshot(path=str(f1_path))

        # Возвращаемся к списку и открываем «Студия «Олимп Тимирязевская»»
        page.get_by_text("Списком", exact=True).first.click()
        page.wait_for_timeout(800)
        olimp = page.get_by_text("Студия «Олимп Тимирязевская»").first
        olimp.scroll_into_view_if_needed()
        olimp.click()
        page.get_by_text("Стандарт 2000 (месяц)").wait_for(state="visible", timeout=15000)
        page.wait_for_timeout(1200)
        f2_raw = OUT_DIR / "_raw_f2.png"
        page.screenshot(path=str(f2_raw))

        # Нажимаем «Купить» -> Ф3 -> применяем промокод START10
        buy_btn = page.get_by_text("Купить", exact=True).first
        buy_btn.scroll_into_view_if_needed()
        buy_btn.click()
        page.get_by_text("START10", exact=True).first.wait_for(state="visible", timeout=10000)
        page.get_by_text("START10", exact=True).first.click()
        page.get_by_text("1 800 ₽").first.wait_for(state="visible", timeout=10000)
        page.wait_for_timeout(600)
        f3_raw = OUT_DIR / "_raw_f3.png"
        page.screenshot(path=str(f3_raw))
        combine_horizontal(f2_raw, f3_raw, OUT_DIR / "fig7_2_f2_f3_checkout.png")
        f2_raw.unlink(missing_ok=True)
        f3_raw.unlink(missing_ok=True)
        mob_ctx.close()

        # ------------------------------------------------------------------
        # 2. Веб-панель сотрудников (1440x920)
        # ------------------------------------------------------------------
        adm_ctx = browser.new_context(viewport={"width": 1440, "height": 920}, device_scale_factor=2)
        adm_ctx.route("**/*fonts.googleapis.com/**", _block_fonts)
        adm_ctx.route("**/*fonts.gstatic.com/**", _block_fonts)
        apage = adm_ctx.new_page()
        apage.goto(f"{BASE_URL}/admin/", wait_until="domcontentloaded", timeout=30000)
        apage.get_by_text("Администратор зала").first.wait_for(state="visible", timeout=15000)
        apage.wait_for_timeout(500)

        # 1-клик вход «Администратор зала»
        apage.get_by_text("Администратор зала").first.click()
        scan_box = apage.get_by_placeholder("Отсканируйте QR-код (например, QRPASS-...)")
        scan_box.wait_for(state="visible", timeout=15000)
        apage.wait_for_timeout(600)

        # Пробиваем свежий qr_token на стойке Ф5 -> зелёный баннер «ВХОД РАЗРЕШЁН»
        scan_box.fill(qr_token)
        scan_box.press("Enter")
        apage.locator("text=ВХОД РАЗРЕШЁН").first.wait_for(state="visible", timeout=10000)
        apage.wait_for_timeout(700)

        f5_path = OUT_DIR / "fig7_4_f5_admin_desk.png"
        apage.screenshot(path=str(f5_path))

        # Карточка и тарифы (Ф6)
        apage.get_by_text("Карточка и тарифы").first.click()
        try:
            apage.locator(".leaflet-tile-loaded").first.wait_for(state="visible", timeout=8000)
        except Exception:
            pass
        apage.wait_for_timeout(1400)
        f6_raw = OUT_DIR / "_raw_f6.png"
        apage.screenshot(path=str(f6_raw))

        # Выход -> вход «Аналитик платформы» -> «Реестр выплат (1С)» -> DataQualityValidator
        apage.get_by_text("Выйти").first.click()
        apage.get_by_text("Аналитик платформы").first.wait_for(state="visible", timeout=10000)
        apage.get_by_text("Аналитик платформы").first.click()
        apage.get_by_text("Реестр выплат (1С)").first.wait_for(state="visible", timeout=10000)
        apage.get_by_text("Реестр выплат (1С)").first.click()
        apage.wait_for_timeout(400)
        # При переходе с /reports на /payouts монтируется тот же компонент ReportsPage: кликнем внутреннюю вкладку Tabs
        payout_tab = apage.locator(".ant-tabs-tab", has_text="Реестр выплат (1С)")
        if payout_tab.count() > 0:
            payout_tab.first.click()
        apage.get_by_text("Проверить витрины").first.wait_for(state="visible", timeout=10000)
        apage.get_by_text("Проверить витрины").first.click()
        apage.locator("text=ACCEPTED").first.wait_for(state="visible", timeout=10000)
        apage.get_by_text("Правило качества").first.scroll_into_view_if_needed()
        apage.wait_for_timeout(800)
        dq_raw = OUT_DIR / "_raw_dq.png"
        apage.screenshot(path=str(dq_raw))

        combine_horizontal(f6_raw, dq_raw, OUT_DIR / "fig7_5_f6_reports_dq.png")
        f6_raw.unlink(missing_ok=True)
        dq_raw.unlink(missing_ok=True)
        adm_ctx.close()
        browser.close()

    print("Saved screenshots to:", OUT_DIR)
    for f in sorted(OUT_DIR.glob("*.png")):
        print(" -", f.name, f.stat().st_size, "bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())

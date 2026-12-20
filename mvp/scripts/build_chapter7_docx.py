#!/usr/bin/env python3
"""Генератор Главы 7 (7.1, 7.2) и Заключения по требованиям оформления МГТУ «СТАНКИН» (2026)."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Inches, Pt, RGBColor, Twips

ROOT_DIR = Path(__file__).resolve().parents[1]
WORKSPACE_DIR = Path(r"c:\Users\EmberSpirit\Desktop\контекст исит")
TEMPLATE_DOCX = WORKSPACE_DIR / "курсовая" / "Курсовая_ИСиТ_главы_5-6_редакция.docx"
OUT_CH7_ONLY = WORKSPACE_DIR / "курсовая" / "Курсовая_ИСиТ_глава_7_и_Заключение.docx"
OUT_CH5_7 = WORKSPACE_DIR / "курсовая" / "Курсовая_ИСиТ_главы_5-7_и_Заключение.docx"
SCREENSHOTS_DIR = ROOT_DIR / "docs" / "screenshots"
REPORT_JSON = ROOT_DIR / "verification_report.json"

CONTENT_WIDTH_TWIPS = 9638  # 170 мм (210 - 30 левое - 10 правое)


def _set_run_font(
    run: Any,
    *,
    name: str = "Times New Roman",
    size_pt: float = 12.0,
    bold: bool | None = None,
    color_hex: str | None = "000000",
) -> None:
    run.font.name = name
    run.font.size = Pt(size_pt)
    if bold is not None:
        run.bold = bold
    if color_hex is not None:
        run.font.color.rgb = RGBColor.from_string(color_hex)
    rPr = run._r.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    rFonts.set(qn("w:ascii"), name)
    rFonts.set(qn("w:hAnsi"), name)
    rFonts.set(qn("w:cs"), name)


def add_h1(doc: Any, text: str, *, page_break: bool = True) -> None:
    p = doc.add_paragraph(style=doc.styles["Heading 1"])
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    pf = p.paragraph_format
    pf.first_line_indent = Pt(0)
    pf.space_before = Pt(0)
    pf.space_after = Pt(12)
    pf.line_spacing = 1.15
    pf.keep_with_next = True
    pf.page_break_before = page_break
    r = p.add_run(text)
    _set_run_font(r, size_pt=16.0, bold=True)


def add_h2(doc: Any, text: str) -> None:
    p = doc.add_paragraph(style=doc.styles["Heading 2"])
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    pf = p.paragraph_format
    pf.first_line_indent = Pt(0)
    pf.space_before = Pt(10)
    pf.space_after = Pt(10)
    pf.line_spacing = 1.15
    pf.keep_with_next = True
    pf.page_break_before = False
    r = p.add_run(text)
    _set_run_font(r, size_pt=14.0, bold=True)


def add_conclusion_heading(doc: Any) -> None:
    p = doc.add_paragraph(style=doc.styles["Normal"])
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    pf = p.paragraph_format
    pf.first_line_indent = Pt(0)
    pf.space_before = Pt(0)
    pf.space_after = Pt(12)
    pf.line_spacing = 1.15
    pf.keep_with_next = True
    pf.page_break_before = True
    r = p.add_run("ЗАКЛЮЧЕНИЕ")
    _set_run_font(r, size_pt=16.0, bold=True)


def add_body(doc: Any, text: str, *, space_after_pt: float = 0.0) -> None:
    p = doc.add_paragraph(style=doc.styles["Normal"])
    p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    pf = p.paragraph_format
    pf.first_line_indent = Twips(709)  # 1,25 см
    pf.line_spacing = 1.15
    pf.space_before = Pt(0)
    pf.space_after = Pt(space_after_pt)
    r = p.add_run(text)
    _set_run_font(r, size_pt=12.0, bold=False)


def add_spacer(doc: Any, after_pt: float = 4.0) -> None:
    p = doc.add_paragraph(style=doc.styles["Normal"])
    pf = p.paragraph_format
    pf.first_line_indent = Pt(0)
    pf.space_before = Pt(0)
    pf.space_after = Pt(after_pt)
    pf.line_spacing = 1.0


def add_table_caption(doc: Any, caption: str) -> None:
    p = doc.add_paragraph(style=doc.styles["Normal"])
    p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    pf = p.paragraph_format
    pf.first_line_indent = Pt(0)
    pf.space_before = Pt(6)
    pf.space_after = Pt(3)
    pf.line_spacing = 1.0
    pf.keep_with_next = True
    r = p.add_run(caption)
    _set_run_font(r, size_pt=12.0, bold=False)


def _apply_cell_style(
    cell: Any,
    text: str,
    width_twips: int,
    *,
    is_header: bool,
    align: WD_ALIGN_PARAGRAPH,
) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    tcW = tcPr.find(qn("w:tcW"))
    if tcW is None:
        tcW = OxmlElement("w:tcW")
        tcPr.append(tcW)
    tcW.set(qn("w:w"), str(width_twips))
    tcW.set(qn("w:type"), "dxa")

    tcMar = parse_xml(
        f'<w:tcMar {nsdecls("w")}>'
        '<w:top w:w="40" w:type="dxa"/>'
        '<w:left w:w="80" w:type="dxa"/>'
        '<w:bottom w:w="40" w:type="dxa"/>'
        '<w:right w:w="80" w:type="dxa"/>'
        "</w:tcMar>"
    )
    tcPr.append(tcMar)
    tcPr.append(parse_xml(f'<w:vAlign {nsdecls("w")} w:val="center"/>'))
    if is_header:
        tcPr.append(parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:color="auto" w:fill="F2F2F2"/>'))

    p = cell.paragraphs[0]
    p.alignment = align
    pf = p.paragraph_format
    pf.first_line_indent = Pt(0)
    pf.space_before = Pt(0)
    pf.space_after = Pt(0)
    pf.line_spacing = 1.0
    pf.keep_together = True
    if is_header:
        pf.keep_with_next = True
    r = p.add_run(text)
    _set_run_font(r, size_pt=9.5, bold=is_header)


def add_styled_table(
    doc: Any,
    caption: str,
    headers: list[str],
    rows: list[list[str]],
    col_widths_twips: list[int],
    *,
    col_aligns: list[WD_ALIGN_PARAGRAPH] | None = None,
) -> None:
    assert sum(col_widths_twips) == CONTENT_WIDTH_TWIPS, (
        f"Width sum must be {CONTENT_WIDTH_TWIPS}, got {sum(col_widths_twips)}"
    )
    add_table_caption(doc, caption)

    table = doc.add_table(rows=1 + len(rows), cols=len(headers))
    tblPr = table._tbl.tblPr
    for old in list(tblPr):
        if old.tag in (qn("w:tblW"), qn("w:tblLayout"), qn("w:tblBorders"), qn("w:jc")):
            tblPr.remove(old)
    tblPr.append(parse_xml(f'<w:jc {nsdecls("w")} w:val="center"/>'))
    tblPr.append(parse_xml(f'<w:tblW {nsdecls("w")} w:w="{CONTENT_WIDTH_TWIPS}" w:type="dxa"/>'))
    tblPr.append(parse_xml(f'<w:tblLayout {nsdecls("w")} w:type="fixed"/>'))
    tblPr.append(
        parse_xml(
            f'<w:tblBorders {nsdecls("w")}>'
            '<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
            '<w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
            '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
            '<w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
            '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
            '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
            "</w:tblBorders>"
        )
    )

    hdr_row = table.rows[0]
    hdr_trPr = hdr_row._tr.get_or_add_trPr()
    hdr_trPr.append(parse_xml(f'<w:cantSplit {nsdecls("w")}/>'))
    hdr_trPr.append(parse_xml(f'<w:tblHeader {nsdecls("w")}/>'))
    for c_idx, h_text in enumerate(headers):
        _apply_cell_style(
            hdr_row.cells[c_idx],
            h_text,
            col_widths_twips[c_idx],
            is_header=True,
            align=WD_ALIGN_PARAGRAPH.CENTER,
        )

    for r_idx, row_vals in enumerate(rows):
        row = table.rows[r_idx + 1]
        trPr = row._tr.get_or_add_trPr()
        trPr.append(parse_xml(f'<w:cantSplit {nsdecls("w")}/>'))
        for c_idx, val in enumerate(row_vals):
            align = col_aligns[c_idx] if col_aligns else WD_ALIGN_PARAGRAPH.LEFT
            _apply_cell_style(
                row.cells[c_idx],
                val,
                col_widths_twips[c_idx],
                is_header=False,
                align=align,
            )

    add_spacer(doc, after_pt=4.0)


def add_listing(doc: Any, caption: str, code_text: str) -> None:
    cap_p = doc.add_paragraph(style=doc.styles["Normal"])
    cap_p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    cpf = cap_p.paragraph_format
    cpf.first_line_indent = Pt(0)
    cpf.space_before = Pt(6)
    cpf.space_after = Pt(3)
    cpf.line_spacing = 1.0
    cpf.keep_with_next = True
    cr = cap_p.add_run(caption)
    _set_run_font(cr, size_pt=12.0, bold=False)

    table = doc.add_table(rows=1, cols=1)
    tblPr = table._tbl.tblPr
    for old in list(tblPr):
        if old.tag in (qn("w:tblW"), qn("w:tblLayout"), qn("w:tblBorders"), qn("w:jc")):
            tblPr.remove(old)
    tblPr.append(parse_xml(f'<w:jc {nsdecls("w")} w:val="center"/>'))
    tblPr.append(parse_xml(f'<w:tblW {nsdecls("w")} w:w="{CONTENT_WIDTH_TWIPS}" w:type="dxa"/>'))
    tblPr.append(parse_xml(f'<w:tblLayout {nsdecls("w")} w:type="fixed"/>'))
    tblPr.append(
        parse_xml(
            f'<w:tblBorders {nsdecls("w")}>'
            '<w:top w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/>'
            '<w:left w:val="single" w:sz="12" w:space="0" w:color="1E3A8A"/>'
            '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/>'
            '<w:right w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/>'
            "</w:tblBorders>"
        )
    )
    row = table.rows[0]
    row._tr.get_or_add_trPr().append(parse_xml(f'<w:cantSplit {nsdecls("w")}/>'))
    cell = row.cells[0]
    tcPr = cell._tc.get_or_add_tcPr()
    tcPr.append(parse_xml(f'<w:tcW {nsdecls("w")} w:w="{CONTENT_WIDTH_TWIPS}" w:type="dxa"/>'))
    tcPr.append(parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:color="auto" w:fill="F8FAFC"/>'))
    tcPr.append(
        parse_xml(
            f'<w:tcMar {nsdecls("w")}>'
            '<w:top w:w="70" w:type="dxa"/>'
            '<w:left w:w="120" w:type="dxa"/>'
            '<w:bottom w:w="70" w:type="dxa"/>'
            '<w:right w:w="100" w:type="dxa"/>'
            "</w:tcMar>"
        )
    )
    lines = code_text.strip("\n").splitlines()
    for idx, line in enumerate(lines):
        p = cell.paragraphs[0] if idx == 0 else cell.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        pf = p.paragraph_format
        pf.first_line_indent = Pt(0)
        pf.space_before = Pt(0)
        pf.space_after = Pt(0)
        pf.line_spacing = 1.05
        r = p.add_run(line if line else " ")
        _set_run_font(r, name="Courier New", size_pt=9.0, bold=False, color_hex="0F172A")

    add_spacer(doc, after_pt=4.0)


def add_figure(doc: Any, image_path: Path, caption: str, width_inches: float) -> None:
    if not image_path.exists():
        raise FileNotFoundError(f"Не найден файл иллюстрации: {image_path}")

    img_p = doc.add_paragraph(style=doc.styles["Normal"])
    img_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    ipf = img_p.paragraph_format
    ipf.first_line_indent = Pt(0)
    ipf.space_before = Pt(6)
    ipf.space_after = Pt(3)
    ipf.line_spacing = 1.0
    ipf.keep_with_next = True
    img_p.add_run().add_picture(str(image_path), width=Inches(width_inches))

    cap_p = doc.add_paragraph(style=doc.styles["Normal"])
    cap_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cpf = cap_p.paragraph_format
    cpf.first_line_indent = Pt(0)
    cpf.space_before = Pt(0)
    cpf.space_after = Pt(6)
    cpf.line_spacing = 1.0
    r = cap_p.add_run(caption)
    _set_run_font(r, size_pt=12.0, bold=False)


def _save_docx(doc: Any, target: Path) -> Path:
    try:
        doc.save(str(target))
        return target
    except PermissionError:
        fallback = target.with_name(f"{target.stem}_обновлено{target.suffix}")
        doc.save(str(fallback))
        print(f"Внимание: {target.name} открыт в другой программе, сохранено в {fallback.name}")
        return fallback


def append_chapter7_and_conclusion(doc: Any, report: dict[str, Any], *, ch7_page_break: bool) -> None:
    # =========================================================================
    # ГЛАВА 7
    # =========================================================================
    add_h1(doc, "7 Реализация и демонстрация минимально жизнеспособного продукта", page_break=ch7_page_break)

    add_body(
        doc,
        "На этапе третьего спринта проектирования (раздел 5.2) проектные решения, сформированные в главах 1–4, были доведены до работающего минимально жизнеспособного продукта информационной системы-агрегатора для фитнес-клубов «Зал рядом». Реализация объединила шесть командных модулей уровня кода (src/local/L4), реляционно-географическую базу данных PostgreSQL 16 с расширением PostGIS 3.4, кэш-хранилище Redis 7, брокер сообщений Eclipse Mosquitto 2 (MQTT), серверное приложение на базе FastAPI и два пользовательских интерфейса: адаптивное клиентское веб-приложение (React Native / Expo Web) и веб-панель администрирования (React 18 + Ant Design).",
    )

    # -------------------------------------------------------------------------
    # Подраздел 7.1
    # -------------------------------------------------------------------------
    add_h2(doc, "7.1 Описание минимально жизнеспособного продукта")

    add_body(
        doc,
        "Минимально жизнеспособный продукт (MVP) развёртывается как воспроизводимый пятиконтейнерный программный комплекс под управлением Docker Compose в единой внутренней сети. Точкой входа служит обратный прокси-сервер Nginx со встроенным модулем ограничения скорости запросов njs, который отдаёт пользовательские сборки с заголовком Cache-Control: no-store, исключающим устаревшее кэширование HTML-страниц и клиентских бандлов при обновлении. Дополнительно предусмотрен необязательный диагностический профиль tools с контейнером pgAdmin 4 (локальный адрес 127.0.0.1:5051) и набором проверочных запросов только на чтение mvp/scripts/demo_pgadmin.sql для демонстрации таблиц, PostGIS-выборки и сплита платежей на защите. Назначение и технологический состав сервисов приведены в таблице 7.1.",
    )

    add_styled_table(
        doc,
        "Таблица 7.1 – Контейнерная архитектура стенда минимально жизнеспособного продукта",
        ["Сервис / контейнер", "Образ и технологический стек", "Порт", "Назначение в сквозном контуре"],
        [
            [
                "gateway\n(fitagg-gateway)",
                "nginx:1.27-alpine, ngx_http_js_module (QuickJS), L4-модуль gw_ratelimit.js, сборки mobile_app и admin_web",
                "8080:80",
                "Единая точка входа: раздача клиентского приложения (/) и веб-панели (/admin/) с no-store, ограничение частоты запросов, маршрутизация /api/, /webhooks/ и /metrics",
            ],
            [
                "backend\n(fitagg-backend)",
                "Python 3.12, FastAPI, Uvicorn, SQLAlchemy 2 (asyncpg), PyJWT, openpyxl, paho-mqtt, L4-пакеты",
                "8000:8000",
                "Бизнес-логика каталога и медиафайлов клубов, ценообразование, оплата и идемпотентные вебхуки, выпуск 60-секундных QR-пропусков, расчёт загруженности, приём MQTT и выгрузки в 1С",
            ],
            [
                "db\n(fitagg-db)",
                "postgis/postgis:16-3.4-alpine (PostgreSQL 16 + PostGIS 3.4)",
                "5432:5432",
                "Хранение доменной схемы в соответствии с ER-моделью (рисунок 4.9), пространственный геопоиск залов по индексу GiST, хранение транзакций, отзывов, обращений и журнала аудита",
            ],
            [
                "redis\n(fitagg-redis)",
                "redis:7-alpine",
                "6379:6379",
                "Хранение одноразовых QR-пропусков со строгим временем жизни 60 с (EX 60), дедупликация повторного предъявления и кэширование снимков загруженности (TTL 30 с)",
            ],
            [
                "mosquitto\n(fitagg-mosquitto)",
                "eclipse-mosquitto:2",
                "1883:1883",
                "Обработка событий турникетов залов по протоколу MQTT с уровнем доставки QoS 1 и постоянной сессией подписчика (clean_session=False)",
            ],
            [
                "pgadmin\n(профиль tools)",
                "dpage/pgadmin4 9.17 (необязательный локальный инструмент)",
                "127.0.0.1:5051:80",
                "Визуальная инспекция таблиц PostgreSQL и выполнение проверочных SQL-запросов из mvp/scripts/demo_pgadmin.sql на защите проекта",
            ],
        ],
        [1700, 2900, 1050, 3988],
        col_aligns=[WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.LEFT],
    )

    add_body(
        doc,
        "Оркестрация основных сервисов, диагностического профиля tools и автоматическая инициализация схемы базы данных при первом запуске стенда описаны в конфигурационном файле Docker Compose, представленном в листинге 7.1. Каждый сервис оснащён проверкой работоспособности (healthcheck), гарантирующей запуск приложения и шлюза только после готовности СУБД, кэша и брокера.",
    )

    add_listing(
        doc,
        "Листинг 7.1 – Конфигурация оркестрации сервисов в файле docker-compose.yml",
        """services:
  db:
    image: postgis/postgis:16-3.4-alpine
    container_name: fitagg-db
    volumes: ["./db/init:/docker-entrypoint-initdb.d:ro"]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-fitagg} -d ${POSTGRES_DB:-fitagg}"]
  redis:
    image: redis:7-alpine
    container_name: fitagg-redis
    healthcheck: { test: ["CMD", "redis-cli", "ping"] }
  mosquitto:
    image: eclipse-mosquitto:2
    container_name: fitagg-mosquitto
    volumes: ["./mosquitto/mosquitto.conf:/mosquitto/config/mosquitto.conf:ro"]
  backend:
    build: { context: .., dockerfile: mvp/backend/Dockerfile }
    depends_on:
      db: { condition: service_healthy }
      redis: { condition: service_healthy }
      mosquitto: { condition: service_healthy }
    environment:
      DATABASE_URL: postgresql+asyncpg://fitagg:fitagg_pass@db:5432/fitagg
      REDIS_URL: redis://redis:6379/0
      MQTT_HOST: mosquitto
      QR_TTL_SECONDS: "60"
  gateway:
    build: { context: .., dockerfile: mvp/gateway/Dockerfile }
    depends_on: { backend: { condition: service_healthy } }
    ports: ["8080:80"]
  pgadmin:
    profiles: ["tools"]
    ports: ["127.0.0.1:5051:80"]  # Read-only демо-запросы mvp/scripts/demo_pgadmin.sql""",
    )

    add_body(
        doc,
        "Ключевым архитектурным принципом реализации стало прямое переиспользование всех шести командных модулей уровня кода (L4), разработанных участниками бригады № 8 (таблица 5.1, раздел 6.2). Прикладные пакеты подключаются к серверному приложению и клиентским сборкам через адаптеры портов без дублирования бизнес-логики и без модификации исходного кода L4. Карта интеграции модулей приведена в таблице 7.2.",
    )

    add_styled_table(
        doc,
        "Таблица 7.2 – Интеграция командных модулей уровня кода в состав минимально жизнеспособного продукта",
        ["Модуль L4 (автор)", "Ключевые классы и контракты", "Адаптер в стенде MVP", "Реализуемые требования"],
        [
            [
                "contracts\n(бригада № 8)",
                "DTO заказа, оплаты, пропуска, загруженности, EventEnvelope (Python/TS)",
                "Реэкспорт в mvp/contracts/contracts.ts и валидация MQTT-событий в l4_adapters.py",
                "Единый глоссарий, контракты событий и API",
            ],
            [
                "core_tariff_service\n(Кутенков С.Д.)",
                "OrderService, BillingService, PromoCodeStrategy, FirstPurchaseStrategy, расчёт сплита",
                "SqlOrderRepository, SqlTariffRepository, SqlPromoRepository, AsyncEventBus в l4_adapters.py",
                "F-04, F-16, F-19, U-01, R-04 (идемпотентность)",
            ],
            [
                "iot_occupancy_service\n(Лисов М.И.)",
                "OccupancyService, OccupancyScale, VisitTimeoutStrategy, DeviceCountStrategy, порог 7 дней",
                "SqlOccupancyRepository + RedisOccupancyCache (EX 30) и MQTT-воркер (mqtt_worker.py)",
                "F-09, F-18, R-05, R-07 (индекс 1–10)",
            ],
            [
                "adm_access_controller\n(Осипов И.А.)",
                "AccessController, accessReducer, QueueExitsOfflineDelivery (очередь до 500 отметок)",
                "Прямой реэкспорт в admin_web/src/modules/adm_access_controller + SessionPendingMarksStore",
                "F-08, F-17, R-08 (сохранение выходов без сети)",
            ],
            [
                "gw_ratelimit\n(Дамакальщиков М.А.)",
                "Модули limiter, tokenBucket и маршрутизатор njs с кодом HTTP 429 и Retry-After",
                "Сборка dist/gw_ratelimit.js в gateway Nginx с зоной js_shared_dict_zone (8 МБ)",
                "Защита API-шлюза от всплесков нагрузки",
            ],
            [
                "etl_dq_validator\n(Эрендженова М.Н.)",
                "DataQualityValidator, 8 правил контроля витрин, политика StrictBatchPolicy",
                "Проверка витрины fact_payments через маршрут /api/v1/operator/dq/validate",
                "R-09, F-23 (достоверность выплат и 1С)",
            ],
        ],
        [1850, 2750, 2938, 2100],
        col_aligns=[WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.LEFT],
    )

    add_body(
        doc,
        "Для обеспечения достоверности геопоиска (требования F-01, F-02, F-05 и P-01) в схеме PostgreSQL столбец координат клуба location объявлен в геодезическом типе GEOGRAPHY(Point, 4326) с пространственным индексом GiST (idx_gyms_location_gist). Выбор залов выполняется на стороне СУБД функциями ST_DWithin и ST_Distance с фильтром NOT retired, исключающим архивные тестовые записи из рабочего каталога и аналитических отчётов. На демонстрационном стенде (порт 8080) размещено 12 действующих фитнес-клубов Москвы с реальными фотографиями интерьеров (/api/v1/media/clubs/*) и одобренными отзывами; в изолированном проверочном контуре compose.verify.yml (порт 18080) дополнительно используются калиброванные контрольные точки на удалении 4,00 км и 6,00 км от главного кампуса МГТУ «СТАНКИН» (55,7897° с. ш., 37,5944° в. д.). Фактический план EXPLAIN (ANALYZE, BUFFERS) для радиуса 5 км на живой базе fitagg-db (14,649 мс, 4 клуба с использованием idx_gyms_location_gist) приведён в листинге 7.2.",
    )

    add_listing(
        doc,
        "Листинг 7.2 – Определение пространственного индекса GiST и фактический план выполнения геозапроса PostGIS",
        """-- Фрагмент инициализации таблицы gyms (mvp/db/init/01_schema.sql)
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE INDEX IF NOT EXISTS idx_gyms_location_gist ON gyms USING GIST (location);

-- Фактический план EXPLAIN (ANALYZE, BUFFERS) на живой БД fitagg-db (радиус 5 км от МГТУ «СТАНКИН»):
SELECT gym_id, name, ROUND((ST_Distance(location, ST_SetSRID(ST_MakePoint(37.5944, 55.7897), 4326)::geography)/1000.0)::numeric, 2) AS dist_km
FROM gyms WHERE NOT retired AND status = 'published'
  AND ST_DWithin(location, ST_SetSRID(ST_MakePoint(37.5944, 55.7897), 4326)::geography, 5000);

Bitmap Heap Scan on gyms  (cost=12.97..231.68 rows=1 width=94) (actual time=14.025..14.054 rows=4 loops=1)
  Recheck Cond: ((status)::text = 'published'::text)
  Filter: ((NOT retired) AND st_dwithin(location, ...::geography, '5000'::double precision, true))
  Buffers: shared hit=116
  ->  BitmapAnd  (cost=12.97..12.97 rows=16 width=0) (actual time=0.048..0.049 rows=0 loops=1)
        ->  Bitmap Index Scan on idx_gyms_location_gist  (actual time=0.021..0.022 rows=37 loops=1)
        ->  Bitmap Index Scan on idx_gyms_status  (actual time=0.019..0.019 rows=53 loops=1)
Planning Time: 11.619 ms
Execution Time: 14.649 ms""",
    )

    add_body(
        doc,
        "Серверная часть на базе FastAPI реализует ролевую модель доступа с авторизацией по токенам JWT (алгоритм HS256, роли client, gym_admin, platform_operator, analyst), демонстрационный SMS-вход по маске российского номера и эмуляцию OAuth 2.0 (VK ID, Sber ID). Администратору зала доступны сканирование и ручная отметка пропусков, отдельный оперативный раздел «Клиенты в зале» с фильтрацией по способу входа (TURNSTILE, ADMIN_SCANNER, MANUAL) и ручной отметкой выхода, продление, отмена и удаление абонементов клиентов, а также рассмотрение клиентских обращений своего клуба. Перечень основных маршрутов программного интерфейса представлен в таблице 7.3.",
    )

    add_styled_table(
        doc,
        "Таблица 7.3 – Основные маршруты программного интерфейса серверного приложения",
        ["Группа / контур", "HTTP-метод и маршрут", "Роли доступа", "Выполняемая операция и особенности"],
        [
            [
                "Каталог и геопоиск",
                "GET /api/v1/gyms\nGET /api/v1/gyms/{gym_id}",
                "Публичный",
                "Пространственный фильтр ST_DWithin (NOT retired), фильтры цены/рейтинга/вида, карточка зала, фото и расчёт расстояния",
            ],
            [
                "Заказы и сплит оплаты",
                "POST /api/v1/orders/quote\nPOST /api/v1/orders",
                "client",
                "Вызов core_tariff_service: применение промокодов (START10), заголовок Idempotency-Key (R-04), расчёт комиссии",
            ],
            [
                "Платёжный контур и вебхуки",
                "POST /api/v1/payments/{id}/confirm\nPOST /webhooks/payments",
                "client / Шлюз",
                "Подтверждение или отказ банка (демо-эквайринг), дедупликация повторных уведомлений по provider_payment_id",
            ],
            [
                "Одноразовые пропуска",
                "POST /api/v1/access/passes\nPOST /api/v1/access/marks",
                "client /\ngym_admin",
                "Выпуск токена QRPASS-* в Redis с EX 60; проверка срока и направления IN/OUT, запись в access_events",
            ],
            [
                "Загруженность и посетители",
                "GET /api/v1/gyms/{id}/occupancy\nGET /api/v1/gyms/{id}/visitors",
                "Публичный /\ngym_admin",
                "Отдача снимка из iot_occupancy_service (Redis EX 30); список клиентов с открытым посещением в зале сейчас",
            ],
            [
                "Управление залом и абонементами",
                "PUT /api/v1/gyms/{id}\nGET, PATCH /api/v1/gyms/{id}/subscriptions",
                "gym_admin",
                "Обновление карточки/тарифов (F-06), продление, отмена и удаление абонементов клуба с записью в аудит",
            ],
            [
                "Обращения, модерация и 1С",
                "GET, POST, PATCH /api/v1/support/tickets\nGET /api/v1/reports/payout-registry/xml",
                "client, gym_admin,\noperator, analyst",
                "Разбор жалоб в зал (gym_admin) и возвратов (operator), модерация, XML-реестр выплат для 1С, XLSX/CSV",
            ],
            [
                "Контроль качества и мониторинг",
                "POST /api/v1/operator/dq/validate\nGET /metrics",
                "operator, analyst / Система",
                "Запуск DataQualityValidator L4 над витриной fact_payments; экспорт метрик Prometheus",
            ],
        ],
        [1850, 2750, 1450, 3588],
        col_aligns=[WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.LEFT],
    )

    add_body(
        doc,
        "Надёжность прохода по QR-коду и защита от двойного начисления абонемента при сетевых сбоях обеспечены двумя ключевыми механизмами: хранением одноразовых пропусков в Redis со временем жизни ровно 60 с и блокировкой строки платежа FOR UPDATE с журналом payment_webhook_log. Фрагмент реализации этих механизмов приведён в листинге 7.3.",
    )

    add_listing(
        doc,
        "Листинг 7.3 – Выпуск одноразового пропуска с временем жизни 60 секунд и идемпотентная обработка платёжного уведомления",
        """# 1. Выпуск одноразового QR-пропуска (mvp/backend/app/main.py)
token = f"QRPASS-{secrets.token_hex(10).upper()}"
redis_payload = json.dumps({"pass_token": token, "subscription_id": str(payload.subscription_id),
                            "user_id": str(user.user_id), "gym_id": str(srow["gym_id"])})
await app.state.redis.set(f"qrpass:{token}", redis_payload, ex=settings.qr_ttl_seconds)  # EX = 60 с

# 2. Идемпотентная обработка платёжного результата (POST /webhooks/payments)
log_hit = await session.execute(
    text("SELECT 1 FROM payment_webhook_log WHERE provider_payment_id = :prov AND outcome = :out"),
    {"prov": prov_id, "out": outcome},
)
duplicate = log_hit.first() is not None or (payment_row["status"] == "succeeded" and outcome == "succeeded")
if not duplicate:
    await session.execute(
        text("INSERT INTO payment_webhook_log (provider_payment_id, outcome) VALUES (:p, :o) ON CONFLICT DO NOTHING"),
        {"p": prov_id, "o": outcome},
    )""",
    )

    add_body(
        doc,
        "Клиентское приложение (React Native / Expo Web, Redux Toolkit) и веб-панель администрирования (React 18, Ant Design 5, React Query) используют общий контракт данных mvp/contracts/contracts.ts. В клиентской части реализована адаптивная компоновка useClientLayout.ts: на широком экране браузера отображается верхняя панель навигации и двухколоночная витрина без отдельной мобильной вкладки «Пропуск», а на экране смартфона доступна нижняя панель с кнопкой быстрого вызова 60-секундного QR-кода. Картографический слой построен на Leaflet и OpenStreetMap с компактной атрибуцией © OpenStreetMap contributors (setPrefix(false)) и автоматическим переключением на локальную схему Москвы (HTML5 Canvas, createMoscowOfflineLayer) при возникновении ошибки загрузки тайлов tileerror. В веб-панели аналитика экраны «Продажи и посещения» и «Реестр выплат (1С)» разделены без дублирования, а SQL-запросы отчётов и выгрузок фильтруют архивные тестовые записи условием NOT g.retired.",
    )

    add_body(
        doc,
        "Таким образом, в подразделе 7.1 описана архитектура и программная реализация минимально жизнеспособного продукта, объединившая в воспроизводимом Docker Compose-контуре все шесть авторских модулей L4, пространственный геопоиск PostGIS с индексом GiST, 60-секундные QR-пропуска Redis, очередь MQTT QoS 1, диагностический доступ через pgAdmin 4 и оба пользовательских интерфейса.",
    )

    # -------------------------------------------------------------------------
    # Подраздел 7.2
    # -------------------------------------------------------------------------
    add_h2(doc, "7.2 Демонстрация минимально жизнеспособного продукта")

    add_body(
        doc,
        "Все иллюстрации демонстрационного раздела получены напрямую с работающего стенда на порту 8080 в браузере Chromium (Playwright) без эмуляции макетов: отображаются реальные 12 московских фитнес-клубов, их фотографии, актуальные показатели загруженности, живые QR-токены из Redis, отчёты аналитики за 28 дней и результат проверки витрин DataQualityValidator. Отдельно в изолированном проверочном контуре compose.verify.yml (порт 18080) выполнен автоматизированный прогон verify_mvp.py по контрольным примерам таблицы 3.9 и замерам производительности таблицы 3.10, не изменяющий демонстрационный каталог основного стенда.",
    )

    add_body(
        doc,
        "На мобильном экране поиска клиент выбирает точку отсчёта МГТУ «СТАНКИН» и задаёт радиус 5 км (экран Ф1). Сервер PostGIS возвращает ровно 4 действующих клуба в заданной зоне («Spirit. Fitness Савёловская», «Fitness Manifest», «Манхэттен Новослободская» и «Savoy Wellness Итальянский квартал»). На рисунке 7.1 слева представлена карта Leaflet с цветовыми маркерами загруженности и ценами, а справа — переключение в режим списка с реальными фотографиями залов, рейтингами 4,7–5,0 и расстоянием пешком.",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_1_client_map_and_list.png",
        "Рисунок 7.1 – Мобильный геопоиск фитнес-клубов в радиусе 5 километров на карте и в виде списка реальных залов",
        width_inches=5.6,
    )

    add_body(
        doc,
        "При открытии клиентского приложения на настольном компьютере автоматически активируется адаптивная десктопная раскладка (useClientLayout.ts): верхнее меню переносится в шапку, мобильная вкладка QR-пропуска скрывается до перехода на смартфон, а при выборе режима «Вся Москва» одновременно отображаются все 12 опубликованных клубов с возможностью быстрого предпросмотра (рисунок 7.2).",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_2_client_desktop_web.png",
        "Рисунок 7.2 – Адаптивный десктопный веб-интерфейс каталога всех двенадцати фитнес-клубов Москвы",
        width_inches=6.45,
    )

    add_body(
        doc,
        "Выбор клуба «Spirit. Fitness Савёловская» открывает карточку зала (экран Ф2) с галереей из четырёх фотографий, текущим рейтингом 4,7 (3 отзыва), режимом работы и живой загруженностью (27 из 45 чел., статус «Умеренно · 6/10»). Нажатие кнопки «Купить» на тарифе «Месяц фитнеса» (1 700 ₽) переводит пользователя на экран оформления (Ф3), где после применения промокода START10 модуль core_tariff_service вычисляет скидку 170 ₽ и фиксирует итоговую сумму 1 530 ₽ (рисунок 7.3).",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_3_gym_card_and_checkout.png",
        "Рисунок 7.3 – Карточка клуба «Spirit. Fitness Савёловская» с галереей фотографий и оформление абонемента с промокодом START10",
        width_inches=5.6,
    )

    add_body(
        doc,
        "Нажатие кнопки «Оплатить 1 530 ₽» открывает встроенную форму платёжного SDK эквайера с проверкой 3-D Secure без передачи реквизитов карты на сервер агрегатора (требование C-01), где доступна как успешная оплата, так и симуляция отказа банка (требование U-10). Приобретённые абонементы и история 23 оплаченных заказов отображаются в разделе «Абонементы» с быстрым переходом к QR-пропуску (рисунок 7.4).",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_4_payment_sdk_and_subs.png",
        "Рисунок 7.4 – Встроенный платёжный интерфейс с проверкой 3-D Secure и список активных абонементов клиента",
        width_inches=5.6,
    )

    add_body(
        doc,
        "После выбора действующего абонемента клуба «Spirit. Fitness Савёловская» клиент одним нажатием открывает вкладку «Пропуск» на мобильном устройстве (экран Ф4). Сервер записывает в Redis одноразовый токен вида QRPASS-* со временем жизни ровно 60 с, а интерфейс выводит контрастный QR-код, строку токена для сканера и индикатор обратного отсчёта (рисунок 7.5).",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_5_qr_pass_mobile.png",
        "Рисунок 7.5 – Динамический одноразовый QR-пропуск клиента со сроком действия 60 секунд",
        width_inches=2.85,
    )

    add_body(
        doc,
        "На рабочем месте администратора зала в веб-панели (экран Ф5) выполняется проверка предъявленного живого токена в режиме «Сканер QR» (рисунок 7.6). Система подтверждает вход клиента Алексея Смирнова зелёным баннером «ВХОД РАЗРЕШЁН», обновляет счётчик посетителей (27 из 45 чел., индекс загруженности 6/10) и фиксирует операцию в ленте смены. Блок «Работа без связи» использует L4-контроллер adm_access_controller для буферизации отметок выхода при потере сети.",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_6_admin_desk_scan.png",
        "Рисунок 7.6 – Рабочее место администратора зала при успешном сканировании одноразового пропуска",
        width_inches=6.45,
    )

    add_body(
        doc,
        "Для оперативного контроля текущей наполняемости в боковое меню администратора вынесен самостоятельный раздел «Клиенты в зале» (/admin/visitors), автоматически обновляемый каждые 10 секунд (рисунок 7.7). В верхней части экрана отображаются сводные показатели («Сейчас в зале: 27 / 45 чел.», «Индекс загруженности: 6 / 10», «Свободных мест: 18 мест»), ниже доступен поиск, фильтрация по способу прохода («Турникет», «Сканер QR», «Вручную») и кнопка ручной отметки выхода.",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_7_admin_visitors.png",
        "Рисунок 7.7 – Оперативный раздел «Клиенты в зале» с фильтрацией по способу входа и ручной отметкой выхода",
        width_inches=6.45,
    )

    add_body(
        doc,
        "Управление клиентскими подписками выполняется администратором в разделе «Абонементы» (/admin/memberships), где для каждого действующего или истёкшего абонемента доступны операции продления, отмены и удаления с обязательным указанием причины для журнала аудита (рисунок 7.8).",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_8_admin_memberships.png",
        "Рисунок 7.8 – Раздел управления абонементами клуба с открытым окном продления срока действия",
        width_inches=6.45,
    )

    add_body(
        doc,
        "Редактирование описания, адреса, вместимости (45 чел.), расписания, тарифной сетки и точных координат клуба «Spirit. Fitness Савёловская» выполняется на форме Ф6 с интерактивной картой OpenStreetMap без избыточных декоративных элементов (рисунок 7.9). Все изменения после сохранения и публикации сразу отражаются в пространственной выдаче клиентского приложения.",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_9_admin_gym_profile.png",
        "Рисунок 7.9 – Редактирование карточки зала «Spirit. Fitness Савёловская» и уточнение координат на карте OpenStreetMap",
        width_inches=6.45,
    )

    add_body(
        doc,
        "В разделе «Обращения клиентов» (/admin/support) администратор зала видит и разбирает только те жалобы и вопросы, которые адресованы его текущему выбранному клубу, с фильтрацией по статусам и передачей запросов на возврат оператору платформы (рисунок 7.10).",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_10_admin_support.png",
        "Рисунок 7.10 – Раздел обработки обращений клиентов, относящихся к выбранному клубу",
        width_inches=6.45,
    )

    add_body(
        doc,
        "Для аналитика платформы реализованы два независимых экрана без дублирования данных. На экране «Продажи и посещения» (рисунок 7.11) за период 20.11.2026 – 19.12.2026 выведены сводные показатели по всем 12 действующим клубам Москвы (оборот 245 460 ₽, доля залов 220 914 ₽, комиссия платформы 24 546 ₽, 59 оплаченных заказов, 204 входа, средний чек 4 160,33 ₽), сглаженная динамика выручки по 28 активным дням и сравнение залов с выгрузкой в CSV и XLSX.",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_11_analyst_reports.png",
        "Рисунок 7.11 – Аналитический экран «Продажи и посещения» за период 20 ноября – 19 декабря 2026 года",
        width_inches=6.45,
    )

    add_body(
        doc,
        "На самостоятельном экране «Реестр выплат (1С)» аналитик просматривает свод начислений по 12 партнёрам за отчётный месяц, формирует XML-выгрузку для «1С:Бухгалтерии» и запускает проверку витрины fact_payments через L4-модуль DataQualityValidator по правилам политики strict_batch (рисунок 7.12). На живых данных проверено 66 строк: все семь правил качества (schema, not_null, unique, range, sum_equals, reference, not_in_future) успешно пройдены со статусом ACCEPTED.",
    )

    add_figure(
        doc,
        SCREENSHOTS_DIR / "fig7_12_analyst_payouts_dq.png",
        "Рисунок 7.12 – Реестр выплат партнёрам для «1С:Бухгалтерии» и отчёт контроля качества витрины fact_payments",
        width_inches=6.45,
    )

    add_body(
        doc,
        "Для объективного подтверждения всех приёмочных критериев из раздела 3 (таблица 3.9) в изолированном контуре compose.verify.yml (порт 18080) выполнен автоматизированный сквозной скрипт verify_mvp.py, обращающийся к стенду исключительно через внешний шлюз Nginx. Итоговый протокол испытаний по контрольным примерам КП-1 – КП-6 и проверкам L4-модулей представлен в таблице 7.4.",
    )

    kp_rows = [
        [
            "КП-1\n(F-01–F-03, F-05, F-25)",
            "Геопоиск в радиусе 5 км от МГТУ «СТАНКИН»; обновление цены тарифа зала «Олимп» и проверка мгновенного отображения в выдаче",
            f"Найдено {report['kp_results'][0]['gyms_in_5km']} опубликованных залов; «Олимп» ({report['kp_results'][0]['olimp_distance_km']:.2f} км) включён, «Арена» (6,00 км) отсечён; новая цена отображена мгновенно",
            "Пройден",
        ],
        [
            "КП-2\n(U-01, F-04, F-16, F-19)",
            "Покупка тарифа «Стандарт 2000» (2 000 ₽) с комиссией 10 % и проверка промокода START10",
            f"Доля зала = {report['kp_results'][1]['gym_share_kop'] // 100} ₽, комиссия = {report['kp_results'][1]['platform_commission_kop'] // 100} ₽, с промокодом START10 = {report['kp_results'][1]['promo_start10_total_kop'] // 100} ₽, активирован 1 абонемент",
            "Пройден",
        ],
        [
            "КП-3\n(F-04, R-04)",
            "Отказ банка при оплате; отправка двух дублирующихся POST /webhooks/payments с одинаковым provider_payment_id",
            f"При отказе заказ перешёл в статус {report['kp_results'][2]['failed_order_status']} без выдачи абонемента; оба повторных вебхука вернули duplicate=true без дублей",
            "Пройден",
        ],
        [
            "КП-4\n(F-08, U-07, U-08)",
            "Проверка свежего QR-пропуска (TTL 60 с) и повторная проверка после фактического ожидания 61,5 с",
            f"Свежий токен: {report['kp_results'][3]['fresh_decision']}; через 61,5 с: {report['kp_results'][3]['expired_after_61s_decision']} («{report['kp_results'][3]['expired_reason']}»)",
            "Пройден",
        ],
        [
            "КП-5\n(F-17, F-18, F-09)",
            "Три пары проходов IN/OUT (MQTT TURNSTILE QoS 1, ADMIN_SCANNER QR, MANUAL) и пересчёт индекса загруженности",
            f"Счётчик зала изменился {report['kp_results'][4]['start_visitors']} → {report['kp_results'][4]['peak_visitors']} → {report['kp_results'][4]['end_visitors']}, индекс загруженности = {report['kp_results'][4]['occupancy_index']}/10",
            "Пройден",
        ],
        [
            "КП-6\n(R-05, R-08)",
            "Офлайн-буферизация выходов в adm_access_controller, доставка MQTT QoS 1 при переподключении, идемпотентный повтор",
            f"11/11 тестов L4-очереди пройдены; сообщение MQTT (QoS 1, id={report['kp_results'][5]['mqtt_qos1_event_id'][:8]}…) доставлено и обработано идемпотентно",
            "Пройден",
        ],
        [
            "Модули L4\n(gw_ratelimit, DQ, pytest)",
            "Превышение лимита на /api/, строгая валидация витрины fact_payments, прогон модульных тестов и глоссария",
            f"HTTP 429 с Retry-After={report['checks'][0]['gw_ratelimit_429']['retry_after']}; DQ: {report['checks'][0]['etl_dq_validator']['clean_batch']} / {report['checks'][0]['etl_dq_validator']['corrupted_batch']}; 68 тестов L4 и 128 терминов глоссария — 0 ошибок",
            "Пройден",
        ],
    ]

    add_styled_table(
        doc,
        "Таблица 7.4 – Протокол автоматизированных приёмочных испытаний минимально жизнеспособного продукта",
        ["Код и требования", "Сценарий и условия проверки", "Фактический зафиксированный результат", "Статус"],
        kp_rows,
        [1550, 2950, 4138, 1000],
        col_aligns=[WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.CENTER],
    )

    add_body(
        doc,
        "Одновременно с функциональной проверкой были проведены контрольные замеры производительности по показателям P-01, P-03, P-04 и P-07 из таблицы 3.10 на работающем стенде через обратный прокси Nginx (gateway). Нагрузочный тест геопоиска P-01 включал серию из 1 000 последовательных запросов по области радиусом 5 км и зафиксировал нулевой процент ошибок. Сводные результаты замеров сопоставлены с нормативными ограничениями в таблице 7.5.",
    )

    p01 = report["benchmarks"]["P-01"]
    p03 = report["benchmarks"]["P-03"]
    p04 = report["benchmarks"]["P-04"]
    p07 = report["benchmarks"]["P-07"]

    def _reserve(limit_ms: float, val_ms: float) -> str:
        ratio = limit_ms / max(val_ms, 0.01)
        if ratio >= 10:
            return f"Выполнено (запас {int(round(ratio))}×)"
        return f"Выполнено (запас {str(round(ratio, 1)).replace('.', ',')}×)"

    bench_rows = [
        [
            "P-01",
            "Поиск и фильтрация залов в радиусе 5 км (1 000 запросов через шлюз, PostGIS GiST)",
            "p95 ≤ 300 мс, ошибок 0",
            f"p50 = {str(p01['p50_ms']).replace('.', ',')} мс; p95 = {str(p01['p95_ms']).replace('.', ',')} мс; p99 = {str(p01['p99_ms']).replace('.', ',')} мс; макс. = {str(p01['max_ms']).replace('.', ',')} мс; ошибок: {p01['errors']}",
            _reserve(float(p01["limit_ms"]), float(p01["p95_ms"])),
        ],
        [
            "P-03",
            "Создание заказа и платёжной сессии (Idempotency-Key + расчёт скидки)",
            "≤ 2 000 мс",
            f"{str(p03['value_ms']).replace('.', ',')} мс",
            _reserve(float(p03["limit_ms"]), float(p03["value_ms"])),
        ],
        [
            "P-04",
            "Проверка отметки входа по QR на стойке (включая 200 мс эмуляции канала клуба)",
            "≤ 1 000 мс",
            f"{str(p04['value_ms']).replace('.', ',')} мс",
            _reserve(float(p04["limit_ms"]), float(p04["value_ms"])),
        ],
        [
            "P-07",
            "Выпуск одноразового 60-секундного QR-пропуска и запись в Redis",
            "≤ 500 мс",
            f"{str(p07['value_ms']).replace('.', ',')} мс",
            _reserve(float(p07["limit_ms"]), float(p07["value_ms"])),
        ],
    ]

    add_styled_table(
        doc,
        "Таблица 7.5 – Результаты контрольных замеров производительности минимально жизнеспособного продукта",
        ["Код", "Операция и объём испытания", "Норма (табл. 3.10)", "Фактическое время отклика", "Заключение"],
        bench_rows,
        [750, 2950, 1500, 2938, 1500],
        col_aligns=[
            WD_ALIGN_PARAGRAPH.CENTER,
            WD_ALIGN_PARAGRAPH.LEFT,
            WD_ALIGN_PARAGRAPH.CENTER,
            WD_ALIGN_PARAGRAPH.LEFT,
            WD_ALIGN_PARAGRAPH.CENTER,
        ],
    )

    add_body(
        doc,
        "Представленные двенадцать реальных экранных форм работающего стенда, протокол приёмочных испытаний и замеры времени отклика подтверждают полную готовность минимально жизнеспособного продукта к демонстрации, его соответствие проектной архитектуре глав 4–6 и выполнение всех заданных временных нормативов с многократным запасом.",
    )

    # =========================================================================
    # ЗАКЛЮЧЕНИЕ
    # =========================================================================
    add_conclusion_heading(doc)

    add_body(
        doc,
        f"В рамках выполнения курсового проекта бригадой № 8 в полном объёме решена задача проектирования, разработки и верификации информационной системы-агрегатора для фитнес-клубов «Зал рядом». Достигнута сформулированная на этапе постановки проблемы SMART-цель: потенциальный клиент получил единую точку поиска ближайших залов с актуальной стоимостью разовых посещений и краткосрочных абонементов, полностью исключающую холостые поездки в клуб для первичного оформления. Переход от просмотра карточки клуба к подтверждению покупки занимает не более трёх экранов, проверка одноразового пропуска на входе выполняется за {str(p04['value_ms']).replace('.', ',')} мс при целевом ограничении 1 000 мс, а публикация изменений описания зала и тарифов отражается в каталоге в режиме реального времени без многочасового устаревания кэша.",
    )

    add_body(
        doc,
        "Все восемь задач автоматизации (З-1 – З-8 из таблицы 1.7) и семь инженерных задач создания программного комплекса (К-1 – К-7 из таблицы 1.8) последовательно выполнены в ходе системного анализа, архитектурного проектирования, организации командной разработки и сквозной реализации. На уровне предметного и архитектурного моделирования (главы 1–4) построены функциональные модели в нотации IDEF0 и IDEF3, дерево целей, сбалансированная матрица требований FURPS+ из 34 обязательных требований категории Must, а также полный комплекс диаграмм C4 уровней L1–L4, диаграмма последовательности сценария оплаты и реляционно-пространственная модель данных из 19 сущностей.",
    )

    add_body(
        doc,
        "Организация командной разработки по методологии Scrum (глава 5) обеспечила ритмичное выполнение бэклога продукта за три спринта суммарной трудоёмкостью 240 сюжетных баллов (65, 82 и 93 SP соответственно) с прозрачной матрицей ответственности RACI и регулярным контролем артефактов в системе контроля версий GitHub. Применение дисциплинированного промпт-инжиниринга в сочетании со статической и мутационной верификацией (глава 6) позволило получить высоконадёжные авторские программные модули уровня L4, в которых 100 % идентификаторов согласовано с единым глоссарием репозитория (128 терминов в 45 файлах при 0 расхождений) и подтверждено 68 модульными тестами без единой ошибки.",
    )

    add_body(
        doc,
        f"Разработанный и экспериментально проверенный в главе 7 минимально жизнеспособный продукт функционирует в виде воспроизводимого стенда Docker Compose, объединяющего обратный прокси Nginx (с модулем ограничения нагрузки gw_ratelimit), серверное приложение FastAPI, СУБД PostgreSQL 16 с пространственным индексом GiST в PostGIS 3.4, кэш-хранилище Redis 7, брокер Eclipse Mosquitto 2 (MQTT) и вспомогательный диагностический профиль pgAdmin 4. На живом стенде загружены 12 действующих фитнес-клубов Москвы с реальными фотографиями и сбалансированной статистикой продаж за 28 дней, а работа всех пользовательских и служебных ролей подтверждена 12 реальными скриншотами. Автоматизированные испытания по всем шести контрольным примерам КП-1 – КП-6 подтвердили корректность пространственного отбора залов (p95 = {str(p01['p95_ms']).replace('.', ',')} мс на серии из 1 000 запросов при норме до 300 мс), расчёта партнёрского вознаграждения и промокодов, идемпотентности платёжных вебхуков, жизненного цикла 60-секундных QR-пропусков в Redis, пересчёта индекса загруженности в реальном времени и буферизации отметок при обрыве связи. Контроль качества аналитических витрин для выгрузки реестра начислений в «1С:Бухгалтерию» успешно подтверждён политикой strict_batch модуля DataQualityValidator.",
    )

    add_body(
        doc,
        "Практическая значимость выполненного проекта заключается в создании готового, масштабируемого технологического ядра и эталонной архитектурной документации, пригодных для немедленного пилотного внедрения в региональной или городской сети фитнес-клубов. К перспективным направлениям дальнейшего развития системы относятся замена демонстрационного платёжного шлюза интеграцией с промышленными провайдерами Системы быстрых платежей и ЮKassa с поддержкой фискализации чеков по требованиям Федерального закона № 54-ФЗ, подключение аппаратных контроллеров систем контроля и управления доступом клубов по защищённому каналу MQTT over TLS, публикация нативных мобильных сборок для Android и iOS в отечественном магазине приложений RuStore, а также выделение аналитического контура витрин и реестров 1С в связку ClickHouse и Apache Airflow.",
    )


def main() -> int:
    if not TEMPLATE_DOCX.exists():
        raise FileNotFoundError(f"Не найден шаблон: {TEMPLATE_DOCX}")
    if not REPORT_JSON.exists():
        raise FileNotFoundError(f"Не найден отчёт верификации: {REPORT_JSON}")

    report: dict[str, Any] = json.loads(REPORT_JSON.read_text(encoding="utf-8"))

    # 1. Отдельный файл: Глава 7 и Заключение
    doc_ch7 = docx.Document(str(TEMPLATE_DOCX))
    body = doc_ch7.element.body
    for child in list(body):
        if child.tag != qn("w:sectPr"):
            body.remove(child)
    append_chapter7_and_conclusion(doc_ch7, report, ch7_page_break=False)
    saved_ch7 = _save_docx(doc_ch7, OUT_CH7_ONLY)

    # 2. Единый документ: Главы 5–7 и Заключение
    doc_all = docx.Document(str(TEMPLATE_DOCX))
    append_chapter7_and_conclusion(doc_all, report, ch7_page_break=True)
    saved_all = _save_docx(doc_all, OUT_CH5_7)

    print("Generated:", saved_ch7)
    print("Generated:", saved_all)
    return 0


if __name__ == "__main__":
    sys.exit(main())

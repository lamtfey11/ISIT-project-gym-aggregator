# Протокол приёмочных испытаний и замеров производительности MVP

## Контрольные примеры (Таблица 3.9)

| Код | Сценарий | Статус | Ключевые факты |
|---|---|---|---|
| КП-1 | Витрина и поиск (F-01–F-03, F-05, F-25) | PASSED | olimp_distance_km=4.0, gyms_in_5km=7, arena_6km_excluded=True |
| КП-2 | Оформление покупки и сплит (U-01, F-04, F-16, F-19) | PASSED | total_kop=200000, gym_share_kop=180000, platform_commission_kop=20000, promo_start10_total_kop=180000 |
| КП-3 | Отказ банка и повторный webhook (F-04, R-04) | PASSED | failed_order_status=failed, duplicate_webhook_1=True, duplicate_webhook_2=True |
| КП-4 | Проверка QR-пропуска (F-08, U-07, U-08) | PASSED | fresh_decision=ALLOWED, expired_after_61s_decision=DENIED, expired_reason=Вход запрещён: срок действия кода истёк (60 с) |
| КП-5 | Учёт посещений и индекс загруженности (F-17, F-18, F-09) | PASSED | start_visitors=8, peak_visitors=9, end_visitors=8, occupancy_index=3 |
| КП-6 | Потеря связи: офлайн-буфер R-08 и MQTT QoS 1 (R-05) | PASSED | l4_controller_tests=PASSED, mqtt_qos1_event_id=62801efc-baf6-4527-88a9-441a62121c32, offline_flush_idempotency=PASSED |

## Бенчмарки производительности (Таблица 3.10)

| Показатель | Результат | Норматив | Статус |
|---|---|---|---|
| P-01 (1000 геозапросов PostGIS GiST) | p50=10.18 мс, p95=14.26 мс, max=67.46 мс | p95 <= 300 мс | PASSED |
| P-03 (заказ + платёжная сессия) | 35.20 мс | <= 2000 мс | PASSED |
| P-04 (проверка QR + 200 мс канал) | 233.60 мс | <= 1000 мс | PASSED |
| P-07 (выдача QR в Redis EX 60) | 11.32 мс | <= 500 мс | PASSED |
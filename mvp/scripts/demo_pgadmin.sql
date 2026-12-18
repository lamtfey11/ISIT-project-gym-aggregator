-- Выберите один запрос и нажмите F5. Все три запроса только читают данные.

-- 1. Витрина: активные тарифы и фотографии из карточек клубов.
SELECT g.name AS "Клуб", g.address AS "Адрес",
       jsonb_array_length(g.photos) AS "Фото",
       count(t.tariff_id) AS "Тарифы", min(t.price_kop) / 100.0 AS "Цена от, ₽"
FROM gyms g LEFT JOIN tariffs t ON t.gym_id = g.gym_id AND t.is_active
WHERE NOT g.retired AND g.status = 'published'
GROUP BY g.gym_id ORDER BY g.name;

-- 2. PostGIS: поиск в радиусе 3 км от точки СТАНКИН, как в приложении.
WITH origin AS (SELECT ST_SetSRID(ST_MakePoint(37.5944, 55.7897), 4326)::geography AS point)
SELECT g.name AS "Клуб", round(ST_Distance(g.location, o.point)) AS "Расстояние, м"
FROM gyms g CROSS JOIN origin o
WHERE NOT g.retired AND g.status = 'published' AND ST_DWithin(g.location, o.point, 3000)
ORDER BY 2;

-- 3. Последние покупки: заказ → оплата → выдача абонемента, без данных клиентов.
SELECT o.created_at AS "Заказ создан", g.name AS "Клуб", t.title AS "Тариф",
       p.amount_kop / 100.0 AS "Оплата, ₽", p.gym_share_kop / 100.0 AS "Залу, ₽",
       p.platform_commission_kop / 100.0 AS "Платформе, ₽",
       p.status AS "Платёж", s.status AS "Абонемент"
FROM orders o JOIN gyms g USING (gym_id) JOIN tariffs t ON t.tariff_id = o.tariff_id
LEFT JOIN payments p ON p.order_id = o.order_id
LEFT JOIN subscriptions s ON s.order_id = o.order_id
WHERE NOT g.retired ORDER BY o.created_at DESC LIMIT 10;

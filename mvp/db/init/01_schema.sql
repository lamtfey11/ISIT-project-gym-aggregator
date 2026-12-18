-- Инициализация схемы PostgreSQL 16 + PostGIS 3.4 для стенда ИС «Зал рядом»
-- Соответствует ER-диаграмме (рисунок 4.9) и контрактам L4.

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS users (
    user_id UUID PRIMARY KEY,
    phone VARCHAR(32) NOT NULL UNIQUE,
    full_name VARCHAR(160) NOT NULL,
    email VARCHAR(160),
    role VARCHAR(32) NOT NULL,
    avatar_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_gyms (
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    gym_id UUID NOT NULL,
    PRIMARY KEY (user_id, gym_id)
);

CREATE TABLE IF NOT EXISTS sms_codes (
    phone VARCHAR(32) PRIMARY KEY,
    code VARCHAR(16) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS partners (
    partner_id UUID PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    inn VARCHAR(20) NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_types (
    id VARCHAR(32) PRIMARY KEY,
    slug VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL
);

CREATE TABLE IF NOT EXISTS gyms (
    gym_id UUID PRIMARY KEY,
    partner_id UUID NOT NULL REFERENCES partners(partner_id),
    name VARCHAR(200) NOT NULL,
    description TEXT NOT NULL,
    address VARCHAR(300) NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lon DOUBLE PRECISION NOT NULL,
    location GEOGRAPHY(Point, 4326) NOT NULL,
    phone VARCHAR(32) NOT NULL,
    capacity INTEGER NOT NULL CHECK (capacity >= 1),
    access_mode VARCHAR(32) NOT NULL DEFAULT 'scanner',
    occupancy_strategy VARCHAR(64) NOT NULL DEFAULT 'visit_timeout',
    connected_since TIMESTAMPTZ NOT NULL DEFAULT (NOW() - INTERVAL '30 days'),
    status VARCHAR(32) NOT NULL DEFAULT 'draft',
    opening_time VARCHAR(16) NOT NULL DEFAULT '07:00',
    closing_time VARCHAR(16) NOT NULL DEFAULT '23:00',
    amenities JSONB NOT NULL DEFAULT '[]'::jsonb,
    photos JSONB NOT NULL DEFAULT '[]'::jsonb,
    moderation_comment TEXT
);

ALTER TABLE gyms ADD COLUMN IF NOT EXISTS retired BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE gyms ADD COLUMN IF NOT EXISTS search_area TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_gyms_location_gist ON gyms USING GIST (location);
CREATE INDEX IF NOT EXISTS idx_gyms_status ON gyms (status);

CREATE TABLE IF NOT EXISTS gym_activity_types (
    gym_id UUID NOT NULL REFERENCES gyms(gym_id) ON DELETE CASCADE,
    activity_slug VARCHAR(64) NOT NULL REFERENCES activity_types(slug),
    PRIMARY KEY (gym_id, activity_slug)
);

CREATE TABLE IF NOT EXISTS schedule_slots (
    slot_id UUID PRIMARY KEY,
    gym_id UUID NOT NULL REFERENCES gyms(gym_id) ON DELETE CASCADE,
    title VARCHAR(160) NOT NULL,
    coach_name VARCHAR(160),
    day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    start_time VARCHAR(16) NOT NULL,
    end_time VARCHAR(16) NOT NULL,
    activity_slug VARCHAR(64) NOT NULL,
    capacity INTEGER NOT NULL CHECK (capacity >= 1)
);

CREATE TABLE IF NOT EXISTS reviews (
    review_id UUID PRIMARY KEY,
    gym_id UUID NOT NULL REFERENCES gyms(gym_id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(user_id),
    author_name VARCHAR(160) NOT NULL,
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment TEXT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'pending',
    moderator_comment TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS placement_terms (
    gym_id UUID PRIMARY KEY REFERENCES gyms(gym_id) ON DELETE CASCADE,
    model VARCHAR(40) NOT NULL,
    commission_rate NUMERIC(6, 4) NOT NULL DEFAULT 0,
    minimum_fee_kop BIGINT NOT NULL DEFAULT 0,
    monthly_fee_kop BIGINT NOT NULL DEFAULT 0,
    valid_from DATE NOT NULL,
    valid_to DATE
);

CREATE TABLE IF NOT EXISTS tariffs (
    tariff_id UUID PRIMARY KEY,
    gym_id UUID NOT NULL REFERENCES gyms(gym_id) ON DELETE CASCADE,
    title VARCHAR(160) NOT NULL,
    description TEXT,
    price_kop BIGINT NOT NULL CHECK (price_kop >= 1),
    duration_days INTEGER NOT NULL CHECK (duration_days >= 1),
    visits_total INTEGER,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_tariffs_gym_active ON tariffs (gym_id, is_active);

CREATE TABLE IF NOT EXISTS promo_codes (
    code VARCHAR(64) PRIMARY KEY,
    percent_off INTEGER NOT NULL CHECK (percent_off BETWEEN 1 AND 90),
    valid_until DATE NOT NULL,
    max_discount_kop BIGINT
);

CREATE TABLE IF NOT EXISTS orders (
    order_id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(user_id),
    gym_id UUID NOT NULL REFERENCES gyms(gym_id),
    tariff_id UUID NOT NULL REFERENCES tariffs(tariff_id),
    list_price_kop BIGINT NOT NULL,
    discount_kop BIGINT NOT NULL,
    total_kop BIGINT NOT NULL,
    gym_share_kop BIGINT NOT NULL,
    platform_commission_kop BIGINT NOT NULL,
    pricing_strategy VARCHAR(64) NOT NULL,
    commission_strategy VARCHAR(64) NOT NULL,
    status VARCHAR(32) NOT NULL,
    idempotency_key VARCHAR(160) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS payments (
    payment_id UUID PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
    amount_kop BIGINT NOT NULL,
    gym_share_kop BIGINT NOT NULL,
    platform_commission_kop BIGINT NOT NULL,
    status VARCHAR(32) NOT NULL,
    confirmation_token VARCHAR(160) NOT NULL,
    provider_payment_id VARCHAR(160) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_webhook_log (
    provider_payment_id VARCHAR(160) NOT NULL,
    outcome VARCHAR(32) NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (provider_payment_id, outcome)
);

CREATE TABLE IF NOT EXISTS subscriptions (
    subscription_id UUID PRIMARY KEY,
    order_id UUID NOT NULL UNIQUE REFERENCES orders(order_id),
    user_id UUID NOT NULL REFERENCES users(user_id),
    gym_id UUID NOT NULL REFERENCES gyms(gym_id),
    tariff_title VARCHAR(160) NOT NULL,
    status VARCHAR(32) NOT NULL,
    valid_from DATE NOT NULL,
    valid_to DATE NOT NULL,
    visits_total INTEGER,
    visits_left INTEGER,
    activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS access_events (
    visit_event_id UUID PRIMARY KEY,
    gym_id UUID NOT NULL REFERENCES gyms(gym_id),
    user_id UUID NOT NULL,
    user_name VARCHAR(160) NOT NULL,
    subscription_id UUID,
    direction VARCHAR(8) NOT NULL,
    source VARCHAR(32) NOT NULL,
    decision VARCHAR(16) NOT NULL,
    reason TEXT,
    note TEXT,
    idempotency_key UUID,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (gym_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_access_events_gym_time ON access_events (gym_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS occupancy_history (
    snapshot_id BIGSERIAL PRIMARY KEY,
    gym_id UUID NOT NULL REFERENCES gyms(gym_id) ON DELETE CASCADE,
    status VARCHAR(32) NOT NULL,
    visitors INTEGER,
    occupancy_index SMALLINT,
    strategy_name VARCHAR(64),
    calculated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_occupancy_history_gym_time ON occupancy_history (gym_id, calculated_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
    ticket_id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(user_id),
    gym_id UUID,
    order_id UUID,
    subject VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    status VARCHAR(32) NOT NULL,
    request_refund BOOLEAN NOT NULL DEFAULT FALSE,
    resolution_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
    notification_id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    kind VARCHAR(32) NOT NULL,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_log (
    log_id UUID PRIMARY KEY,
    gym_id UUID NOT NULL,
    actor_user_id UUID NOT NULL,
    actor_name VARCHAR(160) NOT NULL,
    actor_role VARCHAR(32) NOT NULL,
    action VARCHAR(64) NOT NULL,
    details TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS domain_events (
    event_id UUID PRIMARY KEY,
    event_type VARCHAR(64) NOT NULL,
    producer VARCHAR(64) NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    payload JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS payout_statuses (
    partner_id UUID NOT NULL,
    period_month VARCHAR(16) NOT NULL,
    status VARCHAR(32) NOT NULL,
    PRIMARY KEY (partner_id, period_month)
);

-- Повторный запуск не должен восстанавливать фотографии, удалённые администратором.
CREATE TABLE IF NOT EXISTS catalog_updates (
    name TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

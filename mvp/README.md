# MVP стенд «Зал рядом»

Сквозной стенд информационной системы-агрегатора для фитнес-клубов (ветка `mvp`). Готовые сборки клиентского приложения и веб-панели уже включены в Git — для запуска нужен только **Docker Desktop** (режим Linux-контейнеров).

## Быстрый старт (из корня репозитория)

```powershell
git checkout mvp
cd mvp
docker compose up -d --build --wait
docker compose ps -a
```

Команда поднимает **все 6 контейнеров** (флаг `-d` — одна буква, `--profile tools` не требуется):

| Контейнер | Назначение | Адрес / порт |
|---|---|---|
| `fitagg-gateway` | Nginx + njs (`gw_ratelimit`), клиент и веб-панель | `http://127.0.0.1:8080/` |
| `fitagg-backend` | FastAPI + L4-модули + MQTT-воркер | `http://127.0.0.1:8000/` |
| `fitagg-db` | PostgreSQL 16 + PostGIS 3.4 | `127.0.0.1:15432` (внутри сети `db:5432`) |
| `fitagg-redis` | Redis 7 (60-секундные QR-пропуска и кэш) | только внутри сети Docker (`redis:6379`) |
| `fitagg-mosquitto` | Eclipse Mosquitto 2 (MQTT) | только внутри сети Docker (`mosquitto:1883`) |
| `fitagg-pgadmin` | pgAdmin 4 (`dpage/pgadmin4:9.17`) | `http://127.0.0.1:5051/` |

## Основные адреса после запуска (`healthy`)

- **Клиентское приложение:** http://127.0.0.1:8080/
- **Веб-панель сотрудников:** http://127.0.0.1:8080/admin/
- **Swagger API / health-check:** http://127.0.0.1:8080/docs · http://127.0.0.1:8080/api/v1/health · http://127.0.0.1:8000/api/v1/health
- **pgAdmin 4:** http://127.0.0.1:5051/ — `Servers → Зал рядом → Databases → fitagg` (пароль PostgreSQL: `fitagg_pass`, готовые read-only запросы лежат в `scripts/demo_pgadmin.sql`)

## Если порт уже занят

Локальные PostgreSQL (`5432`), Redis (`6379`) и Mosquitto (`1883`) на хосте **не конфликтуют** со стендом. Если заняты `8080`, `8000`, `5051` или `15432`, задайте переменные окружения перед запуском:

```powershell
$env:GATEWAY_PORT = 8081
$env:BACKEND_PORT = 8001
$env:PGADMIN_PORT = 5052
$env:POSTGRES_PORT = 15433
docker compose up -d --build --wait
```

## Диагностика

```powershell
docker compose logs --tail 50 db backend gateway pgadmin
```

Подробное описание каталога, фото и отдельного контура автопроверки (`compose.verify.yml`, порт `18080`) см. в [docs/catalog.md](./docs/catalog.md).

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    L4_ROOT=/app/L4 \
    PYTHONPATH=/app/L4/contracts/python:/app/L4/kutenkov/core_tariff_service/src:/app/L4/lisov/iot_occupancy_service/src:/app/L4/erendzhenova/etl_dq_validator/src

WORKDIR /app/backend

COPY mvp/backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY src/local/L4 /app/L4
COPY mvp/db /app/db
COPY mvp/backend /app/backend
# Оригиналы для каталога. Клуб №10 остаётся с иллюстрацией.
COPY mvp/docs/photo-review/[1-9]-* mvp/docs/photo-review/1[12]-* /app/docs/photo-review/

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

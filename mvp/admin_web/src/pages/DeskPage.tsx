/** Экран Ф5 «Стойка администратора»: сканирование QR-пропусков, ручная отметка и индекс загруженности. */

import { VisitorsDrawer } from "../components/VisitorsDrawer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircleFilled,
  CloseCircleFilled,
  CloudSyncOutlined,
  DisconnectOutlined,
  ExclamationCircleFilled,
  GatewayOutlined,
  ReloadOutlined,
  ScanOutlined,
  SearchOutlined,
  TeamOutlined,
  UserSwitchOutlined,
  WifiOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Input,
  List,
  Progress,
  Row,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
  type InputRef,
} from "antd";
import type { AccessEventDto, GymClientSearchItemDto } from "@contracts/api";
import type { Direction } from "@contracts/contracts";
import { apiClient, extractApiErrorMessage, httpAccessApi } from "../infrastructure/apiClient";
import {
  sessionPendingStore,
  setSimulateOffline,
  setSimulateRateLimit,
  useAppDispatch,
  useAppSelector,
} from "../infrastructure/store";
import {
  AccessController,
  ManualMarkStrategy,
  OnlineOnlyDelivery,
  QueueExitsOfflineDelivery,
  ScanMarkStrategy,
  type MarkOutcome,
} from "../modules/adm_access_controller";
import { formatDate, formatDateTime, getOccupancyBadge } from "../utils/format";

const { Title, Text } = Typography;

const MANUAL_NOTE_PRESETS = [
  "QR не сгенерировался",
  "Сел телефон на выходе",
  "Сбой сканера у стойки",
];

function nextId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "00000000-0000-4000-8000-" + Date.now().toString(16).padStart(12, "0").slice(-12);
}

export function DeskPage() {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();

  const user = useAppSelector((s) => s.auth.user);
  const selectedGymId = useAppSelector((s) => s.ui.selectedGymId);
  const simulateOffline = useAppSelector((s) => s.ui.simulateOffline);
  const simulateRateLimit = useAppSelector((s) => s.ui.simulateRateLimit);
  const accessState = useAppSelector((s) => s.access);

  const gymId = selectedGymId ?? user?.gym_ids[0] ?? null;

  const [scanInput, setScanInput] = useState("");
  const [clientQuery, setClientQuery] = useState("");
  const [selectedClient, setSelectedClient] = useState<GymClientSearchItemDto | null>(null);
  const [manualNote, setManualNote] = useState("");
  const [mqttUserId, setMqttUserId] = useState<string | undefined>(undefined);

  const scanInputRef = useRef<InputRef>(null);

  const controller = useMemo(
    () =>
      new AccessController(
        [new ScanMarkStrategy(), new ManualMarkStrategy()],
        new QueueExitsOfflineDelivery(),
        httpAccessApi,
        sessionPendingStore,
        { next: nextId },
        { nowIso: () => new Date().toISOString() },
        (action) => dispatch(action),
      ),
    [dispatch],
  );

  const focusScanner = useCallback(() => {
    window.setTimeout(() => {
      scanInputRef.current?.focus();
    }, 30);
  }, []);

  useEffect(() => {
    if (accessState.mode === "scan") {
      focusScanner();
    }
  }, [accessState.mode, accessState.direction, gymId, focusScanner]);

  const { data: occupancy, isFetching: occLoading, refetch: refetchOccupancy } = useQuery({
    queryKey: ["gym-occupancy", gymId],
    queryFn: () => apiClient.gyms.getOccupancy(gymId!),
    enabled: Boolean(gymId),
    refetchInterval: 30000,
  });

  const { data: clients = [], isFetching: clientsLoading } = useQuery({
    queryKey: ["gym-clients", gymId, clientQuery],
    queryFn: () => apiClient.gyms.searchClients(gymId!, clientQuery),
    enabled: Boolean(gymId),
  });

  useEffect(() => {
    if (!clients.some(c => c.user_id === mqttUserId)) {
      const activeClient = clients.find((c) => c.subscription_status === "active") ?? clients[0];
      setMqttUserId(activeClient?.user_id ?? "");
    }
  }, [clients, mqttUserId]);

  const { data: serverEvents = [], refetch: refetchEvents } = useQuery({
    queryKey: ["gym-access-events", gymId],
    queryFn: () => apiClient.gyms.listAccessEvents(gymId!, 25),
    enabled: Boolean(gymId),
  });

  const invalidateAfterMark = useCallback(() => {
    if (!gymId) return;
    void queryClient.invalidateQueries({ queryKey: ["gym-occupancy", gymId] });
    void queryClient.invalidateQueries({ queryKey: ["gym-access-events", gymId] });
    void queryClient.invalidateQueries({ queryKey: ["gym-clients", gymId] });
    void queryClient.invalidateQueries({ queryKey: ["gym-visitors", gymId] });
  }, [gymId, queryClient]);

  const handleScanSubmit = async () => {
    if (!gymId) {
      message.warning("Выберите активный зал в верхней панели");
      return;
    }
    const outcome = await controller.submit({
      gymId,
      direction: accessState.direction,
      passToken: scanInput,
    });
    setScanInput("");
    focusScanner();
    if (outcome.status === "ALLOWED") {
      invalidateAfterMark();
    }
  };

  const handleManualSubmit = async () => {
    if (!gymId) {
      message.warning("Выберите активный зал в верхней панели");
      return;
    }
    const outcome = await controller.submit({
      gymId,
      direction: accessState.direction,
      userId: selectedClient?.user_id,
      note: manualNote,
    });
    if (outcome.status === "ALLOWED") {
      setManualNote("");
      invalidateAfterMark();
    }
  };

  const flushMutation = useMutation({
    mutationFn: () => controller.flushPending(),
    onSuccess: (sent) => {
      if (sent > 0) {
        message.success(`Отправлено накопленных отметок выхода: ${sent}`);
        invalidateAfterMark();
      } else {
        message.info("Очередь не отправлена: проверьте связь или дождитесь окончания блокировки");
      }
    },
  });

  const mqttSimulateMutation = useMutation({
    mutationFn: (direction: Direction) =>
      apiClient.iot.simulateTurnstile({
        gym_id: gymId!,
        user_id: mqttUserId ?? clients[0]?.user_id ?? "",
        direction,
      }),
    onSuccess: (res) => {
      if (res.decision === "ALLOWED") {
        message.success(`MQTT ${res.topic}: ${res.direction} разрешён (индекс ${res.occupancy_index ?? "—"}/10)`);
      } else {
        message.warning(`MQTT ${res.topic}: отказ (${res.reason ?? "нет активного абонемента"})`);
      }
      invalidateAfterMark();
    },
    onError: (err) => {
      message.error(extractApiErrorMessage(err));
    },
  });

  const handleDeliveryPolicyChange = (val: string) => {
    controller.useDeliveryPolicy(
      val === "queue_exits_offline" ? new QueueExitsOfflineDelivery() : new OnlineOnlyDelivery(),
    );
  };

  if (!gymId) {
    return (
      <Alert
        type="info"
        showIcon
        message="Нет доступных залов"
        description="Создайте карточку зала в разделе «Карточка и тарифы»."
      />
    );
  }

  const occBadge = getOccupancyBadge(occupancy?.index ?? null);
  const occPercent =
    occupancy && occupancy.visitors !== null && occupancy.capacity > 0
      ? Math.min(100, Math.round((occupancy.visitors / occupancy.capacity) * 100))
      : 0;

  const last = accessState.last;

  const renderVerdictBanner = (outcome: MarkOutcome | null) => {
    if (!outcome) {
      return (
        <div className="desk-verdict-banner desk-verdict-idle">
          <Space size="middle">
            <ScanOutlined style={{ fontSize: 32, opacity: 0.7 }} />
            <div>
              <Title level={4} style={{ margin: 0 }}>
                Ожидание сканирования QR-пропуска
              </Title>
              <Text type="secondary">
                Поле ввода сканера в фокусе. Наведите ручной сканер на экран клиента или переключитесь в ручной режим.
              </Text>
            </div>
          </Space>
        </div>
      );
    }

    if (outcome.status === "ALLOWED") {
      const headline = outcome.direction === "IN" ? "ВХОД РАЗРЕШЁН" : "ВЫХОД ОТМЕЧЕН";
      return (
        <div className="desk-verdict-banner desk-verdict-allowed">
          <Space size="middle" align="start">
            <CheckCircleFilled style={{ fontSize: 40, color: "#10b981" }} />
            <div>
              <Title level={3} style={{ margin: 0, color: "inherit" }}>
                {headline}
              </Title>
              <Text style={{ fontSize: 16, color: "inherit" }}>
                {outcome.message} · Способ: {outcome.method === "SCAN" ? "Сканер QR" : "Ручная отметка"}
              </Text>
            </div>
          </Space>
        </div>
      );
    }

    if (outcome.status === "QUEUED" || outcome.status === "RATE_LIMITED") {
      const headline =
        outcome.status === "QUEUED"
          ? "ВЫХОД СОХРАНЁН В ОЧЕРЕДЬ (НЕТ СВЯЗИ)"
          : `ОГРАНИЧЕНИЕ ЗАПРОСОВ (429): ПОВТОРИТЕ ЧЕРЕЗ ${outcome.retryAfterSec ?? 5} С`;
      return (
        <div className="desk-verdict-banner desk-verdict-warn">
          <Space size="middle" align="start">
            <ExclamationCircleFilled style={{ fontSize: 40, color: "#f59e0b" }} />
            <div>
              <Title level={3} style={{ margin: 0, color: "inherit" }}>
                {headline}
              </Title>
              <Text style={{ fontSize: 16, color: "inherit" }}>{outcome.message}</Text>
            </div>
          </Space>
        </div>
      );
    }

    const deniedTitle =
      outcome.status === "DENIED"
        ? outcome.direction === "IN"
          ? "ВХОД ЗАПРЕЩЁН"
          : "ВЫХОД ОТКЛОНЁН"
        : "ОШИБКА ОТМЕТКИ";
    return (
      <div className="desk-verdict-banner desk-verdict-denied">
        <Space size="middle" align="start">
          <CloseCircleFilled style={{ fontSize: 40, color: "#ef4444" }} />
          <div>
            <Title level={3} style={{ margin: 0, color: "inherit" }}>
              {deniedTitle}
            </Title>
            <Text style={{ fontSize: 16, color: "inherit" }}>{outcome.message}</Text>
          </div>
        </Space>
      </div>
    );
  };

  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <Row justify="space-between" align="middle">
        <Col>
          <Title level={3} style={{ margin: 0 }}>
            Стойка администратора
          </Title>
          <Text type="secondary">
            Учёт входов и выходов через ручной сканер QR или по телефону клиента
          </Text>
        </Col>
        <Col>
          <Space wrap>
            <Tag icon={simulateOffline ? <DisconnectOutlined /> : <WifiOutlined />} color={simulateOffline ? "error" : "success"}>
              {simulateOffline ? "Офлайн-режим (симуляция)" : "Онлайн"}
            </Tag>
            {accessState.pendingCount > 0 && (
              <Button
                type="primary"
                icon={<CloudSyncOutlined />}
                loading={flushMutation.isPending}
                onClick={() => flushMutation.mutate()}
              >
                Отправить очередь выходов ({accessState.pendingCount})
              </Button>
            )}
          </Space>
        </Col>
      </Row>

      <Row gutter={[20, 20]}>
        <Col xs={24} lg={16}>
          <Space direction="vertical" size="middle" style={{ width: "100%" }}>
            {/* Цветовой баннер вердикта (U-08) */}
            {renderVerdictBanner(last)}

            <Card style={{ borderRadius: 14 }}>
              <Space direction="vertical" size="large" style={{ width: "100%" }}>
                <Row gutter={[16, 16]} align="middle" justify="space-between">
                  <Col>
                    <Text type="secondary" style={{ display: "block", marginBottom: 6 }}>
                      Направление прохода
                    </Text>
                    <Segmented
                      size="large"
                      value={accessState.direction}
                      onChange={(val) => controller.setDirection(val as Direction)}
                      options={[
                        { label: "ВХОД В ЗАЛ (IN)", value: "IN" },
                        { label: "ВЫХОД ИЗ ЗАЛА (OUT)", value: "OUT" },
                      ]}
                    />
                  </Col>

                  <Col>
                    <Text type="secondary" style={{ display: "block", marginBottom: 6 }}>
                      Режим отметки
                    </Text>
                    <Segmented
                      size="large"
                      value={accessState.mode}
                      onChange={(val) => controller.setMode(String(val))}
                      options={[
                        { label: "Сканер QR", value: "scan", icon: <ScanOutlined /> },
                        { label: "Ручная отметка", value: "manual", icon: <UserSwitchOutlined /> },
                      ]}
                    />
                  </Col>
                </Row>

                {accessState.mode === "scan" ? (
                  <div>
                    <Text strong style={{ display: "block", marginBottom: 8 }}>
                      Строка QR-пропуска (HID-сканер или вставка токена)
                    </Text>
                    <Space.Compact style={{ width: "100%" }}>
                      <Input
                        ref={scanInputRef}
                        size="large"
                        prefix={<ScanOutlined />}
                        placeholder="Отсканируйте QR-код (например, QRPASS-...)"
                        value={scanInput}
                        disabled={accessState.submitting}
                        onChange={(e) => setScanInput(e.target.value)}
                        onPressEnter={() => void handleScanSubmit()}
                      />
                      <Button
                        type="primary"
                        size="large"
                        loading={accessState.submitting}
                        onClick={() => void handleScanSubmit()}
                      >
                        Отметить {accessState.direction === "IN" ? "вход" : "выход"}
                      </Button>
                    </Space.Compact>
                    <Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 6 }}>
                      USB/Bluetooth-сканер передаёт токен и нажимает Enter автоматически. Поле удерживает фокус.
                    </Text>
                  </div>
                ) : (
                  <Space direction="vertical" size="middle" style={{ width: "100%" }}>
                    <div>
                      <Text strong style={{ display: "block", marginBottom: 6 }}>
                        1. Поиск клиента по номеру телефона или ФИО
                      </Text>
                      <Input
                        size="large"
                        prefix={<SearchOutlined />}
                        placeholder="Введите часть телефона (например, 999111) или имя"
                        value={clientQuery}
                        onChange={(e) => setClientQuery(e.target.value)}
                        allowClear
                      />
                    </div>

                    <List
                      size="small"
                      bordered
                      loading={clientsLoading}
                      dataSource={clients}
                      locale={{ emptyText: "Клиенты не найдены" }}
                      style={{ maxHeight: 230, overflowY: "auto" }}
                      renderItem={(item) => {
                        const isSelected = selectedClient?.user_id === item.user_id;
                        return (
                          <List.Item
                            onClick={() => setSelectedClient(item)}
                            style={{
                              cursor: "pointer",
                              background: isSelected ? "rgba(13, 148, 136, 0.12)" : undefined,
                            }}
                            actions={[
                              <Button
                                key="sel"
                                type={isSelected ? "primary" : "default"}
                                size="small"
                              >
                                {isSelected ? "Выбран" : "Выбрать"}
                              </Button>,
                            ]}
                          >
                            <List.Item.Meta
                              title={
                                <Space>
                                  <Text strong>{item.full_name}</Text>
                                  <Text type="secondary">{item.phone}</Text>
                                </Space>
                              }
                              description={
                                item.subscription_id ? (
                                  <Space size={6}>
                                    <Tag color={item.subscription_status === "active" ? "green" : "red"}>
                                      {item.subscription_status === "active" ? "Активен" : item.subscription_status === "cancelled" ? "Отменён" : "Неактивен"}
                                    </Tag>
                                    <span>{item.tariff_title}</span>
                                    <span>
                                      · Осталось:{" "}
                                      {item.visits_left === null ? "безлимит" : `${item.visits_left} виз.`}
                                    </span>
                                    {item.valid_to && <span>· до {formatDate(item.valid_to)}</span>}
                                  </Space>
                                ) : (
                                  <Text type="danger">Нет абонемента в этот зал</Text>
                                )
                              }
                            />
                          </List.Item>
                        );
                      }}
                    />

                    <div>
                      <Text strong style={{ display: "block", marginBottom: 6 }}>
                        2. Обязательная причина ручной отметки (3–200 символов)
                      </Text>
                      <Input
                        size="large"
                        placeholder="Например: QR не сгенерировался"
                        value={manualNote}
                        maxLength={200}
                        onChange={(e) => setManualNote(e.target.value)}
                      />
                      <Space wrap style={{ marginTop: 8 }}>
                        {MANUAL_NOTE_PRESETS.map((preset) => (
                          <Tag
                            key={preset}
                            style={{ cursor: "pointer" }}
                            onClick={() => setManualNote(preset)}
                          >
                            {preset}
                          </Tag>
                        ))}
                      </Space>
                    </div>

                    <Button
                      type="primary"
                      size="large"
                      loading={accessState.submitting}
                      onClick={() => void handleManualSubmit()}
                    >
                      Подтвердить ручную отметку ({accessState.direction === "IN" ? "ВХОД" : "ВЫХОД"})
                    </Button>
                  </Space>
                )}
              </Space>
            </Card>

            {/* Журнал отметок */}
            <Card style={{ borderRadius: 14 }}>
              <Tabs
                items={[
                  {
                    key: "local",
                    label: `Лента смены (${accessState.journal.length})`,
                    children: (
                      <Table<MarkOutcome>
                        size="small"
                        rowKey={(r, idx) => `${r.idempotencyKey ?? "invalid"}-${idx}`}
                        pagination={{ pageSize: 6 }}
                        dataSource={[...accessState.journal]}
                        locale={{ emptyText: "В этой смене отметок ещё не было" }}
                        columns={[
                          {
                            title: "Итог",
                            dataIndex: "status",
                            width: 130,
                            render: (st: MarkOutcome["status"]) => {
                              const map: Record<MarkOutcome["status"], { color: string; text: string }> = {
                                ALLOWED: { color: "green", text: "Разрешён" },
                                DENIED: { color: "red", text: "Отказано" },
                                QUEUED: { color: "orange", text: "В очереди" },
                                RATE_LIMITED: { color: "gold", text: "Лимит 429" },
                                INVALID: { color: "default", text: "Некорректно" },
                                FAILED: { color: "red", text: "Нет связи" },
                              };
                              const meta = map[st];
                              return <Tag color={meta.color}>{meta.text}</Tag>;
                            },
                          },
                          {
                            title: "Направление",
                            dataIndex: "direction",
                            width: 110,
                            render: (d: Direction) => (
                              <Tag color={d === "IN" ? "cyan" : "blue"}>{d === "IN" ? "Вход" : "Выход"}</Tag>
                            ),
                          },
                          {
                            title: "Способ",
                            dataIndex: "method",
                            width: 110,
                            render: (m: MarkOutcome["method"]) => (m === "SCAN" ? "Сканер" : "Вручную"),
                          },
                          {
                            title: "Комментарий / причина",
                            dataIndex: "message",
                          },
                        ]}
                      />
                    ),
                  },
                  {
                    key: "server",
                    label: (
                      <Space size={6}>
                        <span>Журнал зала на сервере</span>
                        <Button
                          size="small"
                          type="text"
                          icon={<ReloadOutlined />}
                          onClick={(e) => {
                            e.stopPropagation();
                            void refetchEvents();
                          }}
                        />
                      </Space>
                    ),
                    children: (
                      <Table<AccessEventDto>
                        size="small"
                        rowKey="visit_event_id"
                        pagination={{ pageSize: 6 }}
                        dataSource={serverEvents}
                        columns={[
                          {
                            title: "Время",
                            dataIndex: "occurred_at",
                            width: 145,
                            render: (v: string) => formatDateTime(v),
                          },
                          {
                            title: "Клиент",
                            dataIndex: "user_name",
                          },
                          {
                            title: "Направление",
                            dataIndex: "direction",
                            width: 100,
                            render: (d: Direction) => (
                              <Tag color={d === "IN" ? "cyan" : "blue"}>{d === "IN" ? "Вход" : "Выход"}</Tag>
                            ),
                          },
                          {
                            title: "Источник",
                            dataIndex: "source",
                            width: 130,
                            render: (src: AccessEventDto["source"]) =>
                              src === "ADMIN_SCANNER" ? "Сканер" : src === "MANUAL" ? "Вручную" : "Турникет",
                          },
                          {
                            title: "Решение",
                            dataIndex: "decision",
                            width: 110,
                            render: (dec: AccessEventDto["decision"]) => (
                              <Tag color={dec === "ALLOWED" ? "green" : "red"}>
                                {dec === "ALLOWED" ? "Допущен" : "Отказ"}
                              </Tag>
                            ),
                          },
                          {
                            title: "Примечание",
                            render: (_, rec) => rec.reason ?? rec.note ?? "—",
                          },
                        ]}
                      />
                    ),
                  },
                ]}
              />
            </Card>
          </Space>
        </Col>

        {/* Правая колонка: Сейчас в зале + Настройки доставки и симуляции */}
        <Col xs={24} lg={8}>
          <Space direction="vertical" size="middle" style={{ width: "100%" }}>
            <Card
              title={
                <Space>
                  <TeamOutlined />
                  <span>Сейчас в зале</span>
                </Space>
              }
              extra={
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  loading={occLoading}
                  onClick={() => void refetchOccupancy()}
                >
                  Обновить
                </Button>
              }
              style={{ borderRadius: 14 }}
            >
              <div style={{ marginBottom: 14 }}>
                <VisitorsDrawer key={gymId} gymId={gymId} />
              </div>
              {occupancy ? (
                <Space direction="vertical" size="middle" style={{ width: "100%" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div>
                      <Text type="secondary">Индекс загруженности</Text>
                      <Title level={2} style={{ margin: 0 }}>
                        {occupancy.index !== null ? `${occupancy.index} / 10` : "—"}
                      </Title>
                    </div>
                    <Tag color={occBadge.tagColor} style={{ fontSize: 14, padding: "6px 12px" }}>
                      {occBadge.label}
                    </Tag>
                  </div>

                  <Progress
                    percent={occPercent}
                    strokeColor={occBadge.color}
                    format={() => `${occupancy.visitors ?? 0} из ${occupancy.capacity}`}
                  />

                  <Descriptions size="small" column={1} bordered>
                    <Descriptions.Item label="Посетителей сейчас">
                      <Text strong>{occupancy.visitors ?? "Нет данных"} чел.</Text>
                    </Descriptions.Item>
                    <Descriptions.Item label="Вместимость">
                      {occupancy.capacity} чел.
                    </Descriptions.Item>
                    <Descriptions.Item label="Стратегия расчёта">
                      <Tag>{occupancy.strategy_name ?? "—"}</Tag>
                    </Descriptions.Item>
                    <Descriptions.Item label="Обновлено">
                      {formatDateTime(occupancy.calculated_at)}
                    </Descriptions.Item>
                  </Descriptions>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    Автообновление показателя каждые 30 секунд.
                  </Text>
                </Space>
              ) : (
                <Text type="secondary">Загрузка данных о посещаемости...</Text>
              )}
            </Card>

            <Card title="Работа без связи" style={{ borderRadius: 14 }}>
              <Space direction="vertical" size="middle" style={{ width: "100%" }}>
                <div>
                  <Text strong style={{ display: "block", marginBottom: 6 }}>
                    Политика доставки при обрыве связи
                  </Text>
                  <Segmented
                    block
                    value={accessState.deliveryPolicy}
                    onChange={(val) => handleDeliveryPolicyChange(String(val))}
                    options={[
                      { label: "Выходы в очередь", value: "queue_exits_offline" },
                      { label: "Только онлайн", value: "online_only" },
                    ]}
                  />
                  <Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 6 }}>
                    В режиме «Выходы в очередь» при потере сети отметки выхода сохраняются в этой вкладке браузера, а входы блокируются.
                  </Text>
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <Text strong>Симулировать обрыв Wi-Fi</Text>
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        Проверка очереди выходов и защиты входа
                      </Text>
                    </div>
                  </div>
                  <Switch
                    checked={simulateOffline}
                    onChange={(checked) => dispatch(setSimulateOffline(checked))}
                  />
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <Text strong>Симулировать 429 (gw_ratelimit)</Text>
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        Проверка ответа шлюза Retry-After
                      </Text>
                    </div>
                  </div>
                  <Switch
                    checked={simulateRateLimit}
                    onChange={(checked) => dispatch(setSimulateRateLimit(checked))}
                  />
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <Space>
                    <Text>Очередь выходов к отправке:</Text>
                    <Badge count={accessState.pendingCount} showZero color={accessState.pendingCount > 0 ? "orange" : "green"} />
                  </Space>
                  <Button
                    size="small"
                    disabled={accessState.pendingCount === 0}
                    loading={flushMutation.isPending}
                    onClick={() => flushMutation.mutate()}
                  >
                    Отправить
                  </Button>
                </div>
              </Space>
            </Card>

            <Card
              title={
                <Space>
                  <GatewayOutlined />
                  <span>Симуляция турникета СКУД (MQTT)</span>
                </Space>
              }
              style={{ borderRadius: 14 }}
            >
              <Space direction="vertical" size="small" style={{ width: "100%" }}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Отправляет событие QoS 1 в брокер Mosquitto (`gym/{"{id}"}/access`) для пересчёта OccupancyService.
                </Text>
                <Select
                  style={{ width: "100%" }}
                  placeholder="Выберите клиента зала"
                  value={mqttUserId}
                  onChange={setMqttUserId}
                  options={clients.map((c) => ({
                    value: c.user_id,
                    label: `${c.full_name} (${c.subscription_status === "active" ? "активен" : "нет абонемента"})`,
                  }))}
                />
                <Space style={{ width: "100%" }} wrap>
                  <Button
                    type="primary"
                    loading={mqttSimulateMutation.isPending}
                    disabled={!mqttUserId}
                    onClick={() => mqttSimulateMutation.mutate("IN")}
                  >
                    Проход IN (MQTT)
                  </Button>
                  <Button
                    loading={mqttSimulateMutation.isPending}
                    disabled={!mqttUserId}
                    onClick={() => mqttSimulateMutation.mutate("OUT")}
                  >
                    Выход OUT (MQTT)
                  </Button>
                </Space>
              </Space>
            </Card>
          </Space>
        </Col>
      </Row>
    </Space>
  );
}

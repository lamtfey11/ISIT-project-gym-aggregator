/** Раздел «Клиенты в зале»: мониторинг текущих посетителей, загруженности и ручная отметка выхода. */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LogoutOutlined, ReloadOutlined, SearchOutlined, TeamOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Segmented,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from "antd";
import type { GymVisitorDto } from "@contracts/api";
import { apiClient, extractApiErrorMessage, httpAccessApi } from "../infrastructure/apiClient";
import { useAppSelector } from "../infrastructure/store";
import { formatDateTime, getOccupancyBadge } from "../utils/format";

const { Title, Text } = Typography;

const SOURCE_LABELS: Record<string, [string, string]> = {
  TURNSTILE: ["Турникет", "blue"],
  ADMIN_SCANNER: ["Сканер QR", "cyan"],
  MANUAL: ["Вручную", "purple"],
};

function nextId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "00000000-0000-4000-8000-" + Date.now().toString(16).padStart(12, "0").slice(-12);
}

function formatDurationInside(enteredAt: string): string {
  const diffMin = Math.max(0, Math.round((Date.now() - new Date(enteredAt).getTime()) / 60000));
  if (diffMin < 60) {
    return `${diffMin} мин`;
  }
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  return mins > 0 ? `${hours} ч ${mins} мин` : `${hours} ч`;
}

export function VisitorsPage() {
  const gymId = useAppSelector((s) => s.ui.selectedGymId ?? s.auth.user?.gym_ids[0]);
  if (!gymId) {
    return <Alert type="info" showIcon message="Сначала выберите зал в верхней панели" />;
  }
  return <GymVisitorsView key={gymId} gymId={gymId} />;
}

function GymVisitorsView({ gymId }: { gymId: string }) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<string>("all");

  const {
    data: visitors = [],
    error,
    isFetching: visitorsFetching,
    refetch: refetchVisitors,
  } = useQuery({
    queryKey: ["gym-visitors", gymId],
    queryFn: () => apiClient.members.visitors(gymId),
    refetchInterval: 10000,
  });

  const {
    data: occupancy,
    isFetching: occFetching,
    refetch: refetchOccupancy,
  } = useQuery({
    queryKey: ["gym-occupancy", gymId],
    queryFn: () => apiClient.gyms.getOccupancy(gymId),
    refetchInterval: 10000,
  });

  const refreshAll = () => {
    void refetchVisitors();
    void refetchOccupancy();
  };

  const exitMutation = useMutation({
    mutationFn: (visitor: GymVisitorDto) =>
      httpAccessApi.mark({
        gym_id: gymId,
        method: "MANUAL",
        direction: "OUT",
        pass_token: null,
        user_id: visitor.user_id,
        note: "Отметка выхода из раздела «Клиенты в зале»",
        idempotency_key: nextId(),
        client_time: new Date().toISOString(),
      }),
    onSuccess: (result, visitor) => {
      if (result.decision === "ALLOWED") {
        message.success(`Выход отмечен: ${visitor.full_name}`);
      } else {
        message.warning(result.reason ?? "Не удалось отметить выход");
      }
      for (const key of ["gym-visitors", "gym-occupancy", "gym-audit-log", "gyms"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (err) => {
      message.error(extractApiErrorMessage(err));
    },
  });

  const term = query.trim().toLowerCase();
  const digits = term.replace(/\D/g, "");
  const rows = visitors.filter((v) => {
    if (sourceFilter !== "all" && v.source !== sourceFilter) {
      return false;
    }
    if (!term) {
      return true;
    }
    const matchName = v.full_name.toLowerCase().includes(term);
    const matchTariff = (v.tariff_title ?? "").toLowerCase().includes(term);
    const matchPhone = digits.length > 0 && (v.phone ?? "").replace(/\D/g, "").includes(digits);
    return matchName || matchTariff || matchPhone;
  });

  const capacity = occupancy?.capacity ?? 0;
  const activeCount = occupancy?.visitors ?? visitors.length;
  const freeSpots = occupancy ? Math.max(0, occupancy.capacity - activeCount) : null;
  const badge = occupancy ? getOccupancyBadge(occupancy.index) : null;

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Space style={{ justifyContent: "space-between", width: "100%" }} wrap>
        <Title level={4} style={{ margin: 0 }}>
          <TeamOutlined style={{ marginRight: 8 }} />
          Клиенты в зале
        </Title>
        <Button
          icon={<ReloadOutlined />}
          loading={visitorsFetching || occFetching}
          onClick={refreshAll}
        >
          Обновить
        </Button>
      </Space>

      {error && <Alert type="error" showIcon message={extractApiErrorMessage(error)} />}

      <Row gutter={[16, 16]}>
        <Col xs={24} sm={8}>
          <Card size="small">
            <Statistic
              title="Сейчас в зале"
              value={visitors.length}
              suffix={capacity > 0 ? `/ ${capacity} чел.` : "чел."}
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small">
            <Statistic
              title="Индекс загруженности"
              value={occupancy ? `${occupancy.index} / 10` : "—"}
              suffix={badge ? <Tag color={badge.tagColor} style={{ marginLeft: 8 }}>{badge.label}</Tag> : undefined}
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small">
            <Statistic
              title="Свободных мест"
              value={freeSpots !== null ? freeSpots : "—"}
              suffix={freeSpots !== null ? "мест" : undefined}
            />
          </Card>
        </Col>
      </Row>

      <Card size="small">
        <Space style={{ marginBottom: 16, justifyContent: "space-between", width: "100%" }} wrap>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Поиск по ФИО, телефону или тарифу"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: 290, maxWidth: "100%" }}
          />
          <Segmented
            value={sourceFilter}
            onChange={(val) => setSourceFilter(String(val))}
            options={[
              { label: `Все (${visitors.length})`, value: "all" },
              { label: "Турникет", value: "TURNSTILE" },
              { label: "Сканер QR", value: "ADMIN_SCANNER" },
              { label: "Вручную", value: "MANUAL" },
            ]}
          />
        </Space>

        <Table<GymVisitorDto>
          size="small"
          rowKey="user_id"
          dataSource={rows}
          pagination={{ pageSize: 15, hideOnSinglePage: true }}
          locale={{ emptyText: "Сейчас в зале нет посетителей" }}
          columns={[
            {
              title: "Клиент",
              key: "client",
              render: (_, row) => (
                <Space direction="vertical" size={0}>
                  <Text strong>{row.full_name}</Text>
                  <Text type="secondary" style={{ fontSize: 12 }}>{row.phone ?? "—"}</Text>
                </Space>
              ),
            },
            {
              title: "Тариф",
              key: "tariff",
              render: (_, row) => row.tariff_title ?? <Text type="secondary">Разовый / гостевой</Text>,
            },
            {
              title: "Время входа",
              key: "entered_at",
              render: (_, row) => formatDateTime(row.entered_at),
            },
            {
              title: "В зале",
              key: "duration",
              render: (_, row) => formatDurationInside(row.entered_at),
            },
            {
              title: "Способ",
              key: "source",
              render: (_, row) => {
                const [label, color] = SOURCE_LABELS[row.source] ?? [row.source, "default"];
                return <Tag color={color}>{label}</Tag>;
              },
            },
            {
              title: "Действие",
              key: "action",
              align: "right",
              render: (_, row) => (
                <Button
                  size="small"
                  icon={<LogoutOutlined />}
                  loading={exitMutation.isPending && exitMutation.variables?.user_id === row.user_id}
                  onClick={() => exitMutation.mutate(row)}
                >
                  Отметить выход
                </Button>
              ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}

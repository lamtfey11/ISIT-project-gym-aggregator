/** Экран настройки условий размещения и комиссий платформы (роль platform_operator, F-19). */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EditOutlined } from "@ant-design/icons";
import {
  Button,
  Card,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from "antd";
import type { PlacementModel, PlacementTermsDto } from "@contracts/api";
import { apiClient, extractApiErrorMessage } from "../infrastructure/apiClient";
import { formatDate, formatRub, PLACEMENT_MODEL_LABELS } from "../utils/format";

const { Title, Text } = Typography;

export function PlacementTermsPage() {
  const queryClient = useQueryClient();

  const [editing, setEditing] = useState<PlacementTermsDto | null>(null);
  const [model, setModel] = useState<PlacementModel>("COMMISSION");
  const [ratePercent, setRatePercent] = useState<number>(15);
  const [minFeeRub, setMinFeeRub] = useState<number>(0);
  const [monthlyFeeRub, setMonthlyFeeRub] = useState<number>(0);

  const { data: termsList = [], isFetching } = useQuery({
    queryKey: ["placement-terms"],
    queryFn: () => apiClient.placementTerms.list(),
  });

  const updateMutation = useMutation({
    mutationFn: () =>
      apiClient.placementTerms.update(editing!.gym_id, {
        model,
        commission_rate: model === "SUBSCRIPTION" ? "0" : (ratePercent / 100).toFixed(2),
        minimum_fee_kop: model === "COMMISSION_WITH_MINIMUM" ? Math.round(minFeeRub * 100) : 0,
        monthly_fee_kop: model === "SUBSCRIPTION" ? Math.round(monthlyFeeRub * 100) : 0,
      }),
    onSuccess: () => {
      message.success("Условия размещения обновлены. Новые заказы рассчитаются по новым правилам.");
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: ["placement-terms"] });
    },
    onError: (err) => message.error(extractApiErrorMessage(err)),
  });

  const openEdit = (item: PlacementTermsDto) => {
    setEditing(item);
    setModel(item.model);
    setRatePercent(Math.round(Number(item.commission_rate) * 100));
    setMinFeeRub(item.minimum_fee_kop / 100);
    setMonthlyFeeRub(item.monthly_fee_kop / 100);
  };

  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <div>
        <Title level={3} style={{ margin: 0 }}>
          Условия размещения и комиссии платформы
        </Title>
        <Text type="secondary">
          Настройка стратегии расчёта комиссии в core_tariff_service: процент, минимальный сбор или фиксированная подписка
        </Text>
      </div>

      <Card style={{ borderRadius: 14 }}>
        <Table<PlacementTermsDto>
          rowKey="gym_id"
          loading={isFetching}
          dataSource={termsList}
          pagination={false}
          columns={[
            {
              title: "Зал / Партнёр",
              render: (_, r) => (
                <div>
                  <Text strong>{r.gym_name}</Text>
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {r.partner_name}
                    </Text>
                  </div>
                </div>
              ),
            },
            {
              title: "Модель размещения",
              dataIndex: "model",
              render: (m: PlacementModel) => <Tag color="blue">{PLACEMENT_MODEL_LABELS[m]}</Tag>,
            },
            {
              title: "Ставка комиссии",
              dataIndex: "commission_rate",
              render: (rate: string) => `${Math.round(Number(rate) * 100)} %`,
            },
            {
              title: "Минимальный сбор",
              dataIndex: "minimum_fee_kop",
              render: (v: number) => (v > 0 ? formatRub(v) : "—"),
            },
            {
              title: "Подписка / мес.",
              dataIndex: "monthly_fee_kop",
              render: (v: number) => (v > 0 ? formatRub(v) : "—"),
            },
            {
              title: "Действуют с",
              dataIndex: "valid_from",
              render: (d: string) => formatDate(d),
            },
            {
              title: "Действия",
              render: (_, r) => (
                <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)}>
                  Настроить
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={Boolean(editing)}
        title={editing ? `Условия размещения: ${editing.gym_name}` : ""}
        onCancel={() => setEditing(null)}
        onOk={() => updateMutation.mutate()}
        okText="Сохранить условия"
        cancelText="Отмена"
        confirmLoading={updateMutation.isPending}
      >
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <div>
            <Text strong>Модель монетизации (CommissionStrategy)</Text>
            <Select
              style={{ width: "100%", marginTop: 6 }}
              value={model}
              onChange={(v) => setModel(v)}
              options={[
                { value: "COMMISSION", label: PLACEMENT_MODEL_LABELS.COMMISSION },
                { value: "COMMISSION_WITH_MINIMUM", label: PLACEMENT_MODEL_LABELS.COMMISSION_WITH_MINIMUM },
                { value: "SUBSCRIPTION", label: PLACEMENT_MODEL_LABELS.SUBSCRIPTION },
              ]}
            />
          </div>

          {model !== "SUBSCRIPTION" && (
            <div>
              <Text strong>Ставка комиссии платформы (0–50 %)</Text>
              <InputNumber
                style={{ width: "100%", marginTop: 6 }}
                min={0}
                max={50}
                value={ratePercent}
                addonAfter="%"
                onChange={(v) => setRatePercent(v ?? 0)}
              />
            </div>
          )}

          {model === "COMMISSION_WITH_MINIMUM" && (
            <div>
              <Text strong>Минимальный сбор с заказа (₽)</Text>
              <InputNumber
                style={{ width: "100%", marginTop: 6 }}
                min={0}
                value={minFeeRub}
                addonAfter="₽"
                onChange={(v) => setMinFeeRub(v ?? 0)}
              />
            </div>
          )}

          {model === "SUBSCRIPTION" && (
            <div>
              <Text strong>Ежемесячный платёж зала (₽)</Text>
              <InputNumber
                style={{ width: "100%", marginTop: 6 }}
                min={0}
                value={monthlyFeeRub}
                addonAfter="₽"
                onChange={(v) => setMonthlyFeeRub(v ?? 0)}
              />
            </div>
          )}
        </Space>
      </Modal>
    </Space>
  );
}

/** Экран разбора обращений клиентов и возвратов (роль platform_operator, F-20). */

import { useAppSelector } from "../infrastructure/store";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CustomerServiceOutlined, UndoOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Input,
  Modal,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from "antd";
import type { SupportTicketDto, TicketStatus } from "@contracts/api";
import { apiClient, extractApiErrorMessage } from "../infrastructure/apiClient";
import { formatDateTime, formatRub, TICKET_STATUS_META } from "../utils/format";

const { Title, Text, Paragraph } = Typography;

export function SupportPage() {
  const user = useAppSelector(s => s.auth.user);
  const gymId = useAppSelector(s => s.ui.selectedGymId) ?? user?.gym_ids[0];
  const isAdmin = user?.role === "gym_admin";
  return <TicketList key={isAdmin ? gymId : user?.user_id} gymId={isAdmin ? gymId : undefined} isAdmin={isAdmin} />;
}

function TicketList({ isAdmin, gymId }: {isAdmin: boolean; gymId?: string}) {
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedTicket, setSelectedTicket] = useState<SupportTicketDto | null>(null);
  const [nextStatus, setNextStatus] = useState<TicketStatus>("resolved");
  const [resolutionNote, setResolutionNote] = useState("");
  const [approveRefund, setApproveRefund] = useState(false);

  const { data: tickets = [], isFetching } = useQuery({
    queryKey: ["support-tickets", isAdmin ? "club" : "platform", gymId],
    refetchInterval: 15000,
    queryFn: () => apiClient.support.list(),
  });

  const updateMutation = useMutation({
    mutationFn: () =>
      apiClient.support.update(selectedTicket!.ticket_id, {
        status: nextStatus,
        resolution_note: resolutionNote || null,
        approve_refund: approveRefund,
      }),
    onSuccess: (updated) => {
      message.success(
        updated.status === "refunded"
          ? "Возврат средств оформлен, клиент уведомлён"
          : "Решение по обращению сохранено",
      );
      setSelectedTicket(null);
      void queryClient.invalidateQueries({ queryKey: ["support-tickets"] });
    },
    onError: (err) => message.error(extractApiErrorMessage(err)),
  });

  const openTicket = (t: SupportTicketDto) => {
    setSelectedTicket(t);
    setNextStatus(isAdmin && t.request_refund ? "in_progress" : t.status === "open" ? "resolved" : t.status);
    setResolutionNote(t.resolution_note ?? "");
    setApproveRefund(false);
  };

  const filtered = tickets.filter(t => (!isAdmin || t.gym_id === gymId) && (statusFilter === "all" || t.status === statusFilter));

  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <div>
        <Title level={3} style={{ margin: 0 }}>
          {isAdmin ? "Обращения клиентов" : "Обращения клиентов и возвраты"}
        </Title>
        <Text type="secondary">
          {isAdmin ? "Только обращения в выбранный зал. Ответ появится в профиле клиента." : "Вопросы клиентов и возвраты по оплаченным заказам"}
        </Text>
      </div>

      <Card style={{ borderRadius: 14 }}>
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Segmented
            value={statusFilter}
            onChange={(v) => setStatusFilter(String(v))}
            options={[
              { label: "Все", value: "all" },
              { label: "Открытые", value: "open" },
              { label: "В работе", value: "in_progress" },
              { label: "Решённые", value: "resolved" },
              { label: "Отклонённые", value: "rejected" },
              { label: "Возврат", value: "refunded" },
            ]}
          />

          <Table<SupportTicketDto>
            rowKey="ticket_id"
            loading={isFetching}
            dataSource={filtered}
            pagination={{ pageSize: 10 }}
            columns={[
              { title: "Создано", dataIndex: "created_at", width: 150, render: (v: string) => formatDateTime(v) },
              {
                title: "Клиент",
                width: 190,
                render: (_, t) => (
                  <div>
                    <Text strong>{t.user_name}</Text>
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {t.user_phone}
                      </Text>
                    </div>
                  </div>
                ),
              },
              {
                title: "Тема",
                render: (_, t) => (
                  <div>
                    <Text strong>{t.subject}</Text>
                    {t.gym_name && (
                      <div>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          Зал: {t.gym_name}
                        </Text>
                      </div>
                    )}
                  </div>
                ),
              },
              {
                title: "Заказ / Возврат",
                width: 170,
                render: (_, t) =>
                  t.order_total_kop !== null ? (
                    <Space direction="vertical" size={2}>
                      <Text>{formatRub(t.order_total_kop)}</Text>
                      {t.request_refund && <Tag color="orange">Запрошен возврат</Tag>}
                    </Space>
                  ) : (
                    "—"
                  ),
              },
              {
                title: "Статус",
                dataIndex: "status",
                width: 150,
                render: (st: TicketStatus) => <Tag color={TICKET_STATUS_META[st].color}>{TICKET_STATUS_META[st].label}</Tag>,
              },
              {
                title: "Действия",
                width: 130,
                render: (_, t) => (
                  <Button size="small" icon={<CustomerServiceOutlined />} onClick={() => openTicket(t)}>
                    Рассмотреть
                  </Button>
                ),
              },
            ]}
          />
        </Space>
      </Card>

      <Modal
        open={Boolean(selectedTicket)}
        width={680}
        title={selectedTicket ? `Обращение: ${selectedTicket.subject}` : ""}
        onCancel={() => setSelectedTicket(null)}
        onOk={() => updateMutation.mutate()}
        okText="Сохранить решение"
        okButtonProps={{disabled: selectedTicket?.status === "refunded"}}
        cancelText="Отмена"
        confirmLoading={updateMutation.isPending}
      >
        {selectedTicket && (
          <Space direction="vertical" size="middle" style={{ width: "100%" }}>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Клиент">{selectedTicket.user_name}</Descriptions.Item>
              <Descriptions.Item label="Телефон">{selectedTicket.user_phone}</Descriptions.Item>
              <Descriptions.Item label="Зал">{selectedTicket.gym_name ?? "—"}</Descriptions.Item>
              <Descriptions.Item label="Сумма заказа">
                {selectedTicket.order_total_kop !== null ? formatRub(selectedTicket.order_total_kop) : "—"}
              </Descriptions.Item>
            </Descriptions>

            <Card size="small">
              <Text strong>Текст обращения:</Text>
              <Paragraph style={{ marginTop: 6, marginBottom: 0 }}>{selectedTicket.message}</Paragraph>
            </Card>

            <div>
              <Text strong>Статус обращения</Text>
              <Select
                style={{ width: "100%", marginTop: 6 }}
                disabled={approveRefund || selectedTicket.status === "refunded"}
                value={nextStatus}
                onChange={(val) => setNextStatus(val)}
                options={[
                  { value: "open", label: "Открыто" },
                  { value: "in_progress", label: "В работе" },
                  { value: "resolved", label: "Решено" },
                  ...(selectedTicket.status === "refunded" ? [{ value: "refunded", label: "Возврат оформлен" }] : []),
                  { value: "rejected", label: "Отклонено" },
                ].filter(option => !isAdmin || !selectedTicket.request_refund || ["open", "in_progress", "refunded"].includes(option.value))}
              />
            </div>

            {isAdmin && selectedTicket.request_refund && <Alert type="info" showIcon message="Возврат рассматривает оператор платформы. Вы можете сообщить клиенту о ходе рассмотрения." />}
            {!isAdmin && selectedTicket.order_id && selectedTicket.status !== "refunded" && (
              <Alert
                type="warning"
                showIcon
                icon={<UndoOutlined />}
                message={
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span>Оформить возврат средств ({formatRub(selectedTicket.order_total_kop ?? 0)}) и отменить абонемент</span>
                    <Switch
                      checked={approveRefund}
                      onChange={(checked) => {
                        setApproveRefund(checked);
                        setNextStatus(checked ? "in_progress" : "resolved");
                      }}
                    />
                  </div>
                }
              />
            )}

            <div>
              <Text strong>Ответ клиенту</Text>
              <Input.TextArea
                readOnly={selectedTicket.status === "refunded"}
                maxLength={1000}
                rows={3}
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="Укажите итог рассмотрения"
                style={{ marginTop: 6 }}
              />
            </div>
          </Space>
        )}
      </Modal>
    </Space>
  );
}

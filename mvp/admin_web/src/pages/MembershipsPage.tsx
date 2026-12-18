import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Card, Input, InputNumber, Modal, Segmented, Space, Table, Tag, Typography, message } from "antd";
import { ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import type { ManagedSubscriptionDto, SubscriptionChange, SubscriptionStatus } from "@contracts/api";
import { apiClient, extractApiErrorMessage } from "../infrastructure/apiClient";
import { useAppSelector } from "../infrastructure/store";

const states: Record<SubscriptionStatus, [string, string]> = {
  active: ["Активен", "green"], expired: ["Истёк", "orange"],
  cancelled: ["Отменён", "default"], refunded: ["Возврат", "purple"],
};
const { Text, Title } = Typography;
type Member = ManagedSubscriptionDto;

export function MembershipsPage() {
  const gymId = useAppSelector(s => s.ui.selectedGymId ?? s.auth.user?.gym_ids[0]);
  if (!gymId) return <Alert type="info" message="Сначала выберите зал" />;
  return <GymMemberships key={gymId} gymId={gymId} />;
}

function GymMemberships({ gymId }: { gymId: string }) {
  const cache = useQueryClient();
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [edit, setEdit] = useState<{ member: Member; action: SubscriptionChange["action"] } | null>(null);
  const [days, setDays] = useState(30);
  const [extra, setExtra] = useState(0);
  const [reason, setReason] = useState("");
  const { data = [], error, isFetching, refetch } = useQuery({
    queryKey: ["memberships", gymId],
    queryFn: () => apiClient.members.subscriptions(gymId),
    refetchInterval: 15000,
  });
  const cancel = edit?.action === "cancel";
  const remove = edit?.action === "delete";
  const destructive = cancel || remove;
  const save = useMutation({
    mutationFn: () => {
      if (!edit) throw new Error("Выберите абонемент");
      return apiClient.members.change(gymId, edit.member.subscription_id, {
        action: edit.action, expected_valid_to: edit.member.valid_to,
        days: destructive ? 0 : days, extra_visits: destructive ? 0 : extra, reason: reason.trim(),
      });
    },
    onSuccess: (result) => {
      message.success(result.message);
      setEdit(null);
      for (const key of ["memberships", "gym-clients", "gym-audit-log", "gym-visitors"]) {
        void cache.invalidateQueries({ queryKey: [key, gymId] });
      }
    },
    onError: err => { message.error(extractApiErrorMessage(err)); void refetch(); },
  });
  const open = (member: Member, action: SubscriptionChange["action"]) => {
    setReason(""); setExtra(0); setDays(30); setEdit({ member, action });
  };
  const term = query.trim().toLowerCase();
  const phone = term.replace(/\D/g, "");
  const rows = data.filter(m => (filter === "all" || m.status === filter) &&
    (m.full_name.toLowerCase().includes(term) || m.tariff_title.toLowerCase().includes(term)
      || (phone && m.phone.replace(/\D/g, "").includes(phone))));
  const exhausted = !destructive && edit?.member.visits_left === 0 && !extra;
  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <div>
        <Title level={3} style={{ margin: 0 }}>Абонементы</Title>
        <Text type="secondary">Продление, отмена и удаление абонементов выбранного зала</Text>
      </div>
      {error && <Alert type="error" message={extractApiErrorMessage(error)} />}
      <Card>
        <Space wrap style={{ marginBottom: 18 }}>
          <Input allowClear prefix={<SearchOutlined />} placeholder="Имя, телефон или тариф"
            value={query} onChange={e => setQuery(e.target.value)} style={{ width: 265 }} />
          <Segmented value={filter} onChange={v => setFilter(String(v))} options={[
            { value: "all", label: "Все · " + data.length }, { value: "active", label: "Активные" },
            { value: "expired", label: "Истёкшие" }, { value: "cancelled", label: "Отменённые" },
            { value: "refunded", label: "Возвраты" },
          ]} />
          <Button icon={<ReloadOutlined />} onClick={() => void refetch()} loading={isFetching}>Обновить</Button>
        </Space>
        <Table<Member> rowKey="subscription_id" dataSource={rows} loading={isFetching && !data.length}
          scroll={{ x: 930 }} pagination={{ pageSize: 12, hideOnSinglePage: true }}
          locale={{ emptyText: "Абонементы не найдены" }} columns={[
            { title: "Клиент", render: (_, m) => <><Text strong>{m.full_name}</Text><br /><Text type="secondary">{m.phone}</Text></> },
            { title: "Тариф", dataIndex: "tariff_title" },
            { title: "Действует до", render: (_, m) => dayjs(m.valid_to).format("DD.MM.YYYY"),
              sorter: (a,b) => a.valid_to.localeCompare(b.valid_to) },
            { title: "Остаток", render: (_, m) => m.visits_left === null ? "Безлимит" : m.visits_left + " из " + m.visits_total },
            { title: "Статус", render: (_, m) => <Tag color={states[m.status][1]}>{states[m.status][0]}</Tag> },
            { title: "Действия", render: (_, m) => m.status !== "refunded" ?
              <Space wrap>
                {["active", "expired"].includes(m.status) && <>
                  <Button size="small" onClick={() => open(m,"extend")}>Продлить</Button>
                  <Button size="small" danger onClick={() => open(m,"cancel")}>Отменить</Button>
                </>}
                <Button size="small" type="text" danger onClick={() => open(m,"delete")}>Удалить</Button>
              </Space> : "—" },
          ]} />
      </Card>
      <Modal open={!!edit} title={remove ? "Удалить абонемент?" : cancel ? "Отменить абонемент?" : "Продлить абонемент"}
        onCancel={() => setEdit(null)} cancelText="Назад" confirmLoading={save.isPending}
        okText={remove ? "Удалить абонемент" : cancel ? "Отменить абонемент" : "Сохранить продление"} onOk={() => save.mutate()}
        okButtonProps={{ danger: destructive, disabled: reason.trim().length < 3 || exhausted || (!destructive && !days) }}>
        {edit && <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Text strong>{edit.member.full_name} · {edit.member.tariff_title}</Text>
          {remove ? <Alert showIcon type="error" message="Абонемент будет удалён из базы клуба и исчезнет у клиента. Финансовая запись заказа сохранится в отчётности." /> :
            cancel ? <Alert showIcon type="warning" message="Пропуск перестанет действовать. Заказ останется в истории, деньги автоматически не возвращаются." /> :
            <>
              <Space wrap>
                <label>Дней продления <InputNumber aria-label="Дней продления" min={1} max={365} precision={0}
                  value={days || null} onChange={v => setDays(v ?? 0)} /></label>
                {edit.member.visits_left !== null && <label>Добавить визитов <InputNumber aria-label="Добавить визитов"
                  min={0} max={365} precision={0} value={extra} onChange={v => setExtra(v ?? 0)} /></label>}
              </Space>
              <Text type="secondary">Продление без списания денег. Для истёкшего абонемента срок отсчитывается от сегодняшнего дня.</Text>
              {exhausted && <Alert type="warning" message="Посещений не осталось. Укажите, сколько добавить." />}
            </>}
          <Input.TextArea rows={3} maxLength={300} placeholder="Причина изменения — её увидит клиент"
            value={reason} onChange={e => setReason(e.target.value)} />
        </Space>}
      </Modal>
    </Space>
  );
}

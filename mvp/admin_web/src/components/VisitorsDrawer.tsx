import { useState } from "react";
import { Alert, Button, Drawer, Input, Space, Table, Typography } from "antd";
import { ReloadOutlined, TeamOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import type { GymVisitorDto } from "@contracts/api";
import { apiClient, extractApiErrorMessage } from "../infrastructure/apiClient";
import { formatDateTime } from "../utils/format";

export function VisitorsDrawer({ gymId }: { gymId: string }) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const { data = [], error, refetch, isFetching } = useQuery({
    queryKey: ["gym-visitors", gymId],
    queryFn: () => apiClient.members.visitors(gymId),
    enabled: open,
    refetchInterval: open ? 10000 : false,
  });
  const query = term.toLowerCase().trim();
  const digits = query.replace(/\D/g, "");
  const filtered = data.filter(v => v.full_name.toLowerCase().includes(query) ||
    (digits && v.phone?.replace(/\D/g, "").includes(digits)));
  return (
    <>
      <Button block icon={<TeamOutlined />} onClick={() => setOpen(true)}>Кто сейчас в зале</Button>
      <Drawer title={"Сейчас в зале · " + data.length} width={760} open={open} onClose={() => setOpen(false)}
        extra={<Button loading={isFetching} onClick={() => void refetch()} icon={<ReloadOutlined />}>Обновить</Button>}>
        <Space direction="vertical" size="middle" style={{width: "100%"}}>
          <Typography.Text type="secondary">Последний разрешённый проход — вход. Список обновляется каждые 10 секунд.</Typography.Text>
          <Input allowClear placeholder="Имя или телефон" value={term} onChange={e => setTerm(e.target.value)} />
          {error && <Alert type="error" message={extractApiErrorMessage(error)} />}
          <Table<GymVisitorDto> rowKey="user_id" loading={!data.length && isFetching} dataSource={filtered}
            locale={{emptyText: term ? "Клиент не найден" : "Открытых посещений нет"}}
            pagination={{pageSize: 12, hideOnSinglePage: true}} columns={[
              {title: "Клиент", render: (_, v) => <><b>{v.full_name}</b><br />{v.phone}</>},
              {title: "Время входа", render: (_, v) => formatDateTime(v.entered_at)},
              {title: "Способ", render: (_, v) => v.source === "TURNSTILE" ? "Турникет" : v.source === "MANUAL" ? "Вручную" : "QR"},
              {title: "Тариф", render: (_, v) => v.tariff_title ?? "—"},
            ]} />
        </Space>
      </Drawer>
    </>
  );
}

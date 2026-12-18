/** Страница «Карта залов»: все залы Москвы на карте OpenStreetMap + подробная карточка каждого зала. */

import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  EnvironmentOutlined,
  PhoneOutlined,
  SearchOutlined,
  ShopOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import {
  Button,
  Card,
  Col,
  Descriptions,
  Input,
  List,
  Row,
  Segmented,
  Space,
  Tag,
  Typography,
} from "antd";
import type { GymListItemDto } from "@contracts/api";
import { LeafletGymsMap } from "../components/LeafletGymsMap";
import { apiClient } from "../infrastructure/apiClient";
import { setSelectedGymId, useAppDispatch, useAppSelector } from "../infrastructure/store";
import {
  formatRub,
  getOccupancyBadge,
  GYM_STATUS_META,
  WEEKDAYS_SHORT,
} from "../utils/format";

const { Title, Text, Paragraph } = Typography;

export function GymsMapPage() {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();

  const user = useAppSelector((s) => s.auth.user);
  const themeMode = useAppSelector((s) => s.ui.themeMode);

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [activeGymId, setActiveGymId] = useState<string | null>(null);

  const { data: gyms = [], isFetching } = useQuery({
    queryKey: ["all-gyms-map"],
    queryFn: () => apiClient.gyms.list({ include_all: true }),
  });

  const filteredGyms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return gyms.filter((g) => {
      if (statusFilter !== "all" && g.status !== statusFilter) return false;
      if (q && !g.name.toLowerCase().includes(q) && !g.address.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [gyms, statusFilter, search]);

  const selectedGymId = activeGymId ?? filteredGyms[0]?.gym_id ?? null;

  const { data: selectedDetail } = useQuery({
    queryKey: ["gym-map-detail", selectedGymId],
    queryFn: () => apiClient.gyms.getDetail(selectedGymId!),
    enabled: Boolean(selectedGymId),
  });

  const canEditSelected =
    user?.role === "gym_admin" &&
    selectedGymId !== null &&
    user.gym_ids.includes(selectedGymId);

  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <Row justify="space-between" align="middle" gutter={[16, 12]}>
        <Col>
          <Title level={3} style={{ margin: 0 }}>
            Карта залов Москвы ({filteredGyms.length})
          </Title>
          <Text type="secondary">
            Настоящая карта OpenStreetMap со всеми залами платформы, индексами загруженности и тарифами
          </Text>
        </Col>
        <Col>
          <Space wrap>
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="Поиск по названию или адресу..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: 250 }}
            />
            <Segmented
              value={statusFilter}
              onChange={(v) => setStatusFilter(String(v))}
              options={[
                { label: `Все (${gyms.length})`, value: "all" },
                { label: "Опубликованы", value: "published" },
                { label: "На модерации", value: "moderation" },
              ]}
            />
          </Space>
        </Col>
      </Row>

      <Row gutter={[20, 20]}>
        <Col xs={24} lg={9}>
          <Card
            title={`Список залов (${filteredGyms.length})`}
            style={{ borderRadius: 20 }}
            styles={{ body: { padding: 0 } }}
          >
            <List<GymListItemDto>
              loading={isFetching}
              dataSource={filteredGyms}
              style={{ maxHeight: 560, overflowY: "auto" }}
              locale={{ emptyText: "Залы не найдены" }}
              renderItem={(gym) => {
                const isSelected = gym.gym_id === selectedGymId;
                const occ = getOccupancyBadge(gym.occupancy.index);
                const statusMeta = GYM_STATUS_META[gym.status];
                return (
                  <List.Item
                    onClick={() => setActiveGymId(gym.gym_id)}
                    style={{
                      cursor: "pointer",
                      padding: "12px 16px",
                      background: isSelected ? "rgba(217, 91, 56, 0.08)" : undefined,
                      borderLeft: isSelected ? "4px solid #D95B38" : "4px solid transparent",
                    }}
                  >
                    <div style={{ width: "100%" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <Text strong>{gym.name}</Text>
                        <Tag color={occ.tagColor}>
                          {gym.occupancy.index !== null ? `${gym.occupancy.index}/10` : "—"}
                        </Tag>
                      </div>
                      <Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 2 }}>
                        <EnvironmentOutlined /> {gym.address}
                      </Text>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
                        <Space size={4}>
                          <Tag color={statusMeta.color}>{statusMeta.label}</Tag>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            ★ {gym.rating > 0 ? gym.rating.toFixed(1) : "Новый"}
                          </Text>
                        </Space>
                        <Text strong style={{ color: themeMode === "dark" ? "#EA7452" : "#D95B38" }}>
                          от {gym.min_price_kop !== null ? formatRub(gym.min_price_kop) : "—"}
                        </Text>
                      </div>
                    </div>
                  </List.Item>
                );
              }}
            />
          </Card>
        </Col>

        <Col xs={24} lg={15}>
          <Space direction="vertical" size="middle" style={{ width: "100%" }}>
            <Card style={{ borderRadius: 20 }} styles={{ body: { padding: 10 } }}>
              <LeafletGymsMap
                mode="overview"
                gyms={filteredGyms}
                selectedGymId={selectedGymId}
                onSelectGym={(id) => setActiveGymId(id)}
                height={520}
                themeMode={themeMode}
              />
            </Card>

            {selectedDetail && (
              <Card
                title={
                  <Space>
                    <ShopOutlined />
                    <span>{selectedDetail.name}</span>
                    <Tag color={GYM_STATUS_META[selectedDetail.status].color}>
                      {GYM_STATUS_META[selectedDetail.status].label}
                    </Tag>
                  </Space>
                }
                extra={
                  <Space>
                    {canEditSelected && (
                      <Button
                        type="primary"
                        onClick={() => {
                          dispatch(setSelectedGymId(selectedDetail.gym_id));
                          navigate("/gym");
                        }}
                      >
                        Редактировать карточку
                      </Button>
                    )}
                    {user?.role === "platform_operator" && (
                      <Button onClick={() => navigate("/moderation")}>К модерации</Button>
                    )}
                  </Space>
                }
                style={{ borderRadius: 20 }}
              >
                <Space direction="vertical" size="middle" style={{ width: "100%" }}>
                  <Row gutter={[16, 16]} align="middle">
                    <Col xs={24} sm={8}>
                      <img
                        src={
                          selectedDetail.activities.includes("swimming")
                            ? `${import.meta.env.BASE_URL}gyms/pool.jpg`
                            : selectedDetail.activities.includes("yoga")
                              ? `${import.meta.env.BASE_URL}gyms/yoga.jpg`
                              : `${import.meta.env.BASE_URL}gyms/loft.jpg`
                        }
                        alt={selectedDetail.name}
                        style={{
                          width: "100%",
                          height: 132,
                          objectFit: "cover",
                          borderRadius: 14,
                          display: "block",
                        }}
                      />
                    </Col>
                    <Col xs={24} sm={16}>
                      <Paragraph style={{ marginBottom: 0 }}>{selectedDetail.description}</Paragraph>
                    </Col>
                  </Row>

                  <Descriptions size="small" column={2} bordered>
                    <Descriptions.Item label="Партнёр">{selectedDetail.partner_name}</Descriptions.Item>
                    <Descriptions.Item label="Телефон">
                      <PhoneOutlined /> {selectedDetail.phone}
                    </Descriptions.Item>
                    <Descriptions.Item label="Адрес">{selectedDetail.address}</Descriptions.Item>
                    <Descriptions.Item label="Часы работы">
                      {selectedDetail.opening_time}–{selectedDetail.closing_time}
                    </Descriptions.Item>
                    <Descriptions.Item label="Загруженность сейчас">
                      <TeamOutlined /> {selectedDetail.occupancy.visitors ?? 0} из {selectedDetail.capacity} чел. (индекс{" "}
                      {selectedDetail.occupancy.index ?? "—"}/10)
                    </Descriptions.Item>
                    <Descriptions.Item label="Режим допуска">
                      {selectedDetail.access_mode === "scanner" ? "Ручной сканер QR" : "Турникет СКУД"}
                    </Descriptions.Item>
                  </Descriptions>

                  <div>
                    <Text strong style={{ display: "block", marginBottom: 6 }}>
                      Тарифы:
                    </Text>
                    <Space wrap>
                      {selectedDetail.tariffs.map((t) => (
                        <Tag
                          key={t.tariff_id}
                          style={{
                            background: themeMode === "dark" ? "#3A2118" : "#FCECE6",
                            color: themeMode === "dark" ? "#EA7452" : "#D95B38",
                            borderColor: "transparent",
                            borderRadius: 999,
                            fontWeight: 600,
                          }}
                        >
                          {t.title}: {formatRub(t.price_kop)} ({t.duration_days} дн.)
                        </Tag>
                      ))}
                    </Space>
                  </div>

                  {selectedDetail.schedule.length > 0 && (
                    <div>
                      <Text strong style={{ display: "block", marginBottom: 6 }}>
                        Ближайшие занятия:
                      </Text>
                      <Space wrap>
                        {selectedDetail.schedule.map((s) => (
                          <Tag key={s.slot_id}>
                            {WEEKDAYS_SHORT[s.day_of_week]} {s.start_time} · {s.title}
                          </Tag>
                        ))}
                      </Space>
                    </div>
                  )}
                </Space>
              </Card>
            )}
          </Space>
        </Col>
      </Row>
    </Space>
  );
}

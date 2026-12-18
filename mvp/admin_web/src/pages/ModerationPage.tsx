/** Экран модерации карточек залов и отзывов (роль platform_operator). */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckOutlined, CloseOutlined, EyeOutlined, StopOutlined } from "@ant-design/icons";
import {
  Button,
  Card,
  Descriptions,
  Input,
  Modal,
  Rate,
  Segmented,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from "antd";
import type { GymDetailDto, ReviewDto } from "@contracts/api";
import { apiClient, extractApiErrorMessage } from "../infrastructure/apiClient";
import { formatDateTime, formatRub, GYM_STATUS_META, REVIEW_STATUS_META } from "../utils/format";

const { Title, Text, Paragraph } = Typography;

export function ModerationPage() {
  const queryClient = useQueryClient();

  const [gymFilter, setGymFilter] = useState<string>("all");
  const [reviewFilter, setReviewFilter] = useState<string>("all");
  const [previewGym, setPreviewGym] = useState<GymDetailDto | null>(null);
  const [verdictComment, setVerdictComment] = useState("");

  const { data: gyms = [], isFetching: gymsLoading } = useQuery({
    queryKey: ["moderation-gyms", gymFilter],
    queryFn: () => apiClient.moderation.listGyms(gymFilter),
  });

  const { data: reviews = [], isFetching: reviewsLoading } = useQuery({
    queryKey: ["moderation-reviews", reviewFilter],
    queryFn: () => apiClient.moderation.listReviews(reviewFilter),
  });

  const gymVerdictMutation = useMutation({
    mutationFn: (args: { gymId: string; action: "approve" | "reject" | "block"; comment?: string }) =>
      apiClient.moderation.verdictGym(args.gymId, { action: args.action, comment: args.comment ?? null }),
    onSuccess: (updated) => {
      message.success(`Зал «${updated.name}»: статус ${GYM_STATUS_META[updated.status].label}`);
      setPreviewGym(null);
      setVerdictComment("");
      void queryClient.invalidateQueries({ queryKey: ["moderation-gyms"] });
    },
    onError: (err) => message.error(extractApiErrorMessage(err)),
  });

  const reviewVerdictMutation = useMutation({
    mutationFn: (args: { reviewId: string; action: "approve" | "reject" }) =>
      apiClient.moderation.verdictReview(args.reviewId, { action: args.action }),
    onSuccess: () => {
      message.success("Статус отзыва обновлён");
      void queryClient.invalidateQueries({ queryKey: ["moderation-reviews"] });
    },
    onError: (err) => message.error(extractApiErrorMessage(err)),
  });

  const pendingGymsCount = gyms.filter((g) => g.status === "moderation").length;
  const pendingReviewsCount = reviews.filter((r) => r.status === "pending").length;

  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <div>
        <Title level={3} style={{ margin: 0 }}>
          Модерация залов и отзывов
        </Title>
        <Text type="secondary">
          Проверка карточек новых залов перед публикацией в каталоге и модерация отзывов клиентов
        </Text>
      </div>

      <Card style={{ borderRadius: 14 }}>
        <Tabs
          items={[
            {
              key: "gyms",
              label: `Карточки залов (на проверке: ${pendingGymsCount})`,
              children: (
                <Space direction="vertical" size="middle" style={{ width: "100%" }}>
                  <Segmented
                    value={gymFilter}
                    onChange={(v) => setGymFilter(String(v))}
                    options={[
                      { label: "Все", value: "all" },
                      { label: "На модерации", value: "moderation" },
                      { label: "Опубликованы", value: "published" },
                      { label: "Черновики", value: "draft" },
                      { label: "Заблокированы", value: "blocked" },
                    ]}
                  />

                  <Table<GymDetailDto>
                    rowKey="gym_id"
                    loading={gymsLoading}
                    dataSource={gyms}
                    pagination={{ pageSize: 8 }}
                    columns={[
                      {
                        title: "Зал",
                        render: (_, g) => (
                          <div>
                            <Text strong>{g.name}</Text>
                            <div>
                              <Text type="secondary" style={{ fontSize: 12 }}>
                                {g.partner_name} · {g.address}
                              </Text>
                            </div>
                          </div>
                        ),
                      },
                      {
                        title: "Статус",
                        dataIndex: "status",
                        width: 150,
                        render: (st: GymDetailDto["status"]) => (
                          <Tag color={GYM_STATUS_META[st].color}>{GYM_STATUS_META[st].label}</Tag>
                        ),
                      },
                      {
                        title: "Тарифы / Места",
                        width: 170,
                        render: (_, g) => (
                          <span>
                            {g.tariffs.length} тар. · {g.capacity} чел.
                          </span>
                        ),
                      },
                      {
                        title: "Действия",
                        width: 280,
                        render: (_, g) => (
                          <Space>
                            <Button
                              size="small"
                              icon={<EyeOutlined />}
                              onClick={() => {
                                setPreviewGym(g);
                                setVerdictComment(g.moderation_comment ?? "");
                              }}
                            >
                              Проверить
                            </Button>
                            <Button
                              size="small"
                              type="primary"
                              icon={<CheckOutlined />}
                              disabled={g.status === "published"}
                              onClick={() =>
                                gymVerdictMutation.mutate({ gymId: g.gym_id, action: "approve", comment: "Одобрено оператором" })
                              }
                            >
                              Одобрить
                            </Button>
                          </Space>
                        ),
                      },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: "reviews",
              label: `Отзывы клиентов (ожидают: ${pendingReviewsCount})`,
              children: (
                <Space direction="vertical" size="middle" style={{ width: "100%" }}>
                  <Segmented
                    value={reviewFilter}
                    onChange={(v) => setReviewFilter(String(v))}
                    options={[
                      { label: "Все", value: "all" },
                      { label: "Ожидают проверки", value: "pending" },
                      { label: "Опубликованы", value: "approved" },
                      { label: "Отклонены", value: "rejected" },
                    ]}
                  />

                  <Table<ReviewDto>
                    rowKey="review_id"
                    loading={reviewsLoading}
                    dataSource={reviews}
                    pagination={{ pageSize: 8 }}
                    columns={[
                      { title: "Дата", dataIndex: "created_at", width: 150, render: (v: string) => formatDateTime(v) },
                      { title: "Зал", dataIndex: "gym_name", width: 200 },
                      { title: "Автор", dataIndex: "author_name", width: 150 },
                      { title: "Оценка", dataIndex: "rating", width: 140, render: (r: number) => <Rate disabled value={r} style={{ fontSize: 14 }} /> },
                      { title: "Отзыв", dataIndex: "comment" },
                      {
                        title: "Статус",
                        dataIndex: "status",
                        width: 150,
                        render: (st: ReviewDto["status"]) => (
                          <Tag color={REVIEW_STATUS_META[st].color}>{REVIEW_STATUS_META[st].label}</Tag>
                        ),
                      },
                      {
                        title: "Решение",
                        width: 210,
                        render: (_, r) => (
                          <Space>
                            <Button
                              size="small"
                              type="primary"
                              icon={<CheckOutlined />}
                              disabled={r.status === "approved"}
                              onClick={() => reviewVerdictMutation.mutate({ reviewId: r.review_id, action: "approve" })}
                            >
                              Одобрить
                            </Button>
                            <Button
                              size="small"
                              danger
                              icon={<CloseOutlined />}
                              disabled={r.status === "rejected"}
                              onClick={() => reviewVerdictMutation.mutate({ reviewId: r.review_id, action: "reject" })}
                            >
                              Отклонить
                            </Button>
                          </Space>
                        ),
                      },
                    ]}
                  />
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={Boolean(previewGym)}
        width={760}
        title={previewGym ? `Проверка карточки: ${previewGym.name}` : ""}
        onCancel={() => setPreviewGym(null)}
        footer={
          previewGym
            ? [
                <Button
                  key="block"
                  danger
                  icon={<StopOutlined />}
                  onClick={() =>
                    gymVerdictMutation.mutate({ gymId: previewGym.gym_id, action: "block", comment: verdictComment || "Заблокировано оператором" })
                  }
                >
                  Заблокировать
                </Button>,
                <Button
                  key="reject"
                  onClick={() =>
                    gymVerdictMutation.mutate({ gymId: previewGym.gym_id, action: "reject", comment: verdictComment || "Возвращено на доработку" })
                  }
                >
                  На доработку
                </Button>,
                <Button
                  key="approve"
                  type="primary"
                  icon={<CheckOutlined />}
                  onClick={() =>
                    gymVerdictMutation.mutate({ gymId: previewGym.gym_id, action: "approve", comment: verdictComment || "Карточка проверена" })
                  }
                >
                  Одобрить и опубликовать
                </Button>,
              ]
            : null
        }
      >
        {previewGym && (
          <Space direction="vertical" size="middle" style={{ width: "100%" }}>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Партнёр">{previewGym.partner_name}</Descriptions.Item>
              <Descriptions.Item label="Статус">
                <Tag color={GYM_STATUS_META[previewGym.status].color}>{GYM_STATUS_META[previewGym.status].label}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Адрес">{previewGym.address}</Descriptions.Item>
              <Descriptions.Item label="Телефон">{previewGym.phone}</Descriptions.Item>
              <Descriptions.Item label="Вместимость">{previewGym.capacity} чел.</Descriptions.Item>
              <Descriptions.Item label="Режим допуска">
                {previewGym.access_mode === "scanner" ? "Сканер QR у стойки" : "Турникет СКУД"}
              </Descriptions.Item>
            </Descriptions>

            <div>
              <Text strong>Описание:</Text>
              <Paragraph style={{ marginTop: 4 }}>{previewGym.description}</Paragraph>
            </div>

            <div>
              <Text strong>Тарифы:</Text>
              <div style={{ marginTop: 6 }}>
                <Space wrap>
                  {previewGym.tariffs.map((t) => (
                    <Tag key={t.tariff_id} color="blue">
                      {t.title} — {formatRub(t.price_kop)}
                    </Tag>
                  ))}
                </Space>
              </div>
            </div>

            <div>
              <Text strong>Комментарий оператора:</Text>
              <Input.TextArea
                rows={2}
                value={verdictComment}
                onChange={(e) => setVerdictComment(e.target.value)}
                placeholder="Причина возврата на доработку или заметка об одобрении"
                style={{ marginTop: 6 }}
              />
            </div>
          </Space>
        )}
      </Modal>
    </Space>
  );
}

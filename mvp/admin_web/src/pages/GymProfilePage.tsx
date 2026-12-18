/** Экран Ф6 «Карточка зала, тарифы, расписание и журнал аудита». */

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  SendOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Form,
  Image,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
} from "antd";
import type { AuditLogDto, ScheduleSlotDto, ScheduleSlotInput, TariffDto } from "@contracts/api";
import { API_BASE_URL, apiClient, extractApiErrorMessage } from "../infrastructure/apiClient";
import { LeafletGymsMap } from "../components/LeafletGymsMap";
import { readFileAsDataUrl, validateImageFile } from "../infrastructure/fileService";
import { setSelectedGymId, useAppDispatch, useAppSelector } from "../infrastructure/store";
import { formatDateTime, formatRub, GYM_STATUS_META, ROLE_LABELS, WEEKDAYS_SHORT } from "../utils/format";

const { Title, Text } = Typography;
const { TextArea } = Input;

const gymFormSchema = z.object({
  name: z.string().min(2, "Минимум 2 символа"),
  description: z.string().min(5, "Добавьте описание (от 5 символов)"),
  address: z.string().min(4, "Укажите адрес зала"),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  phone: z.string().min(5, "Укажите телефон"),
  capacity: z.number().int().min(1, "Вместимость больше 0"),
  access_mode: z.enum(["scanner", "turnstile"]),
  occupancy_strategy: z.string(),
  opening_time: z.string().regex(/^\d{2}:\d{2}$/, "Формат ЧЧ:ММ"),
  closing_time: z.string().regex(/^\d{2}:\d{2}$/, "Формат ЧЧ:ММ"),
  activities: z.array(z.string()).min(1, "Выберите хотя бы один вид тренировок"),
  amenitiesText: z.string(),
});

type GymFormValues = z.infer<typeof gymFormSchema>;

export function GymProfilePage() {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();

  const user = useAppSelector((s) => s.auth.user);
  const selectedGymId = useAppSelector((s) => s.ui.selectedGymId);
  const themeMode = useAppSelector((s) => s.ui.themeMode);
  const gymId = selectedGymId ?? user?.gym_ids[0] ?? null;

  const [photos, setPhotos] = useState<string[]>([]);
  const [tariffModalOpen, setTariffModalOpen] = useState(false);
  const [editingTariff, setEditingTariff] = useState<TariffDto | null>(null);
  const [tariffTitle, setTariffTitle] = useState("");
  const [tariffDesc, setTariffDesc] = useState("");
  const [tariffPriceRub, setTariffPriceRub] = useState<number>(500);
  const [tariffDays, setTariffDays] = useState<number>(30);
  const [tariffUnlimited, setTariffUnlimited] = useState<boolean>(false);
  const [tariffVisits, setTariffVisits] = useState<number>(8);

  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [slotTitle, setSlotTitle] = useState("");
  const [slotCoach, setSlotCoach] = useState("");
  const [slotDow, setSlotDow] = useState<number>(0);
  const [slotStart, setSlotStart] = useState("19:00");
  const [slotEnd, setSlotEnd] = useState("20:00");
  const [slotActivity, setSlotActivity] = useState("strength");
  const [slotCapacity, setSlotCapacity] = useState(12);

  const [newGymModalOpen, setNewGymModalOpen] = useState(false);
  const [newGymName, setNewGymName] = useState("");
  const [newGymAddress, setNewGymAddress] = useState("");
  const [newGymCapacity, setNewGymCapacity] = useState(25);

  const { data: activityTypes = [] } = useQuery({
    queryKey: ["activity-types"],
    queryFn: () => apiClient.listActivityTypes(),
  });

  const { data: detail, isLoading } = useQuery({
    queryKey: ["gym-detail", gymId],
    queryFn: () => apiClient.gyms.getDetail(gymId!),
    enabled: Boolean(gymId),
  });

  const { data: auditLogs = [] } = useQuery({
    queryKey: ["gym-audit-log", gymId],
    queryFn: () => apiClient.gyms.getAuditLog(gymId!),
    enabled: Boolean(gymId),
  });

  const {
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isDirty },
  } = useForm<GymFormValues>({
    resolver: zodResolver(gymFormSchema),
    defaultValues: {
      name: "",
      description: "",
      address: "",
      lat: 55.7558,
      lon: 37.6173,
      phone: "+74951112233",
      capacity: 25,
      access_mode: "scanner",
      occupancy_strategy: "visit_timeout",
      opening_time: "07:00",
      closing_time: "23:00",
      activities: ["strength"],
      amenitiesText: "",
    },
  });

  useEffect(() => {
    if (detail) {
      reset({
        name: detail.name,
        description: detail.description,
        address: detail.address,
        lat: detail.lat,
        lon: detail.lon,
        phone: detail.phone,
        capacity: detail.capacity,
        access_mode: detail.access_mode,
        occupancy_strategy: detail.occupancy_strategy,
        opening_time: detail.opening_time,
        closing_time: detail.closing_time,
        activities: [...detail.activities],
        amenitiesText: detail.amenities.join(", "),
      });
      setPhotos([...detail.photos]);
    }
  }, [detail, reset]);

  const invalidateGym = () => {
    if (!gymId) return;
    void queryClient.invalidateQueries({ queryKey: ["gym-detail", gymId] });
    void queryClient.invalidateQueries({ queryKey: ["gym-audit-log", gymId] });
    void queryClient.invalidateQueries({ queryKey: ["my-gyms"] });
    void queryClient.invalidateQueries({ queryKey: ["gym-occupancy", gymId] });
  };

  const updateGymMutation = useMutation({
    mutationFn: (values: GymFormValues) =>
      apiClient.gyms.update(gymId!, {
        name: values.name,
        description: values.description,
        address: values.address,
        lat: values.lat,
        lon: values.lon,
        phone: values.phone,
        capacity: values.capacity,
        access_mode: values.access_mode,
        occupancy_strategy: values.occupancy_strategy,
        opening_time: values.opening_time,
        closing_time: values.closing_time,
        activities: values.activities,
        amenities: values.amenitiesText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        photos,
      }),
    onSuccess: () => {
      message.success("Карточка зала сохранена");
      invalidateGym();
    },
    onError: (err) => message.error(extractApiErrorMessage(err)),
  });

  const submitModerationMutation = useMutation({
    mutationFn: () => apiClient.gyms.submitModeration(gymId!),
    onSuccess: () => {
      message.success("Карточка отправлена на модерацию");
      invalidateGym();
    },
    onError: (err) => message.error(extractApiErrorMessage(err)),
  });

  const createGymMutation = useMutation({
    mutationFn: () =>
      apiClient.gyms.create({
        name: newGymName,
        description: "Новый фитнес-клуб. Заполните подробное описание и добавьте тарифы.",
        address: newGymAddress,
        lat: 55.7558,
        lon: 37.6173,
        phone: "+74950001122",
        capacity: newGymCapacity,
        access_mode: "scanner",
        occupancy_strategy: "visit_timeout",
        opening_time: "08:00",
        closing_time: "22:00",
        activities: ["strength"],
        amenities: ["Душевые", "Шкафчики"],
        photos: [],
      }),
    onSuccess: (created) => {
      message.success(`Создан черновик зала «${created.name}»`);
      setNewGymModalOpen(false);
      setNewGymName("");
      setNewGymAddress("");
      dispatch(setSelectedGymId(created.gym_id));
      void queryClient.invalidateQueries({ queryKey: ["my-gyms"] });
    },
    onError: (err) => message.error(extractApiErrorMessage(err)),
  });

  const saveTariffMutation = useMutation({
    mutationFn: async () => {
      const priceKop = Math.round(tariffPriceRub * 100);
      const visitsTotal = tariffUnlimited ? null : tariffVisits;
      if (editingTariff) {
        return apiClient.tariffs.update(editingTariff.tariff_id, {
          title: tariffTitle,
          description: tariffDesc || null,
          price_kop: priceKop,
          duration_days: tariffDays,
          visits_total: visitsTotal,
        });
      }
      return apiClient.tariffs.create(gymId!, {
        title: tariffTitle,
        description: tariffDesc || null,
        price_kop: priceKop,
        duration_days: tariffDays,
        visits_total: visitsTotal,
      });
    },
    onSuccess: () => {
      message.success(editingTariff ? "Тариф обновлён" : "Тариф добавлен");
      setTariffModalOpen(false);
      invalidateGym();
    },
    onError: (err) => message.error(extractApiErrorMessage(err)),
  });

  const toggleTariffActive = async (tariff: TariffDto, checked: boolean) => {
    try {
      await apiClient.tariffs.update(tariff.tariff_id, { is_active: checked });
      message.success(checked ? "Тариф возвращён в продажу" : "Тариф снят с продажи");
      invalidateGym();
    } catch (err) {
      message.error(extractApiErrorMessage(err));
    }
  };

  const saveScheduleSlots = async (nextSlots: ScheduleSlotInput[]) => {
    try {
      await apiClient.gyms.update(gymId!, { schedule: nextSlots });
      message.success("Расписание обновлено");
      invalidateGym();
    } catch (err) {
      message.error(extractApiErrorMessage(err));
    }
  };

  const openCreateTariff = () => {
    setEditingTariff(null);
    setTariffTitle("");
    setTariffDesc("");
    setTariffPriceRub(600);
    setTariffDays(30);
    setTariffUnlimited(false);
    setTariffVisits(8);
    setTariffModalOpen(true);
  };

  const openEditTariff = (t: TariffDto) => {
    setEditingTariff(t);
    setTariffTitle(t.title);
    setTariffDesc(t.description ?? "");
    setTariffPriceRub(t.price_kop / 100);
    setTariffDays(t.duration_days);
    setTariffUnlimited(t.visits_total === null);
    setTariffVisits(t.visits_total ?? 8);
    setTariffModalOpen(true);
  };

  const handlePhotoBeforeUpload = async (file: File) => {
    const check = validateImageFile(file);
    if (!check.valid) {
      message.error(check.error);
      return Upload.LIST_IGNORE;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setPhotos((prev) => [...prev, dataUrl]);
      message.success(`Фото «${file.name}» добавлено. Не забудьте сохранить карточку.`);
    } catch (err) {
      message.error(extractApiErrorMessage(err));
    }
    return false;
  };

  if (!gymId || isLoading || !detail) {
    return (
      <Card loading={isLoading}>
        <Text type="secondary">Выберите зал или создайте новый.</Text>
      </Card>
    );
  }

  const statusMeta = GYM_STATUS_META[detail.status];
  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <Row justify="space-between" align="middle">
        <Col>
          <Space align="center">
            <Title level={3} style={{ margin: 0 }}>
              {detail.name}
            </Title>
            <Tag color={statusMeta.color}>{statusMeta.label}</Tag>
          </Space>
          <div>
            <Text type="secondary">Ведение карточки, тарифов абонементов, расписания и аудита</Text>
          </div>
        </Col>
        <Col>
          <Space>
            <Button icon={<PlusOutlined />} onClick={() => setNewGymModalOpen(true)}>
              Новый зал
            </Button>
            <Button
              type="primary"
              icon={<SendOutlined />}
              loading={submitModerationMutation.isPending}
              disabled={detail.status === "moderation"}
              onClick={() => submitModerationMutation.mutate()}
            >
              Отправить на модерацию
            </Button>
          </Space>
        </Col>
      </Row>

      {detail.moderation_comment && (
        <Alert
          type={detail.status === "published" ? "success" : "info"}
          showIcon
          message={`Комментарий модерации: ${detail.moderation_comment}`}
        />
      )}

      {/* Пошаговая подсказка (U-04) */}
      <Card style={{ borderRadius: 14 }}>
        <Tabs
          items={[
            {
              key: "profile",
              label: "Карточка зала",
              children: (
                <Form layout="vertical" onFinish={handleSubmit((vals) => updateGymMutation.mutate(vals))}>
                  <Row gutter={16}>
                    <Col xs={24} md={12}>
                      <Form.Item label="Название зала" validateStatus={errors.name ? "error" : ""} help={errors.name?.message}>
                        <Controller name="name" control={control} render={({ field }) => <Input {...field} />} />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={12}>
                      <Form.Item label="Адрес" validateStatus={errors.address ? "error" : ""} help={errors.address?.message}>
                        <Controller name="address" control={control} render={({ field }) => <Input {...field} />} />
                      </Form.Item>
                    </Col>
                  </Row>

                  <Form.Item label="Описание зала" validateStatus={errors.description ? "error" : ""} help={errors.description?.message}>
                    <Controller name="description" control={control} render={({ field }) => <TextArea rows={3} {...field} />} />
                  </Form.Item>

                  <Row gutter={16}>
                    <Col xs={24} md={6}>
                      <Form.Item label="Телефон стойки">
                        <Controller name="phone" control={control} render={({ field }) => <Input {...field} />} />
                      </Form.Item>
                    </Col>
                    <Col xs={12} md={6}>
                      <Form.Item label="Широта">
                        <Controller
                          name="lat"
                          control={control}
                          render={({ field }) => (
                            <InputNumber style={{ width: "100%" }} step={0.0001} value={field.value} onChange={(v) => field.onChange(v ?? 55.75)} />
                          )}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={12} md={6}>
                      <Form.Item label="Долгота">
                        <Controller
                          name="lon"
                          control={control}
                          render={({ field }) => (
                            <InputNumber style={{ width: "100%" }} step={0.0001} value={field.value} onChange={(v) => field.onChange(v ?? 37.61)} />
                          )}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={6}>
                      <Form.Item label="Вместимость (чел.)">
                        <Controller
                          name="capacity"
                          control={control}
                          render={({ field }) => (
                            <InputNumber style={{ width: "100%" }} min={1} max={1000} value={field.value} onChange={(v) => field.onChange(v ?? 1)} />
                          )}
                        />
                      </Form.Item>
                    </Col>
                  </Row>

                  <Form.Item
                    label="Точка зала на карте (OpenStreetMap — нажмите на карту, чтобы уточнить координаты)"
                    style={{ marginBottom: 18 }}
                  >
                    <LeafletGymsMap
                      mode="picker"
                      pickerLat={watch("lat") ?? 55.7558}
                      pickerLon={watch("lon") ?? 37.6173}
                      onPickCoordinates={(lat, lon) => {
                        setValue("lat", lat, { shouldDirty: true });
                        setValue("lon", lon, { shouldDirty: true });
                      }}
                      height={260}
                      themeMode={themeMode}
                    />
                  </Form.Item>

                  <Row gutter={16}>
                    <Col xs={24} md={6}>
                      <Form.Item label="Способ допуска">
                        <Controller
                          name="access_mode"
                          control={control}
                          render={({ field }) => (
                            <Select
                              {...field}
                              options={[
                                { value: "scanner", label: "Ручной сканер у стойки" },
                                { value: "turnstile", label: "Турникет СКУД (MQTT)" },
                              ]}
                            />
                          )}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={6}>
                      <Form.Item label="Стратегия загруженности">
                        <Controller
                          name="occupancy_strategy"
                          control={control}
                          render={({ field }) => (
                            <Select
                              {...field}
                              options={[
                                { value: "visit_timeout", label: "По длительности визита (3 ч)" },
                                { value: "exact_balance", label: "По числу входов и выходов" },
                                { value: "smoothed_visit_timeout", label: "По длительности визита со сглаживанием" },
                                { value: "smoothed_exact_balance", label: "По входам и выходам со сглаживанием" },
                              ]}
                            />
                          )}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={12} md={6}>
                      <Form.Item label="Открытие">
                        <Controller name="opening_time" control={control} render={({ field }) => <Input {...field} />} />
                      </Form.Item>
                    </Col>
                    <Col xs={12} md={6}>
                      <Form.Item label="Закрытие">
                        <Controller name="closing_time" control={control} render={({ field }) => <Input {...field} />} />
                      </Form.Item>
                    </Col>
                  </Row>

                  <Row gutter={16}>
                    <Col xs={24} md={12}>
                      <Form.Item label="Виды тренировок" validateStatus={errors.activities ? "error" : ""} help={errors.activities?.message}>
                        <Controller
                          name="activities"
                          control={control}
                          render={({ field }) => (
                            <Select
                              mode="multiple"
                              value={field.value}
                              onChange={field.onChange}
                              options={activityTypes.map((a) => ({ value: a.slug, label: a.name }))}
                            />
                          )}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={12}>
                      <Form.Item label="Удобства (через запятую)">
                        <Controller name="amenitiesText" control={control} render={({ field }) => <Input {...field} />} />
                      </Form.Item>
                    </Col>
                  </Row>

                  <Form.Item label="Фотографии зала">
                    <Space direction="vertical" style={{ width: "100%" }}>
                      <Upload
                        beforeUpload={handlePhotoBeforeUpload}
                        showUploadList={false}
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      >
                        <Button icon={<UploadOutlined />}>Загрузить фото (до 5 МБ)</Button>
                      </Upload>
                      <Image.PreviewGroup>
                        <Space wrap align="start">
                          {photos.map((src, idx) => (
                            <Space key={idx} direction="vertical" size={4}>
                              <Image
                                width={134}
                                height={86}
                                style={{ objectFit: "cover", borderRadius: 9 }}
                                src={src.startsWith("/api/") ? API_BASE_URL + src : src}
                                alt={idx === 0 ? "Обложка зала" : `Фото зала №${idx + 1}`}
                              />
                              <Space size={4}>
                                {idx === 0 ? <Tag color="volcano">Обложка</Tag> : (
                                  <Button type="link" size="small" onClick={() =>
                                    setPhotos(prev => [src, ...prev.filter((_, i) => i !== idx)])
                                  }>На обложку</Button>
                                )}
                                <Button
                                  type="text"
                                  size="small"
                                  danger
                                  aria-label={`Убрать фото ${idx + 1}`}
                                  icon={<DeleteOutlined />}
                                  onClick={() => setPhotos(prev => prev.filter((_, i) => i !== idx))}
                                />
                              </Space>
                            </Space>
                          ))}
                        </Space>
                      </Image.PreviewGroup>
                    </Space>
                  </Form.Item>

                  <Button
                    type="primary"
                    htmlType="submit"
                    size="large"
                    loading={updateGymMutation.isPending}
                  >
                    Сохранить {isDirty ? "*" : ""}
                  </Button>
                </Form>
              ),
            },
            {
              key: "tariffs",
              label: `Тарифы (${detail.tariffs.length})`,
              children: (
                <Space direction="vertical" size="middle" style={{ width: "100%" }}>
                  <Row justify="space-between" align="middle">
                    <Text type="secondary">
                      Снятые с продажи тарифы сохраняются в старых заказах.
                    </Text>
                    <Button type="primary" icon={<PlusOutlined />} onClick={openCreateTariff}>
                      + Тариф
                    </Button>
                  </Row>
                  <Table<TariffDto>
                    rowKey="tariff_id"
                    pagination={false}
                    dataSource={detail.tariffs}
                    columns={[
                      { title: "Название", dataIndex: "title" },
                      { title: "Описание", dataIndex: "description", render: (v: string | null) => v ?? "—" },
                      { title: "Цена", dataIndex: "price_kop", render: (v: number) => <Text strong>{formatRub(v)}</Text> },
                      { title: "Срок", dataIndex: "duration_days", render: (d: number) => `${d} дн.` },
                      {
                        title: "Посещений",
                        dataIndex: "visits_total",
                        render: (v: number | null) => (v === null ? "Безлимит" : v),
                      },
                      {
                        title: "В продаже",
                        dataIndex: "is_active",
                        render: (active: boolean, rec) => (
                          <Switch checked={active} onChange={(c) => void toggleTariffActive(rec, c)} />
                        ),
                      },
                      {
                        title: "Действия",
                        render: (_, rec) => (
                          <Button size="small" icon={<EditOutlined />} onClick={() => openEditTariff(rec)}>
                            Изменить
                          </Button>
                        ),
                      },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: "schedule",
              label: `Расписание (${detail.schedule.length})`,
              children: (
                <Space direction="vertical" size="middle" style={{ width: "100%" }}>
                  <Row justify="end">
                    <Button type="primary" icon={<PlusOutlined />} onClick={() => setSlotModalOpen(true)}>
                      Добавить занятие
                    </Button>
                  </Row>
                  <Table<ScheduleSlotDto>
                    rowKey="slot_id"
                    pagination={false}
                    dataSource={detail.schedule}
                    columns={[
                      {
                        title: "День",
                        dataIndex: "day_of_week",
                        width: 80,
                        render: (d: number) => WEEKDAYS_SHORT[d] ?? d,
                      },
                      {
                        title: "Время",
                        width: 130,
                        render: (_, s) => `${s.start_time}–${s.end_time}`,
                      },
                      { title: "Занятие", dataIndex: "title" },
                      { title: "Тренер", dataIndex: "coach_name", render: (v: string | null) => v ?? "—" },
                      { title: "Мест", dataIndex: "capacity", width: 80 },
                      {
                        title: "Удалить",
                        width: 90,
                        render: (_, s) => (
                          <Button
                            danger
                            size="small"
                            icon={<DeleteOutlined />}
                            onClick={() => {
                              const next = detail.schedule
                                .filter((item) => item.slot_id !== s.slot_id)
                                .map((item) => ({
                                  title: item.title,
                                  coach_name: item.coach_name,
                                  day_of_week: item.day_of_week,
                                  start_time: item.start_time,
                                  end_time: item.end_time,
                                  activity_slug: item.activity_slug,
                                  capacity: item.capacity,
                                }));
                              void saveScheduleSlots(next);
                            }}
                          />
                        ),
                      },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: "audit",
              label: `Журнал аудита (${auditLogs.length})`,
              children: (
                <Table<AuditLogDto>
                  rowKey="log_id"
                  size="small"
                  pagination={{ pageSize: 10 }}
                  dataSource={auditLogs}
                  columns={[
                    { title: "Время", dataIndex: "created_at", width: 150, render: (v: string) => formatDateTime(v) },
                    { title: "Сотрудник", dataIndex: "actor_name", width: 170 },
                    { title: "Роль", dataIndex: "actor_role", width: 160, render: (r: AuditLogDto["actor_role"]) => <Tag>{ROLE_LABELS[r]}</Tag> },
                    { title: "Событие", dataIndex: "action", width: 180 },
                    { title: "Детали", dataIndex: "details" },
                  ]}
                />
              ),
            },
          ]}
        />
      </Card>

      {/* Модальное окно тарифа */}
      <Modal
        open={tariffModalOpen}
        title={editingTariff ? "Редактировать тариф" : "Новый тариф абонемента"}
        onCancel={() => setTariffModalOpen(false)}
        onOk={() => saveTariffMutation.mutate()}
        okText="Сохранить"
        cancelText="Отмена"
        confirmLoading={saveTariffMutation.isPending}
      >
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <div>
            <Text strong>Название тарифа</Text>
            <Input value={tariffTitle} onChange={(e) => setTariffTitle(e.target.value)} placeholder="Например: 8 посещений" />
          </div>
          <div>
            <Text strong>Описание</Text>
            <Input value={tariffDesc} onChange={(e) => setTariffDesc(e.target.value)} placeholder="Условия доступа" />
          </div>
          <Row gutter={12}>
            <Col span={12}>
              <Text strong>Цена (₽)</Text>
              <InputNumber style={{ width: "100%" }} min={10} value={tariffPriceRub} onChange={(v) => setTariffPriceRub(v ?? 100)} />
            </Col>
            <Col span={12}>
              <Text strong>Срок действия (дней)</Text>
              <InputNumber style={{ width: "100%" }} min={1} max={365} value={tariffDays} onChange={(v) => setTariffDays(v ?? 30)} />
            </Col>
          </Row>
          <Space>
            <Switch checked={tariffUnlimited} onChange={setTariffUnlimited} />
            <Text>Безлимит посещений</Text>
          </Space>
          {!tariffUnlimited && (
            <div>
              <Text strong>Количество посещений</Text>
              <InputNumber style={{ width: "100%" }} min={1} max={500} value={tariffVisits} onChange={(v) => setTariffVisits(v ?? 1)} />
            </div>
          )}
        </Space>
      </Modal>

      {/* Модальное окно занятия */}
      <Modal
        open={slotModalOpen}
        title="Добавить занятие в расписание"
        onCancel={() => setSlotModalOpen(false)}
        onOk={() => {
          const next: ScheduleSlotInput[] = [
            ...detail.schedule.map((item) => ({
              title: item.title,
              coach_name: item.coach_name,
              day_of_week: item.day_of_week,
              start_time: item.start_time,
              end_time: item.end_time,
              activity_slug: item.activity_slug,
              capacity: item.capacity,
            })),
            {
              title: slotTitle || "Тренировка",
              coach_name: slotCoach || null,
              day_of_week: slotDow,
              start_time: slotStart,
              end_time: slotEnd,
              activity_slug: slotActivity,
              capacity: slotCapacity,
            },
          ];
          setSlotModalOpen(false);
          void saveScheduleSlots(next);
        }}
        okText="Добавить"
        cancelText="Отмена"
      >
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Input placeholder="Название занятия" value={slotTitle} onChange={(e) => setSlotTitle(e.target.value)} />
          <Input placeholder="Тренер" value={slotCoach} onChange={(e) => setSlotCoach(e.target.value)} />
          <Row gutter={12}>
            <Col span={12}>
              <Select
                style={{ width: "100%" }}
                value={slotDow}
                onChange={setSlotDow}
                options={WEEKDAYS_SHORT.map((w, idx) => ({ value: idx, label: w }))}
              />
            </Col>
            <Col span={12}>
              <Select
                style={{ width: "100%" }}
                value={slotActivity}
                onChange={setSlotActivity}
                options={activityTypes.map((a) => ({ value: a.slug, label: a.name }))}
              />
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Input value={slotStart} onChange={(e) => setSlotStart(e.target.value)} placeholder="19:00" />
            </Col>
            <Col span={8}>
              <Input value={slotEnd} onChange={(e) => setSlotEnd(e.target.value)} placeholder="20:00" />
            </Col>
            <Col span={8}>
              <InputNumber style={{ width: "100%" }} min={1} value={slotCapacity} onChange={(v) => setSlotCapacity(v ?? 10)} />
            </Col>
          </Row>
        </Space>
      </Modal>

      {/* Модальное окно создания зала */}
      <Modal
        open={newGymModalOpen}
        title="Создать черновик нового зала"
        onCancel={() => setNewGymModalOpen(false)}
        onOk={() => createGymMutation.mutate()}
        okText="Создать"
        cancelText="Отмена"
        confirmLoading={createGymMutation.isPending}
      >
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Input placeholder="Название зала" value={newGymName} onChange={(e) => setNewGymName(e.target.value)} />
          <Input placeholder="Адрес в Москве" value={newGymAddress} onChange={(e) => setNewGymAddress(e.target.value)} />
          <div>
            <Text strong>Вместимость (чел.)</Text>
            <InputNumber style={{ width: "100%" }} min={1} value={newGymCapacity} onChange={(v) => setNewGymCapacity(v ?? 25)} />
          </div>
        </Space>
      </Modal>
    </Space>
  );
}

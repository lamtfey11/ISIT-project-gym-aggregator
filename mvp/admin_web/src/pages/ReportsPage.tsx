/** Экран отчётности, аналитики и реестра выплат для 1С (F-06, F-10, F-23). */

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CheckCircleOutlined, DownloadOutlined, FileExcelOutlined, FileTextOutlined, SafetyCertificateOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Input,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from "antd";
import type { DqRuleResultDto, DqValidationResponseDto, PayoutRegistryItemDto, ReportGymBreakdownDto } from "@contracts/api";
import { apiClient, extractApiErrorMessage } from "../infrastructure/apiClient";
import { saveBlobDownload } from "../infrastructure/fileService";
import { useAppSelector } from "../infrastructure/store";
import { can } from "../services/authService";
import { formatRub, getOccupancyBadge } from "../utils/format";

const { Title, Text } = Typography;
const { RangePicker } = DatePicker;

interface ReportsPageProps {
  defaultTab?: "overview" | "payouts";
}

export function ReportsPage({ defaultTab = "overview" }: ReportsPageProps) {
  const queryClient = useQueryClient();
  const user = useAppSelector((s) => s.auth.user);
  const selectedGymId = useAppSelector((s) => s.ui.selectedGymId);

  const isGymAdmin = user?.role === "gym_admin";
  const canPayouts = can(user?.role, "payout_1c");

  const showPayouts = canPayouts && defaultTab === "payouts";
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs]>([
    dayjs().subtract(29, "day"),
    dayjs(),
  ]);
  const [filterGymId, setFilterGymId] = useState<string | undefined>(undefined);
  const [payoutMonth, setPayoutMonth] = useState<string>(dayjs().format("YYYY-MM"));
  const [exporting, setExporting] = useState(false);
  const [dqReport, setDqReport] = useState<DqValidationResponseDto | null>(null);
  const [dqLoading, setDqLoading] = useState(false);

  const effectiveGymId = isGymAdmin ? (selectedGymId ?? user?.gym_ids[0]) : filterGymId;

  const { data: allGyms = [] } = useQuery({
    queryKey: ["report-gyms-filter"],
    queryFn: () => apiClient.gyms.list({ include_all: true }),
    enabled: !isGymAdmin && !showPayouts,
  });

  const { data: overview, isFetching: overviewLoading } = useQuery({
    enabled: !showPayouts && (!isGymAdmin || Boolean(effectiveGymId)),
    queryKey: [
      "reports-overview",
      effectiveGymId,
      dateRange[0].format("YYYY-MM-DD"),
      dateRange[1].format("YYYY-MM-DD"),
    ],
    queryFn: () =>
      apiClient.reports.overview({
        gym_id: effectiveGymId,
        date_from: dateRange[0].format("YYYY-MM-DD"),
        date_to: dateRange[1].format("YYYY-MM-DD"),
      }),
  });

  const { data: payouts = [], isFetching: payoutsLoading } = useQuery({
    queryKey: ["reports-payouts", payoutMonth],
    queryFn: () => apiClient.reports.payoutRegistry(payoutMonth),
    enabled: showPayouts,
  });

  const handleExportSales = async (format: "csv" | "xlsx") => {
    setExporting(true);
    try {
      const blob = await apiClient.reports.exportSales(format, effectiveGymId);
      saveBlobDownload(blob, `sales_report_${dayjs().format("YYYY-MM-DD")}.${format}`);
      message.success(`Отчёт в формате ${format.toUpperCase()} сформирован`);
    } catch (err) {
      message.error(extractApiErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const handleExportXml = async () => {
    setExporting(true);
    try {
      const blob = await apiClient.reports.exportPayoutXml(payoutMonth);
      saveBlobDownload(blob, `payout_registry_${payoutMonth}.xml`);
      message.success(`Реестр начислений за ${payoutMonth} выгружен в XML для 1С`);
      void queryClient.invalidateQueries({ queryKey: ["reports-payouts"] });
    } catch (err) {
      message.error(extractApiErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const handleRunDq = async (simulateAnomaly: boolean) => {
    setDqLoading(true);
    try {
      const report = await apiClient.operator.validateDq(simulateAnomaly);
      setDqReport(report);
      if (report.fact_payments.status === "REJECTED") {
        message.warning(`StrictBatchPolicy отклонила партию: ${report.fact_payments.reason ?? "нарушение правил"}`);
      } else {
        message.success("Контроль качества данных пройден без ошибок");
      }
    } catch (err) {
      message.error(extractApiErrorMessage(err));
    } finally {
      setDqLoading(false);
    }
  };

  const dailyChartData = (overview?.daily ?? []).map((d) => ({
    date: dayjs(d.date).format("DD.MM"),
    revenueRub: Math.round(d.revenue_kop / 100),
    commissionRub: Math.round(d.commission_kop / 100),
    visits: d.visits_count,
  }));

  const gymChartData = (overview?.by_gym ?? []).map((g) => ({
    name: g.gym_name.length > 20 ? g.gym_name.slice(0, 18) + "…" : g.gym_name,
    gymShareRub: Math.round(g.gym_share_kop / 100),
    commissionRub: Math.round(g.platform_commission_kop / 100),
  }));

  const overviewContent = (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <Card size="small" style={{ borderRadius: 14 }}>
        <Row gutter={[16, 12]} justify="space-between" align="middle">
          <Col>
            <Space wrap>
              <RangePicker
                value={dateRange}
                onChange={(vals) => {
                  if (vals && vals[0] && vals[1]) {
                    setDateRange([vals[0], vals[1]]);
                  }
                }}
              />
              {!isGymAdmin && (
                <Select
                  allowClear
                  placeholder="Все залы платформы"
                  style={{ minWidth: 240 }}
                  value={filterGymId}
                  onChange={(val) => setFilterGymId(val)}
                  options={allGyms.map((g) => ({ value: g.gym_id, label: g.name }))}
                />
              )}
            </Space>
          </Col>
          <Col>
            <Space>
              <Button
                icon={<FileTextOutlined />}
                loading={exporting}
                onClick={() => void handleExportSales("csv")}
              >
                Скачать CSV
              </Button>
              <Button
                type="primary"
                icon={<FileExcelOutlined />}
                loading={exporting}
                onClick={() => void handleExportSales("xlsx")}
              >
                Скачать XLSX
              </Button>
            </Space>
          </Col>
        </Row>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={12} md={8} lg={4}>
          <Card loading={overviewLoading} style={{ borderRadius: 14 }}>
            <Statistic title="Оборот продаж" value={formatRub(overview?.total_revenue_kop ?? 0)} />
          </Card>
        </Col>
        <Col xs={12} md={8} lg={4}>
          <Card loading={overviewLoading} style={{ borderRadius: 14 }}>
            <Statistic title="Доля залов" value={formatRub(overview?.total_gym_share_kop ?? 0)} />
          </Card>
        </Col>
        <Col xs={12} md={8} lg={4}>
          <Card loading={overviewLoading} style={{ borderRadius: 14 }}>
            <Statistic title="Комиссия платформы" value={formatRub(overview?.total_commission_kop ?? 0)} />
          </Card>
        </Col>
        <Col xs={12} md={8} lg={4}>
          <Card loading={overviewLoading} style={{ borderRadius: 14 }}>
            <Statistic title="Оплаченных заказов" value={overview?.total_orders ?? 0} />
          </Card>
        </Col>
        <Col xs={12} md={8} lg={4}>
          <Card loading={overviewLoading} style={{ borderRadius: 14 }}>
            <Statistic title="Посещений (входы)" value={overview?.total_visits ?? 0} />
          </Card>
        </Col>
        <Col xs={12} md={8} lg={4}>
          <Card loading={overviewLoading} style={{ borderRadius: 14 }}>
            <Statistic title="Средний чек" value={formatRub(overview?.average_check_kop ?? 0)} />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card title="Динамика выручки и комиссии по дням (₽)" style={{ borderRadius: 14 }}>
            <div style={{ width: "100%", height: 280 }}>
              <ResponsiveContainer>
                <BarChart data={dailyChartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" />
                  <YAxis />
                  <Tooltip formatter={(val) => `${Number(val ?? 0).toLocaleString("ru-RU")} ₽`} />
                  <Legend />
                  <Bar dataKey="revenueRub" name="Выручка (₽)" fill="#0d9488" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="commissionRub" name="Комиссия (₽)" fill="#6366f1" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title="Выручка в разрезе залов (₽)" style={{ borderRadius: 14 }}>
            <div style={{ width: "100%", height: 280 }}>
              <ResponsiveContainer>
                <BarChart data={gymChartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis />
                  <Tooltip formatter={(val) => `${Number(val ?? 0).toLocaleString("ru-RU")} ₽`} />
                  <Legend />
                  <Bar dataKey="gymShareRub" name="Доля зала (₽)" stackId="a" fill="#0284c7" />
                  <Bar dataKey="commissionRub" name="Комиссия (₽)" stackId="a" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </Col>
      </Row>

      <Card title="Детализация по залам" style={{ borderRadius: 14 }}>
        <Table<ReportGymBreakdownDto>
          rowKey="gym_id"
          pagination={false}
          dataSource={overview?.by_gym ?? []}
          columns={[
            { title: "Зал", dataIndex: "gym_name" },
            { title: "Заказов", dataIndex: "orders_count", width: 100 },
            { title: "Оборот", dataIndex: "gross_revenue_kop", render: (v: number) => formatRub(v) },
            { title: "Доля зала", dataIndex: "gym_share_kop", render: (v: number) => <Text strong>{formatRub(v)}</Text> },
            { title: "Комиссия", dataIndex: "platform_commission_kop", render: (v: number) => formatRub(v) },
            { title: "Входы", dataIndex: "visits_count", width: 100 },
            {
              title: "Загрузка сейчас",
              dataIndex: "current_occupancy_index",
              width: 150,
              render: (idx: number | null) => {
                const badge = getOccupancyBadge(idx);
                return (
                  <Tag color={badge.tagColor}>
                    {idx !== null ? `${idx}/10 (${badge.label})` : "—"}
                  </Tag>
                );
              },
            },
          ]}
        />
      </Card>
    </Space>
  );

  const payoutsContent = (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Card size="small" style={{ borderRadius: 14 }}>
        <Row justify="space-between" align="middle">
          <Col>
            <Space>
              <Text strong>Отчётный месяц (ГГГГ-ММ):</Text>
              <Input
                style={{ width: 140 }}
                value={payoutMonth}
                onChange={(e) => setPayoutMonth(e.target.value)}
                placeholder="2026-12"
              />
            </Space>
          </Col>
          <Col>
            <Button
              type="primary"
              icon={<DownloadOutlined />}
              loading={exporting}
              onClick={() => void handleExportXml()}
            >
              Выгрузить XML для 1С
            </Button>
          </Col>
        </Row>
      </Card>

      <Card title={`Реестр начислений партнёрам за ${payoutMonth}`} style={{ borderRadius: 14 }}>
        <Table<PayoutRegistryItemDto>
          rowKey="partner_id"
          loading={payoutsLoading}
          dataSource={payouts}
          pagination={false}
          locale={{ emptyText: "За выбранный месяц оплаченных заказов не найдено" }}
          columns={[
            { title: "Партнёр", dataIndex: "partner_name" },
            { title: "ИНН", dataIndex: "partner_inn", width: 140 },
            { title: "Заказов", dataIndex: "orders_count", width: 100 },
            { title: "Оборот", dataIndex: "gross_amount_kop", render: (v: number) => formatRub(v) },
            { title: "Комиссия", dataIndex: "commission_kop", render: (v: number) => formatRub(v) },
            { title: "К выплате залу", dataIndex: "payout_amount_kop", render: (v: number) => <Text strong>{formatRub(v)}</Text> },
            {
              title: "Статус в 1С",
              dataIndex: "status",
              width: 150,
              render: (st: PayoutRegistryItemDto["status"]) => (
                <Tag color={st === "exported_1c" ? "green" : st === "paid" ? "purple" : "blue"}>
                  {st === "exported_1c" ? "Выгружен в 1С" : st === "paid" ? "Выплачен" : "Рассчитан"}
                </Tag>
              ),
            },
          ]}
        />
      </Card>

      <Card
        title={
          <Space>
            <SafetyCertificateOutlined />
            <span>Контроль качества витрин</span>
          </Space>
        }
        extra={
          <Space>
            <Button
              loading={dqLoading}
              icon={<CheckCircleOutlined />}
              onClick={() => void handleRunDq(false)}
            >
              Проверить витрины
            </Button>
            <Button
              danger
              loading={dqLoading}
              onClick={() => void handleRunDq(true)}
            >
              Тест аномалии сплита (strict_batch)
            </Button>
          </Space>
        }
        style={{ borderRadius: 14 }}
      >
        {dqReport ? (
          <Space direction="vertical" size="middle" style={{ width: "100%" }}>
            <Alert
              type={dqReport.fact_payments.status === "ACCEPTED" ? "success" : "error"}
              showIcon
              message={`Витрина fact_payments: ${dqReport.fact_payments.status} (политика ${dqReport.fact_payments.policy_name})`}
              description={`Проверено строк: ${dqReport.fact_payments.total_rows}, принято: ${dqReport.fact_payments.accepted_rows}, отклонено: ${dqReport.fact_payments.quarantined_rows}. ${dqReport.fact_payments.reason ?? ""}`}
            />
            <Table<DqRuleResultDto>
              size="small"
              rowKey="rule_name"
              pagination={false}
              dataSource={[...dqReport.fact_payments.results]}
              columns={[
                { title: "Правило качества", dataIndex: "rule_name" },
                {
                  title: "Критичность",
                  dataIndex: "severity",
                  width: 130,
                  render: (s: string) => <Tag color={s === "CRITICAL" ? "red" : "orange"}>{s}</Tag>,
                },
                {
                  title: "Результат",
                  dataIndex: "passed",
                  width: 120,
                  render: (ok: boolean) => <Tag color={ok ? "green" : "red"}>{ok ? "Пройдено" : "Нарушено"}</Tag>,
                },
                { title: "Детали проверки", dataIndex: "details" },
              ]}
            />
          </Space>
        ) : (
          <Text type="secondary">
            Нажмите «Проверить витрины», чтобы найти ошибки в платежах и посещениях.
          </Text>
        )}
      </Card>
    </Space>
  );

  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <div>
        <Title level={3} style={{ margin: 0 }}>
          {showPayouts ? "Реестр выплат" : "Продажи и посещения"}
        </Title>
        <Text type="secondary">
          {showPayouts ? "Начисления партнёрам, проверка данных и выгрузка в 1С" : "Выручка, комиссии и посещаемость за выбранный период"}
        </Text>
      </div>
      {showPayouts ? payoutsContent : overviewContent}
    </Space>
  );
}

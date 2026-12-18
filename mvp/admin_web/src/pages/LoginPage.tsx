/** Экран входа в веб-панель администрирования (SMS по маске +7, OAuth VK/Sber, демо-роли). */

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BarChartOutlined,
  BulbOutlined,
  KeyOutlined,
  LoginOutlined,
  MobileOutlined,
  SafetyCertificateOutlined,
  ScanOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Divider,
  Input,
  Row,
  Space,
  Tag,
  Typography,
  message,
} from "antd";
import type { UserRole } from "@contracts/api";
import { extractApiErrorMessage } from "../infrastructure/apiClient";
import { toggleTheme, useAppDispatch, useAppSelector } from "../infrastructure/store";
import { authService, defaultRouteForRole } from "../services/authService";
import { formatPhoneInput } from "../utils/format";

const { Title, Text, Paragraph } = Typography;

export function LoginPage() {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const themeMode = useAppSelector((s) => s.ui.themeMode);

  const [phone, setPhone] = useState("+7 (999) 222-33-44");
  const [code, setCode] = useState("1234");
  const [smsSent, setSmsSent] = useState(false);
  const [demoHint, setDemoHint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleRequestSms = async () => {
    setLoading(true);
    try {
      const resp = await authService.requestSms(phone);
      setSmsSent(true);
      setDemoHint(resp.demo_code);
      setCode(resp.demo_code);
      message.success(`SMS-код отправлен на ${resp.phone} (демо-код: ${resp.demo_code})`);
    } catch (err) {
      message.error(extractApiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifySms = async () => {
    setLoading(true);
    try {
      const auth = await authService.verifySms(phone, code);
      message.success(`Добро пожаловать, ${auth.user.full_name}`);
      navigate(defaultRouteForRole(auth.user.role), { replace: true });
    } catch (err) {
      message.error(extractApiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleOAuth = async (provider: "vk" | "sber") => {
    setLoading(true);
    try {
      const auth = await authService.loginWithOAuth(provider, "gym_admin");
      message.success(`Вход выполнен через ${provider.toUpperCase()} ID`);
      navigate(defaultRouteForRole(auth.user.role), { replace: true });
    } catch (err) {
      message.error(extractApiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async (role: UserRole) => {
    setLoading(true);
    try {
      const auth = await authService.loginDemo(role);
      message.success(`Выполнен вход: ${auth.user.full_name}`);
      navigate(defaultRouteForRole(auth.user.role), { replace: true });
    } catch (err) {
      message.error(extractApiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        background:
          themeMode === "dark"
            ? "radial-gradient(circle at top left, #1C1A18 0%, #121110 100%)"
            : "radial-gradient(circle at top left, #EFEBE4 0%, #F7F5F2 100%)",
      }}
    >
      <div style={{ width: "100%", maxWidth: 960 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
          <Space size={10}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <span style={{ width: 9, height: 9, borderRadius: 999, background: "#D95B38", display: "inline-block" }} />
              <Text strong style={{ fontSize: 21, letterSpacing: "-0.03em" }}>
                зал рядом
              </Text>
            </span>
            <Tag
              style={{
                background: themeMode === "dark" ? "#3A2118" : "#FCECE6",
                color: themeMode === "dark" ? "#EA7452" : "#D95B38",
                borderColor: "transparent",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                padding: "3px 10px",
              }}
            >
              Веб-панель администрирования
            </Tag>
          </Space>
          <Button icon={<BulbOutlined />} onClick={() => dispatch(toggleTheme())}>
            {themeMode === "dark" ? "Светлая тема" : "Тёмная тема"}
          </Button>
        </div>

        <Row gutter={[24, 24]} align="stretch">
          <Col xs={24} md={12}>
            <Card style={{ height: "100%", borderRadius: 20 }}>
              <Title level={3} style={{ marginTop: 0 }}>
                Вход в рабочее место
              </Title>
              <Paragraph type="secondary">
                Для администраторов залов, операторов и аналитиков платформы.
              </Paragraph>

              <Space direction="vertical" size="middle" style={{ width: "100%" }}>
                <div>
                  <Text strong>Номер телефона</Text>
                  <Input
                    size="large"
                    prefix={<MobileOutlined />}
                    value={phone}
                    placeholder="+7 (999) 222-33-44"
                    onChange={(e) => setPhone(formatPhoneInput(e.target.value))}
                    style={{ marginTop: 6 }}
                  />
                </div>

                {smsSent && (
                  <div>
                    <Text strong>Код из SMS</Text>
                    <Input
                      size="large"
                      prefix={<KeyOutlined />}
                      value={code}
                      maxLength={6}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="1234"
                      style={{ marginTop: 6 }}
                    />
                    {demoHint && (
                      <Alert
                        type="info"
                        showIcon
                        style={{ marginTop: 8 }}
                        message={`Локальный режим: используйте код ${demoHint}`}
                      />
                    )}
                  </div>
                )}

                {!smsSent ? (
                  <Button
                    type="primary"
                    size="large"
                    block
                    loading={loading}
                    icon={<LoginOutlined />}
                    onClick={handleRequestSms}
                  >
                    Получить SMS-код
                  </Button>
                ) : (
                  <Space style={{ width: "100%" }} direction="vertical">
                    <Button
                      type="primary"
                      size="large"
                      block
                      loading={loading}
                      icon={<LoginOutlined />}
                      onClick={handleVerifySms}
                    >
                      Войти по коду
                    </Button>
                    <Button type="link" block onClick={() => setSmsSent(false)}>
                      Изменить номер телефона
                    </Button>
                  </Space>
                )}

                <Divider plain>или через другой сервис</Divider>

                <Row gutter={12}>
                  <Col span={12}>
                    <Button block size="large" loading={loading} onClick={() => handleOAuth("vk")}>
                      Войти через VK ID
                    </Button>
                  </Col>
                  <Col span={12}>
                    <Button block size="large" loading={loading} onClick={() => handleOAuth("sber")}>
                      Войти через Sber ID
                    </Button>
                  </Col>
                </Row>
              </Space>
            </Card>
          </Col>

          <Col xs={24} md={12}>
            <Card style={{ height: "100%", borderRadius: 20 }}>
              <Title level={4} style={{ marginTop: 0 }}>
                Быстрый демо-вход по ролям
              </Title>
              <Paragraph type="secondary">
                Выберите роль для входа в демо-режиме:
              </Paragraph>

              <Space direction="vertical" size="middle" style={{ width: "100%" }}>
                <Card
                  size="small"
                  hoverable
                  onClick={() => handleDemoLogin("gym_admin")}
                  style={{ borderRadius: 16 }}
                >
                  <Space align="start">
                    <ScanOutlined style={{ fontSize: 22, color: "#D95B38", marginTop: 4 }} />
                    <div>
                      <Text strong>Администратор зала</Text>
                      <div>
                        <Text type="secondary">Дмитрий Волков · 3 клуба</Text>
                      </div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        Стойка QR-пропусков, карточка зала и тарифы, отчёты
                      </Text>
                    </div>
                  </Space>
                </Card>

                <Card
                  size="small"
                  hoverable
                  onClick={() => handleDemoLogin("platform_operator")}
                  style={{ borderRadius: 16 }}
                >
                  <Space align="start">
                    <SafetyCertificateOutlined style={{ fontSize: 22, color: "#2E7D5B", marginTop: 4 }} />
                    <div>
                      <Text strong>Оператор платформы</Text>
                      <div>
                        <Text type="secondary">Елена Соколова · Офис платформы</Text>
                      </div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        Модерация залов и отзывов, условия размещения и комиссии, возвраты
                      </Text>
                    </div>
                  </Space>
                </Card>

                <Card
                  size="small"
                  hoverable
                  onClick={() => handleDemoLogin("analyst")}
                  style={{ borderRadius: 16 }}
                >
                  <Space align="start">
                    <BarChartOutlined style={{ fontSize: 22, color: themeMode === "dark" ? "#EA7452" : "#1C1A18", marginTop: 4 }} />
                    <div>
                      <Text strong>Аналитик платформы</Text>
                      <div>
                        <Text type="secondary">Мария Петрова · Отдел аналитики</Text>
                      </div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        Витрины выручки и посещений, выгрузки XLSX/CSV, реестр выплат XML (1С)
                      </Text>
                    </div>
                  </Space>
                </Card>

                <Alert
                  type="warning"
                  showIcon
                  icon={<UserOutlined />}
                  message="Номера для входа по SMS: +7 999 222-33-44 (админ), +7 999 333-44-55 (оператор), +7 999 444-55-66 (аналитик)."
                />
              </Space>
            </Card>
          </Col>
        </Row>
      </div>
    </div>
  );
}

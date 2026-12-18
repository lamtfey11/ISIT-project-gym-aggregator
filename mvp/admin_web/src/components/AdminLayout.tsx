/** Компонент adm_ui_shell: каркас SPA, боковое меню по роли, селектор зала и переключатель темы. */

import { useEffect, useMemo } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  AuditOutlined,
  IdcardOutlined,
  BarChartOutlined,
  BulbOutlined,
  CustomerServiceOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  LogoutOutlined,
  PercentageOutlined,
  QuestionCircleOutlined,
  ScanOutlined,
  ShopOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import { Badge, Button, Layout, Menu, Select, Space, Tag, Typography } from "antd";
import type { MenuProps } from "antd";
import { apiClient } from "../infrastructure/apiClient";
import { setSelectedGymId, toggleTheme, useAppDispatch, useAppSelector } from "../infrastructure/store";
import { authService, can } from "../services/authService";
import { ROLE_LABELS } from "../utils/format";

const { Sider, Header, Content } = Layout;
const { Text } = Typography;

export function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const dispatch = useAppDispatch();

  const user = useAppSelector((s) => s.auth.user);
  const themeMode = useAppSelector((s) => s.ui.themeMode);
  const selectedGymId = useAppSelector((s) => s.ui.selectedGymId);
  const pendingCount = useAppSelector((s) => s.access.pendingCount);

  const { data: myGyms } = useQuery({
    queryKey: ["my-gyms", user?.user_id],
    queryFn: () => apiClient.gyms.list({ mine: true }),
    enabled: user?.role === "gym_admin",
  });

  const activeGymId = myGyms?.some((gym) => gym.gym_id === selectedGymId)
    ? selectedGymId : myGyms?.[0]?.gym_id ?? null;

  useEffect(() => {
    if (activeGymId && activeGymId !== selectedGymId) dispatch(setSelectedGymId(activeGymId));
  }, [activeGymId, selectedGymId, dispatch]);

  const menuItems = useMemo<MenuProps["items"]>(() => {
    if (!user) return [];
    const items: NonNullable<MenuProps["items"]> = [];

    if (can(user.role, "desk")) {
      items.push({
        key: "/desk",
        icon: <ScanOutlined />,
        label: (
          <Space size={6}>
            <span>Стойка</span>
            {pendingCount > 0 && <Badge count={pendingCount} size="small" />}
          </Space>
        ),
      });
    }
    if (can(user.role, "memberships")) {
      items.push({ key: "/memberships", icon: <IdcardOutlined />, label: "Абонементы" });
    }
    if (can(user.role, "visitors")) {
      items.push({ key: "/visitors", icon: <TeamOutlined />, label: "Клиенты в зале" });
    }
    if (can(user.role, "gym_profile")) {
      items.push({
        key: "/gym",
        icon: <ShopOutlined />,
        label: "Карточка и тарифы",
      });
    }
    if (can(user.role, "gyms_map")) {
      items.push({
        key: "/map",
        icon: <EnvironmentOutlined />,
        label: "Карта залов",
      });
    }
    if (can(user.role, "moderation")) {
      items.push({
        key: "/moderation",
        icon: <AuditOutlined />,
        label: "Модерация",
      });
    }
    if (can(user.role, "placement_terms")) {
      items.push({
        key: "/terms",
        icon: <PercentageOutlined />,
        label: "Условия и комиссии",
      });
    }
    if (can(user.role, "support")) {
      items.push({
        key: "/support",
        icon: <CustomerServiceOutlined />,
        label: user.role === "gym_admin" ? "Обращения клиентов" : "Обращения и возвраты",
      });
    }
    if (can(user.role, "reports")) {
      items.push({
        key: "/reports",
        icon: <BarChartOutlined />,
        label: user.role === "analyst" ? "Продажи и посещения" : "Отчёты",
      });
    }
    if (can(user.role, "payout_1c")) {
      items.push({
        key: "/payouts",
        icon: <FileTextOutlined />,
        label: "Реестр выплат (1С)",
      });
    }
    return items;
  }, [user, pendingCount]);

  const selectedMenuKey = location.pathname === "/" ? "/desk" : location.pathname;

  const handleLogout = () => {
    authService.signOut();
    navigate("/login", { replace: true });
  };

  const isDark = themeMode === "dark";
  const borderCol = isDark ? "#2E2A26" : "#E6E2DC";

  return (
    <Layout className={isDark ? "dark-mode" : ""} style={{ minHeight: "100vh", background: isDark ? "#121110" : "#F7F5F2" }}>
      <Sider
        width={256}
        theme={isDark ? "dark" : "light"}
        style={{
          background: isDark ? "#1C1A18" : "#FFFFFF",
          borderRight: `1px solid ${borderCol}`,
        }}
      >
        <div style={{ padding: "20px 20px 16px", borderBottom: `1px solid ${borderCol}` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span
              style={{
                width: 9,
                height: 9,
                borderRadius: 999,
                background: "#D95B38",
                display: "inline-block",
              }}
            />
            <Text strong style={{ fontSize: 19, letterSpacing: "-0.03em", lineHeight: 1.1 }}>
              зал рядом
            </Text>
          </div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 4 }}>
            Панель администрирования
          </Text>
        </div>

        <Menu
          mode="inline"
          theme={isDark ? "dark" : "light"}
          selectedKeys={[selectedMenuKey]}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
          style={{ borderRight: 0, marginTop: 10, paddingInline: 8, background: "transparent" }}
        />
      </Sider>

      <Layout style={{ background: isDark ? "#121110" : "#F7F5F2" }}>
        <Header
          style={{
            padding: "0 24px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: isDark ? "#1C1A18" : "#FFFFFF",
            borderBottom: `1px solid ${borderCol}`,
          }}
        >
          <Space size="middle">
            {user?.role === "gym_admin" && myGyms && myGyms.length > 0 && (
              <Space>
                <Text type="secondary">Активный зал:</Text>
                <Select
                  style={{ minWidth: 260 }}
                  value={activeGymId ?? undefined}
                  onChange={(val) => dispatch(setSelectedGymId(val))}
                  options={myGyms.map((g) => ({
                    value: g.gym_id,
                    label: `${g.name} (${g.access_mode === "scanner" ? "Сканер" : "Турникет"})`,
                  }))}
                />
              </Space>
            )}
            {pendingCount > 0 && (
              <Tag color="warning">В очереди без связи: {pendingCount}</Tag>
            )}
          </Space>

          <Space size="middle">
            <Button type="text" aria-label="Помощь" title="Помощь" icon={<QuestionCircleOutlined />} onClick={() => navigate("/help")} />
            <Button icon={<BulbOutlined />} onClick={() => dispatch(toggleTheme())}>
              {isDark ? "Светлая" : "Тёмная"}
            </Button>

            {user && (
              <Space size={8}>
                <Tag
                  style={{
                    background: isDark ? "#3A2118" : "#FCECE6",
                    color: isDark ? "#EA7452" : "#D95B38",
                    borderColor: "transparent",
                    fontWeight: 700,
                    borderRadius: 999,
                  }}
                >
                  {ROLE_LABELS[user.role]}
                </Tag>
                <Text strong>{user.full_name}</Text>
              </Space>
            )}

            <Button icon={<LogoutOutlined />} onClick={handleLogout}>
              Выйти
            </Button>
          </Space>
        </Header>

        <Content style={{ padding: 24, maxWidth: 1440, width: "100%", margin: "0 auto" }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}

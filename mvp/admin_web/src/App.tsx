/** Корневой компонент маршрутизации и ролевого доступа admin_web. */

import { useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { ConfigProvider, theme } from "antd";
import ruRU from "antd/locale/ru_RU";
import { AdminLayout } from "./components/AdminLayout";
import { useAppSelector } from "./infrastructure/store";
import { MembershipsPage } from "./pages/MembershipsPage";
import { VisitorsPage } from "./pages/VisitorsPage";
import { DeskPage } from "./pages/DeskPage";
import { GymProfilePage } from "./pages/GymProfilePage";
import { GymsMapPage } from "./pages/GymsMapPage";
import { HelpPage } from "./pages/HelpPage";
import { LoginPage } from "./pages/LoginPage";
import { ModerationPage } from "./pages/ModerationPage";
import { PlacementTermsPage } from "./pages/PlacementTermsPage";
import { ReportsPage } from "./pages/ReportsPage";
import { SupportPage } from "./pages/SupportPage";
import { authService, can, defaultRouteForRole, type Permission } from "./services/authService";

function ProtectedRoute({
  permission,
  children,
}: {
  permission?: Permission;
  children: JSX.Element;
}) {
  const token = useAppSelector((s) => s.auth.token);
  const user = useAppSelector((s) => s.auth.user);

  if (!token || !user) {
    return <Navigate to="/login" replace />;
  }
  if (permission && !can(user.role, permission)) {
    return <Navigate to={defaultRouteForRole(user.role)} replace />;
  }
  return children;
}

export function App() {
  const themeMode = useAppSelector((s) => s.ui.themeMode);
  const user = useAppSelector((s) => s.auth.user);
  const token = useAppSelector((s) => s.auth.token);

  useEffect(() => {
    if (token) {
      void authService.refreshProfile();
    }
  }, [token]);

  const isDark = themeMode === "dark";

  return (
    <ConfigProvider
      locale={ruRU}
      theme={{
        algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          colorPrimary: isDark ? "#D95B38" : "#1C1A18",
          colorInfo: "#D95B38",
          colorSuccess: "#2E7D5B",
          colorWarning: "#D97706",
          colorError: "#C93B2B",
          colorBgLayout: isDark ? "#121110" : "#F7F5F2",
          colorBgContainer: isDark ? "#1C1A18" : "#FFFFFF",
          colorBgElevated: isDark ? "#282522" : "#FFFFFF",
          colorBorder: isDark ? "#2E2A26" : "#E6E2DC",
          colorBorderSecondary: isDark ? "#2E2A26" : "#EFECE6",
          colorTextBase: isDark ? "#F7F5F2" : "#1C1A18",
          borderRadius: 14,
          fontFamily: '"Manrope", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        },
        components: {
          Menu: {
            itemSelectedBg: isDark ? "#3A2118" : "#FCECE6",
            itemSelectedColor: isDark ? "#EA7452" : "#D95B38",
            itemBorderRadius: 12,
          },
          Card: {
            borderRadiusLG: 20,
          },
          Button: {
            borderRadius: 12,
          },
        },
      }}
    >
      <Routes>
        <Route path="/login" element={<LoginPage />} />

        <Route
          path="/"
          element={
            <ProtectedRoute>
              <AdminLayout />
            </ProtectedRoute>
          }
        >
          <Route
            index
            element={<Navigate to={user ? defaultRouteForRole(user.role) : "/login"} replace />}
          />
          <Route
            path="desk"
            element={
              <ProtectedRoute permission="desk">
                <DeskPage />
              </ProtectedRoute>
            }
          />
          <Route path="memberships" element={
            <ProtectedRoute permission="memberships"><MembershipsPage /></ProtectedRoute>
          } />
          <Route path="visitors" element={
            <ProtectedRoute permission="visitors"><VisitorsPage /></ProtectedRoute>
          } />
          <Route
            path="gym"
            element={
              <ProtectedRoute permission="gym_profile">
                <GymProfilePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="moderation"
            element={
              <ProtectedRoute permission="moderation">
                <ModerationPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="terms"
            element={
              <ProtectedRoute permission="placement_terms">
                <PlacementTermsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="support"
            element={
              <ProtectedRoute permission="support">
                <SupportPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="reports"
            element={
              <ProtectedRoute permission="reports">
                <ReportsPage defaultTab="overview" />
              </ProtectedRoute>
            }
          />
          <Route
            path="map"
            element={
              <ProtectedRoute permission="gyms_map">
                <GymsMapPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="payouts"
            element={
              <ProtectedRoute permission="payout_1c">
                <ReportsPage defaultTab="payouts" />
              </ProtectedRoute>
            }
          />
          <Route
            path="help"
            element={
              <ProtectedRoute permission="help">
                <HelpPage />
              </ProtectedRoute>
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ConfigProvider>
  );
}

/** Компонент mob_ui_shell: корневой навигатор (нижнее меню + стек экранов Ф1–Ф4) и баннер push-уведомлений. */

import { useEffect } from "react";
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  useNavigationContainerRef,
} from "@react-navigation/native";
import { createBottomTabNavigator, type BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { PushBanner } from "../components/PushBanner";
import { AuthScreen } from "../screens/AuthScreen";
import { CheckoutScreen } from "../screens/CheckoutScreen";
import { GymDetailScreen } from "../screens/GymDetailScreen";
import { PassScreen } from "../screens/PassScreen";
import { ProfileScreen } from "../screens/ProfileScreen";
import { FavoritesProvider } from "../store/Favorites";
import { FavoritesScreen } from "../screens/FavoritesScreen";
import { SearchScreen } from "../screens/SearchScreen";
import { SubscriptionsScreen } from "../screens/SubscriptionsScreen";
import { refreshNotifications } from "../store/notificationsSlice";
import { useMobDispatch, useMobSelector } from "../store/store";
import { darkTheme, lightTheme } from "../theme/theme";
import type { MainTabParamList, RootStackParamList } from "./types";

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();

function DesktopTabs({ state, descriptors, navigation }: BottomTabBarProps) {
  const theme = useMobSelector(s => s.session.themeMode) === "dark" ? darkTheme : lightTheme;
  return (
    <View style={[styles.desktopTabs, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
      <Text style={{ color: theme.accent, fontSize: 23, fontWeight: "900", letterSpacing: -1, marginRight: "auto" }}>зал рядом</Text>
      {state.routes.map((route, i) => {
        const focused = state.index === i;
        const { options } = descriptors[route.key]!;
        const color = focused ? theme.accent : theme.textSecondary;
        return (
          <Pressable key={route.key} accessibilityRole="tab" accessibilityState={{ selected: focused }}
            onPress={() => {
              const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
              if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
            }}
            style={[styles.desktopTab, { backgroundColor: focused ? theme.accentSoft : "transparent" }]}>
            {options.tabBarIcon?.({ color, focused, size: 20 })}
            <Text style={{ color, fontSize: 14, fontWeight: "700" }}>{options.title}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function MainTabs() {
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === "web" && width >= 900;
  const themeMode = useMobSelector((s) => s.session.themeMode);
  const theme = themeMode === "dark" ? darkTheme : lightTheme;

  return (
    <Tab.Navigator
      tabBar={desktop ? props => <DesktopTabs {...props} /> : undefined}
      sceneContainerStyle={desktop ? { paddingTop: 72 } : undefined}
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: theme.accent,
        tabBarInactiveTintColor: theme.textSecondary,
        tabBarStyle: {
          backgroundColor: theme.card,
          borderTopColor: theme.border,
          height: 66,
          paddingBottom: 10,
          paddingTop: 6,
        },
        tabBarLabelStyle: {
          fontSize: width < 380 ? 9 : 10,
          fontWeight: "600",
        },
        tabBarLabelPosition: "below-icon",
        tabBarIcon: ({ color, size, focused }) => {
          let iconName: keyof typeof Ionicons.glyphMap = "search";
          if (route.name === "SearchTab") {
            iconName = focused ? "search" : "search-outline";
          } else if (route.name === "SubscriptionsTab") {
            iconName = focused ? "card" : "card-outline";
          } else if (route.name === "FavoritesTab") {
            iconName = focused ? "heart" : "heart-outline";
          } else if (route.name === "PassTab") {
            iconName = focused ? "qr-code" : "qr-code-outline";
          } else if (route.name === "ProfileTab") {
            iconName = focused ? "person" : "person-outline";
          }
          return <Ionicons name={iconName} size={size} color={color} />;
        },
      })}
    >
      <Tab.Screen name="SearchTab" component={SearchScreen} options={{ title: "Поиск" }} />
      <Tab.Screen name="SubscriptionsTab" component={SubscriptionsScreen} options={{ title: "Абонементы" }} />
      <Tab.Screen name="FavoritesTab" component={FavoritesScreen} options={{ title: "Избранное" }} />
      <Tab.Screen name="PassTab" component={PassScreen} options={{ title: "Пропуск" }} />
      <Tab.Screen name="ProfileTab" component={ProfileScreen} options={{ title: "Профиль" }} />
    </Tab.Navigator>
  );
}

export function RootNavigator() {
  const dispatch = useMobDispatch();
  const navigationRef = useNavigationContainerRef<RootStackParamList>();
  const themeMode = useMobSelector((s) => s.session.themeMode);
  const token = useMobSelector((s) => s.session.token);
  const theme = themeMode === "dark" ? darkTheme : lightTheme;

  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    if (!document.getElementById("fitagg-manrope-font")) {
      const link = document.createElement("link");
      link.id = "fitagg-manrope-font";
      link.rel = "stylesheet";
      link.href =
        "https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap";
      document.head.appendChild(link);
    }
    if (!document.getElementById("fitagg-manrope-style")) {
      const style = document.createElement("style");
      style.id = "fitagg-manrope-style";
      style.textContent = `
        html, body, #root, input, textarea, button, select {
          font-family: 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
        }
      `;
      document.head.appendChild(style);
    }
  }, []);

  // Периодический опрос уведомлений (имитация приёма push от FCM/APNs)
  useEffect(() => {
    if (!token) return;
    void dispatch(refreshNotifications(false));
    const timer = setInterval(() => {
      void dispatch(refreshNotifications(true));
    }, 15000);
    return () => clearInterval(timer);
  }, [token, dispatch]);

  const navTheme =
    themeMode === "dark"
      ? {
          ...DarkTheme,
          colors: {
            ...DarkTheme.colors,
            background: theme.bg,
            card: theme.card,
            text: theme.text,
            border: theme.border,
            primary: theme.primary,
          },
        }
      : {
          ...DefaultTheme,
          colors: {
            ...DefaultTheme.colors,
            background: theme.bg,
            card: theme.card,
            text: theme.text,
            border: theme.border,
            primary: theme.primary,
          },
        };

  const handleBannerPress = (kind: string) => {
    if (!navigationRef.isReady()) return;
    if (kind === "subscription" || kind === "access") {
      navigationRef.navigate("MainTabs", { screen: "PassTab" });
    } else {
      navigationRef.navigate("MainTabs", { screen: "ProfileTab" });
    }
  };

  const { width } = useWindowDimensions();
  const desktop = Platform.OS === "web" && width >= 900;
  const appShell = (
    <SafeAreaView style={[styles.appInner, { backgroundColor: theme.bg }]} edges={["top", "left", "right"]}>
      <PushBanner onOpenDestination={handleBannerPress} />
      <FavoritesProvider>
      <NavigationContainer ref={navigationRef} theme={navTheme}>
        <Stack.Navigator
          screenOptions={{
            contentStyle: desktop ? { width: "100%", maxWidth: 860, alignSelf: "center" } : undefined,
            headerStyle: { backgroundColor: theme.card },
            headerTintColor: theme.text,
            headerTitleStyle: { fontWeight: "700" },
          }}
        >
          <Stack.Screen name="MainTabs" component={MainTabs} options={{ headerShown: false, contentStyle: { width: "100%" } }} />
          <Stack.Screen
            name="GymDetail"
            component={GymDetailScreen}
            options={({ route }) => ({
              title: route.params.gymName ?? "Карточка зала",
              headerBackTitle: "Назад",
            })}
          />
          <Stack.Screen
            name="Checkout"
            component={CheckoutScreen}
            options={{
              title: "Оформление и оплата",
              headerBackTitle: "Назад",
            }}
          />
          <Stack.Screen
            name="Auth"
            component={AuthScreen}
            options={{
              title: "Вход в систему",
              headerBackTitle: "Назад",
            }}
          />
        </Stack.Navigator>
      </NavigationContainer>
      </FavoritesProvider>
    </SafeAreaView>
  );

  return appShell;
}

const styles = StyleSheet.create({
  desktopTabs: {
    position: "absolute", left: 0, right: 0, top: 0, height: 72, zIndex: 5,
    borderBottomWidth: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 32, gap: 8,
  },
  desktopTab: {
    flexDirection: "row", alignItems: "center", borderRadius: 13, paddingVertical: 12, paddingHorizontal: 14, gap: 8,
  },
  appInner: {
    flex: 1,
  },
});

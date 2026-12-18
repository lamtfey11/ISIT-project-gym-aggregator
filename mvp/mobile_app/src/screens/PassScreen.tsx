/**
 * Экран Ф4 «QR-пропуск»: открывается в 1 нажатие из нижней панели (U-07).
 * Генерирует 60-секундный токен (F-08), автоматически перевыпускает перед истечением,
 * позволяет скопировать токен для проверки на стойке администратора.
 */

import { useCallback, useEffect, useState } from "react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import type { CompositeNavigationProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import QRCode from "react-native-qrcode-svg";
import type { MainTabParamList, RootStackParamList } from "../navigation/types";
import { issueQrPass, loadMySubscriptions, selectSubscription } from "../store/passSlice";
import { useMobDispatch, useMobSelector } from "../store/store";
import { darkTheme, lightTheme } from "../theme/theme";
import { formatShortDate } from "../utils/format";

type PassNavProp = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList, "PassTab">,
  NativeStackNavigationProp<RootStackParamList>
>;

export function PassScreen() {
  const navigation = useNavigation<PassNavProp>();
  const isFocused = useIsFocused();
  const dispatch = useMobDispatch();

  const themeMode = useMobSelector((s) => s.session.themeMode);
  const token = useMobSelector((s) => s.session.token);
  const passState = useMobSelector((s) => s.pass);
  const theme = themeMode === "dark" ? darkTheme : lightTheme;

  const [secondsLeft, setSecondsLeft] = useState(60);
  const [copied, setCopied] = useState(false);

  const activeSubs = passState.subscriptions.filter((s) => s.status === "active");
  const currentSub =
    activeSubs.find((s) => s.subscription_id === passState.selectedSubscriptionId) ?? activeSubs[0] ?? null;

  const refreshPass = useCallback(
    (subId: string) => {
      void dispatch(issueQrPass(subId));
    },
    [dispatch],
  );

  useEffect(() => {
    if (token && isFocused) {
      void dispatch(loadMySubscriptions());
    }
  }, [token, isFocused, dispatch]);

  useEffect(() => {
    if (!token || !isFocused || !currentSub) return;
    if (!passState.activePass || passState.activePass.subscription_id !== currentSub.subscription_id) {
      refreshPass(currentSub.subscription_id);
    }
  }, [token, isFocused, currentSub, passState.activePass, refreshPass]);

  useEffect(() => {
    if (!passState.activePass || !isFocused || !currentSub) return;

    const updateCountdown = () => {
      const expiresMs = new Date(passState.activePass!.expires_at).getTime();
      const left = Math.max(0, Math.ceil((expiresMs - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 2 && !passState.loadingPass) {
        refreshPass(currentSub.subscription_id);
      }
    };

    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [passState.activePass, passState.loadingPass, isFocused, currentSub, refreshPass]);

  const handleCopyToken = async () => {
    if (!passState.activePass) return;
    try {
      await Clipboard.setStringAsync(passState.activePass.pass_token);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  if (!token) {
    return (
      <View style={[styles.centerBox, { backgroundColor: theme.bg }]}>
        <Ionicons name="qr-code-outline" size={56} color={theme.primary} />
        <Text style={[styles.emptyTitle, { color: theme.text }]}>Войдите, чтобы открыть пропуск</Text>
        <Text style={{ color: theme.textSecondary, textAlign: "center", marginTop: 6, marginBottom: 16 }}>
          QR-пропуск формируется по вашему активному абонементу и обновляется каждые 60 секунд.
        </Text>
        <Pressable
          onPress={() => navigation.navigate("Auth")}
          style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
        >
          <Text style={{ color: theme.primaryText, fontWeight: "700", fontSize: 15 }}>Войти в аккаунт</Text>
        </Pressable>
      </View>
    );
  }

  if (passState.loadingSubscriptions && activeSubs.length === 0) {
    return (
      <View style={[styles.centerBox, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    );
  }

  if (!currentSub) {
    return (
      <View style={[styles.centerBox, { backgroundColor: theme.bg }]}>
        <Ionicons name="ticket-outline" size={56} color={theme.textSecondary} />
        <Text style={[styles.emptyTitle, { color: theme.text }]}>Нет активного абонемента</Text>
        <Text style={{ color: theme.textSecondary, textAlign: "center", marginTop: 6, marginBottom: 16 }}>
          Найдите ближайший зал на карте и купите разовое посещение или абонемент.
        </Text>
        <Pressable
          onPress={() => navigation.navigate("SearchTab")}
          style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
        >
          <Text style={{ color: theme.primaryText, fontWeight: "700", fontSize: 15 }}>Найти зал</Text>
        </Pressable>
      </View>
    );
  }

  const progressPct = Math.max(0, Math.min(100, Math.round((secondsLeft / 60) * 100)));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={styles.content}>
      <Text style={[styles.screenTitle, { color: theme.text }]}>Мой пропуск</Text>
      <Text style={{ color: theme.textSecondary, fontSize: 13, marginBottom: 14 }}>
        Покажите QR-код администратору на стойке или у турникета
      </Text>

      {/* Выбор активного абонемента, если их несколько */}
      {activeSubs.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {activeSubs.map((sub) => {
              const selected = sub.subscription_id === currentSub.subscription_id;
              return (
                <Pressable
                  key={sub.subscription_id}
                  onPress={() => dispatch(selectSubscription(sub.subscription_id))}
                  style={[
                    styles.subChip,
                    {
                      backgroundColor: selected ? theme.primary : theme.card,
                      borderColor: selected ? theme.primary : theme.border,
                    },
                  ]}
                >
                  <Text style={{ color: selected ? theme.primaryText : theme.text, fontWeight: "700", fontSize: 12 }}>
                    {sub.gym_name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      )}

      {/* Карточка пропуска */}
      <View style={[styles.passCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={styles.passStatusTop}>
          <View style={[styles.statusBadgePill, { backgroundColor: theme.successSoft }]}>
            <Text style={{ color: theme.success, fontWeight: "700", fontSize: 11 }}>
              Активен · {currentSub.visits_left === null ? "Безлимит" : `осталось ${currentSub.visits_left}`}
            </Text>
          </View>
          <Text style={{ color: theme.textSecondary, fontSize: 11, fontWeight: "600" }}>QR-вход</Text>
        </View>

        <Text style={[styles.gymName, { color: theme.text }]}>{currentSub.gym_name}</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 2 }}>{currentSub.gym_address}</Text>

        <View style={[styles.subMetaRow, { backgroundColor: theme.cardElevated }]}>
          <Text style={{ color: theme.text, fontWeight: "700", fontSize: 13 }}>{currentSub.tariff_title}</Text>
          <Text style={{ color: theme.accent, fontWeight: "700", fontSize: 13 }}>
            {currentSub.visits_left === null ? "Безлимит" : `${currentSub.visits_left} посещ.`}
          </Text>
        </View>

        {/* Белая высококонтрастная подложка для QR-кода (U-11) */}
        <View style={[styles.qrFrame, { backgroundColor: "#F7F5F2", borderColor: theme.border }]}>
          {passState.loadingPass && !passState.activePass ? (
            <View style={{ width: 204, height: 204, justifyContent: "center", alignItems: "center" }}>
              <ActivityIndicator size="large" color={theme.accent} />
            </View>
          ) : passState.activePass ? (
            <QRCode
              value={passState.activePass.pass_token}
              size={204}
              backgroundColor="#F7F5F2"
              color="#1C1A18"
            />
          ) : (
            <Text style={{ color: theme.danger }}>{passState.error ?? "Не удалось выпустить QR"}</Text>
          )}
        </View>

        {/* Таймер жизни токена 60 с (F-08) */}
        <View style={[styles.liveTimerBadge, { backgroundColor: secondsLeft <= 10 ? theme.warningSoft : theme.successSoft }]}>
          <View
            style={[
              styles.timerDot,
              { backgroundColor: secondsLeft <= 10 ? theme.warning : theme.success },
            ]}
          />
          <Text
            style={{
              color: secondsLeft <= 10 ? theme.warning : theme.success,
              fontWeight: "700",
              fontSize: 12,
            }}
          >
            Обновится через {secondsLeft} с
          </Text>
        </View>

        <View style={{ width: "100%", marginTop: 10 }}>
          <View style={[styles.progressTrack, { backgroundColor: theme.cardElevated }]}>
            <View
              style={[
                styles.progressFill,
                {
                  width: `${progressPct}%`,
                  backgroundColor: secondsLeft <= 10 ? theme.warning : theme.success,
                },
              ]}
            />
          </View>
        </View>

        {/* Строка токена и кнопка копирования для проверки в admin_web */}
        {passState.activePass && (
          <View style={[styles.tokenBox, { backgroundColor: theme.cardElevated, borderColor: theme.border }]}>
            <Text style={{ color: theme.textSecondary, fontSize: 11 }}>Токен для сканера (стойка admin_web):</Text>
            <Text selectable style={{ color: theme.text, fontWeight: "700", fontSize: 13, marginTop: 2 }}>
              {passState.activePass.pass_token}
            </Text>
          </View>
        )}

        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => void handleCopyToken()}
            style={[styles.actionBtn, { backgroundColor: theme.cardElevated, borderColor: theme.border }]}
          >
            <Ionicons name={copied ? "checkmark" : "copy-outline"} size={16} color={theme.text} />
            <Text style={{ color: theme.text, fontWeight: "700", fontSize: 13 }}>
              {copied ? "Скопировано!" : "Копировать"}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => refreshPass(currentSub.subscription_id)}
            style={[styles.actionBtn, { backgroundColor: theme.primary, borderColor: theme.primary }]}
          >
            <Ionicons name="refresh" size={16} color={theme.primaryText} />
            <Text style={{ color: theme.primaryText, fontWeight: "700", fontSize: 13 }}>Обновить код</Text>
          </Pressable>
        </View>

        <Text style={{ color: theme.textSecondary, fontSize: 11, marginTop: 10 }}>
          Абонемент действует по {formatShortDate(currentSub.valid_to)}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  centerBox: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  emptyTitle: {
    fontSize: 19,
    fontWeight: "800",
    marginTop: 12,
    textAlign: "center",
  },
  primaryBtn: {
    paddingHorizontal: 22,
    paddingVertical: 13,
    borderRadius: 12,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  screenTitle: {
    fontSize: 22,
    fontWeight: "800",
  },
  subChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  passCard: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    alignItems: "center",
    shadowColor: "#1C1A18",
    shadowOpacity: 0.08,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
  },
  passStatusTop: {
    width: "100%",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  statusBadgePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  liveTimerBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    marginTop: 14,
  },
  timerDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  gymName: {
    fontSize: 19,
    fontWeight: "800",
    textAlign: "center",
  },
  subMetaRow: {
    width: "100%",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 10,
    marginBottom: 14,
  },
  qrFrame: {
    backgroundColor: "#FFFFFF",
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  timerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
  },
  tokenBox: {
    width: "100%",
    marginTop: 14,
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
    width: "100%",
  },
  actionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
});

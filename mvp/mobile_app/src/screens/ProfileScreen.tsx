/** Экран профиля клиента: уведомления, обращения в поддержку, тема, адрес API и инструкция (U-05). */

import { useCallback, useEffect, useState } from "react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import {
  Pressable,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import type { SupportTicketDto } from "@contracts/api";
import { extractMobileApiError, mobApiClient } from "../infrastructure/apiClient";
import type { RootStackParamList } from "../navigation/types";
import {
  clearNotifications,
  markAllNotificationsRead,
  refreshNotifications,
} from "../store/notificationsSlice";
import { clearPassState, loadMySubscriptions } from "../store/passSlice";
import { signOutSession, toggleThemeMode, updateApiUrl } from "../store/sessionSlice";
import { useMobDispatch, useMobSelector } from "../store/store";
import { darkTheme, lightTheme } from "../theme/theme";
import { formatDateTime } from "../utils/format";

export function ProfileScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const isFocused = useIsFocused();
  const dispatch = useMobDispatch();

  const session = useMobSelector((s) => s.session);
  const subscriptions = useMobSelector((s) => s.pass.subscriptions);
  const notifications = useMobSelector((s) => s.notifications.items);
  const theme = session.themeMode === "dark" ? darkTheme : lightTheme;

  const [helpOpen, setHelpOpen] = useState(false);
  const [tickets, setTickets] = useState<SupportTicketDto[]>([]);
  const [selectedGymId, setSelectedGymId] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [messageText, setMessageText] = useState("");
  const [ticketFeedback, setTicketFeedback] = useState<string | null>(null);
  const [apiInput, setApiInput] = useState(session.apiBaseUrl);
  const [apiSavedMsg, setApiSavedMsg] = useState<string | null>(null);

  const clientGyms = Array.from(
    new Map(subscriptions.map((s) => [s.gym_id, s.gym_name])).entries(),
  ).map(([gym_id, gym_name]) => ({ gym_id, gym_name }));

  useEffect(() => {
    setApiInput(session.apiBaseUrl);
  }, [session.apiBaseUrl]);

  const loadProfileData = useCallback(async () => {
    if (!session.token) return;
    void dispatch(refreshNotifications(false));
    void dispatch(loadMySubscriptions());
    try {
      const list = await mobApiClient.support.list();
      setTickets(list);
    } catch {
      // Игнорируем временную ошибку сети
    }
  }, [session.token, dispatch]);

  useEffect(() => {
    if (isFocused && session.token) {
      void loadProfileData();
    }
  }, [isFocused, session.token, loadProfileData]);

  const handleCreateTicket = async () => {
    if (subject.trim().length < 3 || messageText.trim().length < 5) {
      setTicketFeedback("Укажите тему (от 3 симв.) и текст обращения (от 5 симв.)");
      return;
    }
    try {
      await mobApiClient.support.create({
        gym_id: selectedGymId,
        subject: subject.trim(),
        message: messageText.trim(),
        request_refund: false,
      });
      setSubject("");
      setMessageText("");
      setTicketFeedback(
        selectedGymId
          ? "Обращение отправлено администратору выбранного зала."
          : "Обращение отправлено оператору поддержки.",
      );
      void loadProfileData();
    } catch (err) {
      setTicketFeedback(extractMobileApiError(err));
    }
  };

  const handleSaveApiUrl = async () => {
    await dispatch(updateApiUrl(apiInput));
    setApiSavedMsg("Адрес сервера сохранён");
    setTimeout(() => setApiSavedMsg(null), 2500);
  };

  const handleSignOut = async () => {
    setTickets([]); setMessageText(""); setSubject(""); setTicketFeedback(null);
    await dispatch(signOutSession());
    dispatch(clearPassState());
    dispatch(clearNotifications());
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={styles.content}>
      <Text style={[styles.title, { color: theme.text }]}>Профиль и настройки</Text>

      {/* Карточка пользователя / входа */}
      {session.token && session.user ? (
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <View style={styles.rowBetween}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1 }}>
              <View style={[styles.avatarCircle, { backgroundColor: theme.primary }]}>
                <Text style={{ color: theme.primaryText, fontWeight: "800", fontSize: 17 }}>
                  {session.user.full_name
                    .split(" ")
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((p) => p[0]?.toUpperCase() ?? "")
                    .join("") || "КЛ"}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontSize: 18, fontWeight: "800" }}>
                  {session.user.full_name}
                </Text>
                <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 2 }}>
                  {session.user.phone} · Москва
                </Text>
              </View>
            </View>
            <Pressable
              onPress={() => void handleSignOut()}
              style={[styles.outlineBtn, { borderColor: theme.danger }]}
            >
              <Text style={{ color: theme.danger, fontWeight: "700", fontSize: 12 }}>Выйти</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={{ color: theme.text, fontWeight: "700", fontSize: 16 }}>Вы не авторизованы</Text>
          <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 4, marginBottom: 12 }}>
            Войдите по номеру телефона, чтобы покупать абонементы и управлять ими.
          </Text>
          <Pressable
            onPress={() => navigation.navigate("Auth")}
            style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
          >
            <Text style={{ color: theme.primaryText, fontWeight: "700" }}>Войти / Зарегистрироваться</Text>
          </Pressable>
        </View>
      )}

      {/* Оформление (светлая и тёмная темы) */}
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={styles.rowBetween}>
          <View>
            <Text style={{ color: theme.text, fontWeight: "700", fontSize: 15 }}>Тёмная тема</Text>
            <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
              Высокий контраст для улицы и тёмного зала
            </Text>
          </View>
          <Switch
            value={session.themeMode === "dark"}
            onValueChange={() => void dispatch(toggleThemeMode())}
          />
        </View>
      </View>

      {/* Уведомления */}
      {session.token && (
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <View style={[styles.rowBetween, { marginBottom: 8 }]}>
            <Text style={{ color: theme.text, fontWeight: "700", fontSize: 15 }}>
              Уведомления ({notifications.filter((n) => !n.is_read).length} новых)
            </Text>
            {notifications.some((n) => !n.is_read) && (
              <Pressable onPress={() => void dispatch(markAllNotificationsRead())}>
                <Text style={{ color: theme.primary, fontSize: 12, fontWeight: "700" }}>Прочитать все</Text>
              </Pressable>
            )}
          </View>
          {notifications.length === 0 ? (
            <Text style={{ color: theme.textSecondary, fontSize: 13 }}>Уведомлений пока нет</Text>
          ) : (
            <View style={{ gap: 8 }}>
              {notifications.slice(0, 5).map((n) => (
                <View
                  key={n.notification_id}
                  style={[
                    styles.notifItem,
                    {
                      backgroundColor: n.is_read ? theme.cardElevated : theme.primarySoft,
                      borderColor: theme.border,
                    },
                  ]}
                >
                  <Text style={{ color: theme.text, fontWeight: "700", fontSize: 13 }}>{n.title}</Text>
                  <Text style={{ color: theme.textSecondary, fontSize: 12, marginTop: 2 }}>{n.body}</Text>
                  <Text style={{ color: theme.textSecondary, fontSize: 11, marginTop: 4 }}>
                    {formatDateTime(n.created_at)}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}

      {/* Поддержка */}
      {session.token && (
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={{ color: theme.text, fontWeight: "700", fontSize: 15, marginBottom: 8 }}>
            Обращение в поддержку или в зал
          </Text>
          {clientGyms.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Pressable
                  onPress={() => setSelectedGymId(null)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                    borderRadius: 999,
                    borderWidth: 1,
                    backgroundColor: selectedGymId === null ? theme.primary : theme.cardElevated,
                    borderColor: selectedGymId === null ? theme.primary : theme.border,
                  }}
                >
                  <Text style={{ color: selectedGymId === null ? theme.primaryText : theme.text, fontSize: 12, fontWeight: "700" }}>
                    Платформа
                  </Text>
                </Pressable>
                {clientGyms.map((g) => {
                  const active = selectedGymId === g.gym_id;
                  return (
                    <Pressable
                      key={g.gym_id}
                      onPress={() => setSelectedGymId(g.gym_id)}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 6,
                        borderRadius: 999,
                        borderWidth: 1,
                        backgroundColor: active ? theme.primary : theme.cardElevated,
                        borderColor: active ? theme.primary : theme.border,
                      }}
                    >
                      <Text style={{ color: active ? theme.primaryText : theme.text, fontSize: 12, fontWeight: "700" }}>
                        {g.gym_name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          )}
          <TextInput
            style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated }]}
            placeholder="Тема вопроса"
            placeholderTextColor={theme.textSecondary}
            value={subject}
            onChangeText={setSubject}
          />
          <TextInput
            style={[
              styles.input,
              { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated, minHeight: 68, textAlignVertical: "top" },
            ]}
            multiline
            placeholder={selectedGymId ? "Вопрос или жалоба администратору зала..." : "Сообщение оператору платформы..."}
            placeholderTextColor={theme.textSecondary}
            value={messageText}
            onChangeText={setMessageText}
          />
          {ticketFeedback && (
            <Text style={{ color: theme.primary, fontSize: 12, marginBottom: 8 }}>{ticketFeedback}</Text>
          )}
          <Pressable
            onPress={() => void handleCreateTicket()}
            style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
          >
            <Text style={{ color: theme.primaryText, fontWeight: "700" }}>Отправить обращение</Text>
          </Pressable>

          {tickets.length > 0 && (
            <View style={{ marginTop: 12, gap: 6 }}>
              <Text style={{ color: theme.textSecondary, fontSize: 12, fontWeight: "700" }}>
                Мои обращения ({tickets.length}):
              </Text>
              {tickets.slice(0, 4).map((t) => (
                <View key={t.ticket_id} style={[styles.notifItem, { backgroundColor: theme.cardElevated, borderColor: theme.border }]}>
                  <Text style={{ color: theme.text, fontWeight: "700", fontSize: 12 }}>{t.subject}</Text>
                  <Text style={{ color: theme.textSecondary, fontSize: 11 }}>
                    Статус: {t.status} {t.resolution_note ? `· ${t.resolution_note}` : ""}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}

      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Pressable onPress={() => setHelpOpen(!helpOpen)} accessibilityState={{ expanded: helpOpen }}
          style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Ionicons name="help-circle-outline" size={20} color={theme.accent} />
          <Text style={{ color: theme.text, flex: 1, fontWeight: "700", fontSize: 15 }}>Помощь</Text>
          <Ionicons name={helpOpen ? "chevron-up" : "chevron-down"} size={17} color={theme.textSecondary} />
        </Pressable>
        {helpOpen && <Text style={{ color: theme.textSecondary, fontSize: 14, lineHeight: 21, marginTop: 10 }}>
          Выберите район вверху карты или нажмите на нужную точку. Откройте клуб, выберите тариф и подтвердите оплату.{"\\n"}
          На входе откройте «Пропуск» на телефоне и покажите QR-код администратору. Код обновляется каждую минуту.
        </Text>}
      </View>

      {Platform.OS !== "web" && __DEV__ && (
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={{ color: theme.text, fontWeight: "700", fontSize: 14, marginBottom: 4 }}>
          Адрес локального сервера API (для Expo Go)
        </Text>
        <Text style={{ color: theme.textSecondary, fontSize: 12, marginBottom: 8 }}>
          На смартфоне укажите IP вашего ПК в локальной сети, например http://192.168.1.10:8000
        </Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <TextInput
            style={[
              styles.input,
              { flex: 1, marginBottom: 0, color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated },
            ]}
            value={apiInput}
            onChangeText={setApiInput}
            autoCapitalize="none"
          />
          <Pressable
            onPress={() => void handleSaveApiUrl()}
            style={[styles.saveUrlBtn, { backgroundColor: theme.primary }]}
          >
            <Text style={{ color: theme.primaryText, fontWeight: "700", fontSize: 13 }}>OK</Text>
          </Pressable>
        </View>
        {apiSavedMsg && (
          <Text style={{ color: theme.success, fontSize: 12, marginTop: 6 }}>{apiSavedMsg}</Text>
        )}
      </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 18,
    paddingBottom: 32,
  },
  title: {
    fontSize: 24,
    fontWeight: "800",
    marginBottom: 14,
    letterSpacing: -0.4,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    marginBottom: 12,
    shadowColor: "#1C1A18",
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
  },
  avatarCircle: {
    width: 50,
    height: 50,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  primaryBtn: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
  },
  outlineBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  notifItem: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    marginBottom: 10,
  },
  saveUrlBtn: {
    paddingHorizontal: 16,
    borderRadius: 10,
    justifyContent: "center",
  },
});

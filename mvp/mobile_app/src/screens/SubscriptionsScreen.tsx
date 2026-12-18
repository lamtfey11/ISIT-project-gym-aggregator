/** Экран «Мои абонементы и заказы»: доступ к QR-пропуску и подача обращения на возврат. */

import { useClientLayout } from "../navigation/useClientLayout";
import { useCallback, useEffect, useState } from "react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import type { CompositeNavigationProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import type { OrderDto, SubscriptionDto } from "@contracts/api";
import { extractMobileApiError, mobApiClient } from "../infrastructure/apiClient";
import type { MainTabParamList, RootStackParamList } from "../navigation/types";
import { loadMySubscriptions, selectSubscription } from "../store/passSlice";
import { useMobDispatch, useMobSelector } from "../store/store";
import { darkTheme, lightTheme } from "../theme/theme";
import { formatDateTime, formatRub, formatShortDate } from "../utils/format";

type SubsNavProp = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList, "SubscriptionsTab">,
  NativeStackNavigationProp<RootStackParamList>
>;

export function SubscriptionsScreen() {
  const navigation = useNavigation<SubsNavProp>();
  const isFocused = useIsFocused();
  const { desktop } = useClientLayout();
  const dispatch = useMobDispatch();

  const token = useMobSelector((s) => s.session.token);
  const themeMode = useMobSelector((s) => s.session.themeMode);
  const subscriptions = useMobSelector((s) => s.pass.subscriptions);
  const loadingSubs = useMobSelector((s) => s.pass.loadingSubscriptions);
  const theme = themeMode === "dark" ? darkTheme : lightTheme;

  const [tab, setTab] = useState<"subs" | "orders">("subs");
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);

  const [ticketOrder, setTicketOrder] = useState<OrderDto | null>(null);
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketMessage, setTicketMessage] = useState("");
  const [ticketRefund, setTicketRefund] = useState(false);
  const [ticketStatusMsg, setTicketStatusMsg] = useState<string | null>(null);
  const [sendingTicket, setSendingTicket] = useState(false);

  useEffect(() => { setOrders([]); setTicketOrder(null); setTicketStatusMsg(null); }, [token]);

  const loadData = useCallback(async () => {
    if (!token) return;
    void dispatch(loadMySubscriptions());
    setLoadingOrders(true);
    try {
      const myOrders = await mobApiClient.orders.my();
      setOrders(myOrders);
    } catch {
      // Игнорируем временную ошибку
    } finally {
      setLoadingOrders(false);
    }
  }, [token, dispatch]);

  useEffect(() => {
    if (token && isFocused) {
      void loadData();
    }
  }, [token, isFocused, loadData]);

  const openQrForSub = (sub: SubscriptionDto) => {
    dispatch(selectSubscription(sub.subscription_id));
    navigation.navigate("PassTab");
  };

  const handleSendTicket = async () => {
    if (!ticketOrder) return;
    if (ticketSubject.trim().length < 3 || ticketMessage.trim().length < 5) {
      setTicketStatusMsg("Заполните тему и описание обращения");
      return;
    }
    setSendingTicket(true);
    setTicketStatusMsg(null);
    try {
      await mobApiClient.support.create({
        order_id: ticketOrder.order_id,
        gym_id: ticketOrder.gym_id,
        subject: ticketSubject.trim(),
        message: ticketMessage.trim(),
        request_refund: ticketRefund,
      });
      setTicketOrder(null);
      setTicketSubject("");
      setTicketMessage("");
      setTicketRefund(false);
      setTicketStatusMsg(
        ticketRefund
          ? "Запрос на возврат отправлен оператору поддержки."
          : "Обращение отправлено администратору зала.",
      );
    } catch (err) {
      setTicketStatusMsg(extractMobileApiError(err));
    } finally {
      setSendingTicket(false);
    }
  };

  if (!token) {
    return (
      <View style={[styles.centerBox, { backgroundColor: theme.bg }]}>
        <Ionicons name="card-outline" size={52} color={theme.primary} />
        <Text style={[styles.emptyTitle, { color: theme.text }]}>Мои абонементы</Text>
        <Text style={{ color: theme.textSecondary, textAlign: "center", marginTop: 6, marginBottom: 16 }}>
          Войдите, чтобы увидеть активные абонементы, остаток посещений и историю покупок.
        </Text>
        <Pressable
          onPress={() => navigation.navigate("Auth")}
          style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
        >
          <Text style={{ color: theme.primaryText, fontWeight: "700" }}>Войти</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={styles.content}>
      <Text style={[styles.title, { color: theme.text }]}>Мои абонементы и заказы</Text>

      <View style={[styles.switcher, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Pressable
          onPress={() => setTab("subs")}
          style={[styles.switchBtn, tab === "subs" && { backgroundColor: theme.primary }]}
        >
          <Text style={{ color: tab === "subs" ? theme.primaryText : theme.text, fontWeight: "700" }}>
            Абонементы ({subscriptions.length})
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setTab("orders")}
          style={[styles.switchBtn, tab === "orders" && { backgroundColor: theme.primary }]}
        >
          <Text style={{ color: tab === "orders" ? theme.primaryText : theme.text, fontWeight: "700" }}>
            Заказы ({orders.length})
          </Text>
        </Pressable>
      </View>

      {ticketStatusMsg && !ticketOrder && (
        <View style={[styles.infoBanner, { backgroundColor: theme.successSoft }]}>
          <Text style={{ color: theme.success, fontWeight: "600", fontSize: 13 }}>{ticketStatusMsg}</Text>
        </View>
      )}

      {tab === "subs" ? (
        loadingSubs && subscriptions.length === 0 ? (
          <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} />
        ) : subscriptions.length === 0 ? (
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={{ color: theme.textSecondary }}>У вас пока нет абонементов.</Text>
          </View>
        ) : (
          <View style={{ gap: 12 }}>
            {subscriptions.map((sub) => {
              const isActive = sub.status === "active";
              return (
                <View
                  key={sub.subscription_id}
                  style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}
                >
                  <View style={styles.rowBetween}>
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: "700", flex: 1 }}>
                      {sub.gym_name}
                    </Text>
                    <View
                      style={[
                        styles.statusTag,
                        { backgroundColor: isActive ? theme.successSoft : theme.cardElevated },
                      ]}
                    >
                      <Text
                        style={{
                          color: isActive ? theme.success : theme.textSecondary,
                          fontSize: 11,
                          fontWeight: "700",
                        }}
                      >
                        {sub.status === "active"
                          ? "Активен"
                          : sub.status === "refunded"
                            ? "Возвращён"
                            : "Истёк"}
                      </Text>
                    </View>
                  </View>

                  <Text style={{ color: theme.primary, fontWeight: "700", marginTop: 4 }}>
                    {sub.tariff_title}
                  </Text>
                  <Text style={{ color: theme.textSecondary, fontSize: 12, marginTop: 4 }}>
                    {sub.gym_address}
                  </Text>
                  <Text style={{ color: theme.textSecondary, fontSize: 12, marginTop: 4 }}>
                    Действует: {formatShortDate(sub.valid_from)} — {formatShortDate(sub.valid_to)} ·{" "}
                    {sub.visits_left === null ? "Безлимит" : `Осталось визитов: ${sub.visits_left}`}
                  </Text>

                  {isActive && !desktop && (
                    <Pressable
                      onPress={() => openQrForSub(sub)}
                      style={[styles.qrBtn, { backgroundColor: theme.primary }]}
                    >
                      <Ionicons name="qr-code" size={16} color={theme.primaryText} />
                      <Text style={{ color: theme.primaryText, fontWeight: "700" }}>Показать QR-пропуск</Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
          </View>
        )
      ) : loadingOrders && orders.length === 0 ? (
        <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} />
      ) : (
        <View style={{ gap: 12 }}>
          {orders.map((ord) => (
            <View
              key={ord.order_id}
              style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}
            >
              <View style={styles.rowBetween}>
                <Text style={{ color: theme.text, fontWeight: "700", fontSize: 15, flex: 1 }}>
                  {ord.gym_name}
                </Text>
                <Text style={{ color: theme.text, fontWeight: "800", fontSize: 15 }}>
                  {formatRub(ord.total_kop)}
                </Text>
              </View>
              <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 2 }}>{ord.tariff_title}</Text>
              <View style={{ marginTop: 8, gap: 10 }}>
                <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                  {formatDateTime(ord.created_at)} · Статус:{" "}
                  {ord.status === "paid"
                    ? "Оплачен"
                    : ord.status === "refunded"
                      ? "Возврат"
                      : ord.status === "failed"
                        ? "Ошибка"
                        : "Ожидает"}
                </Text>
                {ord.status === "paid" && (
                  <View style={[styles.orderActions, desktop && { flexDirection: "row", flexWrap: "wrap" }]}>
                    <Pressable accessibilityRole="button" style={[styles.orderAction, { backgroundColor: theme.primary }]}
                      onPress={() => {
                        setTicketOrder(ord);
                        setTicketSubject(`Вопрос по заказу: ${ord.tariff_title}`);
                        setTicketMessage("");
                        setTicketRefund(false);
                        setTicketStatusMsg(null);
                      }}
                    >
                      <Text style={{ color: theme.primaryText, fontWeight: "700", fontSize: 12 }}>
                        Поддержка / возврат
                      </Text>
                    </Pressable>
                    {ord.provider_payment_id && (
                      <Pressable accessibilityRole="button" style={styles.orderAction}
                        onPress={async () => {
                          try {
                            const res = await mobApiClient.payments.simulateDuplicateWebhook(ord.provider_payment_id!);
                            setTicketStatusMsg(`Проверка платежа: ${res.message}`);
                          } catch (err) {
                            setTicketStatusMsg(extractMobileApiError(err));
                          }
                        }}
                      >
                        <Text style={{ color: theme.accent, fontWeight: "700", fontSize: 12 }}>
                          Повторить уведомление об оплате
                        </Text>
                      </Pressable>
                    )}
                  </View>
                )}
              </View>
            </View>
          ))}
        </View>
      )}

      {/* Модал обращения в поддержку */}
      <Modal visible={Boolean(ticketOrder)} transparent animationType="slide" onRequestClose={() => setTicketOrder(null)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={{ color: theme.text, fontSize: 17, fontWeight: "800", marginBottom: 8 }}>
              Обращение в поддержку
            </Text>
            <TextInput
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated }]}
              value={ticketSubject}
              onChangeText={setTicketSubject}
              placeholder="Тема обращения"
              placeholderTextColor={theme.textSecondary}
            />
            <TextInput
              style={[
                styles.input,
                { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated, minHeight: 80, textAlignVertical: "top" },
              ]}
              multiline
              value={ticketMessage}
              onChangeText={setTicketMessage}
              placeholder="Опишите причину обращения или возврата..."
              placeholderTextColor={theme.textSecondary}
            />
            <View style={[styles.rowBetween, { marginBottom: 10 }]}>
              <Text style={{ color: theme.text, fontSize: 13, fontWeight: "600", flex: 1 }}>
                Запросить возврат средств (рассматривает оператор)
              </Text>
              <Switch value={ticketRefund} onValueChange={setTicketRefund} />
            </View>
            {ticketStatusMsg && (
              <Text style={{ color: theme.danger, fontSize: 12, marginBottom: 8 }}>{ticketStatusMsg}</Text>
            )}
            <Pressable
              disabled={sendingTicket}
              onPress={() => void handleSendTicket()}
              style={[styles.primaryBtn, { backgroundColor: theme.primary, alignItems: "center" }]}
            >
              <Text style={{ color: theme.primaryText, fontWeight: "700" }}>
                {sendingTicket ? "Отправка..." : "Отправить обращение"}
              </Text>
            </Pressable>
            <Pressable onPress={() => setTicketOrder(null)} style={{ alignItems: "center", paddingVertical: 10 }}>
              <Text style={{ color: theme.textSecondary }}>Отмена</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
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
    fontSize: 20,
    fontWeight: "800",
    marginTop: 12,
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
  title: {
    fontSize: 22,
    fontWeight: "800",
    marginBottom: 12,
  },
  switcher: {
    flexDirection: "row",
    borderRadius: 12,
    borderWidth: 1,
    padding: 4,
    marginBottom: 14,
    gap: 4,
  },
  switchBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: "center",
  },
  infoBanner: {
    padding: 10,
    borderRadius: 10,
    marginBottom: 12,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  orderActions: { gap: 4 },
  orderAction: {
    minHeight: 44,
    maxWidth: "100%",
    paddingHorizontal: 10,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  statusTag: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  qrBtn: {
    marginTop: 12,
    paddingVertical: 11,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(2, 6, 23, 0.6)",
    justifyContent: "center",
    padding: 16,
  },
  modalCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    fontSize: 14,
    marginBottom: 10,
  },
});

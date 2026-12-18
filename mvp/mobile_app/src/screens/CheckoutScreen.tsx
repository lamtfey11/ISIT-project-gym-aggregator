/**
 * Экран Ф3 «Оформление и оплата»: расчёт скидки (промокод), идемпотентный заказ и встроенный SDK оплаты (U-01, U-10).
 */

import { useClientLayout } from "../navigation/useClientLayout";
import { useCallback, useEffect, useState } from "react";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { QuoteResponse } from "@contracts/api";
import { PaymentSdkModal } from "../components/PaymentSdkModal";
import { generateIdempotencyKey, purchaseController } from "../controllers/purchaseController";
import { extractMobileApiError } from "../infrastructure/apiClient";
import type { PaymentSdkSession } from "../infrastructure/paymentAdapter";
import type { RootStackParamList } from "../navigation/types";
import { refreshNotifications } from "../store/notificationsSlice";
import { loadMySubscriptions, selectSubscription } from "../store/passSlice";
import { useMobDispatch, useMobSelector } from "../store/store";
import { darkTheme, lightTheme } from "../theme/theme";
import { formatRub } from "../utils/format";

const STRATEGY_LABELS: Record<string, string> = {
  standard: "Базовый тариф",
  promo_code: "Промокод",
  first_purchase: "Скидка на первую покупку",
};

export function CheckoutScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "Checkout">>();
  const { gymName, tariff } = route.params;

  const { desktop } = useClientLayout();
  const dispatch = useMobDispatch();
  const themeMode = useMobSelector((s) => s.session.themeMode);
  const theme = themeMode === "dark" ? darkTheme : lightTheme;

  const [promoInput, setPromoInput] = useState("");
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoting, setQuoting] = useState(true);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateIdempotencyKey());
  const [creatingPayment, setCreatingPayment] = useState(false);
  const [confirmingPayment, setConfirmingPayment] = useState(false);
  const [sdkSession, setSdkSession] = useState<PaymentSdkSession | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const loadQuote = useCallback(
    async (promo?: string) => {
      setQuoting(true);
      setQuoteError(null);
      try {
        const res = await purchaseController.fetchQuote(tariff.tariff_id, promo);
        setQuote(res);
      } catch (err) {
        setQuoteError(extractMobileApiError(err));
      } finally {
        setQuoting(false);
      }
    },
    [tariff.tariff_id],
  );

  useEffect(() => {
    void loadQuote();
  }, [loadQuote]);

  const handleApplyPromo = (codeOverride?: string) => {
    const code = codeOverride ?? promoInput;
    if (codeOverride !== undefined) {
      setPromoInput(codeOverride);
    }
    setIdempotencyKey(generateIdempotencyKey());
    void loadQuote(code);
  };

  const handleStartPayment = async () => {
    setPaymentError(null);
    setCreatingPayment(true);
    try {
      const { order, payment } = await purchaseController.startCheckout(
        tariff.tariff_id,
        quote?.applied_promo_code ?? (promoInput.trim() || undefined),
        idempotencyKey,
      );
      setSdkSession({
        paymentId: payment.payment_id,
        orderId: order.order_id,
        amountKop: payment.amount_kop,
        confirmationToken: payment.confirmation_token,
        gymName,
        tariffTitle: tariff.title,
      });
    } catch (err) {
      setPaymentError(extractMobileApiError(err));
    } finally {
      setCreatingPayment(false);
    }
  };

  const handleConfirmPayment = async (outcome: "succeeded" | "failed", reason?: string) => {
    if (!sdkSession) return;
    setConfirmingPayment(true);
    try {
      const res = await purchaseController.completePayment(sdkSession.paymentId, outcome, reason);
      setSdkSession(null);

      if (outcome === "failed" || !res.subscription) {
        setPaymentError(reason ?? "Оплата отклонена банком. Проверьте карту и повторите попытку.");
        setIdempotencyKey(generateIdempotencyKey());
        void dispatch(refreshNotifications(false));
        return;
      }

      await dispatch(loadMySubscriptions());
      dispatch(selectSubscription(res.subscription.subscription_id));
      void dispatch(refreshNotifications(true));

      navigation.reset({
        index: 0,
        routes: [
          {
            name: "MainTabs",
            params: { screen: desktop ? "SubscriptionsTab" : "PassTab" },
          },
        ],
      });
    } catch (err) {
      setSdkSession(null);
      setPaymentError(extractMobileApiError(err));
    } finally {
      setConfirmingPayment(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={styles.content}>
      {/* Карточка выбранного тарифа */}
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={{ color: theme.textSecondary, fontSize: 12 }}>Оформление абонемента</Text>
        <Text style={[styles.gymTitle, { color: theme.text }]}>{gymName}</Text>
        <Text style={{ color: theme.primary, fontWeight: "700", fontSize: 16, marginTop: 4 }}>
          {tariff.title}
        </Text>
        <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 4 }}>
          Срок: {tariff.duration_days} дн. ·{" "}
          {tariff.visits_total === null ? "Безлимит посещений" : `${tariff.visits_total} посещ.`}
        </Text>
      </View>

      {/* Промокод */}
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={[styles.cardTitle, { color: theme.text }]}>Промокод</Text>
        <View style={styles.promoRow}>
          <TextInput
            style={[
              styles.promoInput,
              { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated },
            ]}
            placeholder="Например, START10"
            placeholderTextColor={theme.textSecondary}
            autoCapitalize="characters"
            value={promoInput}
            onChangeText={setPromoInput}
          />
          <Pressable
            onPress={() => handleApplyPromo()}
            style={[styles.applyBtn, { backgroundColor: theme.primary }]}
          >
            <Text style={{ color: theme.primaryText, fontWeight: "700" }}>Применить</Text>
          </Pressable>
        </View>
        <View style={styles.presetRow}>
          {["START10", "FIT10", "START20"].map((code) => (
            <Pressable
              key={code}
              onPress={() => handleApplyPromo(code)}
              style={[styles.presetChip, { backgroundColor: theme.cardElevated, borderColor: theme.border }]}
            >
              <Text style={{ color: theme.primary, fontSize: 12, fontWeight: "700" }}>{code}</Text>
            </Pressable>
          ))}
        </View>
        {quoteError && (
          <Text style={{ color: theme.danger, fontSize: 12, marginTop: 8 }}>{quoteError}</Text>
        )}
      </View>

      {/* Итоговый расчёт */}
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={[styles.cardTitle, { color: theme.text }]}>Детализация стоимости</Text>
        {quoting && !quote ? (
          <ActivityIndicator color={theme.primary} style={{ marginVertical: 12 }} />
        ) : quote ? (
          <View style={{ gap: 8 }}>
            <View style={styles.line}>
              <Text style={{ color: theme.textSecondary }}>Стоимость тарифа</Text>
              <Text style={{ color: theme.text, fontWeight: "600" }}>{formatRub(quote.list_price_kop)}</Text>
            </View>
            <View style={styles.line}>
              <Text style={{ color: theme.textSecondary }}>
                {STRATEGY_LABELS[quote.pricing_strategy] ?? "Скидка"}
              </Text>
              <Text style={{ color: quote.discount_kop > 0 ? theme.success : theme.textSecondary, fontWeight: "600" }}>
                {quote.discount_kop > 0 ? `−${formatRub(quote.discount_kop)}` : "0 ₽"}
              </Text>
            </View>
            <View style={[styles.divider, { backgroundColor: theme.border }]} />
            <View style={styles.line}>
              <Text style={{ color: theme.text, fontSize: 17, fontWeight: "800" }}>Итого к оплате</Text>
              <Text style={{ color: theme.primary, fontSize: 22, fontWeight: "800" }}>
                {formatRub(quote.total_kop)}
              </Text>
            </View>
          </View>
        ) : null}
      </View>

      {/* Ошибка оплаты с кнопкой повтора (U-10) */}
      {paymentError && (
        <View style={[styles.errorCard, { backgroundColor: theme.dangerSoft, borderColor: theme.danger }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Ionicons name="alert-circle" size={20} color={theme.danger} />
            <Text style={{ color: theme.danger, fontWeight: "800", fontSize: 14 }}>Оплата не выполнена</Text>
          </View>
          <Text style={{ color: theme.danger, fontSize: 13, marginTop: 4 }}>{paymentError}</Text>
          <Pressable
            onPress={() => void handleStartPayment()}
            style={[styles.retryPayBtn, { backgroundColor: theme.primary }]}
          >
            <Text style={{ color: theme.primaryText, fontWeight: "700" }}>Повторить оплату</Text>
          </Pressable>
        </View>
      )}

      {/* Кнопка перехода к оплате */}
      <Pressable
        disabled={creatingPayment || !quote}
        onPress={() => void handleStartPayment()}
        style={[
          styles.payBtn,
          { backgroundColor: theme.primary, opacity: creatingPayment || !quote ? 0.65 : 1 },
        ]}
      >
        {creatingPayment ? (
          <ActivityIndicator color={theme.primaryText} />
        ) : (
          <Text style={[styles.payBtnText, { color: theme.primaryText }]}>
            Оплатить {quote ? formatRub(quote.total_kop) : ""}
          </Text>
        )}
      </Pressable>

      <Text style={{ color: theme.textSecondary, fontSize: 11, textAlign: "center", marginTop: 8 }}>
        Тестовая оплата · деньги не списываются
      </Text>

      <PaymentSdkModal
        visible={Boolean(sdkSession)}
        session={sdkSession}
        submitting={confirmingPayment}
        theme={theme}
        onCancel={() => setSdkSession(null)}
        onConfirm={(outcome, reason) => void handleConfirmPayment(outcome, reason)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginBottom: 12,
  },
  gymTitle: {
    fontSize: 18,
    fontWeight: "800",
    marginTop: 2,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 8,
  },
  promoRow: {
    flexDirection: "row",
    gap: 8,
  },
  promoInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 42,
    fontSize: 14,
    fontWeight: "600",
  },
  applyBtn: {
    paddingHorizontal: 14,
    borderRadius: 10,
    justifyContent: "center",
  },
  presetRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 8,
  },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  line: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  divider: {
    height: 1,
    marginVertical: 4,
  },
  errorCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginBottom: 12,
  },
  retryPayBtn: {
    marginTop: 10,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: "center",
  },
  payBtn: {
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: "center",
  },
  payBtnText: {
    fontSize: 16,
    fontWeight: "800",
  },
});

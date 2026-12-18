/**
 * Встроенная форма платёжного SDK эквайера (mob_payment_adapter).
 * Ввод карты и подтверждение 3-D Secure без ухода из приложения (U-01, C-01).
 */

import { useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  formatCardExpiry,
  formatCardNumber,
  validateCardDraft,
  type PaymentSdkSession,
} from "../infrastructure/paymentAdapter";
import type { AppTheme } from "../theme/theme";
import { formatRub } from "../utils/format";

interface PaymentSdkModalProps {
  visible: boolean;
  session: PaymentSdkSession | null;
  submitting: boolean;
  theme: AppTheme;
  onCancel: () => void;
  onConfirm: (outcome: "succeeded" | "failed", reason?: string) => void;
}

export function PaymentSdkModal({
  visible,
  session,
  submitting,
  theme,
  onCancel,
  onConfirm,
}: PaymentSdkModalProps) {
  const [cardNumber, setCardNumber] = useState("4276 5500 1234 5678");
  const [expiry, setExpiry] = useState("12/28");
  const [cvc, setCvc] = useState("123");
  const [validationError, setValidationError] = useState<string | null>(null);

  if (!session) return null;

  const handlePaySuccess = () => {
    const check = validateCardDraft(cardNumber, expiry, cvc);
    if (!check.valid) {
      setValidationError(check.error ?? "Проверьте реквизиты карты");
      return;
    }
    setValidationError(null);
    onConfirm("succeeded");
  };

  const handleSimulateFail = () => {
    setValidationError(null);
    onConfirm("failed", "Банк отклонил операцию (недостаточно средств / сбой 3-D Secure)");
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.badge, { color: theme.primary }]}>Платёжный SDK эквайера</Text>
          <Text style={[styles.title, { color: theme.text }]}>Оплата картой (3-D Secure)</Text>
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
            {session.gymName} · {session.tariffTitle}
          </Text>

          <View style={[styles.amountBox, { backgroundColor: theme.cardElevated, borderColor: theme.border }]}>
            <Text style={{ color: theme.textSecondary, fontSize: 13 }}>К списанию</Text>
            <Text style={[styles.amountText, { color: theme.text }]}>{formatRub(session.amountKop)}</Text>
          </View>

          <Text style={[styles.label, { color: theme.text }]}>Номер карты</Text>
          <TextInput
            style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated }]}
            value={cardNumber}
            onChangeText={(txt) => setCardNumber(formatCardNumber(txt))}
            keyboardType="numeric"
            placeholder="0000 0000 0000 0000"
            placeholderTextColor={theme.textSecondary}
          />

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: theme.text }]}>Срок (ММ/ГГ)</Text>
              <TextInput
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated }]}
                value={expiry}
                onChangeText={(txt) => setExpiry(formatCardExpiry(txt))}
                keyboardType="numeric"
                maxLength={5}
                placeholder="12/28"
                placeholderTextColor={theme.textSecondary}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: theme.text }]}>CVC</Text>
              <TextInput
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated }]}
                value={cvc}
                onChangeText={(txt) => setCvc(txt.replace(/\D/g, "").slice(0, 3))}
                keyboardType="numeric"
                maxLength={3}
                secureTextEntry
                placeholder="123"
                placeholderTextColor={theme.textSecondary}
              />
            </View>
          </View>

          {validationError && (
            <Text style={{ color: theme.danger, marginBottom: 10, fontSize: 13 }}>{validationError}</Text>
          )}

          <Text style={{ color: theme.textSecondary, fontSize: 11, marginBottom: 14 }}>
            Требование C-01: данные карты передаются напрямую в SDK эквайера и не сохраняются на платформе.
          </Text>

          <Pressable
            disabled={submitting}
            onPress={handlePaySuccess}
            style={[styles.primaryBtn, { backgroundColor: theme.primary, opacity: submitting ? 0.7 : 1 }]}
          >
            {submitting ? (
              <ActivityIndicator color={theme.primaryText} />
            ) : (
              <Text style={[styles.primaryBtnText, { color: theme.primaryText }]}>
                Подтвердить оплату {formatRub(session.amountKop)}
              </Text>
            )}
          </Pressable>

          <Pressable
            disabled={submitting}
            onPress={handleSimulateFail}
            style={[styles.secondaryBtn, { borderColor: theme.danger }]}
          >
            <Text style={{ color: theme.danger, fontWeight: "600", fontSize: 13 }}>
              Симулировать отказ банка (проверка U-10)
            </Text>
          </Pressable>

          <Pressable disabled={submitting} onPress={onCancel} style={styles.cancelBtn}>
            <Text style={{ color: theme.textSecondary, fontSize: 14 }}>Отмена</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(2, 6, 23, 0.65)",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  sheet: {
    width: "100%",
    maxWidth: 440,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    padding: 20,
  },
  badge: {
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    marginBottom: 4,
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
  },
  subtitle: {
    fontSize: 13,
    marginTop: 2,
    marginBottom: 12,
  },
  amountBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  amountText: {
    fontSize: 20,
    fontWeight: "800",
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 4,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    marginBottom: 10,
  },
  row: {
    flexDirection: "row",
    gap: 12,
  },
  primaryBtn: {
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    marginBottom: 10,
  },
  primaryBtnText: {
    fontSize: 16,
    fontWeight: "700",
  },
  secondaryBtn: {
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    marginBottom: 8,
  },
  cancelBtn: {
    paddingVertical: 8,
    alignItems: "center",
  },
});

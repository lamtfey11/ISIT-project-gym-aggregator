/** Экран авторизации клиента: маска телефона +7 (XXX) XXX-XX-XX (U-06), SMS-код, VK/Sber ID и демо-вход. */

import { useState } from "react";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { extractMobileApiError, mobApiClient } from "../infrastructure/apiClient";
import type { RootStackParamList } from "../navigation/types";
import { refreshNotifications } from "../store/notificationsSlice";
import { loadMySubscriptions } from "../store/passSlice";
import { clearSessionError, loginDemoClient, loginOAuth, verifySmsLogin } from "../store/sessionSlice";
import { useMobDispatch, useMobSelector } from "../store/store";
import { darkTheme, lightTheme } from "../theme/theme";
import { formatPhoneInput } from "../utils/format";

export function AuthScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "Auth">>();
  const returnToCheckout = route.params?.returnToCheckout;

  const dispatch = useMobDispatch();
  const session = useMobSelector((s) => s.session);
  const theme = session.themeMode === "dark" ? darkTheme : lightTheme;

  const [phone, setPhone] = useState("");
  const [fullName, setFullName] = useState("");
  const [code, setCode] = useState("");
  const [isNew, setIsNew] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [smsSent, setSmsSent] = useState(false);
  const [demoHint, setDemoHint] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [requestingSms, setRequestingSms] = useState(false);

  const finishAuth = () => {
    void dispatch(loadMySubscriptions());
    void dispatch(refreshNotifications(false));
    if (returnToCheckout) {
      navigation.replace("Checkout", returnToCheckout);
      return;
    }
    navigation.goBack();
  };

  const handleRequestSms = async () => {
    setLocalError(null);
    dispatch(clearSessionError());
    if (phone.replace(/\D/g, "").length !== 11) {
      setLocalError("Введите номер телефона целиком");
      return;
    }
    setRequestingSms(true);
    try {
      const resp = await mobApiClient.auth.requestSms({ phone });
      setSmsSent(true);
      setDemoHint(resp.demo_code);
      setIsNew(resp.is_new_user);
      setCode("");
    } catch (err) {
      setLocalError(extractMobileApiError(err));
    } finally {
      setRequestingSms(false);
    }
  };

  const handleVerifySms = async () => {
    setLocalError(null);
    if (isNew && fullName.trim().length < 2) {
      setLocalError("Укажите ваше имя");
      return;
    }
    if (code.length !== 4) {
      setLocalError("Введите четыре цифры кода");
      return;
    }
    const res = await dispatch(verifySmsLogin({ phone, code, fullName: fullName.trim() || undefined }));
    if (verifySmsLogin.fulfilled.match(res)) {
      finishAuth();
    }
  };

  const handleOAuth = async (provider: "vk" | "sber") => {
    setLocalError(null);
    const res = await dispatch(loginOAuth(provider));
    if (loginOAuth.fulfilled.match(res)) {
      finishAuth();
    }
  };

  const handleDemo = async () => {
    setLocalError(null);
    const res = await dispatch(loginDemoClient());
    if (loginDemoClient.fulfilled.match(res)) {
      finishAuth();
    }
  };

  const errorMessage = localError ?? session.error;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={styles.content}>
      <Text style={[styles.title, { color: theme.text }]}>{smsSent ? (isNew ? "Создайте профиль" : "Подтвердите вход") : "Вход или регистрация"}</Text>
      <Text style={{ color: theme.textSecondary, fontSize: 14, marginBottom: 16 }}>
        {smsSent ? "Код действует 5 минут. В деморежиме SMS не отправляется." : "Если вы здесь впервые, создадим профиль по номеру телефона."}
      </Text>

      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={[styles.label, { color: theme.text }]}>Номер телефона</Text>
        <TextInput
          style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated }]}
          editable={!smsSent && !requestingSms}
          value={phone}
          onChangeText={(txt) => setPhone(formatPhoneInput(txt))}
          keyboardType="phone-pad"
          placeholder="+7 (___) ___-__-__"
          placeholderTextColor={theme.textSecondary}
        />

        {smsSent && (
          <>
            <Pressable onPress={() => {
              setSmsSent(false); setCode(""); setFullName(""); setLocalError(null); dispatch(clearSessionError());
            }}>
              <Text style={{ color: theme.accent, marginBottom: 16, fontWeight: "700" }}>Изменить номер</Text>
            </Pressable>
            {isNew && <>
            <Text style={[styles.label, { color: theme.text }]}>Имя и фамилия</Text>
            <TextInput
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated }]}
              maxLength={120}
              value={fullName}
              onChangeText={setFullName}
              placeholder="Например, Иван Иванов"
              placeholderTextColor={theme.textSecondary}
            />

            </>}
            <Text style={[styles.label, { color: theme.text }]}>Код подтверждения</Text>
            <TextInput
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated }]}
              value={code}
              onChangeText={(value) => setCode(value.replace(/\D/g, ""))}
              keyboardType="numeric"
              maxLength={4}
              placeholder="••••"
              placeholderTextColor={theme.textSecondary}
            />
            {demoHint && (
              <Text style={{ color: theme.primary, fontSize: 12, marginBottom: 10 }}>
                Демо-код: {demoHint}
              </Text>
            )}
          </>
        )}

        {errorMessage && (
          <View style={[styles.errBox, { backgroundColor: theme.dangerSoft }]}>
            <Text style={{ color: theme.danger, fontSize: 13 }}>{errorMessage}</Text>
          </View>
        )}

        {!smsSent ? (
          <Pressable
            disabled={requestingSms}
            onPress={() => void handleRequestSms()}
            style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
          >
            {requestingSms ? (
              <ActivityIndicator color={theme.primaryText} />
            ) : (
              <Text style={{ color: theme.primaryText, fontWeight: "700", fontSize: 15 }}>
                Получить код
              </Text>
            )}
          </Pressable>
        ) : (
          <Pressable
            disabled={session.loading}
            onPress={() => void handleVerifySms()}
            style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
          >
            {session.loading ? (
              <ActivityIndicator color={theme.primaryText} />
            ) : (
              <Text style={{ color: theme.primaryText, fontWeight: "700", fontSize: 15 }}>
                {isNew ? "Зарегистрироваться" : "Войти"}
              </Text>
            )}
          </Pressable>
        )}

        {smsSent && <Pressable disabled={requestingSms || session.loading} onPress={() => void handleRequestSms()}>
          <Text style={{ color: theme.accent, textAlign: "center", marginTop: 18 }}>Получить новый код</Text>
        </Pressable>}
      </View>
      <Pressable onPress={() => setDemoOpen(!demoOpen)} style={{ padding: 12 }}>
        <Text style={{ textAlign: "center", color: theme.textSecondary }}>Демо-режим {demoOpen ? "−" : "+"}</Text>
      </Pressable>
      {demoOpen && <>
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={{ color: theme.textSecondary }}>Имитация входа через сервисы</Text>
        <View style={styles.oauthRow}>
          <Pressable
            disabled={session.loading}
            onPress={() => void handleOAuth("vk")}
            style={[styles.oauthBtn, { borderColor: theme.border, backgroundColor: theme.cardElevated }]}
          >
            <Text style={{ color: theme.text, fontWeight: "700" }}>VK ID</Text>
          </Pressable>
          <Pressable
            disabled={session.loading}
            onPress={() => void handleOAuth("sber")}
            style={[styles.oauthBtn, { borderColor: theme.border, backgroundColor: theme.cardElevated }]}
          >
            <Text style={{ color: theme.text, fontWeight: "700" }}>Sber ID</Text>
          </Pressable>
        </View>
      </View>

      {/* Быстрый демо-вход */}
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={{ color: theme.text, fontWeight: "700", fontSize: 15 }}>Быстрый демо-вход</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 12, marginTop: 4, marginBottom: 12 }}>
          Войти под готовым клиентом (Алексей Смирнов) с активными абонементами для проверки QR-пропуска.
        </Text>
        <Pressable
          disabled={session.loading}
          onPress={() => void handleDemo()}
          style={[styles.demoBtn, { backgroundColor: theme.primarySoft, borderColor: theme.primary }]}
        >
          <Text style={{ color: theme.primary, fontWeight: "800", fontSize: 14 }}>
            Войти как Алексей Смирнов
          </Text>
        </Pressable>
      </View>
      </>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  title: {
    fontSize: 23,
    fontWeight: "800",
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 5,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    marginBottom: 12,
  },
  errBox: {
    padding: 10,
    borderRadius: 10,
    marginBottom: 10,
  },
  primaryBtn: {
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: "center",
  },
  oauthRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
  },
  oauthBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
  },
  demoBtn: {
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
  },
});

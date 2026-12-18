/** Всплывающий баннер push-уведомлений внутри приложения (mob_push_handler). */

import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { dismissPushBanner } from "../store/notificationsSlice";
import { useMobDispatch, useMobSelector } from "../store/store";
import { darkTheme, lightTheme } from "../theme/theme";

interface PushBannerProps {
  onOpenDestination: (kind: string) => void;
}

export function PushBanner({ onOpenDestination }: PushBannerProps) {
  const dispatch = useMobDispatch();
  const banner = useMobSelector((s) => s.notifications.activeBanner);
  const themeMode = useMobSelector((s) => s.session.themeMode);
  const theme = themeMode === "dark" ? darkTheme : lightTheme;

  if (!banner) return null;

  return (
    <View style={[styles.wrapper, { backgroundColor: theme.primary }]}>
      <Pressable
        style={styles.content}
        onPress={() => {
          const kind = banner.kind;
          dispatch(dismissPushBanner());
          onOpenDestination(kind);
        }}
      >
        <Ionicons name="notifications" size={20} color={theme.primaryText} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: theme.primaryText }]} numberOfLines={1}>
            {banner.title}
          </Text>
          <Text style={[styles.body, { color: theme.primaryText, opacity: 0.85 }]} numberOfLines={2}>
            {banner.body}
          </Text>
        </View>
      </Pressable>
      <Pressable onPress={() => dispatch(dismissPushBanner())} style={styles.closeBtn}>
        <Ionicons name="close" size={18} color={theme.primaryText} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginHorizontal: 12,
    marginTop: 8,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  content: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  title: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 13,
  },
  body: {
    color: "#E2E8F0",
    fontSize: 12,
  },
  closeBtn: {
    padding: 4,
  },
});

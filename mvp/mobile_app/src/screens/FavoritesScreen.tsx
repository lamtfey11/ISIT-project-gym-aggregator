import { useEffect, useState } from "react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { ActivityIndicator, Image, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import type { GymListItemDto } from "@contracts/api";
import { mobApiClient, extractMobileApiError } from "../infrastructure/apiClient";
import { useFavorites } from "../store/Favorites";
import { useMobSelector } from "../store/store";
import { darkTheme, lightTheme } from "../theme/theme";
import { formatRub, getOccupancyMeta } from "../utils/format";
import { getGymCoverImage } from "../utils/gymMedia";
import type { MainTabParamList, RootStackParamList } from "../navigation/types";

export function FavoritesScreen() {
  const nav = useNavigation<BottomTabNavigationProp<MainTabParamList> & NativeStackNavigationProp<RootStackParamList>>();
  const focused = useIsFocused();
  const { width } = useWindowDimensions();
  const theme = useMobSelector(s => s.session.themeMode) === "dark" ? darkTheme : lightTheme;
  const { favoriteIds, toggleFavorite } = useFavorites();
  const [clubs, setClubs] = useState<GymListItemDto[] | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const hasFavorites = favoriteIds.length > 0;
  useEffect(() => {
    if (!focused || !hasFavorites) return;
    let active = true;
    // Избранное не зависит от выбранного радиуса и фильтров поиска.
    const refresh = async () => {
      try {
        const all = await mobApiClient.gyms.list({});
        if (active) { setClubs(all); setError(""); }
      } catch (err) { if (active) setError(extractMobileApiError(err)); }
    };
    void refresh();
    const timer = setInterval(refresh, 30000);
    return () => { active = false; clearInterval(timer); };
  }, [focused, hasFavorites, retry]);
  const cards = favoriteIds.flatMap(id => clubs?.find(g => g.gym_id === id) ?? []);
  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 18 }}>
      <Text style={{ color: theme.text, fontSize: 26, fontWeight: "800" }}>Избранное</Text>
      {error && <Pressable onPress={() => setRetry(n => n + 1)}>
        <Text style={{color: theme.danger}}>{error} · Повторить</Text>
      </Pressable>}
      {!hasFavorites || (clubs && !cards.length) ? (
        <View style={{ alignItems: "center", paddingVertical: 64, gap: 14 }}>
          <Ionicons name="heart-outline" color={theme.accent} size={48} />
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: "700" }}>{hasFavorites ? "Залы временно недоступны" : "Сохраните любимые залы"}</Text>
          <Text style={{ color: theme.textSecondary, textAlign: "center" }}>Нажмите на сердце рядом с названием клуба на карте или в списке.</Text>
          <Pressable onPress={() => nav.navigate("SearchTab")} style={{ backgroundColor: theme.primary, borderRadius: 14, padding: 14 }}>
            <Text style={{ color: theme.primaryText, fontWeight: "700" }}>Найти зал</Text>
          </Pressable>
        </View>
      ) : !clubs && !error ? <ActivityIndicator color={theme.accent} /> : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
          {cards.map(g => {
            const occ = getOccupancyMeta(g.occupancy.index);
            return <View key={g.gym_id} style={{ width: width >= 1100 ? "32%" : width >= 760 ? "48%" : "100%", borderRadius: 18,
                overflow: "hidden", backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border }}>
              <Pressable onPress={() => nav.navigate("GymDetail", { gymId: g.gym_id, gymName: g.name })}>
                <Image style={{ width: "100%", height: 166 }} source={getGymCoverImage(g.activities, g.photos[0])} resizeMode="cover" />
                <View style={{ padding: 16, gap: 7 }}>
                  <Text style={{fontSize: 18, fontWeight: "800", color: theme.text}}>{g.name}</Text>
                  <Text style={{color: theme.textSecondary}}>{g.address}</Text>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
                    <Text style={{ color: theme.text, fontWeight: "700" }}>{g.min_price_kop == null ? "Нет тарифов" : "от " + formatRub(g.min_price_kop)}</Text>
                    <Text style={{ color: occ.color, fontWeight: "600" }}>{occ.label} · {g.occupancy.index ?? "—"}/10</Text>
                  </View>
                </View>
              </Pressable>
              <Pressable accessibilityLabel={"Убрать из избранного: " + g.name} onPress={() => toggleFavorite(g.gym_id)}
                style={{ position: "absolute", right: 12, top: 12, borderRadius: 22, backgroundColor: theme.card, padding: 10 }}>
                <Ionicons name="heart" color={theme.accent} size={21} />
              </Pressable>
            </View>;
          })}
        </View>
      )}
    </ScrollView>
  );
}

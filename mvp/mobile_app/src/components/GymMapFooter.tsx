/** Общая нижняя панель выбранного зала и верхние наложенные бейджи для Web и Native карт. */

import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { GymListItemDto } from "@contracts/api";
import type { AppTheme } from "../theme/theme";
import { formatRub, getOccupancyMeta } from "../utils/format";
import { getGymCoverImage } from "../utils/gymMedia";

interface GymMapOverlayControlsProps {
  gymsCount: number;
  theme: AppTheme;
  showAllCityButton?: boolean;
  onShowAllCity?: () => void;
}

export function GymMapOverlayControls({
  gymsCount,
  theme,
  showAllCityButton,
  onShowAllCity,
}: GymMapOverlayControlsProps) {
  return (
    <View style={styles.overlayTopRight} pointerEvents="box-none">
      <View
        style={[
          styles.badgePill,
          {
            backgroundColor: theme.mode === "dark" ? "rgba(28, 26, 24, 0.92)" : "rgba(255, 255, 255, 0.94)",
            borderColor: theme.border,
          },
        ]}
      >
        <Text style={{ color: theme.text, fontSize: 11, fontWeight: "700" }}>
          На карте: {gymsCount}
        </Text>
      </View>

      {showAllCityButton && onShowAllCity && (
        <Pressable
          onPress={onShowAllCity}
          style={[styles.allCityBtn, { backgroundColor: theme.primary }]}
        >
          <Text style={{ color: theme.primaryText, fontSize: 11, fontWeight: "700" }}>
            Вся Москва
          </Text>
        </Pressable>
      )}
    </View>
  );
}

interface GymMapFooterProps {
  favoriteIds?: readonly string[];
  onFavorite?: (id: string) => void;
  focusedGym: GymListItemDto | null;
  radiusKm: number;
  theme: AppTheme;
  showOpenButton: boolean;
  onSelectGym: (gymId: string, gymName: string) => void;
}

export function GymMapFooter({
  favoriteIds, onFavorite,
  focusedGym,
  radiusKm,
  theme,
  showOpenButton,
  onSelectGym,
}: GymMapFooterProps) {
  const occ = focusedGym ? getOccupancyMeta(focusedGym.occupancy.index) : null;
  const occBg = occ?.level === "low" ? theme.lime : occ?.level === "medium" ? theme.warningSoft : theme.dangerSoft;
  const occTxtColor = occ?.level === "low" ? theme.limeText : theme.text;

  return (
    <View style={[styles.footer, { borderTopColor: theme.border, backgroundColor: theme.card }]}>
      {focusedGym && occ ? (
        <View style={styles.selectedRow}>
          <Image
            source={getGymCoverImage(focusedGym.activities, focusedGym.photos[0])}
            style={styles.thumb}
            resizeMode="cover"
          />
          <View style={{ flex: 1, gap: 3 }}>
            <View style={styles.topLine}>
              <Text style={[styles.gymTitle, { color: theme.text }]} numberOfLines={1}>
                {focusedGym.name}
              </Text>
              {onFavorite && <Pressable accessibilityLabel="Избранное" hitSlop={6} onPress={() => onFavorite(focusedGym.gym_id)}>
                <Ionicons name={favoriteIds?.includes(focusedGym.gym_id) ? "heart" : "heart-outline"} size={21} color={theme.accent} />
              </Pressable>}
              {focusedGym.rating > 0 && <View style={styles.ratingWrap}>
                <Ionicons name="star" size={12} color={theme.accent} />
                <Text style={{ color: theme.text, fontSize: 12, fontWeight: "700" }}>
                  {focusedGym.rating > 0 ? focusedGym.rating.toFixed(1).replace(".", ",") : "Новый"}
                </Text>
              </View>}
            </View>

            <Text style={{ color: theme.textSecondary, fontSize: 12 }} numberOfLines={1}>
              {focusedGym.address}
              {focusedGym.distance_km !== null ? ` · ${focusedGym.distance_km} км` : ""}
            </Text>

            <View style={styles.bottomLine}>
              <View style={styles.priceOccCol}>
                <View style={[styles.occChip, { backgroundColor: occBg }]}>
                  <Text style={{ color: occTxtColor, fontSize: 11, fontWeight: "700" }}>
                    {occ.label} · {focusedGym.occupancy.index ?? "—"}/10
                  </Text>
                </View>
                <Text style={{ color: theme.text, fontWeight: "800", fontSize: 14 }}>
                  {focusedGym.min_price_kop !== null ? `от ${formatRub(focusedGym.min_price_kop)}` : "По запросу"}
                </Text>
              </View>

              {showOpenButton && (
                <Pressable
                  onPress={() => onSelectGym(focusedGym.gym_id, focusedGym.name)}
                  style={[styles.openBtn, { backgroundColor: theme.primary }]}
                >
                  <Text style={{ color: theme.primaryText, fontWeight: "700", fontSize: 13 }}>
                    Открыть
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>
      ) : (
        <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
          В радиусе {radiusKm} км залы не найдены. Увеличьте радиус поиска или нажмите «Вся Москва».
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  overlayTopRight: {
    position: "absolute",
    top: 10,
    right: 10,
    zIndex: 600,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  badgePill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  allCityBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  footer: {
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  selectedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  thumb: {
    width: 58,
    height: 76,
    borderRadius: 12,
  },
  topLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  gymTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: "800",
  },
  ratingWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  bottomLine: {
    flexDirection: "row",
    alignItems: "flex-end",
    flexWrap: "wrap",
    justifyContent: "space-between",
    marginTop: 2,
    gap: 8,
  },
  priceOccCol: {
    gap: 4,
    alignItems: "flex-start",
  },
  occChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  openBtn: {
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 999,
  },
});

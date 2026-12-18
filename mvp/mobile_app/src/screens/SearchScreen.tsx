/** Экран Ф1 «Поиск зала рядом» и Ф1б «Карта Москвы» в стиле Figma «Зал рядом». */

import { useEffect, useState } from "react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import {
  ActivityIndicator,
  Platform,
  useWindowDimensions,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { GymListItemDto } from "@contracts/api";
import { useFavorites } from "../store/Favorites";
import { mobSecureStore } from "../infrastructure/secureStore";
import { GymMapView } from "../components/GymMapView";
import type { RootStackParamList } from "../navigation/types";
import {
  loadActivityTypes,
  loadGyms,
  resetFilters,
  setActivityFilter,
  setLocationPreset,
  setPriceMaxKop,
  setRadiusKm,
  setRatingMin,
  setSearchText,
} from "../store/catalogSlice";
import { useMobDispatch, useMobSelector } from "../store/store";
import { darkTheme, lightTheme } from "../theme/theme";
import {
  ACTIVITY_LABELS,
  formatRub,
  isGymOpen,
  getOccupancyMeta,
  LOCATION_PRESETS,
} from "../utils/format";
import { formatWalkDistance, getGymCoverImage } from "../utils/gymMedia";

const RADIUS_OPTIONS = [1, 3, 5, 10, 25];
const PRICE_OPTIONS: Array<{ label: string; kop: number | null }> = [
  { label: "Любая цена", kop: null },
  { label: "до 600 ₽", kop: 60000 },
  { label: "до 1 000 ₽", kop: 100000 },
  { label: "до 3 500 ₽", kop: 350000 },
];
const RATING_OPTIONS: Array<{ label: string; min: number | null }> = [
  { label: "Любой ★", min: null },
  { label: "4.5+ ★", min: 4.5 },
];

export function SearchScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const dispatch = useMobDispatch();

  const themeMode = useMobSelector((s) => s.session.themeMode);
  const theme = themeMode === "dark" ? darkTheme : lightTheme;
  const catalog = useMobSelector((s) => s.catalog);

  const [viewMode, setViewMode] = useState<"list" | "map">("map");
  const focused = useIsFocused();
  const { height, width } = useWindowDimensions();
  const desktop = Platform.OS === "web" && width >= 900;
  const [ready, setReady] = useState(false);
  const [locationsOpen, setLocationsOpen] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const { favoriteIds, toggleFavorite } = useFavorites();
  const visibleGyms = catalog.gyms;

  useEffect(() => {
    void dispatch(loadActivityTypes());
    void mobSecureStore.cacheGet<{ lat: number; lon: number; label: string }>("last_coords_v2")
      .then((loc) => { if (loc) dispatch(setLocationPreset(loc)); })
      .catch(() => undefined).finally(() => setReady(true));
  }, [dispatch]);

  useEffect(() => {
    if (!ready || !focused) return;
    const debounce = setTimeout(() => void dispatch(loadGyms()), catalog.search ? 250 : 0);
    return () => clearTimeout(debounce);
  }, [
    ready, focused,
    dispatch,
    catalog.lat,
    catalog.lon,
    catalog.radiusKm,
    catalog.priceMaxKop,
    catalog.activity,
    catalog.ratingMin,
    catalog.search,
  ]);

  useEffect(() => {
    if (!ready || !focused) return;
    const refresh = () => void dispatch(loadGyms());
    const timer = setInterval(refresh, 15000);
    if (typeof window !== "undefined") window.addEventListener?.("focus", refresh);
    return () => {
      clearInterval(timer);
      if (typeof window !== "undefined") window.removeEventListener?.("focus", refresh);
    };
  }, [dispatch, focused, ready]);

  const openGym = (gymId: string, gymName?: string) => {
    navigation.navigate("GymDetail", { gymId, gymName });
  };

  const renderFeaturedCard = (gym: GymListItemDto) => {
    const occ = getOccupancyMeta(gym.occupancy.index);
    const isFav = favoriteIds.includes(gym.gym_id);
    const badgeBg = occ.level === "low" ? theme.lime : occ.level === "medium" ? theme.warningSoft : theme.dangerSoft;
    const badgeColor = occ.level === "low" ? theme.limeText : theme.text;

    return (
      <Pressable
        key={gym.gym_id}
        onPress={() => openGym(gym.gym_id, gym.name)}
        style={[
          styles.featuredCard,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}
      >
        <View style={styles.heroPhotoWrap}>
          <Image
            source={getGymCoverImage(gym.activities, gym.photos[0])}
            style={styles.heroPhoto}
            resizeMode="cover"
          />
          <View style={styles.photoOverlayRow}>
            <View style={[styles.limeBadge, { backgroundColor: badgeBg }]}>
              <Text style={{ color: badgeColor, fontSize: 11, fontWeight: "700" }}>
                {occ.label} · {gym.occupancy.index ?? "—"}/10
              </Text>
            </View>
            <Pressable
              accessibilityLabel={isFav ? "Убрать из избранного" : "Добавить в избранное"} onPress={e => { e.stopPropagation(); toggleFavorite(gym.gym_id); }}
              hitSlop={8}
              style={styles.heartCircleBtn}
            >
              <Ionicons
                name={isFav ? "heart" : "heart-outline"}
                size={18}
                color={isFav ? theme.accent : "#1C1A18"}
              />
            </Pressable>
          </View>
        </View>

        <View style={styles.featuredDetails}>
          <View style={styles.titleRatingRow}>
            <Text style={[styles.featuredTitle, { color: theme.text }]} numberOfLines={1}>
              {gym.name}
            </Text>
            <View style={styles.ratingInline}>
              <Ionicons name="star" size={14} color={theme.accent} />
              <Text style={{ color: theme.text, fontWeight: "700", fontSize: 13 }}>
                {gym.rating > 0 ? gym.rating.toFixed(1).replace(".", ",") : "Новый"}
              </Text>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                ({gym.reviews_count})
              </Text>
            </View>
          </View>

          <View style={styles.walkRow}>
            <Ionicons name="walk-outline" size={14} color={theme.textSecondary} />
            <Text style={{ color: theme.textSecondary, fontSize: 13 }} numberOfLines={1}>
              {formatWalkDistance(gym.distance_km)} / {gym.address}
            </Text>
          </View>

          <View style={styles.priceStatusRow}>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}>
              <Text style={[styles.featuredPrice, { color: theme.text }]}>
                {gym.min_price_kop !== null ? `от ${formatRub(gym.min_price_kop)}` : "—"}
              </Text>
            </View>
            <Text style={{ color: isGymOpen(gym) ? theme.success : theme.textSecondary, fontWeight: "700", fontSize: 12 }}>
              {isGymOpen(gym) ? "Открыто" : "Закрыто"}
            </Text>
          </View>
        </View>
      </Pressable>
    );
  };

  const renderCompactCard = (gym: GymListItemDto) => {
    const occ = getOccupancyMeta(gym.occupancy.index);
    const isFav = favoriteIds.includes(gym.gym_id);

    return (
      <Pressable
        key={gym.gym_id}
        onPress={() => openGym(gym.gym_id, gym.name)}
        style={[
          styles.compactCard,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}
      >
        <Image
          source={getGymCoverImage(gym.activities, gym.photos[0])}
          style={styles.compactThumb}
          resizeMode="cover"
        />
        <View style={styles.compactBody}>
          <View style={styles.titleRatingRow}>
            <Text style={[styles.compactTitle, { color: theme.text }]} numberOfLines={1}>
              {gym.name}
            </Text>
            <Pressable accessibilityLabel={isFav ? "Убрать из избранного" : "Добавить в избранное"} onPress={e => { e.stopPropagation(); toggleFavorite(gym.gym_id); }} hitSlop={8}>
              <Ionicons
                name={isFav ? "heart" : "heart-outline"}
                size={18}
                color={isFav ? theme.accent : theme.textSecondary}
              />
            </Pressable>
          </View>

          <Text style={{ color: theme.textSecondary, fontSize: 12 }} numberOfLines={1}>
            {formatWalkDistance(gym.distance_km)} · {gym.address}
          </Text>

          <View style={styles.ratingInline}>
            <Ionicons name="star" size={12} color={theme.accent} />
            <Text style={{ color: theme.text, fontWeight: "700", fontSize: 12 }}>
              {gym.rating > 0 ? gym.rating.toFixed(1).replace(".", ",") : "Новый"}
            </Text>
            <Text style={{ color: theme.textSecondary, fontSize: 12 }} numberOfLines={1}>
              · {gym.activities.slice(0, 2).map((slug) => ACTIVITY_LABELS[slug] ?? slug).join(" · ")}
            </Text>
          </View>

          <View style={styles.priceStatusRow}>
            <Text style={{ color: theme.text, fontWeight: "800", fontSize: 14 }}>
              {gym.min_price_kop !== null ? `от ${formatRub(gym.min_price_kop)}` : "—"}
            </Text>
            <Text style={{ color: occ.level === "low" ? theme.success : occ.color, fontSize: 11, fontWeight: "700" }}>
              {gym.occupancy.index ?? "—"}/10
            </Text>
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={[styles.content, desktop && { width: "100%", maxWidth: 1540, alignSelf: "center", paddingHorizontal: 32, paddingTop: 20 }]}
      refreshControl={
        <RefreshControl refreshing={catalog.loading && !catalog.gyms.length} onRefresh={() => void dispatch(loadGyms())} />
      }
    >
      {/* Верхняя полоса: локация + логотип */}
      <View style={styles.topBrandBar}>
        <Pressable onPress={() => setLocationsOpen((open) => !open)} style={styles.locationBtn}>
          <Ionicons name="location" size={16} color={theme.accent} />
          <Text style={{ color: theme.text, fontSize: 13, fontWeight: "700" }}>
            Москва · {catalog.locationLabel}
          </Text>
          <Ionicons name="chevron-down" size={14} color={theme.textSecondary} />
        </Pressable>
        {!desktop && <Text style={[styles.brandMark, { color: theme.accent }]}>зал рядом</Text>}
      </View>

      {locationsOpen && (
        <View style={[styles.filtersCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          {LOCATION_PRESETS.map(loc => (
            <Pressable key={loc.id} style={{ flexDirection: "row", alignItems: "center", paddingVertical: 11, gap: 10 }}
              onPress={() => {
                dispatch(setLocationPreset(loc));
                dispatch(setSearchText(""));
                dispatch(setRadiusKm(3));
                setLocationsOpen(false);
              }}>
              <Ionicons name={loc.id === "stankin" ? "school-outline" : "subway-outline"} size={19} color={theme.accent} />
              <Text style={{ flex: 1, fontWeight: "600", color: theme.text }}>{loc.label}</Text>
              {catalog.locationLabel === loc.label && <Ionicons name="checkmark" size={19} color={theme.accent} />}
            </Pressable>
          ))}
          <Text style={{ color: theme.textSecondary, marginTop: 6 }}>Или выберите точку на карте</Text>
        </View>
      )}

      {/* Поисковая капсула со встроенной кнопкой фильтров */}
      <View style={[styles.searchCapsule, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Ionicons name="search" size={18} color={theme.textSecondary} />
        <TextInput
          style={[styles.searchInput, { color: theme.text }]}
          placeholder="Зал, район или метро"
          placeholderTextColor={theme.textSecondary}
          value={catalog.search}
          onChangeText={(txt) => dispatch(setSearchText(txt))}
        />
        {catalog.search.length > 0 && (
          <Pressable onPress={() => dispatch(setSearchText(""))} hitSlop={6}>
            <Ionicons name="close-circle" size={18} color={theme.textSecondary} />
          </Pressable>
        )}
        <Pressable
          accessibilityLabel="Фильтры"
          onPress={() => setShowFilters((p) => !p)}
          style={[
            styles.filterSquareBtn,
            { backgroundColor: showFilters ? theme.accent : theme.primary },
          ]}
        >
          <Ionicons
            name="options"
            size={18}
            color={showFilters ? "#FFFFFF" : theme.primaryText}
          />
        </Pressable>
      </View>

      {/* Фильтры-пилюли по видам тренировок */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll}>
        <View style={styles.chipsLine}>
          <Pressable
            onPress={() => dispatch(setActivityFilter(null))}
            style={[
              styles.chipPill,
              {
                backgroundColor: catalog.activity === null ? theme.primary : theme.cardElevated,
              },
            ]}
          >
            <Text
              style={{
                color: catalog.activity === null ? theme.primaryText : theme.text,
                fontSize: 13,
                fontWeight: "600",
              }}
            >
              Все залы
            </Text>
          </Pressable>
          {(catalog.activityTypes.length > 0
            ? catalog.activityTypes.map((a) => ({ slug: a.slug, name: ACTIVITY_LABELS[a.slug] ?? a.name }))
            : Object.entries(ACTIVITY_LABELS).map(([slug, name]) => ({ slug, name }))
          ).map((item) => {
            const active = catalog.activity === item.slug;
            return (
              <Pressable
                key={item.slug}
                onPress={() => dispatch(setActivityFilter(active ? null : item.slug))}
                style={[
                  styles.chipPill,
                  {
                    backgroundColor: active ? theme.primary : theme.cardElevated,
                  },
                ]}
              >
                <Text
                  style={{
                    color: active ? theme.primaryText : theme.text,
                    fontSize: 13,
                    fontWeight: "600",
                  }}
                >
                  {item.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>

      {/* Расширенные фильтры (локация, радиус, цена, рейтинг) */}
      {showFilters && (
        <View style={[styles.filtersCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.filterHeading, { color: theme.text, marginTop: 10 }]}>Радиус геопоиска</Text>
          <View style={styles.wrapRow}>
            {RADIUS_OPTIONS.map((r) => {
              const active = catalog.radiusKm === r;
              return (
                <Pressable
                  key={`r-${r}`}
                  onPress={() => dispatch(setRadiusKm(r))}
                  style={[
                    styles.subPill,
                    {
                      backgroundColor: active ? theme.primary : theme.cardElevated,
                      borderColor: active ? theme.primary : theme.border,
                    },
                  ]}
                >
                  <Text style={{ color: active ? theme.primaryText : theme.text, fontSize: 12, fontWeight: "700" }}>
                    {r === 25 ? "Вся Москва (25 км)" : `${r} км`}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.filterHeading, { color: theme.text, marginTop: 10 }]}>Максимальная цена</Text>
          <View style={styles.wrapRow}>
            {PRICE_OPTIONS.map((opt) => {
              const active = catalog.priceMaxKop === opt.kop;
              return (
                <Pressable
                  key={opt.label}
                  onPress={() => dispatch(setPriceMaxKop(opt.kop))}
                  style={[
                    styles.subPill,
                    {
                      backgroundColor: active ? theme.primary : theme.cardElevated,
                      borderColor: active ? theme.primary : theme.border,
                    },
                  ]}
                >
                  <Text style={{ color: active ? theme.primaryText : theme.text, fontSize: 12, fontWeight: "600" }}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.filterHeading, { color: theme.text, marginTop: 10 }]}>Рейтинг зала</Text>
          <View style={styles.wrapRow}>
            {RATING_OPTIONS.map((opt) => {
              const active = catalog.ratingMin === opt.min;
              return (
                <Pressable
                  key={opt.label}
                  onPress={() => dispatch(setRatingMin(opt.min))}
                  style={[
                    styles.subPill,
                    {
                      backgroundColor: active ? theme.primary : theme.cardElevated,
                      borderColor: active ? theme.primary : theme.border,
                    },
                  ]}
                >
                  <Text style={{ color: active ? theme.primaryText : theme.text, fontSize: 12, fontWeight: "600" }}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => dispatch(resetFilters())}
              style={[styles.subPill, { backgroundColor: theme.dangerSoft, borderColor: theme.danger }]}
            >
              <Text style={{ color: theme.danger, fontSize: 12, fontWeight: "700" }}>Сбросить</Text>
            </Pressable>
          </View>
        </View>
      )}

      {catalog.fromCache && (
        <View style={[styles.alertBox, { backgroundColor: theme.warningSoft }]}>
          <Text style={{ color: theme.warning, fontSize: 12, fontWeight: "600" }}>
            Офлайн-режим: показана сохранённая выдача каталога
          </Text>
        </View>
      )}

      {catalog.error && (
        <View style={[styles.alertBox, { backgroundColor: theme.dangerSoft }]}>
          <Text style={{ color: theme.danger, fontSize: 13 }}>{catalog.error}</Text>
        </View>
      )}

      {/* Заголовок секции «Рядом с тобой» и терракотовый переключатель «На карте» / «Списком» */}
      <View style={styles.sectionHeaderRow}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          {viewMode === "map" ? `Рядом · ${catalog.radiusKm} км` : "Рядом с тобой"}
        </Text>
        <Pressable
          onPress={() => setViewMode((m) => (m === "list" ? "map" : "list"))}
          style={styles.mapToggleLink}
        >
          <Ionicons
            name={viewMode === "map" ? "list-outline" : "map-outline"}
            size={16}
            color={theme.accent}
          />
          <Text style={{ color: theme.accent, fontSize: 13, fontWeight: "700" }}>
            {viewMode === "map" ? "Списком" : "На карте"}
          </Text>
        </Pressable>
      </View>

      <View style={desktop && viewMode === "map" ? { flexDirection: "row-reverse", gap: 22, alignItems: "flex-start" } : undefined}>
      {viewMode === "map" && (
        <View style={desktop ? { flex: 1, minWidth: 0 } : undefined}>
        <GymMapView
          gyms={visibleGyms}
          userLat={catalog.lat}
          userLon={catalog.lon}
          radiusKm={catalog.radiusKm}
          theme={theme}
          showAllCityButton={catalog.radiusKm < 25}
          onShowAllCity={() => dispatch(setRadiusKm(25))}
          onPickUserLocation={(lat, lon) =>
            dispatch(setLocationPreset({ lat, lon, label: "Точка на карте" }))
          }
          onSelectGym={openGym}
          favoriteIds={favoriteIds}
          onFavorite={toggleFavorite}
          height={desktop ? Math.max(335, height - 415) : Math.max(260, Math.min(620, height - 388))}
        />
        </View>
      )}

      {catalog.loading && catalog.gyms.length === 0 ? (
        <ActivityIndicator size="large" color={theme.accent} style={{ marginTop: 32 }} />
      ) : visibleGyms.length === 0 ? (
        <View style={[styles.emptyBox, desktop && { flex: 1 }, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Ionicons name="barbell-outline" size={36} color={theme.textSecondary} />
          <Text style={{ color: theme.text, fontWeight: "700", fontSize: 15, marginTop: 8 }}>
            Залы по фильтрам не найдены
          </Text>
          <Text style={{ color: theme.textSecondary, fontSize: 13, textAlign: "center", marginTop: 4 }}>
            Попробуйте показать все залы Москвы (25 км) или сбросить фильтры.
          </Text>
          <Pressable
            onPress={() => {
              dispatch(setSearchText(""));
              dispatch(setRadiusKm(25));
              dispatch(setPriceMaxKop(null));
              dispatch(setActivityFilter(null));
              dispatch(setRatingMin(null));
            }}
            style={[styles.resetActionBtn, { backgroundColor: theme.primary }]}
          >
            <Text style={{ color: theme.primaryText, fontWeight: "700" }}>
              Показать все залы Москвы (25 км)
            </Text>
          </Pressable>
        </View>
      ) : (desktop || viewMode === "list") && (
        <ScrollView nestedScrollEnabled style={desktop && viewMode === "map" ? { width: Math.min(430, width * 0.37), maxHeight: Math.max(445, height - 295) } : undefined} contentContainerStyle={{ gap: 14 }}>
          {visibleGyms.map((gym, index) =>
            index === 0 && !desktop ? renderFeaturedCard(gym) : renderCompactCard(gym)
          )}
          <Text style={{ color: theme.textSecondary, fontSize: 12, textAlign: "center", marginTop: 4 }}>
            Найдено залов в радиусе {catalog.radiusKm} км: {visibleGyms.length}
          </Text>
        </ScrollView>
      )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 28,
  },
  topBrandBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  locationBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flex: 1,
    paddingRight: 8,
  },
  brandMark: {
    fontSize: 18,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  searchCapsule: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    paddingLeft: 14,
    paddingRight: 6,
    height: 50,
    gap: 10,
    marginBottom: 12,
    shadowColor: "#1C1A18",
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
  },
  filterSquareBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  chipsScroll: {
    marginBottom: 14,
  },
  chipsLine: {
    flexDirection: "row",
    gap: 8,
  },
  chipPill: {
    paddingHorizontal: 15,
    paddingVertical: 8,
    borderRadius: 999,
  },
  subPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  wrapRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  filtersCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    marginBottom: 14,
  },
  filterHeading: {
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 8,
  },
  alertBox: {
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: "800",
    letterSpacing: -0.4,
  },
  mapToggleLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  featuredCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 10,
    shadowColor: "#1C1A18",
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  heroPhotoWrap: {
    position: "relative",
    width: "100%",
    height: 170,
    borderRadius: 14,
    overflow: "hidden",
  },
  heroPhoto: {
    width: "100%",
    height: "100%",
  },
  photoOverlayRow: {
    position: "absolute",
    top: 10,
    left: 10,
    right: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  limeBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  heartCircleBtn: {
    width: 34,
    height: 34,
    borderRadius: 999,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#1C1A18",
    shadowOpacity: 0.14,
    shadowRadius: 6,
  },
  featuredDetails: {
    paddingTop: 10,
    paddingHorizontal: 4,
    paddingBottom: 4,
    gap: 5,
  },
  titleRatingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  featuredTitle: {
    flex: 1,
    fontSize: 18,
    fontWeight: "800",
  },
  ratingInline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  walkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  priceStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 2,
  },
  featuredPrice: {
    fontSize: 16,
    fontWeight: "800",
  },
  compactCard: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 20,
    borderWidth: 1,
    padding: 10,
    gap: 12,
    shadowColor: "#1C1A18",
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
  },
  compactThumb: {
    width: 88,
    height: 92,
    borderRadius: 14,
  },
  compactBody: {
    flex: 1,
    gap: 4,
  },
  compactTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: "800",
  },
  emptyBox: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 24,
    alignItems: "center",
    marginTop: 10,
  },
  resetActionBtn: {
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 999,
  },
});

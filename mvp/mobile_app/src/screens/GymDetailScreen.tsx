/** Экран Ф2 «Карточка зала»: индекс загруженности, описание, тарифы, расписание и отзывы. */

import { useCallback, useEffect, useState } from "react";
import { useIsFocused, useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { GymDetailDto, OccupancySnapshotDto, TariffDto } from "@contracts/api";
import { GymMapView } from "../components/GymMapView";
import { extractMobileApiError, mobApiClient } from "../infrastructure/apiClient";
import type { RootStackParamList } from "../navigation/types";
import { useFavorites } from "../store/Favorites";
import { useMobSelector } from "../store/store";
import { darkTheme, lightTheme } from "../theme/theme";
import { isGymOpen, formatRub, formatShortDate, getOccupancyMeta, WEEKDAYS_SHORT } from "../utils/format";
import { getGymCoverImage } from "../utils/gymMedia";

export function GymDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "GymDetail">>();
  const { gymId } = route.params;

  const themeMode = useMobSelector((s) => s.session.themeMode);
  const token = useMobSelector((s) => s.session.token);
  const theme = themeMode === "dark" ? darkTheme : lightTheme;

  const [detail, setDetail] = useState<GymDetailDto | null>(null);
  const [occupancy, setOccupancy] = useState<OccupancySnapshotDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [reviewRating, setReviewRating] = useState(5);
  const [reviewText, setReviewText] = useState("");
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const [submittingReview, setSubmittingReview] = useState(false);

  const [selectedPhoto, setSelectedPhoto] = useState<string | null>(null);
  const focused = useIsFocused();
  const { favoriteIds, toggleFavorite } = useFavorites();
  const isFavorite = favoriteIds.includes(gymId);
  const fetchDetail = useCallback(async (background = false) => {
    try {
      const data = await mobApiClient.gyms.getDetail(gymId);
      setError(null);
      setDetail(data);
      setOccupancy(data.occupancy);
    } catch (err) {
      if (!background) setError(extractMobileApiError(err));
    } finally {
      setLoading(false);
    }
  }, [gymId]);

  const refreshOccupancy = useCallback(async () => {
    try {
      const snap = await mobApiClient.gyms.getOccupancy(gymId);
      setOccupancy(snap);
    } catch {
      // Игнорируем фоновую ошибку опроса загруженности
    }
  }, [gymId]);

  useEffect(() => {
    if (!focused) return;
    void fetchDetail();
    const refresh = () => void fetchDetail(true);
    const timer = setInterval(refresh, 10000);
    if (typeof window !== "undefined") window.addEventListener?.("focus", refresh);
    return () => {
      clearInterval(timer);
      if (typeof window !== "undefined") window.removeEventListener?.("focus", refresh);
    };
  }, [focused, fetchDetail]);

  const handleBuyTariff = (tariff: TariffDto) => {
    if (!detail) return;
    if (!token) {
      navigation.navigate("Auth", {
        returnToCheckout: { gymId: detail.gym_id, gymName: detail.name, tariff },
      });
      return;
    }
    navigation.navigate("Checkout", {
      gymId: detail.gym_id,
      gymName: detail.name,
      tariff,
    });
  };

  const handleSubmitReview = async () => {
    if (!token) {
      navigation.navigate("Auth");
      return;
    }
    if (reviewText.trim().length < 3) {
      setReviewNotice("Напишите отзыв длиной от 3 символов");
      return;
    }
    setSubmittingReview(true);
    setReviewNotice(null);
    try {
      await mobApiClient.gyms.createReview(gymId, {
        rating: reviewRating,
        comment: reviewText.trim(),
      });
      setReviewText("");
      setReviewNotice("Отзыв отправлен на модерацию оператору и появится после проверки.");
    } catch (err) {
      setReviewNotice(extractMobileApiError(err));
    } finally {
      setSubmittingReview(false);
    }
  };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    );
  }

  if (error || !detail) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg, padding: 20 }]}>
        <Text style={{ color: theme.danger, fontSize: 15, textAlign: "center" }}>
          {error ?? "Зал не найден"}
        </Text>
        <Pressable onPress={() => void fetchDetail()} style={[styles.retryBtn, { backgroundColor: theme.primary }]}>
          <Text style={{ color: theme.primaryText, fontWeight: "700" }}>Повторить</Text>
        </Pressable>
      </View>
    );
  }

  const photoIndex = selectedPhoto ? Math.max(0, detail.photos.indexOf(selectedPhoto)) : 0;
  const activeSnap = occupancy ?? detail.occupancy;
  const occMeta = getOccupancyMeta(activeSnap.index);
  const activeTariffs = detail.tariffs.filter((t) => t.is_active);
  const visitorsPct = Math.max(
    6,
    Math.min(100, Math.round(((activeSnap.visitors ?? 0) / Math.max(1, activeSnap.capacity)) * 100))
  );
  const occBg = occMeta.level === "low" ? theme.lime : occMeta.level === "medium" ? theme.warningSoft : theme.dangerSoft;
  const occTxtColor = occMeta.level === "low" ? theme.limeText : theme.text;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={styles.content}>
      {/* Фото-обложка и карточка заголовка зала */}
      <View style={[styles.heroCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={styles.heroImgBox}>
          <Pressable
            style={styles.heroImg}
            disabled={detail.photos.length < 2}
            accessibilityRole={detail.photos.length > 1 ? "button" : "image"}
            accessibilityLabel={detail.photos.length > 1 ? "Следующее фото" : detail.name}
            onPress={() => setSelectedPhoto(detail.photos[(photoIndex + 1) % detail.photos.length] ?? null)}
          >
            <Image
              source={getGymCoverImage(detail.activities, detail.photos[photoIndex])}
              style={styles.heroImg}
              resizeMode="cover"
            />
          </Pressable>
          <View pointerEvents="none" style={styles.heroOverlayTop}>
            <View style={[styles.limePill, { backgroundColor: occBg }]}>
              <Text style={{ color: occTxtColor, fontSize: 11, fontWeight: "700" }}>
                {occMeta.label} · {activeSnap.index ?? "—"}/10
              </Text>
            </View>
            {detail.photos.length > 1 && <View style={styles.partnerPill}>
              <Text style={{ color: "#1C1A18", fontSize: 11, fontWeight: "700" }}>{photoIndex + 1} / {detail.photos.length}</Text>
            </View>}
          </View>
        </View>

        {detail.photos.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filmstrip}>
            {detail.photos.map((photo, index) => (
              <Pressable
                key={index}
                accessibilityRole="button"
                accessibilityLabel={`Фото ${index + 1} из ${detail.photos.length}`}
                accessibilityState={{ selected: index === photoIndex }}
                onPress={() => setSelectedPhoto(photo)}
                style={[styles.thumbnail, { borderColor: index === photoIndex ? theme.accent : "transparent" }]}
              >
                <Image source={getGymCoverImage(detail.activities, photo)} style={styles.thumbnailImage} resizeMode="cover" />
              </Pressable>
            ))}
          </ScrollView>
        )}

        <View style={styles.heroInfoBody}>
          <View style={styles.rowBetween}>
            <Text style={[styles.heroTitle, { color: theme.text }]} numberOfLines={2}>
              {detail.name}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Ionicons name="star" size={15} color={theme.accent} />
                <Text style={{ color: theme.text, fontWeight: "800", fontSize: 14 }}>
                  {detail.rating > 0 ? detail.rating.toFixed(1).replace(".", ",") : "Новый"}
                </Text>
                <Text style={{ color: theme.textSecondary, fontSize: 12 }}>({detail.reviews_count})</Text>
              </View>
              <Pressable
                accessibilityLabel={isFavorite ? "Убрать из избранного" : "Добавить в избранное"}
                onPress={() => toggleFavorite(detail.gym_id)}
                hitSlop={8}
              >
                <Ionicons
                  name={isFavorite ? "heart" : "heart-outline"}
                  size={22}
                  color={isFavorite ? theme.accent : theme.textSecondary}
                />
              </Pressable>
            </View>
          </View>

          <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 4 }}>{detail.address}</Text>

          <View style={styles.heroMetaRow}>
            <Text style={[styles.heroMetaPill, { backgroundColor: theme.cardElevated, color: theme.text }]}>
              {detail.opening_time}–{detail.closing_time}
            </Text>
            <Text style={[styles.heroMetaPill, { backgroundColor: theme.cardElevated, color: theme.text }]}>
              {detail.access_mode === "scanner" ? "QR у стойки" : "Турникет"}
            </Text>
            <Text style={[styles.heroMetaPill, { backgroundColor: isGymOpen(detail) ? theme.successSoft : theme.cardElevated, color: isGymOpen(detail) ? theme.success : theme.textSecondary }]}>
              {isGymOpen(detail) ? "Открыто" : "Закрыто"}
            </Text>
          </View>
        </View>
      </View>

      {/* Индекс загруженности сверху карточки (UC3, таблица 4.16) */}
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: theme.textSecondary, fontSize: 12 }}>Загруженность в реальном времени</Text>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, marginTop: 2 }}>
              <Text style={{ color: theme.text, fontSize: 24, fontWeight: "800" }}>
                {activeSnap.visitors ?? 0} из {activeSnap.capacity} чел.
              </Text>
              <Text style={{ color: occMeta.level === "low" ? theme.success : occMeta.color, fontWeight: "700", fontSize: 13 }}>
                ({occMeta.label})
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => void refreshOccupancy()}
            style={[styles.iconBtn, { backgroundColor: theme.cardElevated, borderColor: theme.border }]}
          >
            <Ionicons name="refresh" size={18} color={theme.accent} />
          </Pressable>
        </View>
        <View style={[styles.occTrack, { backgroundColor: theme.cardElevated }]}>
          <View
            style={[
              styles.occTrackFill,
              {
                width: `${visitorsPct}%`,
                backgroundColor: occMeta.level === "low" ? theme.success : occMeta.color,
              },
            ]}
          />
        </View>
      </View>

      {/* Тарифы (кнопка Купить -> Ф3) */}
      <Text style={[styles.sectionTitle, { color: theme.text }]}>Тарифы и абонементы</Text>
      <View style={{ gap: 10, marginBottom: 16 }}>
        {!activeTariffs.length && <Text style={{ color: theme.textSecondary }}>Сейчас нет тарифов в продаже</Text>}
        {activeTariffs.map((t) => {
          return (
            <View
              key={t.tariff_id}
              style={[
                styles.card,
                {
                  marginBottom: 0,
                  backgroundColor: theme.card,
                  borderColor: theme.border,
                },
              ]}
            >
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <Text style={[styles.tariffTitle, { color: theme.text }]}>{t.title}</Text>
                  </View>
                  {t.description && (
                    <Text style={{ color: theme.textSecondary, fontSize: 12, marginTop: 2 }}>{t.description}</Text>
                  )}
                  <Text style={{ color: theme.textSecondary, fontSize: 12, marginTop: 4 }}>
                    Срок: {t.duration_days} дн. ·{" "}
                    {t.visits_total === null ? "Безлимит посещений" : `${t.visits_total} посещ.`}
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={[styles.tariffPrice, { color: theme.text }]}>{formatRub(t.price_kop)}</Text>
                  <Pressable
                    onPress={() => handleBuyTariff(t)}
                    style={[styles.buyBtn, { backgroundColor: theme.primary }]}
                  >
                    <Text style={{ color: theme.primaryText, fontWeight: "700", fontSize: 13 }}>Купить</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          );
        })}
      </View>

      {/* О зале и удобства */}
      <Text style={[styles.sectionTitle, { color: theme.text }]}>О зале</Text>
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{detail.description}</Text>
        <View style={styles.amenitiesWrap}>
          {detail.amenities.map((a) => (
            <View key={a} style={[styles.amenityChip, { backgroundColor: theme.cardElevated, borderColor: theme.border }]}>
              <Text style={{ color: theme.text, fontSize: 12 }}>{a}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* Расположение на реальной карте и маршрут */}
      <Text style={[styles.sectionTitle, { color: theme.text }]}>Расположение на карте</Text>
      <GymMapView
        gyms={[detail]}
        userLat={detail.lat}
        userLon={detail.lon}
        radiusKm={2}
        theme={theme}
        showUserLocation={false}
        showRadiusCircle={false}
        showOpenButton={false}
        height={240}
        onSelectGym={() => {}}
      />
      <Pressable
        onPress={() => void Linking.openURL(`https://yandex.ru/maps/?rtext=~${detail.lat},${detail.lon}&rtt=mt`)}
        style={[
          styles.card,
          {
            backgroundColor: theme.card,
            borderColor: theme.primary,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            paddingVertical: 12,
          },
        ]}
      >
        <Ionicons name="navigate" size={18} color={theme.primary} />
        <Text style={{ color: theme.primary, fontWeight: "700", fontSize: 14 }}>
          Построить маршрут в Яндекс Картах
        </Text>
      </Pressable>

      {/* Расписание */}
      {detail.schedule.length > 0 && (
        <>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>Расписание занятий</Text>
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
            {detail.schedule.map((slot) => (
              <View key={slot.slot_id} style={[styles.slotRow, { borderBottomColor: theme.border }]}>
                <View style={[styles.dayBadge, { backgroundColor: theme.primarySoft }]}>
                  <Text style={{ color: theme.primary, fontWeight: "700", fontSize: 12 }}>
                    {WEEKDAYS_SHORT[slot.day_of_week] ?? "—"}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: theme.text, fontWeight: "700", fontSize: 14 }}>{slot.title}</Text>
                  <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                    {slot.start_time}–{slot.end_time}
                    {slot.coach_name ? ` · ${slot.coach_name}` : ""}
                  </Text>
                </View>
                <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{slot.capacity} мест</Text>
              </View>
            ))}
          </View>
        </>
      )}

      {/* Отзывы */}
      <Text style={[styles.sectionTitle, { color: theme.text }]}>Отзывы ({detail.reviews.length})</Text>
      <View style={{ gap: 10, marginBottom: 12 }}>
        {detail.reviews.map((rev) => (
          <View key={rev.review_id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={styles.rowBetween}>
              <Text style={{ color: theme.text, fontWeight: "700", fontSize: 14 }}>{rev.author_name}</Text>
              <Text style={{ color: theme.accent, fontWeight: "700" }}>{"★".repeat(rev.rating)}</Text>
            </View>
            <Text style={{ color: theme.text, fontSize: 13, marginTop: 4 }}>{rev.comment}</Text>
            <Text style={{ color: theme.textSecondary, fontSize: 11, marginTop: 6 }}>
              {formatShortDate(rev.created_at)}
            </Text>
          </View>
        ))}
      </View>

      {/* Оставить отзыв */}
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={{ color: theme.text, fontWeight: "700", fontSize: 15, marginBottom: 8 }}>
          Оставить отзыв
        </Text>
        <View style={{ flexDirection: "row", gap: 8, marginBottom: 10 }}>
          {[1, 2, 3, 4, 5].map((star) => (
            <Pressable key={star} onPress={() => setReviewRating(star)}>
              <Ionicons
                name={star <= reviewRating ? "star" : "star-outline"}
                size={26}
                color={theme.accent}
              />
            </Pressable>
          ))}
        </View>
        <TextInput
          style={[
            styles.reviewInput,
            { color: theme.text, borderColor: theme.border, backgroundColor: theme.cardElevated },
          ]}
          multiline
          placeholder="Поделитесь впечатлениями о зале..."
          placeholderTextColor={theme.textSecondary}
          value={reviewText}
          onChangeText={setReviewText}
        />
        {reviewNotice && (
          <Text style={{ color: theme.accent, fontSize: 12, marginTop: 6 }}>{reviewNotice}</Text>
        )}
        <Pressable
          disabled={submittingReview}
          onPress={() => void handleSubmitReview()}
          style={[styles.reviewBtn, { backgroundColor: theme.primary }]}
        >
          <Text style={{ color: theme.primaryText, fontWeight: "700" }}>
            {submittingReview ? "Отправка..." : "Отправить отзыв"}
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  retryBtn: {
    marginTop: 12,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
  },
  content: {
    padding: 18,
    paddingBottom: 32,
  },
  heroCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: "hidden",
    marginBottom: 14,
    shadowColor: "#1C1A18",
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  heroImgBox: {
    position: "relative",
    width: "100%",
    height: 198,
  },
  heroImg: {
    width: "100%",
    height: "100%",
  },
  filmstrip: {
    paddingHorizontal: 10,
    paddingTop: 10,
    gap: 6,
    minWidth: "100%",
  },
  thumbnail: {
    flex: 1,
    minWidth: 59,
    height: 52,
    borderRadius: 10,
    borderWidth: 2,
    padding: 2,
  },
  thumbnailImage: {
    width: "100%",
    height: "100%",
    borderRadius: 6,
  },
  heroOverlayTop: {
    position: "absolute",
    top: 12,
    left: 12,
    right: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  limePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  partnerPill: {
    backgroundColor: "rgba(255, 255, 255, 0.92)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  heroInfoBody: {
    padding: 14,
  },
  heroTitle: {
    flex: 1,
    fontSize: 21,
    fontWeight: "800",
    paddingRight: 8,
  },
  heroMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  heroMetaPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    fontSize: 12,
    fontWeight: "600",
    overflow: "hidden",
  },
  occTrack: {
    height: 8,
    borderRadius: 999,
    overflow: "hidden",
    marginTop: 10,
  },
  occTrackFill: {
    height: "100%",
    borderRadius: 999,
  },
  hitTag: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    marginBottom: 12,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: "800",
    marginBottom: 10,
    marginTop: 4,
  },
  tariffTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  tariffPrice: {
    fontSize: 18,
    fontWeight: "800",
    marginBottom: 6,
  },
  buyBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
  },
  amenitiesWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 12,
  },
  amenityChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  slotRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dayBadge: {
    width: 34,
    height: 34,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  reviewInput: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    minHeight: 74,
    textAlignVertical: "top",
    fontSize: 14,
  },
  reviewBtn: {
    marginTop: 10,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
  },
});

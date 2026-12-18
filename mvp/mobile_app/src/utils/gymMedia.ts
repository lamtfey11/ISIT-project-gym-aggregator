/** Локальные интерьерные изображения залов (из Figma) и форматирование пешего маршрута. */

import type { ImageSourcePropType } from "react-native";
import { getApiBaseUrl } from "../infrastructure/apiClient";
import loftImg from "../../assets/gyms/loft.jpg";
import poolImg from "../../assets/gyms/pool.jpg";
import yogaImg from "../../assets/gyms/yoga.jpg";

export function getGymCoverImage(activities: readonly string[], photo?: string): ImageSourcePropType {
  if (photo?.startsWith("/api/")) return { uri: getApiBaseUrl() + photo };
  if (photo && /^(https?:\/\/|data:image\/(jpeg|png|webp);base64,)/i.test(photo)) return { uri: photo };
  if (activities.includes("swimming")) {
    return poolImg;
  }
  if (activities.includes("yoga")) {
    return yogaImg;
  }
  return loftImg;
}

export function formatWalkDistance(distanceKm: number | null): string {
  if (distanceKm === null) {
    return "Москва";
  }
  const mins = Math.max(2, Math.round(distanceKm * 12));
  const distText =
    distanceKm < 1 ? `${Math.round(distanceKm * 1000)} м` : `${distanceKm.toFixed(1).replace(".", ",")} км`;
  return `${mins} мин · ${distText}`;
}

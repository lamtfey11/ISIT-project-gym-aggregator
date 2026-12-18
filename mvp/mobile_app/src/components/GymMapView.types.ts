/** Общие типы, маркер-данные и HTML-утилиты для кросс-платформенной карты залов (Web + Native). */

import type { GymListItemDto } from "@contracts/api";
import type { AppTheme } from "../theme/theme";
import { formatRub, getOccupancyMeta } from "../utils/format";

export interface GymMapViewProps {
  gyms: readonly GymListItemDto[];
  userLat: number;
  userLon: number;
  radiusKm: number;
  theme: AppTheme;
  onSelectGym: (gymId: string, gymName: string) => void;
  showUserLocation?: boolean;
  showRadiusCircle?: boolean;
  showOpenButton?: boolean;
  showAllCityButton?: boolean;
  onShowAllCity?: () => void;
  onPickUserLocation?: (lat: number, lon: number) => void;
  favoriteIds?: readonly string[];
  onFavorite?: (id: string) => void;
  height?: number;
}

export interface SerializedMapGym {
  gym_id: string;
  name: string;
  address: string;
  lat: number;
  lon: number;
  priceLabel: string;
  fullPriceLabel: string;
  occLabel: string;
  occIndexText: string;
  pinColor: string;
  distanceKm: number | null;
}

export function escapeMapHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function serializeGymForMap(gym: GymListItemDto): SerializedMapGym {
  const occ = getOccupancyMeta(gym.occupancy.index);
  const priceLabel =
    gym.min_price_kop !== null ? `${Math.round(gym.min_price_kop / 100)} ₽` : "Зал";
  const fullPriceLabel =
    gym.min_price_kop !== null ? `от ${formatRub(gym.min_price_kop)}` : "Тарифы по запросу";

  return {
    gym_id: gym.gym_id,
    name: gym.name,
    address: gym.address,
    lat: gym.lat,
    lon: gym.lon,
    priceLabel,
    fullPriceLabel,
    occLabel: occ.label,
    occIndexText: gym.occupancy.index !== null ? `${gym.occupancy.index}/10` : "—/10",
    pinColor: occ.color,
    distanceKm: gym.distance_km,
  };
}

export function buildGymPopupHtml(item: SerializedMapGym, includeOpenBtn: boolean): string {
  const distLine = item.distanceKm !== null ? ` · ${item.distanceKm} км` : "";
  const openBtnHtml = includeOpenBtn
    ? `<button type="button" data-open-gym="${escapeMapHtml(item.gym_id)}" class="fitagg-popup-btn">Открыть зал</button>`
    : "";

  return `
    <div style="min-width:190px;font-family:system-ui,-apple-system,sans-serif;line-height:1.35">
      <div style="font-weight:700;font-size:13px;margin-bottom:3px">${escapeMapHtml(item.name)}</div>
      <div style="font-size:11px;opacity:0.8;margin-bottom:6px">${escapeMapHtml(item.address)}${distLine}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px">
        <span style="color:${item.pinColor};font-weight:700">● ${escapeMapHtml(item.occLabel)} (${item.occIndexText})</span>
        <span style="font-weight:700">${escapeMapHtml(item.fullPriceLabel)}</span>
      </div>
      ${openBtnHtml}
    </div>
  `;
}

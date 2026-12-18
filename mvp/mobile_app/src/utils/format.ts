/** Утилиты форматирования и константы мобильного приложения. */

export function formatRub(kopecks: number): string {
  const rubles = kopecks / 100;
  const hasKopecks = kopecks % 100 !== 0;
  const formatted = new Intl.NumberFormat("ru-RU", {
    minimumFractionDigits: hasKopecks ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rubles);
  return `${formatted} ₽`;
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatPhoneInput(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  let norm = digits;
  if (norm.startsWith("8")) {
    norm = "7" + norm.slice(1);
  } else if (norm.length > 0 && !norm.startsWith("7")) {
    norm = "7" + norm;
  }
  norm = norm.slice(0, 11);
  if (!norm) return "";
  let out = "+7";
  if (norm.length > 1) out += ` (${norm.slice(1, 4)}`;
  if (norm.length >= 4) out += ")";
  if (norm.length > 4) out += ` ${norm.slice(4, 7)}`;
  if (norm.length > 7) out += `-${norm.slice(7, 9)}`;
  if (norm.length > 9) out += `-${norm.slice(9, 11)}`;
  return out;
}

export function getOccupancyMeta(index: number | null): {
  level: "low" | "medium" | "high" | "unknown";
  label: string;
  color: string;
} {
  if (index === null) {
    return { level: "unknown", label: "Нет данных", color: "#64748B" };
  }
  if (index <= 3) {
    return { level: "low", label: "Свободно", color: "#16A34A" };
  }
  if (index <= 7) {
    return { level: "medium", label: "Умеренно", color: "#D97706" };
  }
  return { level: "high", label: "Много людей", color: "#DC2626" };
}

export const WEEKDAYS_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

export interface LocationPreset {
  readonly id: string;
  readonly label: string;
  readonly lat: number;
  readonly lon: number;
}

export const LOCATION_PRESETS: readonly LocationPreset[] = [
  { id: "stankin", label: "МГТУ «СТАНКИН»", lat: 55.7897, lon: 37.5944 },
  { id: "kuzminki", label: "м. Кузьминки", lat: 55.7053, lon: 37.7657 },
  { id: "studencheskaya", label: "м. Студенческая", lat: 55.7388, lon: 37.5483 },
];

export const ACTIVITY_LABELS: Record<string, string> = {
  strength: "Тренажёрный зал",
  fitness: "Фитнес",
  yoga: "Йога",
  boxing: "Бокс",
  crossfit: "Кроссфит",
  swimming: "Бассейн",
};

// Карточки московских клубов используют местное время, независимо от часового пояса устройства.
export function isGymOpen({ opening_time, closing_time }: { opening_time: string; closing_time: string }) {
  const time = new Date(Date.now() + 3 * 3600000).toISOString().slice(11, 16);
  if (opening_time === "00:00" && closing_time === "23:59") return true;
  return opening_time < closing_time
    ? opening_time <= time && time < closing_time
    : time >= opening_time || time < closing_time;
}

/** Утилиты форматирования валюты, дат, телефонов и статусов для интерфейса. */

import dayjs from "dayjs";
import type {
  GymStatus,
  PlacementModel,
  ReviewStatus,
  TicketStatus,
  UserRole,
} from "@contracts/api";

export function formatRub(kopecks: number): string {
  const rubles = kopecks / 100;
  const hasKopecks = kopecks % 100 !== 0;
  return (
    new Intl.NumberFormat("ru-RU", {
      minimumFractionDigits: hasKopecks ? 2 : 0,
      maximumFractionDigits: 2,
    }).format(rubles) + " ₽"
  );
}

export function formatDateTime(iso: string): string {
  return dayjs(iso).format("DD.MM.YYYY HH:mm");
}

export function formatDate(iso: string): string {
  return dayjs(iso).format("DD.MM.YYYY");
}

export function formatPhoneInput(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  let normalized = digits;
  if (normalized.startsWith("8")) {
    normalized = "7" + normalized.slice(1);
  } else if (normalized.length > 0 && !normalized.startsWith("7")) {
    normalized = "7" + normalized;
  }
  normalized = normalized.slice(0, 11);
  if (normalized.length === 0) return "";
  let out = "+7";
  if (normalized.length > 1) out += ` (${normalized.slice(1, 4)}`;
  if (normalized.length >= 4) out += ")";
  if (normalized.length > 4) out += ` ${normalized.slice(4, 7)}`;
  if (normalized.length > 7) out += `-${normalized.slice(7, 9)}`;
  if (normalized.length > 9) out += `-${normalized.slice(9, 11)}`;
  return out;
}

export function getOccupancyBadge(index: number | null): {
  color: string;
  tagColor: "green" | "orange" | "red" | "default";
  label: string;
} {
  if (index === null) {
    return { color: "#64748b", tagColor: "default", label: "Нет данных" };
  }
  if (index <= 3) {
    return { color: "#10b981", tagColor: "green", label: "Свободно" };
  }
  if (index <= 7) {
    return { color: "#f59e0b", tagColor: "orange", label: "Средняя загрузка" };
  }
  return { color: "#ef4444", tagColor: "red", label: "Высокая загрузка" };
}

export const ROLE_LABELS: Record<UserRole, string> = {
  client: "Клиент",
  gym_admin: "Администратор зала",
  platform_operator: "Оператор платформы",
  analyst: "Аналитик платформы",
};

export const GYM_STATUS_META: Record<GymStatus, { label: string; color: string }> = {
  draft: { label: "Черновик", color: "default" },
  moderation: { label: "На модерации", color: "processing" },
  published: { label: "Опубликован", color: "success" },
  blocked: { label: "Заблокирован", color: "error" },
};

export const REVIEW_STATUS_META: Record<ReviewStatus, { label: string; color: string }> = {
  pending: { label: "Ожидает проверки", color: "processing" },
  approved: { label: "Опубликован", color: "success" },
  rejected: { label: "Отклонён", color: "error" },
};

export const TICKET_STATUS_META: Record<TicketStatus, { label: string; color: string }> = {
  open: { label: "Открыто", color: "blue" },
  in_progress: { label: "В работе", color: "processing" },
  resolved: { label: "Решено", color: "success" },
  refunded: { label: "Возврат оформлен", color: "purple" },
  rejected: { label: "Отклонено", color: "error" },
};

export const PLACEMENT_MODEL_LABELS: Record<PlacementModel, string> = {
  COMMISSION: "Комиссия (%)",
  COMMISSION_WITH_MINIMUM: "Комиссия + минимальный сбор",
  SUBSCRIPTION: "Фиксированная подписка",
};

export const WEEKDAYS_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

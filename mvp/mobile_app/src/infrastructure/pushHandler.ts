/** Компонент mob_push_handler: приём и обработка уведомлений о покупках, проходах и возвратах. */

import type { NotificationDto } from "@contracts/api";
import { mobApiClient } from "./apiClient";

export function detectNewPushBanner(
  incoming: readonly NotificationDto[],
  knownIds: ReadonlySet<string>,
): NotificationDto | null {
  const unseen = incoming.find((item) => !item.is_read && !knownIds.has(item.notification_id));
  return unseen ?? null;
}

export async function fetchUserNotifications(): Promise<NotificationDto[]> {
  return mobApiClient.notifications.my();
}

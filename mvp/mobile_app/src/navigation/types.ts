/** Типы маршрутов навигации React Navigation для mobile_app. */

import type { NavigatorScreenParams } from "@react-navigation/native";
import type { TariffDto } from "@contracts/api";

export type MainTabParamList = {
  SearchTab: undefined;
  FavoritesTab: undefined;
  PassTab: undefined;
  SubscriptionsTab: undefined;
  ProfileTab: undefined;
};

export type RootStackParamList = {
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
  GymDetail: { gymId: string; gymName?: string };
  Checkout: { gymId: string; gymName: string; tariff: TariffDto };
  Auth: { returnToCheckout?: { gymId: string; gymName: string; tariff: TariffDto } } | undefined;
};

import { Platform, useWindowDimensions } from "react-native";

export function useClientLayout() {
  const { width, height } = useWindowDimensions();
  return { width, height, desktop: Platform.OS === "web" && width >= 900 };
}

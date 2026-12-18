/** Палитры светлой («тёплый минимализм» из Figma) и тёмной графитовой тем мобильного приложения. */

export interface AppTheme {
  readonly mode: "light" | "dark";
  readonly bg: string;
  readonly card: string;
  readonly cardElevated: string;
  readonly text: string;
  readonly textSecondary: string;
  readonly border: string;
  readonly primary: string;
  readonly primarySoft: string;
  readonly primaryText: string;
  readonly accent: string;
  readonly accentSoft: string;
  readonly lime: string;
  readonly limeText: string;
  readonly success: string;
  readonly successSoft: string;
  readonly warning: string;
  readonly warningSoft: string;
  readonly danger: string;
  readonly dangerSoft: string;
}

export const lightTheme: AppTheme = {
  mode: "light",
  bg: "#F7F5F2",
  card: "#FFFFFF",
  cardElevated: "#ECE9E4",
  text: "#1C1A18",
  textSecondary: "#7A756E",
  border: "#E6E2DC",
  primary: "#1C1A18",
  primarySoft: "#ECE9E4",
  primaryText: "#FFFFFF",
  accent: "#D95B38",
  accentSoft: "#FCECE6",
  lime: "#DDF49C",
  limeText: "#1C1A18",
  success: "#2E7D5B",
  successSoft: "#E3F5EC",
  warning: "#D97706",
  warningSoft: "#FEF3C7",
  danger: "#C93B2B",
  dangerSoft: "#FDECEB",
};

export const darkTheme: AppTheme = {
  mode: "dark",
  bg: "#121110",
  card: "#1C1A18",
  cardElevated: "#282522",
  text: "#F7F5F2",
  textSecondary: "#A59E96",
  border: "#2E2A26",
  primary: "#F7F5F2",
  primarySoft: "#282522",
  primaryText: "#1C1A18",
  accent: "#EA7452",
  accentSoft: "#3A2118",
  lime: "#C6E476",
  limeText: "#1C1A18",
  success: "#4ADE80",
  successSoft: "#143326",
  warning: "#FBBF24",
  warningSoft: "#3B2910",
  danger: "#F87171",
  dangerSoft: "#3D1A18",
};

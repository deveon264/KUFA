export type ColorPalette = {
  background: string;
  surface: string;
  surfaceLight: string;
  card: string;
  border: string;
  borderLight: string;
  pillBorder: string;
  primary: string;
  primaryDark: string;
  primaryMuted: string;
  accent: string;
  accentMuted: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  error: string;
  errorMuted: string;
  warning: string;
  white: string;
  black: string;
  overlay: string;
  gradient: readonly [string, string];
  gradientAccent: readonly [string, string];
  tabBar: string;
  statusBar: string;
  inputBg: string;
  inputBorder: string;
};

export const lightColors: ColorPalette = {
  background: "#FFFFFF",
  surface: "#F9F9F9",
  surfaceLight: "#F5F5F5",
  card: "#F7F7F7",
  border: "#E8E8E8",
  borderLight: "#D3D3D3",
  pillBorder: "#D3D3D3",
  primary: "#E8A76F",
  primaryDark: "#D69655",
  primaryMuted: "#F4BC9C",
  accent: "#4A9FA0",
  accentMuted: "#EDF7F7",
  text: "#2D2D2D",
  textSecondary: "#5A5A5A",
  textMuted: "#909090",
  error: "#EF4444",
  errorMuted: "#FFE8E8",
  warning: "#F59E0B",
  white: "#FFFFFF",
  black: "#000000",
  overlay: "rgba(0,0,0,0.6)",
  gradient: ["#4A9FA0", "#E8A76F"] as const,
  gradientAccent: ["#4A9FA0", "#E8A76F"] as const,
  tabBar: "#FFFFFF",
  statusBar: "#4A9FA0",
  inputBg: "#F8F8F8",
  inputBorder: "#EBEBEB",
};

export const darkColors: ColorPalette = {
  background: "#1A1F1E",
  surface: "#242928",
  surfaceLight: "#242928",
  card: "#242928",
  border: "#3a4340",
  borderLight: "#404560",
  pillBorder: "#3A4340",
  primary: "#F49B4D",
  primaryDark: "#D6843A",
  primaryMuted: "#7A5530",
  accent: "#6DB5C7",
  accentMuted: "#2C3A3B",
  text: "#F0F0F0",
  textSecondary: "#9B9B9B",
  textMuted: "#A1A1A1",
  error: "#EF4444",
  errorMuted: "#3D1F1F",
  warning: "#F59E0B",
  white: "#FFFFFF",
  black: "#000000",
  overlay: "rgba(0,0,0,0.75)",
  gradient: ["#6DB5C7", "#F49B4D"] as const,
  gradientAccent: ["#6DB5C7", "#F49B4D"] as const,
  tabBar: "#242827",
  statusBar: "#6DB5C7",
  inputBg: "#242928",
  inputBorder: "#3a4340",
};

const Colors = {
  dark: lightColors,
};

export default Colors;

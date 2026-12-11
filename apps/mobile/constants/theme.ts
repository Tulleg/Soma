export type ThemeMode = "light" | "dark";

export interface ThemePalette {
  bgCanvas: string;
  bgSurface: string;
  borderSubtle: string;
  textPrimary: string;
  textSecondary: string;
  brandPrimary: string;
  brandSoft: string;
  accentWarm: string;
  statusWarning: string;
}

/**
 * Exakte Farb-Tokens gemäß DESIGN_SYSTEM.md (Abschnitt 1: Calm Health / Warm Editorial).
 * Kein reines #000000 oder #FFFFFF als Flächenfarbe.
 */
export const THEME_TOKENS: Record<ThemeMode, ThemePalette> = {
  light: {
    bgCanvas: "#F8F7F4",
    bgSurface: "#EFECE6",
    borderSubtle: "#E2DDD5",
    textPrimary: "#1C2421",
    textSecondary: "#5C6964",
    brandPrimary: "#2F5D50",
    brandSoft: "#E3ECE9",
    accentWarm: "#C87A53",
    statusWarning: "#B85C4F",
  },
  dark: {
    bgCanvas: "#121715",
    bgSurface: "#1B2320",
    borderSubtle: "#293530",
    textPrimary: "#F2F1ED",
    textSecondary: "#9CA8A3",
    brandPrimary: "#6CA896",
    brandSoft: "#1F352E",
    accentWarm: "#D98F6A",
    statusWarning: "#D47A6E",
  },
};

export function getThemePalette(colorScheme: string | null | undefined): ThemePalette {
  return colorScheme === "dark" ? THEME_TOKENS.dark : THEME_TOKENS.light;
}

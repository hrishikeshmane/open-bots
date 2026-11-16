/**
 * bot-web's design tokens (packages/bot-ui/src/styles/theme.css, light `:root` and `.dark`) as React
 * Native values. Same names, same values: keep them in step when theme.css changes. A Bot's color
 * (its spec's avatar color) is the only accent.
 */
import { StyleSheet, useColorScheme, type ViewStyle } from "react-native";

export interface Theme {
  readonly dark: boolean;
  readonly canvas: string;
  readonly surface: string;
  readonly rowHover: string;
  readonly border: string;
  readonly borderSoft: string;
  readonly text: string;
  readonly strong: string;
  readonly muted: string;
  readonly faint: string;
  readonly control: string;
  readonly primary: string;
  readonly primaryFg: string;
  readonly success: string;
  readonly warning: string;
  readonly error: string;
  readonly userBubble: string;
  /** A Bot's reply bubble (`--bot-bubble`). */
  readonly botBubble: string;
  readonly scrim: string;
  readonly bot: string;
}

export const LIGHT: Theme = {
  dark: false,
  canvas: "#fcfcfc",
  surface: "#ffffff",
  rowHover: "#f4f4f5",
  border: "#e4e4e7",
  borderSoft: "#efeff1",
  text: "#18181b",
  strong: "#18181b",
  muted: "#62626b",
  faint: "#6e6e78",
  control: "#f4f4f5",
  primary: "#18181b",
  primaryFg: "#ffffff",
  success: "#16a34a",
  warning: "#e08a00",
  error: "#dc2626",
  userBubble: "#ebebed",
  botBubble: "#f2f2f4",
  scrim: "rgba(0,0,0,0.28)",
  bot: "#7c6cf2",
};

export const DARK: Theme = {
  dark: true,
  canvas: "#000000",
  surface: "#111111",
  rowHover: "#131313",
  border: "rgba(255,255,255,0.08)",
  borderSoft: "rgba(255,255,255,0.06)",
  text: "#f5f5f5",
  strong: "#fafafa",
  muted: "#a3a3a3",
  faint: "#868686",
  control: "#161616",
  primary: "#f5f5f5",
  primaryFg: "#0a0a0a",
  success: "#4ade80",
  warning: "#ffb900",
  error: "#f87171",
  userBubble: "#111111",
  botBubble: "#111111",
  scrim: "rgba(0,0,0,0.55)",
  bot: "#7c6cf2",
};

/**
 * A readable column on a wide window (the open iPhone Duo, an iPad): content keeps this width,
 * centered, while backgrounds and scroll areas span the screen. Phones are narrower, so it changes nothing there.
 */
export const COLUMN = { width: "100%", maxWidth: 720, alignSelf: "center" } as const;

/**
 * bot-ui's `--shadow-float`, the lift under a floating control (the chat's header pill, the composer,
 * a card's secondary button): a soft drop in light, a 6% white ring in dark (a shadow shows nothing on black).
 */
export function floatShadow(theme: Theme): ViewStyle {
  return theme.dark ? { borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.06)" } : { shadowColor: "#000000", shadowOpacity: 0.1, shadowRadius: 7, shadowOffset: { width: 0, height: 2 } };
}

/** bot-ui's radius scale (`--radius` 0.5rem). */
export const RADIUS = { sm: 4, md: 6, lg: 8, xl: 12, "2xl": 16, "3xl": 20, pill: 999 } as const;

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? DARK : LIGHT;
}

/**
 * The native navigation bar as T3 Code's mobile app configures it (apps/mobile/src/native/
 * glass-header-options.ts; SYNC.md: adapted): transparent, content scrolling under it, UIKit's own
 * scroll-edge blur on iOS 26 and later and a blur material before that. Native bars are what put
 * Back and the bar's buttons into the iPhone Duo's side bar, and what give a list a large title that
 * collapses as it scrolls; an in-tree header can do neither.
 */
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { Platform } from "react-native";

import type { Theme } from "../theme";

const IOS_MAJOR = Platform.OS === "ios" ? Number.parseInt(String(Platform.Version), 10) : 0;
/** iOS 26 draws the bar's glass and scroll-edge effects itself; earlier versions get a blur material. */
export const LIQUID_GLASS = IOS_MAJOR >= 26;

export function glassHeader(theme: Theme): NativeStackNavigationOptions {
  return {
    headerShown: true,
    headerTransparent: true,
    headerShadowVisible: false,
    headerBackButtonDisplayMode: "minimal",
    headerBackTitle: "",
    headerTintColor: theme.strong,
    headerStyle: { backgroundColor: "transparent" },
    headerTitleStyle: { fontSize: 17, fontWeight: "600", color: theme.strong },
    headerLargeTitleStyle: { color: theme.strong, fontWeight: "700" },
    headerLargeStyle: { backgroundColor: "transparent" },
    ...(LIQUID_GLASS ? { scrollEdgeEffects: { top: "automatic", bottom: "hidden", left: "hidden", right: "hidden" } } : { headerBlurEffect: theme.dark ? "systemChromeMaterialDark" : "systemChromeMaterialLight" }),
  };
}

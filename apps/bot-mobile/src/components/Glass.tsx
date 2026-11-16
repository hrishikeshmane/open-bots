/**
 * A translucent fill content scrolls under (T3 Code's apps/mobile/src/components/ui/GlassBackdrop.tsx;
 * SYNC.md: adapted): UIKit's chrome material through expo-blur on iOS, the canvas color elsewhere.
 * It fills its parent, which clips it to its own shape: the chat's title capsule, the composer's pill.
 */
import { BlurView } from "expo-blur";
import { Platform, StyleSheet, View } from "react-native";

import type { Theme } from "../theme";

export function GlassFill(props: { readonly theme: Theme }) {
  if (Platform.OS !== "ios") return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: props.theme.surface }]} />;
  return <BlurView pointerEvents="none" intensity={100} tint={props.theme.dark ? "systemChromeMaterialDark" : "systemChromeMaterialLight"} style={StyleSheet.absoluteFill} />;
}

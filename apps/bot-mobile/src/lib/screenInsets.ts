/**
 * A screen's top and bottom insets. The iPhone Duo keeps its camera and status bar in a bar on the
 * side: a side safe area and a top inset of 0. Screens take the side from a native SafeAreaView
 * (`edges={["left", "right"]}`), which measures the view itself, so a sheet gets its own insets,
 * not the window's. The top keeps a floor so headers clear the display's rounded corner where
 * nothing sits above them.
 */
import { useSafeAreaInsets, type EdgeInsets } from "react-native-safe-area-context";

const MIN_TOP = 12;

export function useScreenInsets(): EdgeInsets {
  const insets = useSafeAreaInsets();
  return insets.top >= MIN_TOP ? insets : { ...insets, top: MIN_TOP };
}

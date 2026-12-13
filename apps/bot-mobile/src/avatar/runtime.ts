/**
 * The avatars' clock, motion setting and view state on React Native: the one AvatarClock for the
 * app (frames from requestAnimationFrame, one setTimeout), stopped while the app is not in front
 * (AppState), the phone's Reduce Motion (AccessibilityInfo), and the hooks Avatar.tsx reads.
 */
import { NavigationContext } from "@react-navigation/native";
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState } from "react-native";

import { AvatarClock } from "./clock";
import { reducedMotionStore } from "./preference";
import type { Viewport } from "./viewport";

/** Avatar time in ms. */
export const avatarNow = (): number => performance.now();

export const avatarClock = new AvatarClock({
  now: avatarNow,
  frame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (handle) => cancelAnimationFrame(handle as number),
  later: (callback, ms) => setTimeout(callback, ms),
  cancelLater: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
});

// In front: "active". At launch the state can still be unknown, which is the app starting in front.
avatarClock.setRunning(AppState.currentState !== "background" && AppState.currentState !== "inactive");
AppState.addEventListener("change", (state) => avatarClock.setRunning(state === "active"));

const reducedMotion = reducedMotionStore({
  read: () => AccessibilityInfo.isReduceMotionEnabled(),
  listen: (onChange) => {
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", onChange);
    return () => subscription.remove();
  },
});

/** Reduce Motion (or Remove animations) is on, or not known yet: every avatar holds its state's still pose. */
export const useReducedMotion = (): boolean => useSyncExternalStore(reducedMotion.subscribe, reducedMotion.get, reducedMotion.get);

/** The list an avatar sits in, when it reports what is in view (viewport.ts). */
export const AvatarViewport = createContext<Viewport | null>(null);

const everywhere: Viewport = { inView: () => true, subscribe: () => () => undefined };

/** Whether the avatar with `seed` is on screen: its screen is the one in front, and its list (if any) has it in view. */
export function useAvatarInView(seed: string): boolean {
  const viewport = useContext(AvatarViewport) ?? everywhere;
  const listed = useSyncExternalStore(viewport.subscribe, () => viewport.inView(seed), () => true);
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  useEffect(() => {
    if (navigation === undefined) return;
    setFocused(navigation.isFocused());
    const off = [navigation.addListener("focus", () => setFocused(true)), navigation.addListener("blur", () => setFocused(false))];
    return () => {
      for (const stop of off) stop();
    };
  }, [navigation]);
  return listed && focused;
}

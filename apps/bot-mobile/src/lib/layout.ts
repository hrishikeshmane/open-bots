/**
 * One column or two. A wide window (the open iPhone Duo's 951 pt, an iPad) shows the Bots list beside
 * the chat, as Messages does; a phone shows one at a time. The breakpoint sits between the closed Duo
 * (466 pt) and the open one, and the list column is Messages' width.
 */
import { useWindowDimensions } from "react-native";

export const WIDE_MIN_WIDTH = 700;
export const LIST_COLUMN_WIDTH = 360;

export function useIsWide(): boolean {
  return useWindowDimensions().width >= WIDE_MIN_WIDTH;
}

/**
 * The phone's software keyboard on iOS. Safari keeps the layout viewport and shrinks only the
 * visual one, so the 100dvh shell would sit behind the keyboard and Safari would pan the whole app
 * up to show the field, the chat's header with it. While a keyboard takes room, the shell is the
 * visual viewport's height (`--app-height` on <html>, read by AppShell on phones) and the page stays
 * at the top: the composer rests on the keyboard (`data-keyboard` drops the home indicator's gap,
 * theme.css --safe-bottom) and the header stays put. Android
 * (`interactive-widget=resizes-content`, index.html) resizes the layout viewport instead, so the
 * reading there never shows a gap and 100dvh already fits. T3 tracks only whether the keyboard is
 * open (bot-ui useSoftwareKeyboardOpen); the shell needs its height.
 */
import { useEffect } from "react";

import { layoutModeForWidth } from "../../app/shell/layout";

/** T3's threshold (lib/softwareKeyboard.ts): a smaller gap is browser chrome, not a keyboard. */
const KEYBOARD_MIN_PX = 150;

export interface ViewportReading {
  /** window.innerHeight: the layout viewport, which iOS keeps when the keyboard opens. */
  readonly layoutHeight: number;
  readonly visualHeight: number;
  /** Pinch zoom: the visual viewport is smaller because it is magnified, not covered. */
  readonly scale: number;
}

/** The shell's height while a software keyboard covers part of the layout viewport, else null. */
export function keyboardAppHeight(reading: ViewportReading): number | null {
  if (Math.abs(reading.scale - 1) > 0.01) return null;
  return reading.layoutHeight - reading.visualHeight > KEYBOARD_MIN_PX ? Math.round(reading.visualHeight) : null;
}

export function PhoneViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    let shown: number | null = null;
    const update = () => {
      const phone = layoutModeForWidth(window.innerWidth) === "phone";
      const next = phone ? keyboardAppHeight({ layoutHeight: window.innerHeight, visualHeight: viewport.height, scale: viewport.scale }) : null;
      if (next !== shown) {
        shown = next;
        if (next === null) root.style.removeProperty("--app-height");
        else root.style.setProperty("--app-height", `${next}px`);
        // The home indicator is under the keyboard: theme.css's --safe-bottom drops to 0.
        root.toggleAttribute("data-keyboard", next !== null);
      }
      // Safari panned the page to bring the field into view; the shell already fits above the keyboard.
      // A field in a sheet (a portal, outside the shell) keeps Safari's pan: the sheet doesn't shrink.
      const inShell = document.activeElement?.closest("[data-testid=app-shell]") != null;
      if (next !== null && inShell && (window.scrollY !== 0 || viewport.offsetTop !== 0)) window.scrollTo(0, 0);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      root.style.removeProperty("--app-height");
      root.removeAttribute("data-keyboard");
    };
  }, []);
  return null;
}

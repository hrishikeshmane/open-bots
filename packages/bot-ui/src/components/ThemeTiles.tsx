/**
 * Settings › General › Theme (settings-plus.md §1.2): five tiles in one row, Light, Warm, System,
 * Dark, Black (the light family, the computer's choice between them, the dark family). Each tile is
 * a drawing of the app in that palette's own tokens (./ThemeWireframe); System is Light with Dark
 * clipped in on a diagonal. The chosen tile carries a 2px ring outside a 2px gap and its name turns
 * strong: no radio circles. The row is a radiogroup: arrows, Home and End move and choose, and the
 * pick applies to the whole app at once through useTheme's one-frame cut (no cross-fade).
 */
import { useRef, type KeyboardEvent } from "react";

import { useTheme, THEME_PREFERENCES, type ThemePreference } from "../hooks/useTheme";
import { cn } from "../lib/utils";
import { ThemeWireframe, type WireframePalette } from "./ThemeWireframe";

export const THEME_NAMES: Readonly<Record<ThemePreference, string>> = { light: "Light", warm: "Warm", system: "System", dark: "Dark", black: "Black" };

const PANES: Readonly<Record<ThemePreference, ReadonlyArray<{ palette: WireframePalette; clip?: "left" | "right" }>>> = {
  light: [{ palette: "light" }],
  warm: [{ palette: "warm" }],
  system: [{ palette: "light" }, { palette: "dark", clip: "right" }],
  dark: [{ palette: "dark" }],
  black: [{ palette: "black" }],
};

export function ThemeTiles(props: { readonly className?: string; readonly testId?: string }) {
  const theme = useTheme();
  const tiles = useRef(new Map<ThemePreference, HTMLButtonElement>());
  const move = (event: KeyboardEvent<HTMLButtonElement>, from: number) => {
    const count = THEME_PREFERENCES.length;
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    const to = event.key === "Home" ? 0 : event.key === "End" ? count - 1 : step === 0 ? null : (from + step + count) % count;
    if (to === null) return;
    event.preventDefault();
    const next = THEME_PREFERENCES[to]!;
    theme.setPreference(next);
    tiles.current.get(next)?.focus();
  };
  return (
    <div aria-label="Theme" className={cn("grid grid-cols-5 gap-1.5 md:gap-2.5", props.className)} data-testid={props.testId ?? "theme-select"} role="radiogroup">
      {THEME_PREFERENCES.map((preference, position) => {
        const checked = preference === theme.preference;
        return (
          <button
            aria-checked={checked}
            className="group/tile flex min-w-0 flex-col items-center gap-2 rounded-[14px] p-1 outline-none"
            data-testid="theme-tile"
            data-value={preference}
            key={preference}
            onClick={() => {
              if (!checked) theme.setPreference(preference);
            }}
            onKeyDown={(event) => move(event, position)}
            ref={(element) => {
              if (element) tiles.current.set(preference, element);
              else tiles.current.delete(preference);
            }}
            role="radio"
            tabIndex={checked ? 0 : -1}
            type="button"
          >
            <ThemeWireframe
              className={cn(
                "aspect-[3/2] rounded-[12px] shadow-[0_0_0_1px_var(--border)] transition-shadow duration-(--duration-color) ease-(--ease-out) [forced-color-adjust:none]",
                "group-focus-visible/tile:outline-2 group-focus-visible/tile:outline-offset-[6px] group-focus-visible/tile:outline-ring",
                checked && "shadow-[0_0_0_2px_var(--group),0_0_0_4px_var(--strong)] forced-colors:outline-3 forced-colors:outline-offset-2 forced-colors:outline-[Highlight]",
              )}
              panes={PANES[preference]}
            />
            <span className={cn("max-w-full truncate text-[12px] md:text-[13px]", checked ? "font-medium text-strong" : "text-muted-foreground")}>{THEME_NAMES[preference]}</span>
          </button>
        );
      })}
    </div>
  );
}

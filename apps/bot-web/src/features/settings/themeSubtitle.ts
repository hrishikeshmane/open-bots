/**
 * Settings › General's line under its title: the theme showing, in the same voice as the other
 * pages' lines (a sentence about now). A fixed theme says it holds whatever the computer is set to;
 * System says it follows the computer, and what that is now.
 */
import { THEME_NAMES } from "@open-bots/bot-ui/components/ThemeTiles";
import { useTheme, type ResolvedTheme, type ThemePreference } from "@open-bots/bot-ui/hooks/useTheme";

export function themeSubtitle(preference: ThemePreference, system: ResolvedTheme): string {
  return preference === "system" ? `Light or Dark, as this computer is set. Now ${THEME_NAMES[system]}.` : `${THEME_NAMES[preference]} theme, whatever this computer is set to.`;
}

export function useThemeSubtitle(): string {
  const theme = useTheme();
  // useTheme's resolved look, not a fresh read: on System it is what the computer shows, and it
  // changes when the computer switches (a fresh read here was memoized on the unchanged preference).
  return themeSubtitle(theme.preference, theme.resolved);
}

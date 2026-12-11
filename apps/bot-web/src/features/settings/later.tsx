/**
 * Stand-ins for the pieces four later units build (settings-plus §5), under the exact names they
 * export, each drawing TODAY's control so Settings is complete now. When a unit lands, it changes
 * the one import in SettingsPage.tsx to its own module and deletes its stand-in here:
 *   ThemeTiles       SP1  @open-bots/bot-ui/components/ThemeTiles  (stand-in: Light / Dark / System)
 *   DayLine          SP2  @open-bots/bot-ui/components/DayLine     (stand-in: nothing; today's two
 *                                                                   quiet-hours fields sit under it)
 *   VoiceTiles       SP3  @open-bots/bot-ui/components/VoiceTiles  (not mounted: its row waits, sections.ts)
 *   UsageSummary     SP4  ../account/PlanCard                      (stand-in: today's plan card)
 *   PlanRings        SP4  ../account/PlanCard                      (not mounted: its row waits)
 *   DesktopSettings  SP4  ./DesktopSettings                        (not mounted: its rows wait)
 * PushBanner (SP2) is already its own file, ./PushBanner.tsx, handed over by name.
 */
import { useTheme, type ThemePreference } from "@open-bots/bot-ui/hooks/useTheme";

import { PlanUsageSection } from "./ProvidersSettings";
import { Segmented } from "./rows";

const THEMES: ReadonlyArray<readonly [ThemePreference, string]> = [
  ["light", "Light"],
  ["dark", "Dark"],
  ["system", "System"],
];

/** Today's three themes as one segmented control (bot-ui `openbots:theme`). */
export function ThemeTiles() {
  const theme = useTheme();
  return <Segmented label="Theme" onChange={(next) => theme.setPreference(next)} options={THEMES} testId="theme-select" value={theme.preference} />;
}

/** The quiet-hours day line: today's two time fields under it are the whole control for now. */
export function DayLine() {
  return null;
}

/** The weekly "does it fit" card and bar: today's plan card. */
export function UsageSummary() {
  return <PlanUsageSection />;
}

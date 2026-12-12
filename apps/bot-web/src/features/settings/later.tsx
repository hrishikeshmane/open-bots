/**
 * Stand-ins for the pieces four later units build (settings-plus §5), under the exact names they
 * export, each drawing TODAY's control so Settings is complete now. When a unit lands, it changes
 * the one import in SettingsPage.tsx to its own module and deletes its stand-in here:
 *   ThemeTiles       SP1  landed: @open-bots/bot-ui/components/ThemeTiles, mounted by SettingsPage's ThemeRow
 *   DayLine          SP2  landed: @open-bots/bot-ui/components/DayLine, mounted by ./QuietDayLine
 *   VoiceTiles       SP3  landed: Settings › Voice mounts it (./VoiceSettings)
 *   UsageSummary     SP4  ../account/PlanCard                      (stand-in: today's plan card)
 *   PlanRings        SP4  ../account/PlanCard                      (not mounted: its row waits)
 *   DesktopSettings  SP4  ./DesktopSettings                        (not mounted: its rows wait)
 * PushBanner (SP2) is its own file, ./PushBanner.tsx (landed).
 */
import { PlanUsageSection } from "./ProvidersSettings";

/** The weekly "does it fit" card and bar: today's plan card. */
export function UsageSummary() {
  return <PlanUsageSection />;
}

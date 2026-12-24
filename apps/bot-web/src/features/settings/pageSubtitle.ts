/**
 * Each Settings page's one line under its title (settings-plus #13): its state where there is one
 * to read (the quiet hours, the plan, the voice), else what the page is for (./sections). General
 * says what the page holds, not one of its eight things (it used to say only the theme);
 * Updates says what the page is for: its first row's title is the version, said once there.
 */
import { scheduleClock } from "@open-bots/bot-kit/chat";

import { SECTION_SUBTITLES, type SettingsSectionId } from "./sections";

export function pageSubtitle(
  section: SettingsSectionId,
  read: {
    readonly quiet?: { readonly enabled: boolean; readonly start: string; readonly end: string } | undefined;
    /** The plan's line, or null while it isn't read. */
    readonly usage?: string | null;
    readonly voice?: string | null;
  },
): string {
  switch (section) {
    case "notifications":
      return read.quiet === undefined ? SECTION_SUBTITLES.notifications : read.quiet.enabled ? `Quiet from ${scheduleClock(read.quiet.start) ?? read.quiet.start} to ${scheduleClock(read.quiet.end) ?? read.quiet.end}.` : "Quiet hours are off. Pushes arrive any time.";
    case "usage":
      return read.usage ?? SECTION_SUBTITLES.usage;
    case "voice":
      return read.voice ?? SECTION_SUBTITLES.voice;
    default:
      return SECTION_SUBTITLES[section];
  }
}

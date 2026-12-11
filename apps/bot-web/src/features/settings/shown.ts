/**
 * The Settings pages this device shows (README §7: "a page shows only where it applies, so no page
 * is ever empty"). Today only Voice depends on the device: it shows where this browser can speak a
 * reply or record your voice.
 */
import { readAloudSupported } from "../voice/readAloud";
import { SETTINGS_SECTIONS, type SettingsSectionId } from "./sections";

export function canSpeakOrRecord(scope: { readonly speechSynthesis?: unknown; readonly SpeechSynthesisUtterance?: unknown; readonly navigator?: { readonly mediaDevices?: unknown } } = globalThis): boolean {
  return readAloudSupported(scope) || typeof (scope.navigator?.mediaDevices as { getUserMedia?: unknown } | undefined)?.getUserMedia === "function";
}

export function shownSections(voice: boolean): ReadonlyArray<SettingsSectionId> {
  return SETTINGS_SECTIONS.map((section) => section.id).filter((id) => id !== "voice" || voice);
}

const SHOWN = shownSections(canSpeakOrRecord());

/** Read once: what a browser can do doesn't change while the page is open. */
export function useShownSections(): ReadonlyArray<SettingsSectionId> {
  return SHOWN;
}

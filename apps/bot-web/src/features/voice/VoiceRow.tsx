/**
 * A Bot's voice (its panel › Advanced › Read replies aloud): Settings › Voice's tiles you can hear,
 * with "Same as Settings" first (the Bot keeps no voice of its own: BotState `voice` null), then
 * three of this browser's voices, then every voice in a fold. The choice is a draft the edit form
 * saves with Save; a tile's play auditions it at this device's speed through Settings' own player
 * (`toggleAudition`), so one voice plays at a time, and leaving the sub-page or closing the panel
 * stops it. One quiet note when it matters: the chosen voice isn't on this device, the device has
 * very few, or the chosen voice is an online one. No voices: Settings' one sentence.
 */
import { resolveBotVoice, voiceListNote, type BotVoice, type DeviceVoice } from "@open-bots/bot-kit/voice";
import { SettingsRow } from "@open-bots/bot-ui/components/settingsLayout";
import { VoiceTiles, type VoiceTileOption } from "@open-bots/bot-ui/components/VoiceTiles";
import { useEffect } from "react";

import { EveryVoice } from "./EveryVoice";
import { AUDITION_PREFIX, stopAudition, toggleAudition, useDeviceVoices, useReadingKey } from "./readAloud";
import { NO_VOICES, onlineVoiceSentence, readingLanguage, tileOption, tileVoices, voiceKey } from "./voiceChoices";
import { speechRate, useVoicePrefs } from "./voicePrefs";

/** The "Same as Settings" tile's id (never a voice's `lang|name`, which always has a "|"). */
export const SAME_AS_SETTINGS = "same";

const onDevice = (voices: ReadonlyArray<DeviceVoice>, voice: BotVoice | null) => (voice === null ? null : (voices.find((candidate) => candidate.name === voice.name && candidate.lang === voice.lang) ?? null));

/** The note under the row, or null: the chosen voice missing here wins over a short list. */
export function voiceNote(voices: ReadonlyArray<DeviceVoice>, chosen: BotVoice | null): { readonly reason: "missing" | "short"; readonly text: string } | null {
  if (chosen !== null && resolveBotVoice(voices, chosen).missing) return { reason: "missing", text: `${chosen.name} isn't on this device. Reading with the voice in Settings.` };
  const short = voiceListNote(voices.length);
  return short === null ? null : { reason: "short", text: short };
}

/**
 * The tiles: "Same as Settings" (its line says what Settings reads with), then three voices by
 * Settings' own rule (`tileVoices`, the Bot's voice always among them when it is on this device).
 * `value` is the chosen tile, or null when the Bot's voice isn't on this browser.
 */
export function botVoiceTiles(voices: ReadonlyArray<DeviceVoice>, chosen: BotVoice | null, settings: { readonly voice: BotVoice | null; readonly language: string }): { readonly options: ReadonlyArray<VoiceTileOption>; readonly value: string | null } {
  const reads = onDevice(voices, settings.voice);
  const same: VoiceTileOption = { id: SAME_AS_SETTINGS, name: "Same as Settings", detail: reads?.name ?? "Default voice", kind: "same" };
  const { tiles } = tileVoices(voices, readingLanguage(settings.language), chosen, 3);
  const picked = onDevice(voices, chosen);
  return { options: [same, ...tiles.map(tileOption)], value: chosen === null ? SAME_AS_SETTINGS : picked === null ? null : voiceKey(picked) };
}

export function VoiceRow(props: { readonly botName: string; readonly value: BotVoice | null; readonly onChange: (voice: BotVoice | null) => void }) {
  const { voices, settled } = useDeviceVoices();
  const prefs = useVoicePrefs();
  const reading = useReadingKey();
  const playing = reading?.startsWith(AUDITION_PREFIX) ? reading.slice(AUDITION_PREFIX.length) : null;
  // Leaving the sub-page (Back, another tab, the panel closing) stops an audition; a reply being read goes on.
  useEffect(() => () => stopAudition(), []);
  const none = settled && voices.length === 0;
  const { options, value } = botVoiceTiles(voices, props.value, prefs);
  const chosen = onDevice(voices, props.value);
  const choose = (id: string) => {
    if (id === SAME_AS_SETTINGS) return props.onChange(null);
    const voice = voices.find((candidate) => voiceKey(candidate) === id);
    if (voice) props.onChange({ name: voice.name, lang: voice.lang });
  };
  const play = (id: string) => {
    // "Same as Settings" plays what Settings reads with: its voice here, else the browser's default.
    const voice = id === SAME_AS_SETTINGS ? (onDevice(voices, prefs.voice) ?? voices.find((candidate) => candidate.default) ?? voices[0]) : voices.find((candidate) => voiceKey(candidate) === id);
    if (voice) toggleAudition(id, { name: voice.name, lang: voice.lang }, speechRate(prefs.speed));
  };
  const note = settled && !none ? voiceNote(voices, props.value) : null;
  const description = note ? (
    <span data-reason={note.reason} data-testid="bot-voice-note">
      {note.text}
    </span>
  ) : chosen !== null && !chosen.localService ? (
    <span data-testid="bot-voice-online">{onlineVoiceSentence(chosen.name)}</span>
  ) : (
    `How ${props.botName} sounds when you tap Read aloud, on this device.`
  );
  return (
    <>
      <SettingsRow className="rounded-none" data-testid="bot-voice" description={none ? undefined : description} title="Voice">
        {none ? (
          <p className="pt-1 pb-3 text-xs leading-normal text-muted-foreground" data-testid="bot-voice-none">
            {NO_VOICES}
          </p>
        ) : !settled ? (
          // The list loads a moment after the page (Chrome's voiceschanged): hold two rows of tiles' height.
          <div aria-hidden className="h-[244px]" />
        ) : (
          <VoiceTiles className="-mx-2 sm:grid-cols-2" label={`${props.botName}'s voice`} onChoose={choose} onPlay={play} options={options} playing={playing} testId="bot-voice-tiles" value={value} />
        )}
      </SettingsRow>
      {settled && !none ? <EveryVoice onChoose={choose} onPlay={play} playing={playing} value={value} voices={voices} /> : null}
    </>
  );
}

/**
 * Edit Bot's Voice row (T3's SettingsRow): which of this device's voices reads the Bot's replies
 * aloud, a Preview, and one quiet note when it matters: the chosen voice isn't on this device, or
 * the device has very few (Linux Chrome may have none to two). "Default voice" is the browser's.
 */
import { resolveBotVoice, sortVoices, voiceLabel, voiceListNote, type BotVoice, type DeviceVoice } from "@open-bots/bot-kit/voice";
import { Button } from "@open-bots/bot-ui/components/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { SettingsRow } from "@open-bots/bot-ui/components/settingsLayout";
import { SquareIcon, Volume2Icon } from "lucide-react";
import { useId } from "react";

import { toggleReadAloud, useDeviceVoices, useReadingAloud } from "./readAloud";

const DEFAULT = "default";
const keyOf = (voice: BotVoice) => `${voice.lang}|${voice.name}`;

/** The note under the row, or null: the chosen voice missing here wins over a short list. */
export function voiceNote(voices: ReadonlyArray<DeviceVoice>, chosen: BotVoice | null): { readonly reason: "missing" | "short"; readonly text: string } | null {
  if (chosen !== null && resolveBotVoice(voices, chosen).missing) return { reason: "missing", text: `${chosen.name} isn't on this device. Reading with the default voice.` };
  const short = voiceListNote(voices.length);
  return short === null ? null : { reason: "short", text: short };
}

export const PREVIEW_KEY = "voice-preview";

export function VoiceRow(props: { readonly botName: string; readonly value: BotVoice | null; readonly onChange: (voice: BotVoice | null) => void }) {
  const { voices, settled } = useDeviceVoices();
  const previewing = useReadingAloud(PREVIEW_KEY);
  const id = useId();
  const sorted = sortVoices(voices);
  const items = [
    { value: DEFAULT, label: "Default voice" },
    ...sorted.map((voice) => ({ value: keyOf(voice), label: voiceLabel(voice) })),
    // The chosen voice stays selectable on a device that lacks it (the note says so).
    ...(props.value !== null && !sorted.some((voice) => keyOf(voice) === keyOf(props.value!)) ? [{ value: keyOf(props.value), label: voiceLabel(props.value) }] : []),
  ];
  const note = settled ? voiceNote(voices, props.value) : null;
  const pick = (value: string | null) => {
    if (value === null || value === DEFAULT) return props.onChange(null);
    const voice = sorted.find((candidate) => keyOf(candidate) === value);
    if (voice) props.onChange({ name: voice.name, lang: voice.lang });
  };
  return (
    <SettingsRow
      className="rounded-none"
      control={
        <span className="flex min-w-0 items-center gap-2">
          <Select items={items} onValueChange={(value: string | null) => pick(value)} value={props.value === null ? DEFAULT : keyOf(props.value)}>
            <SelectTrigger aria-label="Voice" className="min-w-44 max-md:min-h-11" data-testid="bot-voice-select" id={id}>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Button
            aria-pressed={previewing}
            className="max-md:h-11"
            data-testid="bot-voice-preview"
            disabled={voices.length === 0}
            onClick={() => toggleReadAloud(PREVIEW_KEY, `Hi, I'm ${props.botName}. This is how I sound when I read aloud.`, props.value)}
            size="sm"
            type="button"
            variant="outline"
          >
            {previewing ? <SquareIcon /> : <Volume2Icon />}
            {previewing ? "Stop" : "Preview"}
          </Button>
        </span>
      }
      data-testid="bot-voice"
      description={
        note ? (
          <span data-reason={note.reason} data-testid="bot-voice-note">
            {note.text}
          </span>
        ) : (
          `How ${props.botName} sounds when you tap Read aloud, on this device.`
        )
      }
      title="Voice"
    />
  );
}

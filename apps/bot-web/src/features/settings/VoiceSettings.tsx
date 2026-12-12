/**
 * Settings › Voice (settings-plus §1, §1.8): this device's reading voice as four tiles you can
 * hear, the reading speed, every voice on this browser, and for dictation the language, the
 * microphone (with a ten-second test that stays on this device), the dictation key and Send when
 * you let go. Everything here is this browser's own (features/voice/voicePrefs); a Bot's own voice,
 * chosen in its panel, still wins over the reading voice.
 *
 * An online voice (not `localService`) sends each reply's text to its maker to be spoken: its tile
 * says "Online", and choosing one puts that sentence under the group before any reply is read
 * with it. With no voices on this browser the tiles become one sentence, Speed is dimmed, and
 * dictation still works. An audition stops when another starts and when Settings closes.
 */
import type { DeviceVoice } from "@open-bots/bot-kit/voice";
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { MicrophoneTest } from "@open-bots/bot-ui/components/MicrophoneTest";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { SpeechLanguageSelect } from "@open-bots/bot-ui/components/SpeechLanguageSelect";
import { VoiceTiles } from "@open-bots/bot-ui/components/VoiceTiles";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useEffect, useState } from "react";

import { formatChord, KEY_HINT_CLASS } from "../../app/shell/shortcuts";
import { useActiveEnvironment } from "../../connection/hooks";
import { microphoneProblem, useMicrophones, type MediaDevicesLike, type Microphone } from "../voice/microphones";
import { AUDITION_PREFIX, stopAudition, toggleAudition, useDeviceVoices, useReadingKey } from "../voice/readAloud";
import { useServerSpeech } from "../voice/serverSpeech";
import { EveryVoice } from "../voice/EveryVoice";
import { browserSpeechLanguages, languageName, NO_VOICES, onlineVoiceSentence, readingLanguage, tileOption, tileVoices, voiceKey } from "../voice/voiceChoices";
import { READING_SPEEDS, speechRate, useVoicePrefs, writeVoicePrefs, type VoicePrefs } from "../voice/voicePrefs";
import { Row, Section, SECONDARY, SELECT, Segmented, SwitchRow } from "./rows";

export { onlineVoiceSentence };

const BOT_VOICES_NOTE = "A Bot can have its own voice, chosen in its panel. Voices are this browser's own, so another device may sound different.";

const speedName = (prefs: VoicePrefs) => READING_SPEEDS.find(([id]) => id === prefs.speed)?.[1].toLowerCase() ?? "normal";

/** The page's line under its title: what reads aloud here, and how fast. */
export function voiceSubtitle(voices: ReadonlyArray<DeviceVoice>, settled: boolean, prefs: VoicePrefs): string | null {
  if (!settled) return null;
  if (voices.length === 0) return "No voices on this browser. Dictation still works.";
  const chosen = prefs.voice === null ? null : voices.find((voice) => voice.name === prefs.voice!.name && voice.lang === prefs.voice!.lang);
  return chosen ? `Your Bots read aloud as ${chosen.name}, at ${speedName(prefs)} speed.` : `Your Bots read aloud in this browser's default voice, at ${speedName(prefs)} speed.`;
}

/** The Voice page's subtitle, live (SettingsPage). */
export function useVoiceSubtitle(): string | null {
  const { voices, settled } = useDeviceVoices();
  return voiceSubtitle(voices, settled, useVoicePrefs());
}

/** The dictation language: "auto" resolves to the browser's own. */
const resolvedLanguage = (prefs: VoicePrefs) => readingLanguage(prefs.language);

export function VoiceSettings(props: { readonly devices?: MediaDevicesLike | null }) {
  const prefs = useVoicePrefs();
  const { voices, settled } = useDeviceVoices();
  // Leaving Settings (or this page) stops an audition; a reply being read goes on.
  useEffect(() => () => stopAudition(), []);
  return (
    <>
      <ReadingAloud prefs={prefs} settled={settled} voices={voices} />
      <Dictation devices={props.devices} prefs={prefs} voices={voices} />
    </>
  );
}

function ReadingAloud(props: { readonly prefs: VoicePrefs; readonly voices: ReadonlyArray<DeviceVoice>; readonly settled: boolean }) {
  const { prefs, voices } = props;
  const reading = useReadingKey();
  const playing = reading?.startsWith(AUDITION_PREFIX) ? reading.slice(AUDITION_PREFIX.length) : null;
  const none = props.settled && voices.length === 0;
  const { tiles, matched } = tileVoices(voices, resolvedLanguage(prefs), prefs.voice);
  const chosen = prefs.voice === null ? null : (voices.find((voice) => voice.name === prefs.voice!.name && voice.lang === prefs.voice!.lang) ?? null);
  const choose = (key: string) => {
    const voice = voices.find((candidate) => voiceKey(candidate) === key);
    if (voice) writeVoicePrefs({ voice: { name: voice.name, lang: voice.lang } });
  };
  const play = (key: string) => {
    const voice = voices.find((candidate) => voiceKey(candidate) === key);
    if (voice) toggleAudition(key, { name: voice.name, lang: voice.lang }, speechRate(prefs.speed));
  };
  const note = chosen !== null && !chosen.localService ? onlineVoiceSentence(chosen.name) : BOT_VOICES_NOTE;
  return (
    <>
    <Section id="reading-aloud" title="Reading aloud">
      <div className="min-w-0 scroll-mt-4 outline-none" data-testid="voice-default" id="voice-default" tabIndex={-1}>
        {none ? (
          <p className="scroll-mt-4 px-4 py-4 text-[13px] text-muted-foreground outline-none" data-testid="voice-none" id="voice-all" tabIndex={-1}>
            {NO_VOICES}
          </p>
        ) : !props.settled ? (
          // The list loads a moment after the page (Chrome's voiceschanged): hold the tiles' height.
          <div aria-hidden className="h-[142px]" />
        ) : (
          <>
            <VoiceTiles label="Reading voice" onChoose={choose} onPlay={play} options={tiles.map(tileOption)} playing={playing} testId="voice-tiles" value={chosen ? voiceKey(chosen) : null} />
            {matched === 0 ? (
              <p className="px-4 pb-2 text-center text-[12px] text-muted-foreground" data-testid="voice-no-match">
                No voice here speaks {languageName(resolvedLanguage(prefs))}. These read in their own languages.
              </p>
            ) : null}
          </>
        )}
      </div>
      <div className={cn(none && "pointer-events-none opacity-56")} inert={none || undefined}>
        <Row
          control={<Segmented label="Reading speed" onChange={(speed) => writeVoicePrefs({ speed })} options={READING_SPEEDS} testId="voice-speed" value={prefs.speed} />}
          id="voice-speed"
          title="Speed"
        />
      </div>
      {none ? null : <EveryVoice id="voice-all" onChoose={choose} onPlay={play} playing={playing} value={chosen ? voiceKey(chosen) : null} voices={voices} />}
    </Section>
    <p
      className="-mt-3 scroll-mt-4 px-1.5 text-[12.5px] leading-[1.4] text-muted-foreground outline-none [overflow-wrap:anywhere]"
      data-testid={chosen !== null && !chosen.localService ? "voice-online-note" : "voice-note"}
      id="bot-voices"
      tabIndex={-1}
    >
      {note}
    </p>
    </>
  );
}

/** "denied": the browser says this site may not use the microphone (read without opening it). */
function useMicrophoneDenied(): boolean {
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    let status: PermissionStatus | null = null;
    let live = true;
    const read = () => setDenied(status?.state === "denied");
    void navigator.permissions
      ?.query({ name: "microphone" as PermissionName })
      .then((answer) => {
        if (!live) return;
        status = answer;
        read();
        answer.addEventListener("change", read);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      status?.removeEventListener("change", read);
    };
  }, []);
  return denied;
}

const DEFAULT_MIC = "default";
export const MICROPHONE_DENIED = "Microphone access is blocked for this site. Allow it in the browser's site settings (the icon at the start of the address bar), then come back.";

function Dictation(props: { readonly prefs: VoicePrefs; readonly voices: ReadonlyArray<DeviceVoice>; readonly devices?: MediaDevicesLike | null | undefined }) {
  const { prefs } = props;
  const environment = useActiveEnvironment();
  const server = useServerSpeech(environment?.environmentId ?? null);
  const devices = props.devices === undefined ? (typeof navigator === "undefined" ? null : ((navigator.mediaDevices as MediaDevicesLike | undefined) ?? null)) : props.devices;
  const { microphones, refresh } = useMicrophones(devices);
  const denied = useMicrophoneDenied();
  // The server's model languages when it says; else this browser's own and its voices'.
  const ready = server.status !== "unknown" && server.status !== "unreachable" && server.status.kind === "ready" ? server.status : null;
  // The browser's recognition takes any language: the one chosen is always on its list.
  const browser = browserSpeechLanguages([...(typeof navigator === "undefined" ? [] : [navigator.language, ...(navigator.languages ?? [])]), ...(prefs.language === "auto" ? [] : [prefs.language])], props.voices.map((voice) => voice.lang));
  const model = ready?.languages?.length ? { languages: ready.languages, supportsLanguageDetection: ready.supportsLanguageDetection ?? false } : { languages: browser, supportsLanguageDetection: false };
  const automatic = typeof navigator === "undefined" ? undefined : languageName(navigator.language);
  return (
    <Section id="dictation" title="Dictation">
      <Row
        control={
          <SpeechLanguageSelect
            automaticLabel={automatic}
            labelOf={languageName}
            className={cn(SECONDARY, SELECT, "border-0 shadow-none before:hidden")}
            model={model}
            onValueChange={(language) => writeVoicePrefs({ language })}
            testId="dictation-language"
            value={prefs.language}
          />
        }
        description="What you speak when you dictate."
        id="dictation-language"
        title="Language"
      />
      <MicrophoneRow denied={denied} microphones={microphones} onAccess={refresh} prefs={prefs} />
      <Row
        className={KEY_HINT_CLASS}
        control={
          <span className="flex gap-1" data-testid="dictation-key">
            {formatChord("mod+d")
              .split(/(?<=⌘|⌃|⌥|⇧)|\+/)
              .filter(Boolean)
              .map((key) => (
                <Kbd key={key}>{key}</Kbd>
              ))}
          </span>
        }
        description="Tap to start and stop. Hold to talk, and let go to stop."
        id="dictation-key"
        inline
        title="Dictation key"
      />
      <SwitchRow
        checked={prefs.releaseSend}
        description="After holding the key. Nothing sends if you type or click first."
        id="release-send"
        onCheckedChange={(releaseSend) => writeVoicePrefs({ releaseSend })}
        testId="release-send"
        title="Send when you let go"
      />
    </Section>
  );
}

function MicrophoneRow(props: { readonly prefs: VoicePrefs; readonly microphones: ReadonlyArray<Microphone> | null; readonly denied: boolean; readonly onAccess: () => void }) {
  const { prefs, microphones } = props;
  const chosen = prefs.microphone;
  const present = chosen.id !== "" && (microphones ?? []).some((microphone) => microphone.id === chosen.id);
  const missing = chosen.id !== "" && microphones !== null && !present;
  const items = [
    { value: DEFAULT_MIC, label: "Default microphone" },
    ...(microphones ?? []).map((microphone) => ({ value: microphone.id, label: microphone.label })),
    // The chosen one stays listed while it is unplugged (the line under the title says so).
    ...(missing ? [{ value: chosen.id, label: `${chosen.label || "Your microphone"} (not plugged in)` }] : []),
  ];
  // Unplugged, the default is what dictation opens: the pill says so; the chosen one waits in the list.
  const value = chosen.id === "" || missing ? DEFAULT_MIC : chosen.id;
  const label = items.find((item) => item.value === value)?.label ?? "Default microphone";
  const description = props.denied ? MICROPHONE_DENIED : missing ? `${chosen.label || "Your microphone"} isn't plugged in, so the default is used.` : "If it isn't plugged in, the default is used.";
  return (
    <MicrophoneTest
      buttonClassName={SECONDARY}
      explainError={microphoneProblem}
      microphoneId={present ? chosen.id : ""}
      onMicrophoneAccess={props.onAccess}
    >
      {({ control, panel }) => (
        <Row
          control={
            <>
              <Select
                items={items}
                onValueChange={(next: string | null) => {
                  if (next === null || next === DEFAULT_MIC) return writeVoicePrefs({ microphone: { id: "", label: "" } });
                  const picked = (microphones ?? []).find((microphone) => microphone.id === next);
                  if (picked) writeVoicePrefs({ microphone: { id: picked.id, label: picked.label } });
                }}
                value={value}
              >
                <SelectTrigger aria-label="Microphone" className={cn(SECONDARY, SELECT, "max-w-60 border-0 shadow-none before:hidden")} data-testid="microphone-select" size="sm" title={label}>
                  <SelectValue>{<span className="truncate">{label}</span>}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {items.map((item) => (
                    <SelectItem disabled={item.value === chosen.id && missing} key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              {control}
            </>
          }
          description={<span data-testid="microphone-note" data-state={props.denied ? "denied" : missing ? "missing" : "ok"}>{description}</span>}
          id="microphone"
          title="Microphone"
        >
          {panel}
        </Row>
      )}
    </MicrophoneTest>
  );
}

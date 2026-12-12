/**
 * "Every voice on this browser ›": the full list, by language, each with its own play button
 * (settings-plus §1.8). A fold under the voice tiles in Settings › Voice and in a Bot's voice
 * sub-page; the caller owns the choice and the audition.
 */
import type { DeviceVoice } from "@open-bots/bot-kit/voice";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ChevronRightIcon, PlayIcon, SquareIcon } from "lucide-react";
import { useState } from "react";

import { voiceKey, voicesByLanguage } from "./voiceChoices";

export function EveryVoice(props: { readonly id?: string; readonly voices: ReadonlyArray<DeviceVoice>; readonly value: string | null; readonly playing: string | null; readonly onChoose: (key: string) => void; readonly onPlay: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const count = props.voices.length;
  return (
    <Collapsible id={props.id} onOpenChange={setOpen} open={open} render={<div className="min-w-0 scroll-mt-4 outline-none" tabIndex={-1} />}>
      <CollapsibleTrigger className="flex min-h-[50px] w-full min-w-0 items-center gap-3 px-4 text-left outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" data-testid="voice-all">
        <span className="min-w-0 flex-1 text-[14px] font-medium text-strong">Every voice on this browser</span>
        <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
          {count} {count === 1 ? "voice" : "voices"}
        </span>
        <ChevronRightIcon aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-reveal) ease-(--ease-out) motion-reduce:transition-none", open && "rotate-90")} />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="pb-2" data-testid="voice-list" role="radiogroup" aria-label="Every voice">
          {voicesByLanguage(props.voices).map((group) => (
            <div className="min-w-0" key={group.language} role="group" aria-label={group.language}>
              <h4 className="px-4 pt-3 pb-1 text-[12px] font-medium text-muted-foreground">{group.language}</h4>
              {group.voices.map((voice) => {
                const key = voiceKey(voice);
                const checked = key === props.value;
                const playing = key === props.playing;
                return (
                  <div className="flex min-h-11 min-w-0 items-center gap-2 pe-3 ps-2" data-voice={key} key={key}>
                    <button
                      aria-checked={checked}
                      className="press flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-row px-2 text-left outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring"
                      data-testid="voice-list-item"
                      onClick={() => props.onChoose(key)}
                      role="radio"
                      title={voice.name}
                      type="button"
                    >
                      <span aria-hidden className={cn("grid size-4 shrink-0 place-items-center rounded-full border", checked ? "border-strong" : "border-input")}>
                        {checked ? <span className="size-2 rounded-full bg-strong" /> : null}
                      </span>
                      <span className={cn("min-w-0 truncate text-[13.5px]", checked ? "font-medium text-strong" : "text-foreground")} dir="auto">
                        {voice.name}
                      </span>
                      {voice.localService ? null : <span className="shrink-0 text-[12px] text-warning-foreground">Online</span>}
                    </button>
                    <button
                      aria-label={playing ? `Stop ${voice.name}` : `Play a sample of ${voice.name}`}
                      aria-pressed={playing}
                      className="press grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:size-11"
                      data-testid="voice-list-play"
                      onClick={() => props.onPlay(key)}
                      type="button"
                    >
                      {playing ? <SquareIcon aria-hidden className="size-3 fill-current stroke-none" /> : <PlayIcon aria-hidden className="size-3 fill-current stroke-none" />}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

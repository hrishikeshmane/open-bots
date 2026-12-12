/**
 * Voices as tiles you can hear (settings-plus §1.8): a 72px rounded square on `--control` holding
 * five bars drawn from the voice's name (a small, stable mark per voice), a 30px play circle on its
 * corner, the name, and one faint line (its language, or "Online · …" in the warning ink: that
 * voice sends the text away to be spoken).
 *
 * The row is a radiogroup: tapping a tile chooses it, arrows move and choose, and the chosen one
 * has the theme tiles' ring (2px gap, 2px `--strong`, eased over --duration-color). Play is its
 * own button beside the tile (never inside it): it auditions that voice, and while it plays the
 * bars move (scaleY .45 to 1, 900ms, alternating, staggered) and play becomes stop. Under reduced
 * motion the bars hold still and only the glyph changes. Pressing either sinks it at once (`press`).
 *
 * Presentational: the caller owns the voices, the choice and the audition. Settings › Voice uses
 * it for this device's reading voice; the Bot panel's voice sub-page uses it with a leading
 * "Same as Settings" option (`kind: "same"`, drawn with a mark of its own).
 */
import { PlayIcon, SquareIcon, Undo2Icon } from "lucide-react";
import { useRef, type KeyboardEvent } from "react";

import { cn } from "../lib/utils";

export interface VoiceTileOption {
  /** Unique in the row (a voice's `lang|name`, or the caller's id for "Same as Settings"). */
  readonly id: string;
  readonly name: string;
  /** The faint line: the language ("English (US)"), or what "Same as Settings" reads with. */
  readonly detail: string;
  /** It sends the text to its maker to be spoken: the line says "Online ·" in the warning ink. */
  readonly online?: boolean;
  /** "same": follow another setting (no bars of its own). */
  readonly kind?: "voice" | "same";
}

/** Five bar heights (10 to 30px) from a name: the same voice always has the same mark. */
export function voiceBars(name: string): ReadonlyArray<number> {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return [0, 1, 2, 3, 4].map((index) => 10 + ((hash >>> (index * 5)) % 21));
}

/** Each bar's offset into the cycle, so they move out of step. */
const DELAYS = ["0ms", "-300ms", "-600ms", "-150ms", "-450ms"];

export function VoiceTiles(props: {
  readonly options: ReadonlyArray<VoiceTileOption>;
  /** The chosen option's id; null: none of these. */
  readonly value: string | null;
  /** The option auditioning now, or null. */
  readonly playing: string | null;
  readonly onChoose: (id: string) => void;
  /** Play or stop a sample; no play button when absent. */
  readonly onPlay?: ((id: string) => void) | undefined;
  readonly label?: string;
  readonly className?: string | undefined;
  readonly testId?: string;
}) {
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const index = props.options.findIndex((option) => option.id === props.value);
  // The tab stop: the chosen tile, else the first (roving tabindex, as radios).
  const focusable = index >= 0 ? index : 0;
  const move = (event: KeyboardEvent<HTMLButtonElement>, from: number) => {
    const count = props.options.length;
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    const to = event.key === "Home" ? 0 : event.key === "End" ? count - 1 : step === 0 ? null : (from + step + count) % count;
    if (to === null) return;
    event.preventDefault();
    const next = props.options[to]!;
    props.onChoose(next.id);
    tiles.current.get(next.id)?.focus();
  };
  return (
    <div
      aria-label={props.label ?? "Voice"}
      className={cn("grid grid-cols-2 gap-x-2.5 gap-y-4.5 px-2 pt-3.5 pb-2 sm:grid-cols-4", props.className)}
      data-testid={props.testId}
      role="radiogroup"
    >
      {props.options.map((option, position) => {
        const checked = option.id === props.value;
        const playing = option.id === props.playing;
        return (
          <div className="relative flex min-w-0 flex-col items-center" data-playing={playing || undefined} data-voice={option.id} key={option.id}>
            <button
              aria-checked={checked}
              className="group/tile press flex w-full min-w-0 flex-col items-center gap-2 rounded-[14px] pb-1 outline-none"
              data-testid="voice-tile"
              onClick={() => props.onChoose(option.id)}
              onKeyDown={(event) => move(event, position)}
              ref={(element) => {
                if (element) tiles.current.set(option.id, element);
                else tiles.current.delete(option.id);
              }}
              role="radio"
              tabIndex={position === focusable ? 0 : -1}
              title={option.online ? `${option.name}: online voice` : option.name}
              type="button"
            >
              <span
                className={cn(
                  "grid size-18 place-items-center rounded-[24px] bg-control text-muted-foreground transition-shadow duration-(--duration-color) ease-(--ease-out) group-focus-visible/tile:ring-2 group-focus-visible/tile:ring-ring",
                  checked && "text-strong shadow-[0_0_0_2px_var(--group),0_0_0_4px_var(--strong)]",
                )}
              >
                {option.kind === "same" ? (
                  <Undo2Icon aria-hidden className="size-6" strokeWidth={1.75} />
                ) : (
                  <span aria-hidden className="flex h-[30px] items-center gap-1">
                    {voiceBars(option.name).map((height, bar) => (
                      <i
                        className={cn("block w-1 rounded-full bg-current", playing && "motion-safe:animate-voice-talk")}
                        key={bar}
                        style={{ height, animationDelay: DELAYS[bar] }}
                      />
                    ))}
                  </span>
                )}
              </span>
              <span className={cn("max-w-full truncate text-[13px]", checked ? "font-medium text-strong" : "text-foreground")} dir="auto">
                {option.name}
              </span>
              <span className={cn("-mt-1.5 max-w-full truncate text-[12px]", option.online ? "text-warning-foreground" : "text-muted-foreground")} dir="auto">
                {option.online ? `Online · ${option.detail}` : option.detail}
              </span>
            </button>
            {props.onPlay ? (
              <button
                aria-label={playing ? `Stop ${option.name}` : `Play a sample of ${option.name}`}
                aria-pressed={playing}
                className="press absolute top-[calc(4.5rem-24px)] left-[calc(50%+36px-24px)] grid size-[30px] place-items-center rounded-full bg-surface text-strong shadow-[0_0_0_1px_var(--border),0_2px_6px_rgb(0_0_0/0.14)] outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:after:absolute pointer-coarse:after:size-11"
                data-testid="voice-tile-play"
                onClick={() => props.onPlay?.(option.id)}
                type="button"
              >
                {playing ? <SquareIcon aria-hidden className="size-3 fill-current stroke-none" /> : <PlayIcon aria-hidden className="ms-px size-3 fill-current stroke-none" />}
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

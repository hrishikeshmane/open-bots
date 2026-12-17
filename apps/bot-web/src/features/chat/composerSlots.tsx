/** The composer's two fixed control slots: which control each shows, and the cell they crossfade in. */
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { ReactNode } from "react";

/**
 * The two fixed slots at the end of the composer's row. `primary` (the far end, where Send always
 * is): Send with a draft, Stop while the Bot works, else the accent dictate circle. `lead` (just
 * before it): the ghost mic, or Stop when a draft takes the primary slot during a run. With no
 * dictation, the lead slot only exists for that Stop.
 */
export interface ComposerSlots {
  readonly lead: "mic" | "stop" | null;
  readonly primary: "send" | "stop" | "dictate" | null;
}
export function composerSlots(state: { readonly running: boolean; readonly draft: boolean; readonly canDictate: boolean }): ComposerSlots {
  const mic = state.canDictate ? "mic" : null;
  if (state.running) return state.draft ? { lead: "stop", primary: "send" } : { lead: mic, primary: "stop" };
  return state.draft ? { lead: mic, primary: "send" } : { lead: null, primary: state.canDictate ? "dictate" : null };
}

/** A slot's candidates share one grid cell; the shown one crossfades in (--duration-swap), the rest are inert. */
const SWAP_CELL =
  "col-start-1 row-start-1 grid place-items-center transition-[opacity,scale] duration-(--duration-swap) ease-out motion-reduce:transition-opacity data-hidden:pointer-events-none data-hidden:opacity-0 motion-safe:data-hidden:scale-90";
export function Slot(props: { readonly shown: string | null; readonly className: string; readonly items: ReadonlyArray<readonly [key: string, render: (shown: boolean) => ReactNode]> }) {
  return (
    <span className={cn("grid shrink-0", props.className)} data-slot-shown={props.shown ?? undefined}>
      {props.items.map(([key, render]) => {
        const shown = key === props.shown;
        return (
          <span className={SWAP_CELL} data-hidden={shown ? undefined : ""} inert={!shown || undefined} key={key}>
            {render(shown)}
          </span>
        );
      })}
    </span>
  );
}

// Copied from packages/bot-ui/src/avatar/machine.ts by apps/bot-mobile/scripts/sync-avatar-art.mjs. Do not edit.
/**
 * Which state an avatar shows, given the state the app asks for. The app reports what the Bot is
 * doing (`asked`); the avatar adds the passing beats: a run that ends (working → idle) shows
 * `done` first, and `done` passes back to idle after its hold. `null` is a still avatar.
 */
import { HOLDS, type AvatarState } from "./motion.ts";

export interface AvatarMachine {
  readonly asked: AvatarState | null;
  readonly shown: AvatarState | null;
}

export type AvatarEvent = { readonly type: "asked"; readonly state: AvatarState | null } | { readonly type: "elapsed" };

export const startMachine = (asked: AvatarState | null): AvatarMachine => ({ asked, shown: asked });

export function advance(machine: AvatarMachine, event: AvatarEvent): AvatarMachine {
  if (event.type === "elapsed") {
    const hold = holdOf(machine.shown);
    return hold === null ? machine : { asked: machine.asked, shown: hold.then };
  }
  if (event.state === machine.asked) return machine;
  const finished = machine.asked === "working" && event.state === "idle";
  return { asked: event.state, shown: finished ? "done" : event.state };
}

/** How long the shown state lasts before it passes on, or null for one that stays. */
export function holdOf(shown: AvatarState | null): { readonly ms: number; readonly then: AvatarState } | null {
  return shown === null ? null : (HOLDS[shown] ?? null);
}

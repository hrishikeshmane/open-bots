// Copied from packages/bot-ui/src/avatar/performer.ts by apps/bot-mobile/scripts/sync-avatar-art.mjs. Do not edit.
/**
 * Decides which frame of a character's animation shows at a given time: the sequencer between the
 * motion data (./motion.ts) and whatever draws frames (./player.ts). It is pure (time comes in as
 * an argument), so it runs in tests and could drive any Lottie player.
 *
 * - A change of state passes through the rest pose: the old state's `enter` backwards (the flat
 *   family) or its `leave` (the pixel family's closing eyes), then the new one's `enter`, its
 *   intro, then its loop or its beats.
 * - Beats play one at a time with a seeded rest between them. While it rests the performer reports
 *   `busy: false`, and nothing needs to run until `nextBeat()` ms have passed.
 * - A loop reads the clock itself, offset by the Bot's own phase, so Bots never move in step and a
 *   remount carries on where the loop was.
 */
import { lookHash } from "@open-bots/bot-kit/bots";
import type { AvatarFamily } from "@open-bots/bot-kit/domain";

import { HOLDS, MOTION, NAG_FOR, type AvatarReaction, type AvatarState, type FamilyMotion, type Tier } from "./motion.ts";
import { segmentTable, type Segment } from "./segments.ts";

/** A Bot's own timing: its loops' offset, how long it rests, and its stream of picks. */
export interface Tempo {
  readonly phase: number;
  readonly rate: number;
  /** A deterministic stream of numbers in [0, 1). */
  readonly random: () => number;
}

export function tempoFor(seed: string): Tempo {
  let state = lookHash(`tempo:${seed}`);
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const phase = random();
  const rate = 0.9 + random() * 0.2;
  return { phase, rate, random };
}

interface Play {
  readonly segment: Segment;
  readonly reverse?: boolean;
  readonly loop?: boolean;
}

export class Performer {
  private readonly motion: FamilyMotion;
  private readonly table: ReadonlyMap<string, Segment>;
  private readonly tempo: Tempo;
  private state: AvatarState | null = null;
  private plays: Array<Play> = [];
  /** When the first play of the queue began, and when the state did. */
  private startedAt = 0;
  private since = 0;
  private frame: number;

  constructor(
    family: AvatarFamily,
    private readonly tier: Tier,
    seed: string,
  ) {
    this.motion = MOTION[family];
    this.table = segmentTable(family);
    this.tempo = tempoFor(seed);
    this.frame = this.poseFrame(null);
  }

  private segment(name: string): Segment {
    const segment = this.table.get(name);
    if (segment === undefined) throw new Error(`no avatar segment called ${name}`);
    return segment;
  }

  /** The frame that holds a state's pose (the end of its `enter`); null is the rest pose. */
  poseFrame(state: AvatarState | null): number {
    const enter = this.segment(`${state ?? "idle"}/enter`);
    return state === null ? enter.from + (this.motion.leaves ? 0 : enter.frames) : enter.from + enter.frames;
  }

  private start(plays: Array<Play>, now: number) {
    this.plays = plays;
    this.startedAt = now;
  }

  /** Shows `state` from `now` on. `first`: the avatar has just appeared, so it does not act out the change. */
  setState(state: AvatarState | null, now: number, first = false) {
    if (state === this.state && !first) return;
    const before = this.state;
    this.state = state;
    this.since = now;
    const intro = state === null ? undefined : this.motion.states[state].intro;
    const plays: Array<Play> = [];
    if (first) {
      this.frame = this.poseFrame(state);
      // A passing state is an event, so it plays even on a new avatar; a lasting one is just worn.
      if (state !== null && intro !== undefined && HOLDS[state] !== undefined) plays.push({ segment: this.segment(`${state}/${intro}`) });
    } else {
      if (before !== null && this.motion.leaves) plays.push({ segment: this.segment(`${before}/enter`), reverse: true });
      else if (before !== null && this.motion.leave) plays.push({ segment: this.segment(`${before}/leave`) });
      if (state === null) {
        // The rest pose: a family that closed its eyes to leave opens them on it.
        if (before !== null && this.motion.leave) plays.push({ segment: this.segment("idle/enter") });
        else if (!this.motion.leaves) this.frame = this.poseFrame(null);
      } else {
        plays.push({ segment: this.segment(`${state}/enter`) });
        if (intro !== undefined) plays.push({ segment: this.segment(`${state}/${intro}`) });
      }
    }
    this.start(plays, now);
  }

  /** Plays a one-shot over the current state; whatever was playing gives way. */
  react(name: AvatarReaction, now: number) {
    this.start([{ segment: this.segment(`${this.state ?? "idle"}/!${name}`) }], now);
  }

  /** Drops what is playing and holds the state's pose (an avatar that went out of view). */
  settle() {
    this.plays = [];
    this.frame = this.poseFrame(this.state);
  }

  /** The frame to show at `now`. `busy` is false once nothing is left to play: rest until `nextBeat()`. */
  step(now: number): { readonly frame: number; readonly busy: boolean } {
    const perFrame = 1000 / this.motion.fps;
    for (;;) {
      const play = this.plays[0];
      if (play === undefined) {
        const loop = this.state === null ? undefined : this.motion.states[this.state].loop;
        if (loop === undefined) return { frame: this.frame, busy: false };
        this.plays = [{ segment: this.segment(`${this.state}/${loop}`), loop: true }];
        continue;
      }
      const { from, frames } = play.segment;
      if (play.loop) {
        const at = (now / perFrame + this.tempo.phase * frames) % frames;
        this.frame = from + (this.motion.snap !== null ? Math.floor(at) : at);
        return { frame: this.frame, busy: true };
      }
      const at = (now - this.startedAt) / perFrame;
      if (at < frames) {
        const shown = this.motion.snap !== null ? Math.floor(at + 1e-6) : at;
        this.frame = play.reverse ? from + frames - shown : from + shown;
        return { frame: this.frame, busy: true };
      }
      this.frame = play.reverse ? from : from + frames;
      this.plays.shift();
      this.startedAt += frames * perFrame;
    }
  }

  /** How long to rest before the next beat, in ms, or null when the state has none. */
  nextBeat(): number | null {
    const beats = this.state === null ? undefined : this.motion.states[this.state].beats?.[this.tier];
    if (beats === undefined) return null;
    const [low, high] = beats.gap;
    return (low + this.tempo.random() * (high - low)) * this.tempo.rate;
  }

  /** Starts the state's next beat. */
  beat(now: number) {
    const beats = this.state === null ? undefined : this.motion.states[this.state].beats?.[this.tier];
    if (beats === undefined || this.state === null) return;
    const picks = beats.picks.filter(([, , nag]) => nag === undefined || now - this.since < NAG_FOR);
    let roll = this.tempo.random() * picks.reduce((sum, [weight]) => sum + weight, 0);
    const [, name] = picks.find(([weight]) => (roll -= weight) < 0) ?? picks.at(-1)!;
    this.start([{ segment: this.segment(`${this.state}/${name}`) }], now);
  }
}

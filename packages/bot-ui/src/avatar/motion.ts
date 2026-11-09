/**
 * How an avatar moves, as data. Each state is a held expression plus loops; a loop is WAAPI
 * keyframes for one wrapper layer, and only `transform` ever moves, so every frame is composited
 * (smooth while a reply streams). Translations are percentages of the avatar, so one clip fits
 * every size. A Bot's `Tempo` (from its id) shifts phase, rate and lean, so Bots never move in sync.
 *
 * Layers, outside in: `react` (one-shot reactions), `sway` (tilt about the base), `body`
 * (breath, bob, hop), `limb` (antenna, sprout, ears: follow-through), `gaze` (where the eyes look)
 * and `lids` (blinks: scaleY about the eye line).
 */
import { lookHash } from "@open-bots/bot-kit/bots";

import type { ExpressionName } from "./face";

export const AVATAR_STATES = ["idle", "working", "needs-you", "done", "asleep"] as const;
export type AvatarState = (typeof AVATAR_STATES)[number];

export type MotionLayer = "sway" | "body" | "limb" | "gaze" | "lids";

export interface Loop {
  readonly layer: MotionLayer;
  readonly keyframes: ReadonlyArray<Keyframe>;
  readonly duration: number;
  /** Infinity by default. A finite loop holds its last frame (a pose), so the avatar can settle. */
  readonly iterations?: number;
  /** Start at the Bot's own phase (first mount only; a state change starts every loop from 0). */
  readonly phased?: number;
}

export interface StateMotion {
  readonly expression: ExpressionName;
  readonly loops: (tempo: Tempo, compact: boolean) => ReadonlyArray<Loop>;
  /** A passing state: after `ms` it shows `then`. */
  readonly hold?: { readonly ms: number; readonly then: AvatarState };
}

/** theme.css --ease-out and --ease-in-out (WAAPI cannot read CSS variables), plus a sine for breath. */
export const EASE = {
  out: "cubic-bezier(0.23, 1, 0.32, 1)",
  inOut: "cubic-bezier(0.77, 0, 0.175, 1)",
  sine: "cubic-bezier(0.37, 0, 0.63, 1)",
  fall: "cubic-bezier(0.55, 0, 1, 0.45)",
} as const;

/** A Bot's own timing: where its loops start, how fast they run, which way it leans. */
export interface Tempo {
  readonly phase: number;
  readonly rate: number;
  readonly side: 1 | -1;
  /** A deterministic stream of numbers in [0, 1) for the blink schedule. */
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
  const side = random() < 0.5 ? 1 : -1;
  return { phase, rate, side, random };
}

const BLINK = { close: 70, shut: 50, open: 150, double: 0.18 } as const;

/**
 * One long, irregular blink loop for this Bot: blinks `gap` ms apart (a random pick in the range),
 * sometimes a double. The cycle is long enough that nobody sees it repeat, and costs no timers.
 */
export function blinkLoop(tempo: Tempo, gap: readonly [number, number], count = 6): Loop {
  const marks: Array<number> = [];
  let at = 0;
  for (let index = 0; index < count; index += 1) {
    at += gap[0] + tempo.random() * (gap[1] - gap[0]);
    marks.push(at);
    if (tempo.random() < BLINK.double) {
      at += BLINK.close + BLINK.shut + BLINK.open + 90;
      marks.push(at);
    }
  }
  const total = at + gap[0];
  const keyframes: Array<Keyframe> = [{ offset: 0, transform: "scaleY(1)" }];
  for (const mark of marks) {
    keyframes.push(
      { offset: mark / total, transform: "scaleY(1)", easing: "ease-in" },
      { offset: (mark + BLINK.close) / total, transform: "scaleY(0.1)" },
      { offset: (mark + BLINK.close + BLINK.shut) / total, transform: "scaleY(0.1)", easing: EASE.out },
      { offset: (mark + BLINK.close + BLINK.shut + BLINK.open) / total, transform: "scaleY(1)" },
    );
  }
  keyframes.push({ offset: 1, transform: "scaleY(1)" });
  return { layer: "lids", keyframes, duration: total };
}

const deg = (value: number) => `${value.toFixed(2)}deg`;
const pose = (layer: MotionLayer, transform: string, duration = 520): Loop => ({ layer, keyframes: [{ transform }], duration, iterations: 1 });

export const STATE_MOTION: Readonly<Record<AvatarState, StateMotion>> = {
  idle: {
    expression: "neutral",
    loops: (t, compact) => {
      const breathe: Loop = {
        layer: "body",
        duration: 3600 * t.rate,
        phased: t.phase,
        keyframes: [
          { transform: "translateY(0%) scale(1, 1)", easing: EASE.sine },
          { offset: 0.5, transform: "translateY(-1.2%) scale(0.985, 1.02)", easing: EASE.sine },
          { transform: "translateY(0%) scale(1, 1)" },
        ],
      };
      const blink = blinkLoop(t, [2600, 5400]);
      if (compact) return [breathe, blink];
      return [
        breathe,
        blink,
        {
          layer: "sway",
          duration: 7400 * t.rate,
          phased: t.phase,
          keyframes: [
            { transform: "rotate(0deg)", easing: EASE.sine },
            { offset: 0.25, transform: `rotate(${deg(2 * t.side)})`, easing: EASE.sine },
            { offset: 0.75, transform: `rotate(${deg(-2 * t.side)})`, easing: EASE.sine },
            { transform: "rotate(0deg)" },
          ],
        },
        {
          layer: "limb",
          duration: 3600 * t.rate,
          phased: (t.phase + 0.12) % 1,
          keyframes: [
            { transform: `rotate(${deg(3 * t.side)})`, easing: EASE.sine },
            { offset: 0.5, transform: `rotate(${deg(-4 * t.side)})`, easing: EASE.sine },
            { transform: `rotate(${deg(3 * t.side)})` },
          ],
        },
        {
          layer: "gaze",
          duration: 12000 * t.rate,
          phased: t.phase,
          keyframes: [
            { offset: 0, transform: "translate(0%, 0%)" },
            { offset: 0.3, transform: "translate(0%, 0%)", easing: EASE.out },
            { offset: 0.33, transform: `translate(${7 * t.side}%, -1%)` },
            { offset: 0.45, transform: `translate(${7 * t.side}%, -1%)`, easing: EASE.inOut },
            { offset: 0.49, transform: "translate(0%, 0%)" },
            { offset: 0.72, transform: "translate(0%, 0%)", easing: EASE.out },
            { offset: 0.75, transform: `translate(${-5 * t.side}%, -4%)` },
            { offset: 0.82, transform: `translate(${-5 * t.side}%, -4%)`, easing: EASE.inOut },
            { offset: 0.86, transform: "translate(0%, 0%)" },
            { offset: 1, transform: "translate(0%, 0%)" },
          ],
        },
      ];
    },
  },
  working: {
    expression: "focused",
    loops: (t, compact) => {
      const bob: Loop = {
        layer: "body",
        duration: 820 * t.rate,
        phased: t.phase,
        keyframes: [
          { offset: 0, transform: "translateY(0%) scale(1, 1)", easing: EASE.out },
          { offset: 0.38, transform: "translateY(-3.5%) scale(0.98, 1.025)", easing: EASE.fall },
          { offset: 0.78, transform: "translateY(0%) scale(1.03, 0.97)", easing: EASE.out },
          { offset: 1, transform: "translateY(0%) scale(1, 1)" },
        ],
      };
      const blink = blinkLoop(t, [3600, 6400]);
      if (compact) return [bob, blink];
      return [
        bob,
        blink,
        {
          layer: "sway",
          duration: 1640 * t.rate,
          phased: t.phase,
          keyframes: [
            { transform: `rotate(${deg(-2 * t.side)})`, easing: EASE.sine },
            { offset: 0.5, transform: `rotate(${deg(2 * t.side)})`, easing: EASE.sine },
            { transform: `rotate(${deg(-2 * t.side)})` },
          ],
        },
        {
          layer: "limb",
          duration: 820 * t.rate,
          phased: (t.phase + 0.1) % 1,
          keyframes: [
            { offset: 0, transform: "rotate(0deg)", easing: EASE.sine },
            { offset: 0.45, transform: `rotate(${deg(-9 * t.side)})`, easing: EASE.sine },
            { offset: 0.85, transform: `rotate(${deg(5 * t.side)})`, easing: EASE.sine },
            { offset: 1, transform: "rotate(0deg)" },
          ],
        },
        {
          layer: "gaze",
          duration: 2200 * t.rate,
          keyframes: [
            { offset: 0, transform: "translate(-5%, 1.5%)", easing: EASE.inOut },
            { offset: 0.62, transform: "translate(5%, 1.5%)" },
            { offset: 0.74, transform: "translate(5%, 1.5%)", easing: EASE.out },
            { offset: 0.86, transform: "translate(-5%, 1.5%)" },
            { offset: 1, transform: "translate(-5%, 1.5%)" },
          ],
        },
      ];
    },
  },
  "needs-you": {
    expression: "attentive",
    loops: (t, compact) => {
      const hey: Loop = {
        layer: "body",
        duration: 3200 * t.rate,
        keyframes: [
          { offset: 0, transform: "translateY(0%) scale(1, 1)", easing: EASE.out },
          { offset: 0.08, transform: "translateY(1%) scale(1.03, 0.97)", easing: EASE.out },
          { offset: 0.22, transform: "translateY(-6%) scale(0.97, 1.04)", easing: EASE.fall },
          { offset: 0.36, transform: "translateY(0%) scale(1.03, 0.97)", easing: EASE.out },
          { offset: 0.48, transform: "translateY(0%) scale(1, 1)" },
          { offset: 1, transform: "translateY(0%) scale(1, 1)" },
        ],
      };
      const tilt: Loop = {
        layer: "sway",
        duration: 3200 * t.rate,
        keyframes: [
          { offset: 0, transform: "rotate(0deg)" },
          { offset: 0.2, transform: "rotate(0deg)", easing: EASE.out },
          { offset: 0.3, transform: `rotate(${deg(5 * t.side)})`, easing: EASE.inOut },
          { offset: 0.42, transform: `rotate(${deg(-3 * t.side)})`, easing: EASE.inOut },
          { offset: 0.54, transform: "rotate(0deg)" },
          { offset: 1, transform: "rotate(0deg)" },
        ],
      };
      const blink = blinkLoop(t, [2400, 4800]);
      if (compact) return [hey, tilt, blink];
      return [
        hey,
        tilt,
        blink,
        pose("gaze", "translate(0%, -5%)"),
        {
          layer: "limb",
          duration: 3200 * t.rate,
          keyframes: [
            { offset: 0, transform: "rotate(0deg)" },
            { offset: 0.22, transform: "rotate(0deg)", easing: EASE.out },
            { offset: 0.32, transform: `rotate(${deg(-10 * t.side)})`, easing: EASE.inOut },
            { offset: 0.46, transform: `rotate(${deg(6 * t.side)})`, easing: EASE.inOut },
            { offset: 0.6, transform: "rotate(0deg)" },
            { offset: 1, transform: "rotate(0deg)" },
          ],
        },
      ];
    },
  },
  done: {
    expression: "happy",
    hold: { ms: 1800, then: "idle" },
    loops: (t, compact) => {
      const hop: Loop = {
        layer: "body",
        duration: 1000,
        iterations: 1,
        keyframes: [
          { offset: 0, transform: "translateY(0%) scale(1, 1)", easing: EASE.out },
          { offset: 0.14, transform: "translateY(2%) scale(1.07, 0.92)", easing: EASE.out },
          { offset: 0.4, transform: "translateY(-16%) scale(0.95, 1.06)", easing: EASE.fall },
          { offset: 0.62, transform: "translateY(0%) scale(1.07, 0.93)", easing: EASE.out },
          { offset: 0.8, transform: "translateY(-2%) scale(0.99, 1.01)", easing: EASE.fall },
          { offset: 0.9, transform: "translateY(0%) scale(1.01, 0.99)", easing: EASE.out },
          { offset: 1, transform: "translateY(0%) scale(1, 1)" },
        ],
      };
      const twirl: Loop = {
        layer: "sway",
        duration: 1000,
        iterations: 1,
        keyframes: [
          { offset: 0, transform: "rotate(0deg)" },
          { offset: 0.14, transform: "rotate(0deg)", easing: EASE.out },
          { offset: 0.4, transform: `rotate(${deg(-8 * t.side)})`, easing: EASE.inOut },
          { offset: 0.66, transform: `rotate(${deg(3 * t.side)})`, easing: EASE.out },
          { offset: 1, transform: "rotate(0deg)" },
        ],
      };
      if (compact) return [hop, twirl, pose("lids", "scaleY(1)", 200)];
      return [
        hop,
        twirl,
        pose("lids", "scaleY(1)", 200),
        pose("gaze", "translate(0%, -2%)", 300),
        {
          layer: "limb",
          duration: 1000,
          iterations: 1,
          keyframes: [
            { offset: 0, transform: "rotate(0deg)" },
            { offset: 0.3, transform: `rotate(${deg(10 * t.side)})`, easing: EASE.inOut },
            { offset: 0.55, transform: `rotate(${deg(-12 * t.side)})`, easing: EASE.inOut },
            { offset: 0.75, transform: `rotate(${deg(6 * t.side)})`, easing: EASE.inOut },
            { offset: 1, transform: "rotate(0deg)" },
          ],
        },
      ];
    },
  },
  asleep: {
    expression: "sleepy",
    loops: (t, compact) => {
      const breathe: Loop = {
        layer: "body",
        duration: 5600 * t.rate,
        iterations: 3,
        keyframes: [
          { transform: "translateY(0%) scale(1, 1)", easing: EASE.sine },
          { offset: 0.5, transform: "translateY(0.8%) scale(1.02, 0.98)", easing: EASE.sine },
          { transform: "translateY(0%) scale(1, 1)" },
        ],
      };
      const lean = pose("sway", `rotate(${deg(6 * t.side)})`, 900);
      if (compact) return [breathe, lean, pose("lids", "scaleY(1)", 200)];
      return [breathe, lean, pose("lids", "scaleY(1)", 200), pose("gaze", "translate(0%, 3%)", 900), pose("limb", `rotate(${deg(-14 * t.side)})`, 900)];
    },
  },
};

/** One-shot gestures on the `react` layer; the face shows `face` while it plays. */
export const REACTIONS = {
  pop: {
    face: "surprised",
    duration: 420,
    keyframes: [
      { offset: 0, transform: "scale(1)", easing: EASE.out },
      { offset: 0.3, transform: "scale(0.9)", easing: EASE.out },
      { offset: 0.65, transform: "scale(1.08)", easing: EASE.sine },
      { offset: 1, transform: "scale(1)" },
    ],
  },
  nod: {
    face: "happy",
    duration: 620,
    keyframes: [
      { offset: 0, transform: "translateY(0%) scale(1, 1)", easing: EASE.out },
      { offset: 0.22, transform: "translateY(4%) scale(1.02, 0.96)", easing: EASE.sine },
      { offset: 0.48, transform: "translateY(0%) scale(1, 1)", easing: EASE.out },
      { offset: 0.68, transform: "translateY(2.5%) scale(1.01, 0.98)", easing: EASE.sine },
      { offset: 1, transform: "translateY(0%) scale(1, 1)" },
    ],
  },
  hop: {
    face: "happy",
    duration: 640,
    keyframes: [
      { offset: 0, transform: "translateY(0%) scale(1, 1)", easing: EASE.out },
      { offset: 0.15, transform: "translateY(2%) scale(1.06, 0.92)", easing: EASE.out },
      { offset: 0.45, transform: "translateY(-14%) scale(0.96, 1.05)", easing: EASE.fall },
      { offset: 0.7, transform: "translateY(0%) scale(1.05, 0.95)", easing: EASE.out },
      { offset: 1, transform: "translateY(0%) scale(1, 1)" },
    ],
  },
  wiggle: {
    face: "sad",
    duration: 520,
    keyframes: [
      { offset: 0, transform: "rotate(0deg)", easing: EASE.sine },
      { offset: 0.2, transform: "rotate(-7deg)", easing: EASE.sine },
      { offset: 0.42, transform: "rotate(6deg)", easing: EASE.sine },
      { offset: 0.62, transform: "rotate(-4deg)", easing: EASE.sine },
      { offset: 0.8, transform: "rotate(2deg)", easing: EASE.sine },
      { offset: 1, transform: "rotate(0deg)" },
    ],
  },
  spin: {
    face: "wink",
    duration: 760,
    // The react layer pivots at the base; the turn is about the centre (37.5% above it).
    keyframes: [
      { offset: 0, transform: "translateY(-37.5%) rotate(0deg) translateY(37.5%)", easing: EASE.inOut },
      { offset: 0.5, transform: "translateY(-45.5%) rotate(180deg) translateY(37.5%)", easing: EASE.inOut },
      { offset: 1, transform: "translateY(-37.5%) rotate(360deg) translateY(37.5%)" },
    ],
  },
} as const satisfies Readonly<Record<string, { readonly face: ExpressionName; readonly duration: number; readonly keyframes: ReadonlyArray<Keyframe> }>>;

export type AvatarReaction = keyof typeof REACTIONS;

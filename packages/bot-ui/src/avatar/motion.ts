/**
 * How an avatar moves, as data. Only `transform` and `opacity` move, on HTML wrapper layers, so
 * every frame is composited. Translations are percentages of the avatar, so one clip fits every size.
 *
 * A state is a held face, clips and beats:
 * - clips play as the state begins, each from wherever its layer is (done's hop, a held pose);
 *   only `working` has a clip without end, its busy rhythm;
 * - beats are short gestures (a blink, a glance, a lean) with a seeded rest between them, during
 *   which nothing runs at all.
 *
 * What it costs (measured in Chrome 1217 traces): while any `transform` animation runs and the
 * page has any IntersectionObserver (the app always has several), Chrome renders a main-thread
 * frame every vsync and restyles every animated layer, however composited. `opacity` doesn't.
 * So a resting avatar runs nothing, and a row avatar's idle (the sidebar's many) is opacity only:
 * its blink crossfades the lit eyes into `shut` ones.
 *
 * Layers, outside in: `react` (one-shot reactions), `sway` (tilt about the base), `body`
 * (breath, bob, hop), `limb` (antenna, sprout, ears: follow-through), `gaze` (where the eyes look),
 * `lids` (the eyes; a full blink is scaleY about the eye line) and `shut` (closed eyes, shown
 * only through a row blink). A Bot's `Tempo` (from its id) sets its rests, picks, rate and lean,
 * so Bots never move in sync.
 */
import { lookHash } from "@open-bots/bot-kit/bots";

import type { ExpressionName } from "./face";
import { framePct } from "./shapes";

export const AVATAR_STATES = ["idle", "working", "needs-you", "done", "asleep", "failed"] as const;
export type AvatarState = (typeof AVATAR_STATES)[number];

export type MotionLayer = "sway" | "body" | "limb" | "gaze" | "lids" | "shut";

/** `row`: 20–47px (sidebar rows, the chat header): blinks, nothing else at rest. `full`: 48px and up. */
export type Tier = "row" | "full";

export interface Clip {
  readonly layer: MotionLayer;
  readonly keyframes: ReadonlyArray<Keyframe>;
  readonly duration: number;
  /** 1 by default; Infinity loops. */
  readonly iterations?: number;
  /** A loop's offset (0..1) on the page clock, on a mount: Bots differ, a remount continues. */
  readonly phased?: number;
  /** Keeps its last frame: a pose the state holds. */
  readonly holds?: boolean;
}

export interface Beats {
  /** The rest after each beat, in ms (times the Bot's rate). */
  readonly gap: readonly [number, number];
  /** The next beat's clips, on layers the state neither loops nor holds; `since`: ms in the state. */
  readonly next: (tempo: Tempo, since: number) => ReadonlyArray<Clip>;
}

export interface StateMotion {
  readonly expression: ExpressionName;
  readonly clips?: (tempo: Tempo, tier: Tier) => ReadonlyArray<Clip>;
  readonly beats?: (tier: Tier) => Beats;
  /** A passing state: after `ms` it shows `then`. */
  readonly hold?: { readonly ms: number; readonly then: AvatarState };
}

/** theme.css --ease-out and --ease-in-out (WAAPI cannot read CSS variables), a sine, and gravity. */
export const EASE = {
  out: "cubic-bezier(0.23, 1, 0.32, 1)",
  inOut: "cubic-bezier(0.77, 0, 0.175, 1)",
  sine: "cubic-bezier(0.37, 0, 0.63, 1)",
  fall: "cubic-bezier(0.55, 0, 1, 0.45)",
} as const;

/** A state change: every layer glides from where it is to the new state's start, ease-out. */
export const MORPH = 280;

/** A Bot's own timing: how fast it moves, which way it leans, and its stream of picks. */
export interface Tempo {
  readonly phase: number;
  readonly rate: number;
  readonly side: 1 | -1;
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
  const side = random() < 0.5 ? 1 : -1;
  return { phase, rate, side, random };
}

const deg = (value: number) => `${value.toFixed(2)}deg`;
const pick = <T>(tempo: Tempo, weighted: ReadonlyArray<readonly [number, T]>): T => {
  let roll = tempo.random() * weighted.reduce((sum, [weight]) => sum + weight, 0);
  for (const [weight, value] of weighted) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return weighted.at(-1)![1];
};

/** A blink: shut in 75ms, held 30ms, open past full (1.06) and settle; 260ms in all. */
export const BLINK = { duration: 260, overshoot: 1.06, gap: 90 } as const;

export function blink(double = false): Clip {
  const total = double ? BLINK.duration * 2 + BLINK.gap : BLINK.duration;
  const shape = (at: number): Array<Keyframe> => [
    { offset: at / total, transform: "scaleY(1)", easing: EASE.fall },
    { offset: (at + 75) / total, transform: "scaleY(0.1)" },
    { offset: (at + 105) / total, transform: "scaleY(0.1)", easing: EASE.out },
    { offset: (at + 205) / total, transform: `scaleY(${BLINK.overshoot})`, easing: EASE.sine },
    { offset: (at + BLINK.duration) / total, transform: "scaleY(1)" },
  ];
  return { layer: "lids", duration: total, keyframes: double ? [...shape(0), ...shape(BLINK.duration + BLINK.gap)] : shape(0) };
}

const blinks = (tempo: Tempo, double: number): Clip => blink(tempo.random() < double);

/** A row blink, on opacity alone: the lit eyes fade into shut ones and back, on the same beats. */
export function rowBlink(double = false): ReadonlyArray<Clip> {
  const total = double ? BLINK.duration * 2 + BLINK.gap : BLINK.duration;
  const shape = (at: number, open: number, shut: number): Array<Keyframe> => [
    { offset: at / total, opacity: open, easing: EASE.fall },
    { offset: (at + 75) / total, opacity: shut },
    { offset: (at + 105) / total, opacity: shut, easing: EASE.out },
    { offset: (at + BLINK.duration) / total, opacity: open },
  ];
  const frames = (open: number, shut: number) => (double ? [...shape(0, open, shut), ...shape(BLINK.duration + BLINK.gap, open, shut)] : shape(0, open, shut));
  return [
    { layer: "lids", duration: total, keyframes: frames(1, 0) },
    { layer: "shut", duration: total, keyframes: frames(0, 1) },
  ];
}

/** This tier's blink: opacity in a row, a squash with overshoot at full size. */
const blinkFor = (tier: Tier, tempo: Tempo, double: number): ReadonlyArray<Clip> => {
  const twice = tempo.random() < double;
  return tier === "row" ? rowBlink(twice) : [blink(twice)];
};

/** Leans to one side about the base and back: `angle` degrees, a short hold at the far end. */
const lean = (tempo: Tempo, angle: number, duration: number): Clip => {
  const side = tempo.random() < 0.65 ? tempo.side : -tempo.side;
  return {
    layer: "sway",
    duration,
    keyframes: [
      { offset: 0, transform: "rotate(0deg)", easing: EASE.sine },
      { offset: 0.4, transform: `rotate(${deg(angle * side)})` },
      { offset: 0.6, transform: `rotate(${deg(angle * side)})`, easing: EASE.sine },
      { offset: 1, transform: "rotate(0deg)" },
    ],
  };
};

/** The limb trails a lean the other way, a beat late. */
const trail = (tempo: Tempo, angle: number, duration: number): Clip => ({
  layer: "limb",
  duration,
  keyframes: [
    { offset: 0, transform: "rotate(0deg)" },
    { offset: 0.12, transform: "rotate(0deg)", easing: EASE.sine },
    { offset: 0.5, transform: `rotate(${deg(-angle * tempo.side)})`, easing: EASE.sine },
    { offset: 0.78, transform: `rotate(${deg(angle * 0.4 * tempo.side)})`, easing: EASE.sine },
    { offset: 1, transform: "rotate(0deg)" },
  ],
});

/** The eyes go somewhere (sideways, or up), stay, and come back; often with a blink on the way. */
const glance = (tempo: Tempo): Clip => {
  const [x, y] = pick(tempo, [
    [2, [7 * tempo.side, -1]],
    [2, [-6 * tempo.side, -1.5]],
    [1, [2 * tempo.side, -5]],
  ] as const);
  const duration = 1100 + tempo.random() * 700;
  return {
    layer: "gaze",
    duration,
    keyframes: [
      { offset: 0, transform: "translate(0%, 0%)", easing: EASE.out },
      { offset: 160 / duration, transform: `translate(${x}%, ${y}%)` },
      { offset: 1 - 260 / duration, transform: `translate(${x}%, ${y}%)`, easing: EASE.inOut },
      { offset: 1, transform: "translate(0%, 0%)" },
    ],
  };
};

/** One slow breath. */
const breath = (rate: number): Clip => ({
  layer: "body",
  duration: 3000 * rate,
  keyframes: [
    { offset: 0, transform: "translateY(0%) scale(1, 1)", easing: EASE.sine },
    { offset: 0.45, transform: "translateY(-1%) scale(0.985, 1.02)", easing: EASE.sine },
    { offset: 1, transform: "translateY(0%) scale(1, 1)" },
  ],
});

/** A small hop that says "over here" (needs you): body up and a tilt, `lift` percent high. */
const hey = (tempo: Tempo, lift: number, tilt: number): ReadonlyArray<Clip> => [
  {
    layer: "body",
    duration: 1300,
    keyframes: [
      { offset: 0, transform: "translateY(0%) scale(1, 1)", easing: EASE.out },
      { offset: 0.1, transform: "translateY(1%) scale(1.03, 0.97)", easing: EASE.out },
      { offset: 0.32, transform: `translateY(-${lift}%) scale(0.97, 1.04)`, easing: EASE.fall },
      { offset: 0.52, transform: "translateY(0%) scale(1.03, 0.97)", easing: EASE.out },
      { offset: 0.72, transform: "translateY(0%) scale(1, 1)" },
      { offset: 1, transform: "translateY(0%) scale(1, 1)" },
    ],
  },
  {
    layer: "sway",
    duration: 1300,
    keyframes: [
      { offset: 0, transform: "rotate(0deg)" },
      { offset: 0.16, transform: "rotate(0deg)", easing: EASE.out },
      { offset: 0.34, transform: `rotate(${deg(tilt * tempo.side)})`, easing: EASE.inOut },
      { offset: 0.6, transform: `rotate(${deg(-tilt * 0.5 * tempo.side)})`, easing: EASE.inOut },
      { offset: 0.84, transform: "rotate(0deg)" },
      { offset: 1, transform: "rotate(0deg)" },
    ],
  },
];

/** How long a Bot that needs you keeps hopping for attention before it only blinks. */
export const NAG_FOR = 120_000;

const pose = (layer: MotionLayer, transform: string): Clip => ({ layer, keyframes: [{ transform }], duration: MORPH, holds: true });

export const STATE_MOTION: Readonly<Record<AvatarState, StateMotion>> = {
  idle: {
    expression: "neutral",
    beats: (tier) =>
      tier === "row"
        ? {
            gap: [2600, 5200],
            next: (t) => blinkFor("row", t, 0.15),
          }
        : {
            gap: [1500, 3400],
            next: (t) => pick(t, [
              [36, () => [blink()]],
              [10, () => [blink(true)]],
              [24, () => (t.random() < 0.5 ? [glance(t), blink()] : [glance(t)])],
              [18, () => [lean(t, 3, 2400 * t.rate), trail(t, 7, 2400 * t.rate)]],
              [12, () => [breath(t.rate), blinks(t, 0.2)]],
            ] as const)(),
          },
  },
  working: {
    expression: "focused",
    clips: (t, tier) => {
      const bob: Clip = {
        layer: "body",
        duration: 820 * t.rate,
        iterations: Number.POSITIVE_INFINITY,
        phased: t.phase,
        keyframes: [
          { offset: 0, transform: "translateY(0%) scale(1, 1)", easing: EASE.out },
          { offset: 0.38, transform: "translateY(-3.5%) scale(0.98, 1.025)", easing: EASE.fall },
          { offset: 0.78, transform: "translateY(0%) scale(1.03, 0.97)", easing: EASE.out },
          { offset: 1, transform: "translateY(0%) scale(1, 1)" },
        ],
      };
      if (tier === "row") return [bob];
      return [
        bob,
        {
          layer: "sway",
          duration: 1640 * t.rate,
          iterations: Number.POSITIVE_INFINITY,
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
          iterations: Number.POSITIVE_INFINITY,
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
          iterations: Number.POSITIVE_INFINITY,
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
    beats: (tier) => ({ gap: [3200, 6000], next: (t) => blinkFor(tier, t, 0.1) }),
  },
  "needs-you": {
    expression: "attentive",
    clips: (_t, tier) => (tier === "row" ? [] : [pose("gaze", "translate(0%, -5%)")]),
    beats: (tier) => ({
      gap: tier === "row" ? [2400, 4800] : [1600, 3200],
      // It calls for you now and then, then calms down (a card can wait for days): blinks only.
      next: (t, since) => (since < NAG_FOR && t.random() < (tier === "row" ? 0.18 : 0.3) ? hey(t, tier === "row" ? 5 : 6, tier === "row" ? 4 : 5) : blinkFor(tier, t, 0.15)),
    }),
  },
  done: {
    expression: "happy",
    hold: { ms: 1800, then: "idle" },
    clips: (t, tier) => {
      const hop: Clip = {
        layer: "body",
        duration: 1000,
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
      const twirl: Clip = {
        layer: "sway",
        duration: 1000,
        keyframes: [
          { offset: 0, transform: "rotate(0deg)" },
          { offset: 0.14, transform: "rotate(0deg)", easing: EASE.out },
          { offset: 0.4, transform: `rotate(${deg(-8 * t.side)})`, easing: EASE.inOut },
          { offset: 0.66, transform: `rotate(${deg(3 * t.side)})`, easing: EASE.out },
          { offset: 1, transform: "rotate(0deg)" },
        ],
      };
      if (tier === "row") return [hop, twirl];
      return [
        hop,
        twirl,
        pose("gaze", "translate(0%, -2%)"),
        {
          layer: "limb",
          duration: 1000,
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
  failed: {
    // Something went wrong and it stays that way until the app says otherwise: a slump to one side,
    // eyes a little down, and slow blinks. Calm, not alarming; `needs-you` is the one that calls.
    expression: "sad",
    clips: (t, tier) => {
      const slump = { ...pose("sway", `rotate(${deg(3 * t.side)})`), duration: 700 };
      if (tier === "row") return [slump];
      return [slump, { ...pose("gaze", "translate(0%, 3%)"), duration: 700 }, { ...pose("limb", `rotate(${deg(-8 * t.side)})`), duration: 700 }];
    },
    beats: (tier) => ({ gap: [3000, 6000], next: (t) => blinkFor(tier, t, 0.1) }),
  },
  asleep: {
    expression: "sleepy",
    clips: (t, tier) => {
      const breathe: Clip = {
        layer: "body",
        duration: 5600 * t.rate,
        iterations: 3,
        keyframes: [
          { transform: "translateY(0%) scale(1, 1)", easing: EASE.sine },
          { offset: 0.5, transform: "translateY(0.8%) scale(1.02, 0.98)", easing: EASE.sine },
          { transform: "translateY(0%) scale(1, 1)" },
        ],
      };
      const slump = { ...pose("sway", `rotate(${deg(6 * t.side)})`), duration: 900 };
      if (tier === "row") return [breathe, slump];
      return [breathe, slump, { ...pose("gaze", "translate(0%, 3%)"), duration: 900 }, { ...pose("limb", `rotate(${deg(-14 * t.side)})`), duration: 900 }];
    },
  },
};

/** Where the `react` layer pivots, in grid units: the base, so a pop or a nod squashes on the ground. */
export const REACT_PIVOT = [24, 42] as const;
const SPIN_LIFT = +(framePct(REACT_PIVOT[1]) - framePct(24)).toFixed(2);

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
    // The react layer pivots at the base (REACT_PIVOT); the turn is about the centre, lifting a little.
    keyframes: [
      { offset: 0, transform: `translateY(-${SPIN_LIFT}%) rotate(0deg) translateY(${SPIN_LIFT}%)`, easing: EASE.inOut },
      { offset: 0.5, transform: `translateY(-${SPIN_LIFT + 8}%) rotate(180deg) translateY(${SPIN_LIFT}%)`, easing: EASE.inOut },
      { offset: 1, transform: `translateY(-${SPIN_LIFT}%) rotate(360deg) translateY(${SPIN_LIFT}%)` },
    ],
  },
} as const satisfies Readonly<Record<string, { readonly face: ExpressionName; readonly duration: number; readonly keyframes: ReadonlyArray<Keyframe> }>>;

export type AvatarReaction = keyof typeof REACTIONS;

/** What a click on a large avatar plays, in turn: mostly a hop or a nod, now and then a spin. */
export const POKES: ReadonlyArray<AvatarReaction> = ["hop", "nod", "hop", "spin"];

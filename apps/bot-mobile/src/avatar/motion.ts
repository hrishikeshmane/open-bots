// Copied from packages/bot-ui/src/avatar/motion.ts by apps/bot-mobile/scripts/sync-avatar-art.mjs. Do not edit.
/**
 * How the characters move, as data: the generator (./generate.mjs) turns it into Lottie segments
 * and the still drawing (./still.ts) reads each state's pose from it.
 *
 * A state is a pose it holds, plus what plays in it:
 * - `intro` plays once as the state begins (done's hop, a worried shake);
 * - `loop` repeats for as long as the state lasts (only `working` has one);
 * - `beats` are short gestures (a blink, a look, a bob) with a seeded rest between them, during
 *   which nothing plays at all, so a resting avatar costs nothing.
 * The generator adds an `enter` segment per state (the rest pose to the state's pose); played
 * backwards it leaves the state, so every change of state passes through the rest pose.
 *
 * Values are in the family's grid units (a pixel character's cells, a flat one's 40-unit grid),
 * +y down. Both families ease. The pixel family plays 24 frames a second and every frame is
 * snapped (`snap`): moves land on whole cells, a squash on whole cells of the grid, a turn on a
 * quarter, and the frame holds until the next one, so the art never leaves the grid. The flat
 * family is drawn at 60 and never snaps.
 */
import type { AvatarFamily } from "@open-bots/bot-kit/domain";

export const AVATAR_STATES = ["idle", "working", "needs-you", "done", "asleep", "failed"] as const;
export type AvatarState = (typeof AVATAR_STATES)[number];

export const AVATAR_REACTIONS = ["pop", "nod", "hop", "wiggle", "spin"] as const;
export type AvatarReaction = (typeof AVATAR_REACTIONS)[number];

/** What a click on a large avatar plays, in turn: mostly a hop or a nod, now and then a spin. */
export const POKES: ReadonlyArray<AvatarReaction> = ["hop", "nod", "hop", "spin"];

/** `row`: 20–47px (sidebar rows, the chat header). `full`: 48px and up. */
export type Tier = "row" | "full";

/** How long `needs-you` keeps calling for you before it only blinks (a card can wait for days). */
export const NAG_FOR = 120_000;

export type Ease = "out" | "inOut" | "sine" | "fall" | "linear" | "step";

/** theme.css --ease-out and --ease-in-out, a sine, and gravity, as cubic-bezier control points. */
export const EASES: Readonly<Record<Exclude<Ease, "step">, readonly [number, number, number, number]>> = {
  out: [0.23, 1, 0.32, 1],
  inOut: [0.77, 0, 0.175, 1],
  sine: [0.37, 0, 0.63, 1],
  fall: [0.55, 0, 1, 0.45],
  linear: [0, 0, 1, 1],
};

/** `happy` is two arcs (two carets in the pixel family); every other eye is the character's own eye, resized. `half` is a blink on its way. */
export type EyeName = "open" | "half" | "shut" | "wide" | "low" | "dash" | "happy";

export interface Pose {
  /** The body's offset. */
  readonly x: number;
  readonly y: number;
  /** The body's scale about the middle of its base. */
  readonly sx: number;
  readonly sy: number;
  /** A lean, and a full turn, in degrees about the body's centre. */
  readonly rot: number;
  readonly spin: number;
  /** Where the eyes look: their offset on the body. */
  readonly lookX: number;
  readonly lookY: number;
  readonly eye: EyeName;
}

export const REST: Pose = { x: 0, y: 0, sx: 1, sy: 1, rot: 0, spin: 0, lookX: 0, lookY: 0, eye: "open" };

/** A pose at `at` ms; fields it leaves out are the state's pose. `ease` shapes the way to the next key. */
export type Key = Partial<Pose> & { readonly at: number; readonly ease?: Ease };

/**
 * A gesture: tracks of keys, each track moving its own fields. Without a key at 0 a track starts
 * from the state's pose; without one at `ms` it ends there (a loop ends where it began).
 */
export interface Clip {
  readonly ms: number;
  readonly tracks: ReadonlyArray<ReadonlyArray<Key>>;
}

export interface Beats {
  /** The rest after each beat, in ms (times the Bot's own rate). */
  readonly gap: readonly [number, number];
  /** [weight, clip]; a `nag` clip is picked only during the state's first NAG_FOR ms. */
  readonly picks: ReadonlyArray<readonly [number, string, "nag"?]>;
}

export interface StateMotion {
  readonly pose: Partial<Pose>;
  readonly intro?: string;
  readonly loop?: string;
  readonly beats?: Readonly<Record<Tier, Beats>>;
}

/** A passing state: after `ms` it shows `then` (./machine.ts). */
export const HOLDS: Readonly<Partial<Record<AvatarState, { readonly ms: number; readonly then: AvatarState }>>> = { done: { ms: 1800, then: "idle" } };

/** An eye as a resize of the character's own: factors of its width and height, shifts in grid units. */
export interface EyeBox {
  readonly w: number;
  readonly h: number;
  /** Down. */
  readonly dy: number;
  /** Away from the nose, so a wider eye grows outward. */
  readonly out: number;
}

/** What a snapped family's frames land on: grid units for moves and looks, a scale step, degrees for a turn. */
export interface Snap {
  readonly cell: number;
  readonly scale: number;
  readonly turn: number;
}

export interface FamilyMotion {
  readonly fps: number;
  /** Every frame sampled from the eased keys and snapped, held until the next frame; null draws the curve itself. */
  readonly snap: Snap | null;
  /** Room around the art for motion past the avatar's box, in grid units. */
  readonly margin: number;
  /** Leaving a state plays its `enter` backwards first. */
  readonly leaves: boolean;
  /**
   * Else, leaving plays this in the old state's pose (a snapped family shuts its eyes), and the next
   * `enter` begins where it ends: a change of state is one blink, and what moves, moves unseen.
   */
  readonly leave?: (pose: Pose) => Clip;
  readonly eyes: Readonly<Record<Exclude<EyeName, "happy">, EyeBox>>;
  readonly enter: (pose: Pose) => Clip;
  readonly clips: Readonly<Record<string, Clip>>;
  readonly states: Readonly<Record<AvatarState, StateMotion>>;
  readonly reactions: Readonly<Record<AvatarReaction, Clip>>;
}

const both = (beats: Beats): Readonly<Record<Tier, Beats>> => ({ row: beats, full: beats });

/** One frame of the pixel family, in ms. */
const F = 1000 / 24;

/** A pixel blink from `at`: the lid comes down in two frames, rests a frame, and snaps up, as eyes do. */
const lidsAt = (at: number): ReadonlyArray<Key> => [{ at, eye: "half" }, { at: at + F, eye: "shut" }, { at: at + 3 * F }];

/** A pixel face a gesture wears: on at once, off as it ends. */
const wear = (eye: EyeName, ms: number): ReadonlyArray<Key> => [{ at: 0, eye }, { at: ms - 2 * F }];

/**
 * A hop of `height` cells from `at`: a squash to load it, a stretch on the way up, a squash as it
 * lands, then it settles. Snapped, each of those is a whole cell.
 */
const hopAt = (at: number, height: number, ms: number): ReadonlyArray<Key> => [
  { at, ease: "out" },
  { at: at + ms * 0.16, sx: 1.08, sy: 0.92, ease: "out" },
  { at: at + ms * 0.46, y: -height, sx: 0.96, sy: 1.06, ease: "fall" },
  { at: at + ms * 0.72, sx: 1.08, sy: 0.92, ease: "out" },
  { at: at + ms * 0.9, sx: 1, sy: 1 },
];

const PIXEL: FamilyMotion = {
  fps: 24,
  snap: { cell: 1, scale: 1 / 24, turn: 90 },
  margin: 4,
  leaves: false,
  // A change of state is one blink: the old face closes in two steps, and behind the closed lids the
  // look moves to the new pose; then the new face opens in two.
  leave: () => ({ ms: 2 * F, tracks: [[{ at: 0 }, { at: F, eye: "half" }, { at: 2 * F, eye: "shut" }]] }),
  eyes: {
    open: { w: 1, h: 1, dy: 0, out: 0 },
    half: { w: 1, h: 2 / 3, dy: 0.5, out: 0 },
    shut: { w: 1, h: 1 / 3, dy: 1, out: 0 },
    wide: { w: 1, h: 4 / 3, dy: -0.5, out: 0 },
    low: { w: 1, h: 2 / 3, dy: 0.5, out: 0 },
    dash: { w: 1.5, h: 1 / 3, dy: 1, out: 0.5 },
  },
  enter: (pose) => ({
    ms: 5 * F,
    tracks: [
      // Open eyes open in steps (half, open, then wide); a face of its own (happy, low, a dash) shows as the lids part.
      pose.eye === "open" || pose.eye === "wide" ? [{ at: 0, eye: "shut" }, { at: 2 * F, eye: "half" }, { at: 3 * F, eye: "open" }, ...(pose.eye === "wide" ? [{ at: 4 * F, eye: "wide" as const }] : [])] : [{ at: 0, eye: "shut" }, { at: 2 * F, eye: pose.eye }],
      [{ at: 0, x: 0, y: 0, sx: 1, sy: 1, rot: 0, spin: 0, lookX: 0, lookY: 0, ease: "out" }, { at: 2 * F, x: pose.x, y: pose.y, sx: pose.sx, sy: pose.sy, rot: pose.rot, spin: pose.spin, lookX: pose.lookX, lookY: pose.lookY }],
    ],
  }),
  clips: {
    blink: { ms: 4 * F, tracks: [lidsAt(0)] },
    "blink-twice": { ms: 10 * F, tracks: [[...lidsAt(0), ...lidsAt(6 * F)]] },
    // A row's blink (20 to 47 px): a half lid is a pixel or two there and does not read, and every
    // step repaints the avatar, so a sidebar of them shuts and opens in one step each.
    "blink-small": { ms: 3 * F, tracks: [[{ at: 0, eye: "shut" }, { at: 2 * F }]] },
    "blink-twice-small": { ms: 7 * F, tracks: [[{ at: 0, eye: "shut" }, { at: 2 * F }, { at: 4 * F, eye: "shut" }, { at: 6 * F }]] },
    "look-down": { ms: 1100, tracks: [[{ at: 0, ease: "inOut" }, { at: 160, lookY: 1 }, { at: 900, lookY: 1, ease: "inOut" }]] },
    "look-left": { ms: 1100, tracks: [[{ at: 0, ease: "inOut" }, { at: 160, lookX: -1 }, { at: 900, lookX: -1, ease: "inOut" }]] },
    "look-right": { ms: 1100, tracks: [[{ at: 0, ease: "inOut" }, { at: 160, lookX: 1 }, { at: 900, lookX: 1, ease: "inOut" }]] },
    bob: { ms: 640, tracks: [hopAt(0, 1.4, 640)] },
    breath: { ms: 2000, tracks: [[{ at: 0, ease: "sine" }, { at: 1000, sx: 0.97, sy: 1.04, ease: "sine" }]] },
    // Reads along a line and back, with a small bob each time it turns. It loops for as long as a
    // Bot works, so it moves little: a cell up and down, no squash.
    think: {
      ms: 2000,
      tracks: [
        [{ at: 0, lookX: -1, lookY: 1 }, { at: 700, lookX: -1, lookY: 1, ease: "inOut" }, { at: 900, lookX: 1, lookY: 1 }, { at: 1700, lookX: 1, lookY: 1, ease: "inOut" }, { at: 1900, lookX: -1, lookY: 1 }],
        [{ at: 600, y: 0, ease: "out" }, { at: 720, y: -1, ease: "fall" }, { at: 880, y: 0 }, { at: 1600, y: 0, ease: "out" }, { at: 1720, y: -1, ease: "fall" }, { at: 1880, y: 0 }],
      ],
    },
    hey: { ms: 760, tracks: [hopAt(0, 3, 640)] },
    cheer: { ms: 1100, tracks: [[...hopAt(0, 4, 720), ...hopAt(720, 1.4, 360)]] },
    shake: { ms: 520, tracks: [[{ at: 0, ease: "sine" }, { at: 80, x: -1, ease: "sine" }, { at: 200, x: 1, ease: "sine" }, { at: 320, x: -1, ease: "sine" }, { at: 430, x: 0.6, ease: "sine" }]] },
    doze: { ms: 3200, tracks: [[{ at: 0, ease: "sine" }, { at: 1600, sx: 1.03, sy: 0.96, ease: "sine" }]] },
  },
  states: {
    idle: {
      pose: {},
      beats: {
        row: { gap: [2600, 5200], picks: [[60, "blink-small"], [12, "blink-twice-small"], [14, "look-left"], [14, "look-right"]] },
        full: { gap: [1500, 3400], picks: [[36, "blink"], [10, "blink-twice"], [14, "look-left"], [14, "look-right"], [12, "bob"], [14, "breath"]] },
      },
    },
    working: { pose: { lookX: -1, lookY: 1 }, loop: "think" },
    "needs-you": {
      pose: { eye: "wide" },
      intro: "hey",
      beats: {
        row: { gap: [2400, 4800], picks: [[20, "hey", "nag"], [80, "blink-small"]] },
        full: { gap: [1600, 3200], picks: [[30, "hey", "nag"], [70, "blink"]] },
      },
    },
    done: { pose: { eye: "happy" }, intro: "cheer" },
    asleep: { pose: { eye: "dash", lookY: 1 }, beats: both({ gap: [600, 1400], picks: [[1, "doze"]] }) },
    failed: { pose: { eye: "low", lookY: 1 }, intro: "shake", beats: { row: { gap: [3000, 6000], picks: [[1, "blink-small"]] }, full: { gap: [3000, 6000], picks: [[1, "blink"]] } } },
  },
  reactions: {
    pop: { ms: 420, tracks: [wear("wide", 420), [{ at: 0, ease: "out" }, { at: 110, sx: 0.92, sy: 0.92, ease: "out" }, { at: 260, sx: 1.08, sy: 1.08, ease: "sine" }]] },
    nod: { ms: 620, tracks: [wear("happy", 620), [{ at: 0, ease: "sine" }, { at: 130, y: 1, ease: "sine" }, { at: 290, y: 0, ease: "sine" }, { at: 420, y: 1, ease: "sine" }]] },
    hop: { ms: 720, tracks: [wear("happy", 720), hopAt(0, 4, 680)] },
    wiggle: { ms: 560, tracks: [wear("shut", 560), [{ at: 0, ease: "sine" }, { at: 90, x: -1, ease: "sine" }, { at: 210, x: 1, ease: "sine" }, { at: 330, x: -1, ease: "sine" }, { at: 440, x: 0.6, ease: "sine" }]] },
    // A quarter turn at a time (a square grid turned 90° is still on the grid), eased, over a little hop.
    spin: {
      ms: 760,
      tracks: [wear("happy", 760), [{ at: 0, spin: 0, ease: "inOut" }, { at: 620, spin: 360 }, { at: 760, spin: 360 }], [{ at: 0, ease: "out" }, { at: 300, y: -2, ease: "fall" }, { at: 620, y: 0 }]],
    },
  },
};

/** A blink: shut in 75ms, held 30ms, open again by 260ms. */
const blinkAt = (at: number): ReadonlyArray<Key> => [{ at, ease: "fall" }, { at: at + 75, eye: "shut" }, { at: at + 105, eye: "shut", ease: "out" }, { at: at + 260 }];

/** A face a flat gesture wears: in by 90ms, held, and back as the gesture ends. */
const face = (eye: EyeName, ms: number): ReadonlyArray<Key> => [{ at: 0, ease: "out" }, { at: 90, eye }, { at: ms - 150, eye, ease: "out" }];

/** One busy bob starting at `at`: up with a stretch, down with a squash. */
const bobAt = (at: number): ReadonlyArray<Key> => [
  { at, y: 0, sx: 1, sy: 1, ease: "out" },
  { at: at + 312, y: -1.4, sx: 0.98, sy: 1.025, ease: "fall" },
  { at: at + 640, y: 0, sx: 1.03, sy: 0.97, ease: "out" },
];

const FLAT: FamilyMotion = {
  fps: 60,
  snap: null,
  margin: 8,
  leaves: true,
  eyes: {
    open: { w: 1, h: 1, dy: 0, out: 0 },
    half: { w: 1.05, h: 0.55, dy: 0.25, out: 0 },
    shut: { w: 1.1, h: 0.17, dy: 0.5, out: 0 },
    wide: { w: 1.14, h: 1.14, dy: -0.3, out: 0 },
    low: { w: 1, h: 0.64, dy: 1.6, out: 0 },
    dash: { w: 1.3, h: 0.17, dy: 1.4, out: 0.3 },
  },
  enter: (pose) => ({ ms: 220, tracks: [[{ at: 0, ...REST, ease: "out" }, { at: 220, ...pose }]] }),
  clips: {
    blink: { ms: 260, tracks: [blinkAt(0)] },
    "blink-twice": { ms: 610, tracks: [[...blinkAt(0), ...blinkAt(350)]] },
    "slow-blink": { ms: 460, tracks: [[{ at: 0, ease: "fall" }, { at: 130, eye: "shut" }, { at: 230, eye: "shut", ease: "out" }]] },
    "look-left": { ms: 1100, tracks: [[{ at: 0, ease: "inOut" }, { at: 200, lookX: -1.8 }, { at: 820, lookX: -1.8, ease: "inOut" }]] },
    "look-right": { ms: 1100, tracks: [[{ at: 0, ease: "inOut" }, { at: 200, lookX: 1.8 }, { at: 820, lookX: 1.8, ease: "inOut" }]] },
    breath: { ms: 2400, tracks: [[{ at: 0, ease: "sine" }, { at: 1200, sx: 0.985, sy: 1.03, ease: "sine" }]] },
    "lean-left": { ms: 2400, tracks: [[{ at: 0, ease: "inOut" }, { at: 700, rot: -3 }, { at: 1500, rot: -3, ease: "inOut" }]] },
    "lean-right": { ms: 2400, tracks: [[{ at: 0, ease: "inOut" }, { at: 700, rot: 3 }, { at: 1500, rot: 3, ease: "inOut" }]] },
    // Two bobs to one sway, while the eyes read along a line and flick back.
    busy: {
      ms: 1650,
      tracks: [
        [...bobAt(0), ...bobAt(825)],
        [{ at: 0, rot: -2, ease: "sine" }, { at: 825, rot: 2, ease: "sine" }],
        [{ at: 0, lookX: -2, lookY: 0.8, ease: "inOut" }, { at: 1020, lookX: 2, lookY: 0.8 }, { at: 1220, lookX: 2, lookY: 0.8, ease: "out" }, { at: 1420, lookX: -2, lookY: 0.8 }],
      ],
    },
    hey: {
      ms: 640,
      tracks: [[{ at: 0, ease: "out" }, { at: 120, y: 0.6, sx: 1.04, sy: 0.95, ease: "out" }, { at: 300, y: -3.2, sx: 0.97, sy: 1.04, ease: "fall" }, { at: 480, y: 0, sx: 1.05, sy: 0.95, ease: "out" }]],
    },
    cheer: {
      ms: 1000,
      tracks: [
        [
          { at: 0, ease: "out" },
          { at: 140, y: 0.8, sx: 1.07, sy: 0.92, ease: "out" },
          { at: 400, y: -6.4, sx: 0.95, sy: 1.06, ease: "fall" },
          { at: 620, y: 0, sx: 1.07, sy: 0.93, ease: "out" },
          { at: 800, y: -0.8, sx: 0.99, sy: 1.01, ease: "fall" },
          { at: 900, y: 0, sx: 1.01, sy: 0.99, ease: "out" },
        ],
        [{ at: 0 }, { at: 140, rot: 0, ease: "out" }, { at: 400, rot: -8, ease: "inOut" }, { at: 660, rot: 3, ease: "out" }],
      ],
    },
    shake: {
      ms: 560,
      tracks: [[{ at: 0, ease: "sine" }, { at: 100, x: -1.6, ease: "sine" }, { at: 220, x: 1.4, ease: "sine" }, { at: 330, x: -0.9, ease: "sine" }, { at: 430, x: 0.5, ease: "sine" }]],
    },
    snooze: { ms: 3200, tracks: [[{ at: 0, ease: "sine" }, { at: 1600, y: 0.3, sx: 1.02, sy: 0.98, ease: "sine" }]] },
  },
  states: {
    idle: {
      pose: {},
      beats: {
        row: { gap: [2600, 5200], picks: [[70, "blink"], [10, "blink-twice"], [10, "look-left"], [10, "look-right"]] },
        full: { gap: [1500, 3400], picks: [[36, "blink"], [10, "blink-twice"], [12, "look-left"], [12, "look-right"], [18, "breath"], [6, "lean-left"], [6, "lean-right"]] },
      },
    },
    working: { pose: { eye: "low", lookX: -2, lookY: 0.8, rot: -2 }, loop: "busy" },
    "needs-you": {
      pose: { eye: "wide", lookY: -1.2 },
      intro: "hey",
      beats: {
        row: { gap: [2400, 4800], picks: [[18, "hey", "nag"], [82, "blink"]] },
        full: { gap: [1600, 3200], picks: [[30, "hey", "nag"], [70, "blink"]] },
      },
    },
    done: { pose: { eye: "happy" }, intro: "cheer" },
    asleep: { pose: { eye: "dash", lookY: 2, rot: 6 }, beats: both({ gap: [900, 1600], picks: [[1, "snooze"]] }) },
    failed: { pose: { eye: "low", lookY: 2, rot: 3 }, intro: "shake", beats: both({ gap: [3000, 6000], picks: [[1, "slow-blink"]] }) },
  },
  reactions: {
    pop: {
      ms: 420,
      tracks: [
        [{ at: 0, ease: "out" }, { at: 126, sx: 0.9, sy: 0.9, ease: "out" }, { at: 273, sx: 1.08, sy: 1.08, ease: "sine" }],
        face("wide", 420),
      ],
    },
    nod: {
      ms: 620,
      tracks: [
        [{ at: 0, ease: "out" }, { at: 136, y: 1.6, sx: 1.02, sy: 0.96, ease: "sine" }, { at: 298, y: 0, sx: 1, sy: 1, ease: "out" }, { at: 422, y: 1, sx: 1.01, sy: 0.98, ease: "sine" }],
        face("happy", 620),
      ],
    },
    hop: {
      ms: 640,
      tracks: [
        [{ at: 0, ease: "out" }, { at: 96, y: 0.8, sx: 1.06, sy: 0.92, ease: "out" }, { at: 288, y: -5.6, sx: 0.96, sy: 1.05, ease: "fall" }, { at: 448, y: 0, sx: 1.05, sy: 0.95, ease: "out" }],
        face("happy", 640),
      ],
    },
    wiggle: {
      ms: 520,
      tracks: [
        [{ at: 0, ease: "sine" }, { at: 104, rot: -7, ease: "sine" }, { at: 218, rot: 6, ease: "sine" }, { at: 322, rot: -4, ease: "sine" }, { at: 416, rot: 2, ease: "sine" }],
        face("low", 520),
      ],
    },
    spin: {
      ms: 760,
      tracks: [
        [{ at: 0, spin: 0, rot: 0, ease: "inOut" }, { at: 380, spin: 180, rot: 0, ease: "inOut" }, { at: 760, spin: 360, rot: 0 }],
        [{ at: 0, ease: "inOut" }, { at: 380, y: -3.2, ease: "inOut" }],
        face("happy", 760),
      ],
    },
  },
};

export const MOTION: Readonly<Record<AvatarFamily, FamilyMotion>> = { pixel: PIXEL, flat: FLAT };

/** The pose a state holds: its still frame. */
export const poseOf = (family: AvatarFamily, state: AvatarState | null): Pose => (state === null ? REST : { ...REST, ...MOTION[family].states[state].pose });

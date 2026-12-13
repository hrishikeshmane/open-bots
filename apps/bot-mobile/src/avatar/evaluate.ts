/**
 * A character's animation at a frame, as what the phone's svg draws: the Lottie player's work for
 * the few properties OpenBots' animations move (./tracks.ts, compiled from the files bot-web plays).
 * Pure: (character, frame) in, transforms, eye rects and opacities out.
 *
 * It follows lottie-web: a key holds until the next one (`h`) or eases to it on its cubic-bezier
 * (`o`, `i`); before the first key a property has the first key's value, after the last the last's.
 * A group's matrix is translate(p) · rotate(r) · scale(s / 100) · translate(-a).
 */
import { MOTION, type AvatarState } from "./motion.ts";
import { CHARACTER_ART, FAMILY_TRACKS, type ArtRect, type CharacterArt, type FamilyTracks } from "./tracks";

/** One property, resolved for one character: its key times, eases and values. */
interface Track {
  readonly times: ReadonlyArray<number>;
  /** Per key: null holds; else a cubic-bezier to the next key. */
  readonly eases: ReadonlyArray<readonly [number, number, number, number] | null>;
  readonly values: ReadonlyArray<ReadonlyArray<number>>;
}

type Tracks = Readonly<Record<string, Track>>;

const resolved = new Map<string, Tracks>();

function tracksOf(shape: string): Tracks {
  let tracks = resolved.get(shape);
  if (tracks !== undefined) return tracks;
  const art = artOf(shape);
  const family: FamilyTracks = FAMILY_TRACKS[art.family];
  const out: Record<string, Track> = {};
  for (const [name, shared] of Object.entries(family.tracks)) {
    const own = art.tracks?.[name];
    const index = own?.i ?? shared.i;
    const palette = own?.v ?? shared.v;
    // A property only some characters have (the glints): absent for this one.
    if (index === undefined || palette === undefined) continue;
    const times = family.times[shared.t]!;
    out[name] = {
      times,
      eases: times.map((_, key) => {
        const ease = shared.e?.[key] ?? -1;
        return ease === -1 ? null : family.eases[ease]!;
      }),
      values: index.map((at) => palette[at]!),
    };
  }
  tracks = out;
  resolved.set(shape, tracks);
  return tracks;
}

export function artOf(shape: string): CharacterArt {
  const art = CHARACTER_ART[shape];
  if (art === undefined) throw new Error(`no avatar character called ${shape}`);
  return art;
}

/** A cubic-bezier ease (x1, y1, x2, y2) at progress `x`: the curve's y where its x is `x` (bot-ui lottie.ts `easeAt`). */
export function easeAt([x1, y1, x2, y2]: readonly [number, number, number, number], x: number): number {
  const at = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let [low, high] = [0, 1];
  for (let i = 0; i < 40; i += 1) {
    const mid = (low + high) / 2;
    if (at(x1, x2, mid) < x) low = mid;
    else high = mid;
  }
  return at(y1, y2, (low + high) / 2);
}

/** A track's value at `frame`. */
export function valueAt(track: Track, frame: number): ReadonlyArray<number> {
  const { times, values } = track;
  if (frame <= times[0]!) return values[0]!;
  // The last key at or before the frame.
  let [low, high] = [0, times.length - 1];
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (times[mid]! <= frame) low = mid;
    else high = mid - 1;
  }
  const ease = track.eases[low];
  if (low === times.length - 1 || ease === null || ease === undefined) return values[low]!;
  const [from, to] = [values[low]!, values[low + 1]!];
  const k = easeAt(ease, (frame - times[low]!) / (times[low + 1]! - times[low]!));
  return from.map((value, axis) => value + (to[axis]! - value) * k);
}

/** A 2D affine matrix [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}

export const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scale = (x: number, y: number): Matrix => [x, 0, 0, y, 0, 0];
export function rotate(degrees: number): Matrix {
  const radians = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  return [cos, sin, -sin, cos, 0, 0];
}

/** A Lottie group transform: translate(p) · rotate(r) · scale(s / 100) · translate(-a). */
function groupMatrix(p: readonly [number, number], r: number, s: readonly [number, number], a: readonly [number, number]): Matrix {
  return [translate(p[0], p[1]), rotate(r), scale(s[0] / 100, s[1] / 100), translate(-a[0], -a[1])].reduce(multiply);
}

/** What the svg draws at a frame, in the animation's canvas units. */
export interface AvatarFrame {
  /** The spin group (it also carries the canvas's margin). */
  readonly spin: Matrix;
  /** The body's move, lean and squash, inside `spin`. */
  readonly rig: Matrix;
  /** The look and the eyes' tilt, inside `rig`. */
  readonly eyes: Matrix;
  /** The two eyes, inside `eyes`. */
  readonly rects: readonly [ArtRect, ArtRect];
  /** Opacities, 0 to 1: the open eyes, the happy ones, the glints. */
  readonly open: number;
  readonly happy: number;
  readonly glint: number;
}

const pair = (value: ReadonlyArray<number>): readonly [number, number] => [value[0]!, value[1] ?? value[0]!];

function rectAt(tracks: Tracks, side: "left" | "right", frame: number): ArtRect {
  const [px, py] = pair(valueAt(tracks[`${side}.p`]!, frame));
  const [w, h] = pair(valueAt(tracks[`${side}.s`]!, frame));
  const r = valueAt(tracks[`${side}.r`]!, frame)[0]!;
  // lottie-web rounds a rect's corners by at most half its shorter side.
  return { x: px - w / 2, y: py - h / 2, w, h, r: Math.min(r, w / 2, h / 2) };
}

/** Every animated property of `shape` at `frame`, by its name in ./tracks.ts, as the Lottie file gives it (the tests compare the two). */
export function valuesAt(shape: string, frame: number): Readonly<Record<string, ReadonlyArray<number>>> {
  return Object.fromEntries(Object.entries(tracksOf(shape)).map(([name, track]) => [name, valueAt(track, frame)]));
}

/** `shape` at `frame` of its animation. */
export function frameOf(shape: string, frame: number): AvatarFrame {
  const tracks = tracksOf(shape);
  const one = (name: string) => valueAt(tracks[name]!, frame)[0]!;
  const two = (name: string) => pair(valueAt(tracks[name]!, frame));
  return {
    spin: groupMatrix(two("spin.p"), one("spin.r"), [100, 100], two("spin.a")),
    rig: groupMatrix([one("rig.px"), one("rig.py")], one("rig.r"), two("rig.s"), two("rig.a")),
    eyes: groupMatrix([one("eyes.px"), one("eyes.py")], one("eyes.r"), [100, 100], two("eyes.a")),
    rects: [rectAt(tracks, "left", frame), rectAt(tracks, "right", frame)],
    open: one("open.o") / 100,
    happy: one("happy.o") / 100,
    glint: tracks["glint.o"] === undefined ? 0 : one("glint.o") / 100,
  };
}

/** A family's segments by name, from the animation's markers. */
export function markersOf(family: "pixel" | "flat"): ReadonlyMap<string, { readonly from: number; readonly frames: number }> {
  let markers = markerTables.get(family);
  if (markers === undefined) {
    markers = new Map(FAMILY_TRACKS[family].segments.map(([name, from, frames]) => [name, { from, frames }]));
    markerTables.set(family, markers);
  }
  return markers;
}

const markerTables = new Map<string, ReadonlyMap<string, { readonly from: number; readonly frames: number }>>();

/** The frame that holds a state's pose (bot-ui performer.ts `poseFrame`): the end of its `enter`; null is the rest pose. */
export function poseFrameOf(family: "pixel" | "flat", state: AvatarState | null): number {
  const enter = markersOf(family).get(`${state ?? "idle"}/enter`);
  if (enter === undefined) throw new Error(`no ${family} segment for ${state ?? "idle"}`);
  return state === null ? enter.from + (MOTION[family].leaves ? 0 : enter.frames) : enter.from + enter.frames;
}

/** The last frame in `changes` (sorted) at or before `frame`: the frame whose drawing `frame` holds (bot-ui player.ts `heldFrom`). */
export function heldFrom(changes: ReadonlyArray<number>, frame: number): number {
  let [low, high] = [0, changes.length - 1];
  if (high < 0 || frame < changes[0]!) return frame;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (changes[mid]! <= frame) low = mid;
    else high = mid - 1;
  }
  return changes[low]!;
}

/** An svg `matrix(…)` for react-native-svg's `transform`, or undefined for none. */
export function matrixText(m: Matrix): string | undefined {
  if (m.every((value, index) => Math.abs(value - IDENTITY[index]!) < 1e-9)) return undefined;
  return `matrix(${m.map((value) => +value.toFixed(5)).join(" ")})`;
}

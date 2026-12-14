/**
 * Builds a character's Lottie animation from ./characters.ts and ./motion.ts. Pure data in, plain
 * JSON out: ./generate.mjs writes the result to ./generated, and nobody edits those files.
 *
 * One animation per character holds every state: its timeline is a row of named segments
 * (./segments.ts), written as Lottie markers, which ./performer.ts plays by name. Every segment's
 * last key holds, so nothing bleeds into the next one.
 *
 * The drawing is one shape layer: `spin` > `rig` (the body's move, lean and squash about its base)
 * > [`eyes` (the look, the tilt) > [`open` (two rects), `happy`], `body`]. The body's fill and its
 * rounding stroke carry the classes BODY_CLASS and EDGE_CLASS, which the player points at
 * `currentColor`: one animation serves every Bot colour.
 */
import type { AvatarShapeId } from "@open-bots/bot-kit/domain";

import { CHARACTER, type Character } from "./characters.ts";
import { EASES, MOTION, type Clip, type Ease, type EyeName, type FamilyMotion, type Key, type Pose, type Snap } from "./motion.ts";
import { clipsOf, segmentsOf, type Segment } from "./segments.ts";
import { baseOf, EYE_INK, eyeRect, GLINT_FOR, glintRect, happyEyes, type PaintLayer } from "./still.ts";

export const BODY_CLASS = "bot-avatar-body";
export const EDGE_CLASS = "bot-avatar-edge";
/** The eyes' glints (the player drops their group where the avatar is too small: ./still.ts detailOf). */
export const GLINT_CLASS = "bot-avatar-glint";

/**
 * Dresses an animation the player has drawn: the body wears `currentColor`, and its form (the
 * shadow, the light and the grain: ./still.ts `paintLayers`) is laid over it inside the body's own
 * group, so it moves with the body and the file carries none of it. The form never animates, so
 * the player never visits it on a frame.
 */
export function dressAnimation(root: ParentNode, paint: ReadonlyArray<PaintLayer>): void {
  for (const edge of root.querySelectorAll<SVGElement>(".bot-avatar-edge")) edge.style.stroke = "currentColor";
  for (const body of root.querySelectorAll<SVGElement>(".bot-avatar-body")) {
    body.style.fill = "currentColor";
    let after: Element = body;
    for (const layer of paint) {
      const path = body.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", layer.d);
      path.setAttribute("fill", layer.fill);
      path.setAttribute("fill-opacity", String(layer.opacity));
      after.after(path);
      after = path;
    }
  }
}

/** An animation's data with its glint group taken out (lottie.ts names it "glint"). */
export function withoutGlints<T>(data: T): T {
  const strip = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (let index = node.length - 1; index >= 0; index -= 1) {
        const item = node[index] as { readonly ty?: string; readonly nm?: string } | null;
        if (item?.ty === "gr" && item.nm === "glint") node.splice(index, 1);
        else strip(item);
      }
    } else if (node !== null && typeof node === "object") for (const value of Object.values(node)) strip(value);
  };
  strip(data);
  return data;
}

/** The colour written into the file for a viewer that does not tint: a quiet grey. */
const UNTINTED = [0.54, 0.56, 0.62, 1];
const WHITE = [1, 1, 1, 1];
const rgba = (hex: string) => [...[1, 3, 5].map((at) => num(parseInt(hex.slice(at, at + 2), 16) / 255)), 1];

const num = (value: number) => +value.toFixed(3);

interface Bezier {
  readonly c: boolean;
  readonly v: ReadonlyArray<readonly [number, number]>;
  readonly i: ReadonlyArray<readonly [number, number]>;
  readonly o: ReadonlyArray<readonly [number, number]>;
}

type Cubic = readonly [number, number, number, number, number, number];

/** An elliptical arc from (x0, y0) to (x, y) as cubic curves (SVG implementation notes, F.6). */
function arcToCubics(x0: number, y0: number, rxIn: number, ryIn: number, degrees: number, large: boolean, sweep: boolean, x: number, y: number): ReadonlyArray<Cubic> {
  if (rxIn === 0 || ryIn === 0) return [[x0, y0, x, y, x, y]];
  const phi = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const dx = (x0 - x) / 2;
  const dy = (y0 - y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const top = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, top) / (rx * rx * y1 * y1 + ry * ry * x1 * x1));
  const cx1 = (factor * rx * y1) / ry;
  const cy1 = (-factor * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (x0 + x) / 2;
  const cy = sin * cx1 + cos * cy1 + (y0 + y) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const start = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const pieces = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / pieces;
  const handle = (4 / 3) * Math.tan(step / 4);
  const at = (theta: number): readonly [number, number, number, number] => {
    const [ct, st] = [Math.cos(theta), Math.sin(theta)];
    return [cx + rx * ct * cos - ry * st * sin, cy + rx * ct * sin + ry * st * cos, -rx * st * cos - ry * ct * sin, -rx * st * sin + ry * ct * cos];
  };
  const cubics: Array<Cubic> = [];
  for (let piece = 0; piece < pieces; piece += 1) {
    const [ax, ay, adx, ady] = at(start + piece * step);
    const [bx, by, bdx, bdy] = at(start + (piece + 1) * step);
    cubics.push([ax + handle * adx, ay + handle * ady, bx - handle * bdx, by - handle * bdy, bx, by]);
  }
  return cubics;
}

/** An SVG path as Lottie beziers, one per subpath. Every command but the smooth quadratic `T`. */
export function toBeziers(d: string): ReadonlyArray<Bezier> {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  const paths: Array<Bezier> = [];
  let points: Array<{ v: [number, number]; i: [number, number]; o: [number, number] }> = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  let last: { readonly command: string; readonly cx: number; readonly cy: number } = { command: "", cx: 0, cy: 0 };
  let at = 0;
  const next = () => Number(tokens[at++]);
  const more = () => at < tokens.length && !/^[a-zA-Z]$/.test(tokens[at]!);
  const finish = (closed: boolean) => {
    if (points.length === 0) return;
    const first = points[0]!;
    const end = points.at(-1)!;
    if (closed && points.length > 1 && Math.abs(first.v[0] - end.v[0]) < 1e-6 && Math.abs(first.v[1] - end.v[1]) < 1e-6) {
      first.i = end.i;
      points.pop();
    }
    const pair = (p: readonly [number, number]): readonly [number, number] => [num(p[0]), num(p[1])];
    paths.push({ c: closed, v: points.map((p) => pair(p.v)), i: points.map((p) => pair(p.i)), o: points.map((p) => pair(p.o)) });
    points = [];
  };
  const curve = (c1x: number, c1y: number, c2x: number, c2y: number, toX: number, toY: number) => {
    points.at(-1)!.o = [c1x - x, c1y - y];
    points.push({ v: [toX, toY], i: [c2x - toX, c2y - toY], o: [0, 0] });
    [x, y] = [toX, toY];
  };
  const line = (toX: number, toY: number) => curve(x, y, toX, toY, toX, toY);
  while (at < tokens.length) {
    const command = tokens[at++]!;
    const relative = command === command.toLowerCase();
    do {
      const [bx, by] = relative ? [x, y] : [0, 0];
      let control = { cx: x, cy: y };
      switch (command.toUpperCase()) {
        case "M": {
          finish(false);
          [x, y] = [bx + next(), by + next()];
          [startX, startY] = [x, y];
          points.push({ v: [x, y], i: [0, 0], o: [0, 0] });
          while (more()) {
            const [lx, ly] = relative ? [x, y] : [0, 0];
            line(lx + next(), ly + next());
          }
          break;
        }
        case "L":
          line(bx + next(), by + next());
          break;
        case "H":
          line(bx + next(), y);
          break;
        case "V":
          line(x, by + next());
          break;
        case "C": {
          const [c1x, c1y, c2x, c2y, toX, toY] = [bx + next(), by + next(), bx + next(), by + next(), bx + next(), by + next()];
          control = { cx: c2x, cy: c2y };
          curve(c1x, c1y, c2x, c2y, toX, toY);
          break;
        }
        case "S": {
          const smooth = "CS".includes(last.command.toUpperCase()) && last.command !== "";
          const [c1x, c1y] = smooth ? [2 * x - last.cx, 2 * y - last.cy] : [x, y];
          const [c2x, c2y, toX, toY] = [bx + next(), by + next(), bx + next(), by + next()];
          control = { cx: c2x, cy: c2y };
          curve(c1x, c1y, c2x, c2y, toX, toY);
          break;
        }
        case "Q": {
          const [qx, qy, toX, toY] = [bx + next(), by + next(), bx + next(), by + next()];
          curve(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), toX + (2 / 3) * (qx - toX), toY + (2 / 3) * (qy - toY), toX, toY);
          break;
        }
        case "A": {
          const [rx, ry, turn, large, sweep, toX, toY] = [next(), next(), next(), next(), next(), bx + next(), by + next()];
          for (const [c1x, c1y, c2x, c2y, px, py] of arcToCubics(x, y, rx, ry, turn, large === 1, sweep === 1, toX, toY)) curve(c1x, c1y, c2x, c2y, px, py);
          break;
        }
        case "Z":
          if (Math.abs(x - startX) > 1e-6 || Math.abs(y - startY) > 1e-6) line(startX, startY);
          finish(true);
          [x, y] = [startX, startY];
          break;
        default:
          throw new Error(`unsupported path command ${command}`);
      }
      last = { command, ...control };
    } while (more());
  }
  finish(false);
  return paths;
}

/** The scalar and vector values a pose animates. */
const CHANNELS = ["x", "y", "rot", "spin", "lookX", "lookY", "scale", "eye"] as const;
type Channel = (typeof CHANNELS)[number];
type Value = number | readonly [number, number] | EyeName;

const FIELDS: Readonly<Record<Channel, ReadonlyArray<keyof Pose>>> = { x: ["x"], y: ["y"], rot: ["rot"], spin: ["spin"], lookX: ["lookX"], lookY: ["lookY"], scale: ["sx", "sy"], eye: ["eye"] };
const valueOf = (channel: Channel, pose: Pose): Value => (channel === "scale" ? [pose.sx, pose.sy] : pose[channel]);
const same = (a: Value, b: Value) => (typeof a === "object" && typeof b === "object" ? a[0] === b[0] && a[1] === b[1] : a === b);

interface ChannelKey {
  /** Frames from the start of the timeline. */
  readonly t: number;
  readonly value: Value;
  /** How it travels to the next key; `step` holds. */
  readonly ease: Ease;
}

/** One channel's keys for one clip, in ms from the clip's start: the track that moves it, else its pose held. */
function clipKeys(channel: Channel, clip: Clip, pose: Pose): ReadonlyArray<{ readonly at: number; readonly value: Value; readonly ease: Ease }> {
  const owners = clip.tracks.filter((track) => track.some((key) => FIELDS[channel].some((field) => key[field] !== undefined)));
  if (owners.length > 1) throw new Error(`two tracks of one clip move ${channel}`);
  const rest = valueOf(channel, pose);
  // A channel the clip leaves alone holds the state's pose: one key, which the timeline merges with its neighbours.
  if (owners.length === 0) return [{ at: 0, value: rest, ease: "step" }];
  const track: ReadonlyArray<Key> = owners[0]!;
  const read = (key: Key): Value => valueOf(channel, { ...pose, ...Object.fromEntries(Object.entries(key).filter(([name, value]) => name !== "at" && name !== "ease" && value !== undefined)) } as Pose);
  const keys = track.map((key) => ({ at: key.at, value: read(key), ease: key.ease ?? ("out" as const) }));
  if (keys[0]?.at !== 0) keys.unshift({ at: 0, value: rest, ease: "out" });
  if (keys.at(-1)!.at < clip.ms) keys.push({ at: clip.ms, value: rest, ease: "step" });
  if (keys.some((key, index) => index > 0 && key.at <= keys[index - 1]!.at)) throw new Error(`a clip's keys for ${channel} are out of order`);
  return keys;
}

/** A cubic-bezier ease (x1, y1, x2, y2) at progress `x`: the curve's y where its x is `x`. */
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

/** A channel's value `ms` into a clip, eased between its keys. */
function sample(keys: ReadonlyArray<{ readonly at: number; readonly value: Value; readonly ease: Ease }>, ms: number): Value {
  const next = keys.findIndex((key) => key.at > ms);
  if (next === -1) return keys.at(-1)!.value;
  if (next === 0) return keys[0]!.value;
  const [a, b] = [keys[next - 1]!, keys[next]!];
  if (a.ease === "step" || typeof a.value === "string") return a.value;
  const k = a.ease === "linear" ? (ms - a.at) / (b.at - a.at) : easeAt(EASES[a.ease], (ms - a.at) / (b.at - a.at));
  if (typeof a.value === "number") return a.value + ((b.value as number) - a.value) * k;
  const [from, to] = [a.value as readonly [number, number], b.value as readonly [number, number]];
  return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
}

/** A value on the snap's grid: whole cells, whole scale steps, quarter turns. */
function snapped(channel: Channel, value: Value, snap: Snap): Value {
  const to = (step: number, n: number) => num(Math.round(n / step) * step);
  if (typeof value === "string") return value;
  if (typeof value === "object") return [to(snap.scale, value[0]), to(snap.scale, value[1])];
  return to(channel === "spin" || channel === "rot" ? snap.turn : snap.cell, value);
}

/**
 * A snapped family's keys for one clip: every frame sampled from the eased keys and snapped, as
 * holds, one key wherever the snapped value changes.
 */
function snappedKeys(channel: Channel, clip: Clip, pose: Pose, motion: FamilyMotion & { readonly snap: Snap }): ReadonlyArray<{ readonly at: number; readonly value: Value; readonly ease: Ease }> {
  const keys = clipKeys(channel, clip, pose);
  const perFrame = 1000 / motion.fps;
  const frames = Math.round(clip.ms / perFrame);
  const out: Array<{ at: number; value: Value; ease: Ease }> = [];
  for (let frame = 0; frame <= frames; frame += 1) {
    const value = snapped(channel, sample(keys, Math.min(frame * perFrame, clip.ms)), motion.snap);
    if (out.length === 0 || !same(out.at(-1)!.value, value)) out.push({ at: frame * perFrame, value, ease: "step" });
  }
  return out;
}

interface Timeline {
  readonly frames: number;
  readonly segments: ReadonlyArray<Segment>;
  readonly keys: Readonly<Record<Channel, ReadonlyArray<ChannelKey>>>;
}

export function timelineOf(motion: FamilyMotion): Timeline {
  const perFrame = 1000 / motion.fps;
  const keys = Object.fromEntries(CHANNELS.map((channel) => [channel, [] as Array<ChannelKey>])) as Record<Channel, Array<ChannelKey>>;
  const segments = segmentsOf(motion);
  clipsOf(motion).forEach(({ clip, pose }, index) => {
    const { from } = segments[index]!;
    for (const channel of CHANNELS) {
      const list = motion.snap === null ? clipKeys(channel, clip, pose) : snappedKeys(channel, clip, pose, motion as FamilyMotion & { readonly snap: Snap });
      list.forEach((key, at) => keys[channel].push({ t: num(from + key.at / perFrame), value: key.value, ease: at === list.length - 1 ? "step" : key.ease }));
    }
  });
  const last = segments.at(-1)!;
  const frames = last.from + last.frames + 2;
  // A key that repeats the held value before it says nothing.
  const lean = (list: ReadonlyArray<ChannelKey>) => list.filter((key, index) => index === 0 || !(list[index - 1]!.ease === "step" && key.ease === "step" && same(list[index - 1]!.value, key.value)));
  const trimmed = (list: ReadonlyArray<ChannelKey>): ReadonlyArray<ChannelKey> => {
    let now = lean(list);
    for (let before = -1; before !== now.length; ) {
      before = now.length;
      now = lean(now);
    }
    return now;
  };
  return { frames, segments, keys: Object.fromEntries(CHANNELS.map((channel) => [channel, trimmed(keys[channel])])) as Record<Channel, ReadonlyArray<ChannelKey>> };
}

type Numbers = number | ReadonlyArray<number>;

/** A Lottie property from keys: static when it never changes, else keyframes (a hold or a cubic-bezier each). */
function property(keys: ReadonlyArray<ChannelKey>, map: (value: Value) => Numbers) {
  const values = keys.map((key) => map(key.value));
  const flat = (value: Numbers) => (typeof value === "number" ? [num(value)] : value.map(num));
  const first = flat(values[0]!);
  if (values.every((value) => flat(value).join() === first.join())) return { a: 0, k: typeof values[0] === "number" ? first[0]! : first };
  return {
    a: 1,
    k: keys.map((key, index) => {
      const base = { t: key.t, s: flat(values[index]!) };
      if (index === keys.length - 1) return base;
      if (key.ease === "step") return { ...base, h: 1 };
      const [x1, y1, x2, y2] = EASES[key.ease];
      return { ...base, o: { x: x1, y: y1 }, i: { x: x2, y: y2 } };
    }),
  };
}

const fixed = (value: Numbers) => ({ a: 0, k: value });
const transform = (parts: { readonly p?: unknown; readonly a?: unknown; readonly s?: unknown; readonly r?: unknown; readonly o?: unknown }) => ({
  ty: "tr",
  p: parts.p ?? fixed([0, 0]),
  a: parts.a ?? fixed([0, 0]),
  s: parts.s ?? fixed([100, 100]),
  r: parts.r ?? fixed(0),
  o: parts.o ?? fixed(100),
  sk: fixed(0),
  sa: fixed(0),
});
const group = (nm: string, it: ReadonlyArray<unknown>) => ({ ty: "gr", nm, it });
const shape = (bezier: Bezier, nm: string) => ({ ty: "sh", nm, ks: fixed(bezier as unknown as number) });
const fill = (color: ReadonlyArray<number>, nm: string, cl?: string) => ({ ty: "fl", nm, ...(cl ? { cl } : {}), c: fixed(color), o: fixed(100), r: 1 });
const stroke = (color: ReadonlyArray<number>, width: number, nm: string, cl?: string) => ({ ty: "st", nm, ...(cl ? { cl } : {}), c: fixed(color), o: fixed(100), w: fixed(width), lc: 2, lj: 2 });

function layerShapes(character: Character, motion: FamilyMotion, timeline: Timeline) {
  const { keys } = timeline;
  const [baseX, baseY] = baseOf(character);
  const centre = character.box / 2;
  const tilt = character.eyes.tilt ?? [0, 0, 0];
  const box = (name: EyeName) => motion.eyes[name === "happy" ? "shut" : name];
  const rect = (index: 0 | 1) => {
    const at = (value: Value) => eyeRect(character, index, box(value as EyeName));
    return {
      ty: "rc",
      nm: index === 0 ? "left" : "right",
      d: 1,
      p: property(keys.eye, (value) => [at(value).x + at(value).w / 2, at(value).y + at(value).h / 2]),
      s: property(keys.eye, (value) => [at(value).w, at(value).h]),
      r: property(keys.eye, (value) => at(value).r),
    };
  };
  const happy = happyEyes(character);
  const shown = (on: boolean) => property(keys.eye, (value) => ((value === "happy") === on ? 100 : 0));
  const [ink, inkName] = character.eyes.ink ? [rgba(EYE_INK), "ink"] : [WHITE, "white"];
  // An ink eye's glint: a white cell in its top corner while the eye is open.
  const glint = (index: 0 | 1) => {
    const at = glintRect(character, index);
    return { ty: "rc", nm: index === 0 ? "left" : "right", d: 1, p: fixed([at.x + at.w / 2, at.y + at.h / 2]), s: fixed([1, 1]), r: fixed(0) };
  };
  const glints = character.eyes.ink ? [group("glint", [glint(0), glint(1), fill(WHITE, "white", GLINT_CLASS), transform({ o: property(keys.eye, (value) => (GLINT_FOR.has(value as EyeName) ? 100 : 0)) })])] : [];
  const eyes = group("eyes", [
    ...glints,
    group("open", [rect(0), rect(1), fill(ink, inkName), transform({ o: shown(false) })]),
    group("happy", [...toBeziers(happy.d).map((bezier) => shape(bezier, "arc")), happy.stroke === null ? fill(ink, inkName) : stroke(ink, happy.stroke, inkName), transform({ o: shown(true) })]),
    transform({
      a: fixed([tilt[1], tilt[2]]),
      p: { s: true, x: property(keys.lookX, (value) => tilt[1] + (value as number)), y: property(keys.lookY, (value) => tilt[2] + (value as number)) },
      r: fixed(tilt[0]),
    }),
  ]);
  const body = group("body", [
    ...toBeziers(character.d).map((bezier) => shape(bezier, "outline")),
    ...(character.round === undefined ? [] : [stroke(UNTINTED, character.round, "edge", EDGE_CLASS)]),
    fill(UNTINTED, "color", BODY_CLASS),
    transform({}),
  ]);
  const rig = group("rig", [
    eyes,
    body,
    transform({
      a: fixed([baseX, baseY]),
      p: { s: true, x: property(keys.x, (value) => baseX + (value as number)), y: property(keys.y, (value) => baseY + (value as number)) },
      s: property(keys.scale, (value) => [(value as readonly [number, number])[0] * 100, (value as readonly [number, number])[1] * 100]),
      r: property(keys.rot, (value) => value as number),
    }),
  ]);
  return [group("spin", [rig, transform({ a: fixed([centre, centre]), p: fixed([centre + motion.margin, centre + motion.margin]), r: property(keys.spin, (value) => value as number) })])];
}

/** The side of an animation's square canvas: the character's grid plus room for motion on every side. */
export const canvasOf = (character: Character) => character.box + 2 * MOTION[character.family].margin;

export function buildLottie(id: AvatarShapeId) {
  const character = CHARACTER[id];
  const motion = MOTION[character.family];
  const timeline = timelineOf(motion);
  const size = canvasOf(character);
  return {
    v: "5.7.0",
    nm: id,
    fr: motion.fps,
    ip: 0,
    op: timeline.frames,
    w: size,
    h: size,
    ddd: 0,
    assets: [],
    markers: timeline.segments.map((segment) => ({ cm: segment.name, tm: segment.from, dr: segment.frames })),
    // A snapped family's frames where anything changes; every frame between two holds what the
    // first drew, so the player draws only these (./player.ts). Lottie ignores the field.
    ...(motion.snap === null ? {} : { changes: [...new Set(Object.values(timeline.keys).flatMap((list) => list.map((key) => key.t)))].toSorted((a, b) => a - b) }),
    layers: [
      {
        ty: 4,
        nm: "character",
        ind: 1,
        ddd: 0,
        sr: 1,
        ao: 0,
        bm: 0,
        ip: 0,
        op: timeline.frames,
        st: 0,
        ks: { o: fixed(100), r: fixed(0), p: fixed([0, 0, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) },
        shapes: layerShapes(character, motion, timeline),
      },
    ],
  };
}

export type AvatarLottie = ReturnType<typeof buildLottie>;

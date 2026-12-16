/**
 * A Bot's avatar, the one used everywhere: one of OpenBots' characters (./characters.ts: a body in
 * the Bot's colour and two white eyes), in the Bot's color (`color`, else the color its `seed`
 * hashes to, else the inherited `--bot`). An unknown or missing shape is the one the seed hashes
 * to; a shape of the family that is not shipped draws as its counterpart (bot-kit `AVATAR_FAMILY`).
 *
 * What it draws, by size and state:
 * - under 20px (mentions, chips, badges): one still svg in the state's pose, never a player;
 * - 20–47px (rows, the chat header): still unless a `state` is given;
 * - from 48px (panel, onboarding, empty states): alive even without a `state`, and a click pokes it.
 * A live avatar plays its character's Lottie animation (./generated, written by ./generate.mjs)
 * through ./player.ts, which loads after the first paint; until it has, and with reduced motion,
 * the avatar is the still drawing of the same pose. `ref.react(name)` plays a one-shot.
 */
import { currentColor, lookFor } from "@open-bots/bot-kit/bots";
import { memo, useCallback, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type CSSProperties, type Ref } from "react";

import { prefersReducedMotion, watchReducedMotion } from "../lib/reducedMotion";
import { cn } from "../lib/utils";
import { CHARACTER } from "./characters";
import { advance, holdOf, startMachine } from "./machine";
import { MOTION, POKES, type AvatarReaction, type AvatarState, type Tier } from "./motion";
import { AvatarPlayer, avatarTime, watchVisibility, whenStill } from "./player";
import { artFit, atDetail, detailOf, EYE_COLOR, stillFor, viewBoxAt, type Still } from "./still";

export { AVATAR_REACTIONS, AVATAR_STATES, type AvatarReaction, type AvatarState } from "./motion";
export { setAvatarSpeed } from "./player";

/** Every character of both families, by its id. */
export const BOT_AVATAR_SHAPES = CHARACTER;
export type BotAvatarShape = keyof typeof CHARACTER;

export interface BotAvatarHandle {
  readonly react: (name: AvatarReaction) => void;
}

/** From this size the avatar idles unasked, plays its fuller beats and answers a click. */
export const FULL_FROM = 48;
/** Below this it is one still svg: motion this small doesn't read, and a player costs a little. */
export const STILL_BELOW = 20;

/** Settings › Motion › Reduced or the computer's own setting (../lib/reducedMotion): either holds every avatar still. */
const useReducedMotion = () => useSyncExternalStore(watchReducedMotion, prefersReducedMotion, () => false);

interface BotAvatarProps {
  readonly shape?: string | null | undefined;
  /** The Bot's color (BotSpec avatar.color); defaults to the seed's color, else the inherited `--bot`. */
  readonly color?: string | null | undefined;
  readonly size?: number | undefined;
  readonly className?: string | undefined;
  /** Accessible name; decorative (hidden) when omitted. */
  readonly label?: string | undefined;
  /** The Bot's id (its slug): picks the look it did not choose and its own timing. */
  readonly seed?: string | undefined;
  /** What the Bot is doing. Omitted, a row avatar is still and a full one (FULL_FROM) idles; null is still at any size. */
  readonly state?: AvatarState | null | undefined;
  /** Unset under STILL_BELOW: a still avatar has no reactions. */
  readonly ref?: Ref<BotAvatarHandle> | undefined;
}

function lookOf(props: BotAvatarProps) {
  const seed = props.seed ?? `${props.shape ?? ""}|${props.color ?? ""}`;
  const look = lookFor(seed, { shape: props.shape, color: props.color });
  const color = props.color === undefined || props.color === null ? (props.seed === undefined ? "var(--bot)" : look.color) : currentColor(props.color);
  return { seed, name: look.shape, family: CHARACTER[look.shape].family, color, size: props.size ?? 28 };
}

/** The screen's device pixels per CSS pixel, where there is a screen. */
const screenDpr = () => (typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);

const a11y = (label: string | undefined) => (label ? { role: "img", "aria-label": label } : { "aria-hidden": true as const });

/** A still's drawing, inside an svg whose viewBox is the character's grid: the body, its form, then the eyes. */
function StillArt(props: { readonly still: Still }) {
  const { body, paint, eyes } = props.still;
  return (
    <g transform={body.transform ?? undefined}>
      <path d={body.d} fill="currentColor" stroke={body.round === null ? undefined : "currentColor"} strokeLinejoin={body.round === null ? undefined : "round"} strokeWidth={body.round ?? undefined} />
      {paint.map((layer, index) => (
        <path d={layer.d} fill={layer.fill} fillOpacity={layer.opacity} key={index} />
      ))}
      <g fill={eyes.color} transform={eyes.transform ?? undefined}>
        {eyes.rects.map((rect, index) => (
          <rect height={rect.h} key={index} rx={rect.r > 0 ? rect.r : undefined} width={rect.w} x={rect.x} y={rect.y} />
        ))}
        {eyes.glints.map((rect, index) => (
          <rect fill={EYE_COLOR} height={rect.h} key={`glint${index}`} width={rect.w} x={rect.x} y={rect.y} />
        ))}
        {eyes.happy === null ? null : eyes.happy.stroke === null ? <path d={eyes.happy.d} /> : <path d={eyes.happy.d} fill="none" stroke={eyes.color} strokeLinecap="round" strokeWidth={eyes.happy.stroke} />}
      </g>
    </g>
  );
}

export const BotAvatar = memo(function BotAvatar(props: BotAvatarProps) {
  return (props.size ?? 28) < STILL_BELOW ? <StillAvatar {...props} /> : <LiveAvatar {...props} />;
});

function StillAvatar(props: BotAvatarProps) {
  const { name, family, color, size } = lookOf(props);
  const still = atDetail(stillFor(name, props.state ?? null), detailOf(size, screenDpr()));
  const fit = artFit(family, size, screenDpr());
  return (
    <svg
      {...a11y(props.label)}
      className={cn("block aspect-square h-auto w-(--avatar-size) shrink-0 overflow-visible", props.className)}
      data-avatar-family={family}
      data-avatar-shape={name}
      data-avatar-state="still"
      style={{ color, "--avatar-size": `${size}px`, shapeRendering: fit.crisp ? "crispEdges" : undefined } as CSSProperties}
      viewBox={viewBoxAt(still.box, fit.scale)}
    >
      <StillArt still={still} />
    </svg>
  );
}

function LiveAvatar(props: BotAvatarProps) {
  const { seed, name, family, color, size } = lookOf(props);
  const tier: Tier = size >= FULL_FROM ? "full" : "row";
  const reduced = useReducedMotion();
  const detail = detailOf(size, screenDpr());
  const [grain, glint] = [detail.grain, detail.glint];

  const asked = props.state === undefined ? (tier === "full" ? "idle" : null) : props.state;
  const [machine, setMachine] = useState(() => startMachine(asked));
  if (machine.asked !== asked) setMachine(advance(machine, { type: "asked", state: asked }));
  const shown = machine.shown;
  useEffect(() => {
    const hold = holdOf(shown);
    if (hold === null) return;
    const timer = setTimeout(() => setMachine((current) => advance(current, { type: "elapsed" })), avatarTime(hold.ms));
    return () => clearTimeout(timer);
  }, [shown]);

  // A resting row avatar has no player; a reaction asked of one brings it in.
  const [poked, setPoked] = useState(false);
  const plays = !reduced && (shown !== null || poked);
  const [ready, setReady] = useState(false);
  const root = useRef<HTMLSpanElement | null>(null);
  const stage = useRef<HTMLSpanElement | null>(null);
  const player = useRef<AvatarPlayer | null>(null);
  const waiting = useRef<AvatarReaction | null>(null);
  const latest = useRef(shown);
  latest.current = shown;

  useEffect(() => {
    const [frame, canvas] = [root.current, stage.current];
    if (!plays || frame === null || canvas === null) return;
    let made: AvatarPlayer | null = null;
    let cancel: (() => void) | null = null;
    // The player is made when the avatar first comes into view and the page is still (player.ts
    // `whenStill`): a long roster pays only for the rows on screen, a list that scrolls for none of
    // the rows it passes.
    const unwatch = watchVisibility(frame, (visible) => {
      if (made !== null) return made.setVisible(visible);
      cancel?.();
      cancel = null;
      if (!visible) return;
      cancel = whenStill(() => {
        made = new AvatarPlayer(canvas, name, tier, seed, { grain, glint }, () => setReady(true));
        made.setState(latest.current, true);
        if (waiting.current !== null) made.react(waiting.current);
        waiting.current = null;
        player.current = made;
      });
    });
    return () => {
      cancel?.();
      unwatch();
      made?.destroy();
      player.current = null;
      setReady(false);
    };
  }, [plays, name, tier, seed, grain, glint]);
  useEffect(() => {
    player.current?.setState(shown, false);
  }, [shown]);

  const react = useCallback(
    (reaction: AvatarReaction) => {
      // Reduced motion: a reaction is movement and nothing else, so there is nothing to show.
      if (reduced) return;
      if (player.current !== null) return player.current.react(reaction);
      waiting.current = reaction;
      setPoked(true);
    },
    [reduced],
  );
  useImperativeHandle(props.ref, () => ({ react }), [react]);
  const pokes = useRef(0);
  const poke = tier === "full" ? () => react(POKES[pokes.current++ % POKES.length]!) : undefined;

  const still = atDetail(stillFor(name, shown), detail);
  const fit = artFit(family, size, screenDpr());
  // The animation's canvas is the character's grid plus a margin for motion, so the stage reaches past the frame.
  const reach = `${((1 - (fit.scale * (still.box + 2 * MOTION[family].margin)) / still.box) / 2) * 100}%`;
  return (
    <span
      {...a11y(props.label)}
      className={cn("relative block aspect-square h-auto w-(--avatar-size) shrink-0", props.className)}
      data-avatar-family={family}
      data-avatar-shape={name}
      data-avatar-state={shown ?? "still"}
      onClick={poke}
      ref={root}
      style={{ color, "--avatar-size": `${size}px`, shapeRendering: fit.crisp ? "crispEdges" : undefined } as CSSProperties}
    >
      <span className="absolute inset-0 block">
        {plays && ready ? null : (
          <svg aria-hidden="true" className="absolute inset-0 block size-full overflow-visible text-current" viewBox={viewBoxAt(still.box, fit.scale)}>
            <StillArt still={still} />
          </svg>
        )}
        {/* Its own layer: a frame that moves the drawing then updates that layer, not the whole page's. */}
        {plays ? <span className="absolute block" data-avatar-stage="" ref={stage} style={{ inset: reach, willChange: "transform" }} /> : null}
      </span>
    </span>
  );
}

/**
 * A Bot's avatar, the one used everywhere: one of OpenBots' characters (./shapes) wearing the
 * family face (./face: ink eyes with a catchlight, a blush), in the Bot's color (`color`, else the
 * color its `seed` hashes to, else the inherited `--bot`). An unknown or missing shape is the one
 * the seed hashes to.
 *
 * Tiers by size: under 20px (mentions, chips, badges) one still drawing wearing the state's face;
 * 20–47px (rows, the chat header) blinks and a tiny lean; from 48px (panel, onboarding, empty
 * states) the full rig, alive even without a `state`, and a click pokes it. `state` brings it to
 * life (./motion, played by ./rig on wrapper spans, compositor-only); without it a row avatar is
 * still. A face change is a blink. Reduced motion keeps the state's face and drops all movement.
 * `ref.react(name)` plays a one-shot.
 */
import { currentColor, lookFor } from "@open-bots/bot-kit/bots";
import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type Ref } from "react";

import { cn } from "../lib/utils";
import { EXPRESSIONS, FACE, type Expression, type ExpressionName, type Glyph } from "./face";
import { advance, holdOf, startMachine } from "./machine";
import { POKES, REACT_PIVOT, REACTIONS, STATE_MOTION, tempoFor, type AvatarReaction, type AvatarState, type Tier } from "./motion";
import { AvatarRig, avatarTime, watchVisibility, type RigLayer } from "./rig";
import { FRAME_BOX, framePct, SHAPES, type ShapePart, type Tone } from "./shapes";

export { AVATAR_STATES, REACTIONS, type AvatarReaction, type AvatarState } from "./motion";
export { EXPRESSIONS, type ExpressionName } from "./face";
export { setAvatarSpeed } from "./rig";

export const BOT_AVATAR_SHAPES = SHAPES;
export type BotAvatarShape = keyof typeof SHAPES;

export interface BotAvatarHandle {
  readonly react: (name: AvatarReaction) => void;
}

/** From this size the avatar plays the full rig (glances, limbs, a bigger lean) and idles unasked. */
export const FULL_FROM = 48;
/** Below this it is one still svg: motion this small doesn't read, and each layer costs a little. */
export const STILL_BELOW = 20;

const TONES: Readonly<Record<Tone, string>> = {
  body: "currentColor",
  shade: "color-mix(in oklab, currentColor 72%, #000)",
  tint: "color-mix(in oklab, currentColor 62%, #fff)",
};
const LAYER = "absolute inset-0 block";
/** The closed eyes a row blink fades through. */
const SHUT = EXPRESSIONS.sleepy.left;
const pct = (units: number) => `${framePct(units).toFixed(2)}%`;

const REDUCED = "(prefers-reduced-motion: reduce)";
const subscribeReduced = (onChange: () => void) => {
  if (typeof window === "undefined" || !window.matchMedia) return () => undefined;
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const readReduced = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(REDUCED).matches;
const useReducedMotion = () => useSyncExternalStore(subscribeReduced, readReduced, () => false);

function Part(props: { readonly part: ShapePart }) {
  const fill = TONES[props.part.tone ?? "body"];
  const round = props.part.round;
  return <path d={props.part.d} strokeLinejoin={round ? "round" : undefined} strokeWidth={round} style={{ fill, stroke: round ? fill : undefined }} />;
}

/** A glyph in ink and, for an eye with one, its catchlight: the light stays top left, so it never mirrors. */
function GlyphPath(props: { readonly glyph: Glyph; readonly x: number; readonly y: number; readonly mirror?: boolean }) {
  const { glyph } = props;
  const at = `translate(${props.x} ${props.y})`;
  const transform = props.mirror ? `${at} scale(-1 1)` : at;
  return (
    <>
      {glyph.stroke ? (
        <path d={glyph.d} strokeLinecap="round" strokeLinejoin="round" strokeWidth={glyph.stroke} style={{ fill: "none", stroke: FACE.ink }} transform={transform} />
      ) : (
        <path d={glyph.d} style={{ fill: FACE.ink }} transform={transform} />
      )}
      {glyph.spark ? <path d={glyph.spark} style={{ fill: FACE.paper }} transform={at} /> : null}
    </>
  );
}

const Cheeks = () => <path d={FACE.cheeks} style={{ fill: TONES.tint, opacity: 0.9 }} />;

// text-current: the art keeps the avatar's colour inside lists that tint their icons
// (`[&_svg:not([class*='text-'])]:text-muted-foreground`, the palette's items).
const Svg = (props: { readonly children: ReactNode }) => (
  <svg aria-hidden="true" className="absolute inset-0 block size-full overflow-visible text-current" viewBox={FRAME_BOX}>
    {props.children}
  </svg>
);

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
  return { seed, name: look.shape, shape: SHAPES[look.shape], color, size: props.size ?? 28 };
}

const a11y = (label: string | undefined) => (label ? { role: "img", "aria-label": label } : { "aria-hidden": true as const });

export const BotAvatar = memo(function BotAvatar(props: BotAvatarProps) {
  return (props.size ?? 28) < STILL_BELOW ? <StillAvatar {...props} /> : <LiveAvatar {...props} />;
});

function StillAvatar(props: BotAvatarProps) {
  const { name, shape, color, size } = lookOf(props);
  const expression: Expression = EXPRESSIONS[props.state ? STATE_MOTION[props.state].expression : "neutral"];
  const face = shape.face;
  return (
    <svg
      {...a11y(props.label)}
      className={cn("block aspect-square h-auto w-(--avatar-size) shrink-0 overflow-visible", props.className)}
      data-avatar-shape={name}
      data-avatar-state="still"
      style={{ color, "--avatar-size": `${size}px` } as CSSProperties}
      viewBox={FRAME_BOX}
    >
      {"limb" in shape ? shape.limb.parts.map((part) => <Part key={part.d} part={part} />) : null}
      {shape.parts.map((part) => (
        <Part key={part.d} part={part} />
      ))}
      <g transform={`translate(${face.x} ${face.y}) scale(${face.s})`}>
        <Cheeks />
        <GlyphPath glyph={expression.left} x={-FACE.eyeX} y={FACE.eyeY} />
        <GlyphPath glyph={expression.right ?? expression.left} mirror={expression.right === undefined} x={FACE.eyeX} y={FACE.eyeY} />
      </g>
    </svg>
  );
}

function LiveAvatar(props: BotAvatarProps) {
  const { seed, name, shape, color, size } = lookOf(props);
  const tier: Tier = size >= FULL_FROM ? "full" : "row";
  const reduced = useReducedMotion();
  const tempo = useMemo(() => tempoFor(seed), [seed]);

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

  const [reactionFace, setReactionFace] = useState<ExpressionName | null>(null);
  const target: ExpressionName = reactionFace ?? (shown === null ? "neutral" : STATE_MOTION[shown].expression);
  const [face, setFace] = useState(target);
  const latest = useRef({ face, target });
  latest.current = { face, target };
  const expression: Expression = EXPRESSIONS[face];

  const root = useRef<HTMLSpanElement | null>(null);
  const layers = useRef(new Map<RigLayer, HTMLElement>());
  const layerRef = useMemo(() => {
    const refs = new Map<RigLayer, (element: HTMLElement | null) => void>();
    for (const name of ["react", "sway", "body", "limb", "gaze", "lids", "shut"] as const) {
      refs.set(name, (element) => (element === null ? layers.current.delete(name) : layers.current.set(name, element)));
    }
    return (name: RigLayer) => refs.get(name)!;
  }, []);
  const rig = useRef<AvatarRig | null>(null);
  const ensureRig = () => (rig.current ??= new AvatarRig((name) => layers.current.get(name) ?? null));

  // The order of these three matters: a new face opens the eyes before a newer target shuts them
  // again, and a state change leaves the lids to a face change in progress.
  useLayoutEffect(() => {
    rig.current?.openEyes();
  }, [face]);
  useLayoutEffect(() => {
    if (target === face) return;
    if (reduced) return setFace(target);
    ensureRig().closeEyes(() => {
      const now = latest.current;
      if (now.target === now.face) rig.current?.openEyes();
      else setFace(now.target);
    });
  }, [target, face, reduced]);
  const played = useRef<{ readonly state: AvatarState | null } | null>(null);
  useLayoutEffect(() => {
    if (reduced) {
      rig.current?.stop();
      played.current = null;
      return;
    }
    const before = played.current;
    played.current = { state: shown };
    const first = before === null || before.state === null;
    if (shown === null && first) return;
    const motion = shown === null ? null : STATE_MOTION[shown];
    ensureRig().play({ clips: motion?.clips?.(tempo, tier) ?? [], beats: motion?.beats?.(tier) ?? null }, tempo, first);
  }, [shown, tier, reduced, tempo]);

  const animated = !reduced && shown !== null;
  useEffect(() => {
    if (!animated || root.current === null) return;
    return watchVisibility(root.current, (visible) => rig.current?.setVisible(visible));
  }, [animated]);
  const faceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      rig.current?.stop();
      played.current = null;
      clearTimeout(faceTimer.current);
    },
    [],
  );

  const react = useCallback(
    (reaction: AvatarReaction) => {
      if (!reduced) ensureRig().react(reaction);
      setReactionFace(REACTIONS[reaction].face);
      clearTimeout(faceTimer.current);
      faceTimer.current = setTimeout(() => setReactionFace(null), avatarTime(REACTIONS[reaction].duration + 280));
    },
    [reduced],
  );
  useImperativeHandle(props.ref, () => ({ react }), [react]);
  const pokes = useRef(0);
  const poke = tier === "full" ? () => react(POKES[pokes.current++ % POKES.length]!) : undefined;

  const place = shape.face;
  const eyeY = FACE.eyeY;
  const style = { color, "--avatar-size": `${size}px` } as CSSProperties;
  const origin = (x: number, y: number): CSSProperties => ({ transformOrigin: `${pct(x)} ${pct(y)}` });
  return (
    <span
      {...a11y(props.label)}
      className={cn("relative block aspect-square h-auto w-(--avatar-size) shrink-0", props.className)}
      data-avatar-shape={name}
      data-avatar-state={shown ?? "still"}
      onClick={poke}
      ref={root}
      style={style}
    >
      <span className={LAYER} ref={layerRef("react")} style={origin(...REACT_PIVOT)}>
        <span className={LAYER} ref={layerRef("sway")} style={origin(24, 44)}>
          <span className={LAYER} ref={layerRef("body")} style={origin(24, 43)}>
            {"limb" in shape ? (
              <span className={LAYER} ref={layerRef("limb")} style={origin(shape.limb.pivot[0], shape.limb.pivot[1])}>
                <Svg>
                  {shape.limb.parts.map((part) => (
                    <Part key={part.d} part={part} />
                  ))}
                </Svg>
              </span>
            ) : null}
            <Svg>
              {shape.parts.map((part) => (
                <Part key={part.d} part={part} />
              ))}
              <g transform={`translate(${place.x} ${place.y}) scale(${place.s})`}>
                <Cheeks />
              </g>
            </Svg>
            <span className={LAYER} ref={layerRef("gaze")}>
              <span className={LAYER} ref={layerRef("lids")} style={origin(place.x, place.y + eyeY * place.s)}>
                <Svg>
                  <g transform={`translate(${place.x} ${place.y}) scale(${place.s})`}>
                    <GlyphPath glyph={expression.left} x={-FACE.eyeX} y={eyeY} />
                    <GlyphPath glyph={expression.right ?? expression.left} mirror={expression.right === undefined} x={FACE.eyeX} y={eyeY} />
                  </g>
                </Svg>
              </span>
              {tier === "row" ? (
                <span className={LAYER} ref={layerRef("shut")} style={{ opacity: 0 }}>
                  <Svg>
                    <g transform={`translate(${place.x} ${place.y}) scale(${place.s})`}>
                      <GlyphPath glyph={SHUT} x={-FACE.eyeX} y={eyeY} />
                      <GlyphPath glyph={SHUT} mirror x={FACE.eyeX} y={eyeY} />
                    </g>
                  </Svg>
                </span>
              ) : null}
              {expression.mouth && tier === "full" ? (
                <span className={cn(LAYER, "enter-fade")} key={face}>
                  <Svg>
                    <g transform={`translate(${place.x} ${place.y}) scale(${place.s})`}>
                      <GlyphPath glyph={expression.mouth} x={0} y={0} />
                    </g>
                  </Svg>
                </span>
              ) : null}
            </span>
          </span>
        </span>
      </span>
    </span>
  );
}

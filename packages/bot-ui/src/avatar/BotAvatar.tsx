/**
 * A Bot's avatar, the one used everywhere: one of OpenBots' characters (./shapes) wearing the
 * visor face (./face), in the Bot's color (`color`, else the color its `seed` hashes to, else the
 * inherited `--bot`). An unknown or missing shape is the one the seed hashes to.
 *
 * `state` brings it to life (./motion, played by ./rig on wrapper spans, compositor-only); without
 * it the avatar is still, as every caller had it before. Under 40px it plays a calmer compact set;
 * under 20px (mentions, chips) it is one still drawing wearing the state's face. Reduced motion
 * keeps the state's face and drops all movement. `ref.react(name)` plays a one-shot.
 */
import { lookFor } from "@open-bots/bot-kit/bots";
import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type Ref } from "react";

import { cn } from "../lib/utils";
import { EXPRESSIONS, FACE, type Expression, type ExpressionName, type Glyph } from "./face";
import { advance, holdOf, startMachine } from "./machine";
import { REACTIONS, STATE_MOTION, tempoFor, type AvatarReaction, type AvatarState } from "./motion";
import { AvatarRig, watchVisibility, type RigLayer } from "./rig";
import { SHAPES, VIEW, type ShapePart, type Tone } from "./shapes";

export { AVATAR_STATES, REACTIONS, type AvatarReaction, type AvatarState } from "./motion";
export { EXPRESSIONS, type ExpressionName } from "./face";

export const BOT_AVATAR_SHAPES = SHAPES;
export type BotAvatarShape = keyof typeof SHAPES;

export interface BotAvatarHandle {
  readonly react: (name: AvatarReaction) => void;
}

/** Below this the avatar plays the compact set: breath and blinks, no glances or limb sway. */
export const COMPACT_BELOW = 40;
/** Below this it is one still svg: motion this small doesn't read, and each layer costs a little. */
export const STILL_BELOW = 20;

const TONES: Readonly<Record<Tone, string>> = {
  body: "currentColor",
  shade: "color-mix(in oklab, currentColor 72%, #000)",
  tint: "color-mix(in oklab, currentColor 62%, #fff)",
};
const VISOR = "color-mix(in oklab, currentColor 22%, #0b0c12)";
const LIT = "color-mix(in oklab, currentColor 16%, #fff)";
const LAYER = "absolute inset-0 block";
const pct = (units: number) => `${((units / VIEW) * 100).toFixed(2)}%`;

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

function GlyphPath(props: { readonly glyph: Glyph; readonly x: number; readonly y: number; readonly mirror?: boolean }) {
  const { glyph } = props;
  const transform = `translate(${props.x} ${props.y})${props.mirror ? " scale(-1 1)" : ""}`;
  return glyph.stroke ? (
    <path d={glyph.d} strokeLinecap="round" strokeLinejoin="round" strokeWidth={glyph.stroke} style={{ fill: "none", stroke: LIT }} transform={transform} />
  ) : (
    <path d={glyph.d} style={{ fill: LIT }} transform={transform} />
  );
}

const Svg = (props: { readonly children: ReactNode }) => (
  <svg aria-hidden="true" className="absolute inset-0 block size-full overflow-visible" viewBox={`0 0 ${VIEW} ${VIEW}`}>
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
  /** What the Bot is doing; omitted, the avatar is still. */
  readonly state?: AvatarState | null | undefined;
  /** Unset under STILL_BELOW: a still avatar has no reactions. */
  readonly ref?: Ref<BotAvatarHandle> | undefined;
}

function lookOf(props: BotAvatarProps) {
  const seed = props.seed ?? `${props.shape ?? ""}|${props.color ?? ""}`;
  const look = lookFor(seed, { shape: props.shape, color: props.color });
  const color = props.color ?? (props.seed === undefined ? "var(--bot)" : look.color);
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
      viewBox={`0 0 ${VIEW} ${VIEW}`}
    >
      {"limb" in shape ? shape.limb.parts.map((part) => <Part key={part.d} part={part} />) : null}
      {shape.parts.map((part) => (
        <Part key={part.d} part={part} />
      ))}
      <g transform={`translate(${face.x} ${face.y}) scale(${face.s})`}>
        <path d={FACE.visor} style={{ fill: VISOR }} />
        <GlyphPath glyph={expression.left} x={-FACE.eyeX} y={FACE.eyeY} />
        <GlyphPath glyph={expression.right ?? expression.left} mirror={expression.right === undefined} x={FACE.eyeX} y={FACE.eyeY} />
      </g>
    </svg>
  );
}

function LiveAvatar(props: BotAvatarProps) {
  const { seed, name, shape, color, size } = lookOf(props);
  const compact = size < COMPACT_BELOW;
  const reduced = useReducedMotion();

  const asked = props.state ?? null;
  const [machine, setMachine] = useState(() => startMachine(asked));
  if (machine.asked !== asked) setMachine(advance(machine, { type: "asked", state: asked }));
  const shown = machine.shown;
  useEffect(() => {
    const hold = holdOf(shown);
    if (hold === null) return;
    const timer = setTimeout(() => setMachine((current) => advance(current, { type: "elapsed" })), hold.ms);
    return () => clearTimeout(timer);
  }, [shown]);

  const stateFace: ExpressionName = shown === null ? "neutral" : STATE_MOTION[shown].expression;
  const [reactionFace, setReactionFace] = useState<ExpressionName | null>(null);
  const expression: Expression = EXPRESSIONS[reactionFace ?? stateFace];

  const root = useRef<HTMLSpanElement | null>(null);
  const layers = useRef(new Map<RigLayer, HTMLElement>());
  const layerRef = useMemo(() => {
    const refs = new Map<RigLayer, (element: HTMLElement | null) => void>();
    for (const name of ["react", "sway", "body", "limb", "gaze", "lids"] as const) {
      refs.set(name, (element) => (element === null ? layers.current.delete(name) : layers.current.set(name, element)));
    }
    return (name: RigLayer) => refs.get(name)!;
  }, []);
  const rig = useRef<AvatarRig | null>(null);
  const ensureRig = () => (rig.current ??= new AvatarRig((name) => layers.current.get(name) ?? null));
  const played = useRef<{ readonly state: AvatarState | null; readonly expression: ExpressionName } | null>(null);

  useLayoutEffect(() => {
    if (reduced) {
      rig.current?.stop();
      played.current = null;
      return;
    }
    const before = played.current;
    played.current = { state: shown, expression: stateFace };
    if (shown === null && (before === null || before.state === null)) return;
    const loops = shown === null ? [] : STATE_MOTION[shown].loops(tempoFor(seed), compact);
    ensureRig().play(loops, { first: before === null || before.state === null, reopenEyes: before !== null && before.expression !== stateFace });
  }, [shown, stateFace, compact, reduced, seed]);

  const reacted = useRef(false);
  useLayoutEffect(() => {
    if (!reacted.current) return;
    if (!reduced) rig.current?.reopen();
  }, [reactionFace, reduced]);

  const animated = !reduced && shown !== null;
  useEffect(() => {
    if (!animated || root.current === null) return;
    return watchVisibility(root.current, (visible) => rig.current?.setVisible(visible));
  }, [animated]);
  const faceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      rig.current?.stop();
      clearTimeout(faceTimer.current);
    },
    [],
  );

  useImperativeHandle(
    props.ref,
    () => ({
      react: (name: AvatarReaction) => {
        if (reduced) return;
        const reaction = REACTIONS[name];
        ensureRig().react(name);
        reacted.current = true;
        setReactionFace(reaction.face);
        clearTimeout(faceTimer.current);
        faceTimer.current = setTimeout(() => setReactionFace(null), reaction.duration + 280);
      },
    }),
    [reduced],
  );

  const face = shape.face;
  const eyeY = FACE.eyeY;
  const style = { color, "--avatar-size": `${size}px` } as CSSProperties;
  const origin = (x: number, y: number): CSSProperties => ({ transformOrigin: `${pct(x)} ${pct(y)}` });
  return (
    <span
      {...a11y(props.label)}
      className={cn("relative block aspect-square h-auto w-(--avatar-size) shrink-0", props.className)}
      data-avatar-shape={name}
      data-avatar-state={shown ?? "still"}
      ref={root}
      style={style}
    >
      <span className={LAYER} ref={layerRef("react")} style={origin(24, 42)}>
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
              <path d={FACE.visor} style={{ fill: VISOR }} transform={`translate(${face.x} ${face.y}) scale(${face.s})`} />
            </Svg>
            <span className={LAYER} ref={layerRef("gaze")}>
              <span className={LAYER} ref={layerRef("lids")} style={origin(face.x, face.y + eyeY * face.s)}>
                <Svg>
                  <g transform={`translate(${face.x} ${face.y}) scale(${face.s})`}>
                    <GlyphPath glyph={expression.left} x={-FACE.eyeX} y={eyeY} />
                    <GlyphPath glyph={expression.right ?? expression.left} mirror={expression.right === undefined} x={FACE.eyeX} y={eyeY} />
                  </g>
                </Svg>
              </span>
              {expression.mouth && !compact ? (
                <Svg>
                  <g transform={`translate(${face.x} ${face.y}) scale(${face.s})`}>
                    <GlyphPath glyph={expression.mouth} x={0} y={0} />
                  </g>
                </Svg>
              ) : null}
            </span>
          </span>
        </span>
      </span>
    </span>
  );
}

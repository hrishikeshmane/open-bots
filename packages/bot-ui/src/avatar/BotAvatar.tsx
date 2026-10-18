/**
 * A Bot's avatar, the one used everywhere (roster, chat, details, lifecycle pages): a simple
 * shape with two eyes, after docs/hld/mockup.html's character set (Grok Bot's). The fill is the
 * Bot's color (`color`, else the inherited `--bot`); the eyes stay white in both themes.
 *
 * The shape names are BotSpec's `AvatarShape` (bot-kit): circle, squircle, hexagon and blob were
 * v1's first four (the mockup's hex and cloud); arch, pill, flower, drop and triangle complete the
 * set. bot-web tests that the two lists agree. An unknown shape draws as a squircle.
 */
import { memo, type CSSProperties } from "react";

import { cn } from "../lib/utils";

interface ShapeDef {
  readonly body: string;
  readonly stroke?: number;
  readonly eyes:
    | { readonly kind: "capsules"; readonly xs: readonly [number, number]; readonly y: number; readonly rotate?: string }
    | { readonly kind: "dots"; readonly xs: readonly [number, number]; readonly y: number };
}

/** Paths from the mockup's `av-*` symbols, viewBox 0 0 40 40. */
export const BOT_AVATAR_SHAPES = {
  squircle: { body: "M20 1c14 0 19 5 19 19s-5 19-19 19S1 34 1 20 6 1 20 1z", eyes: { kind: "capsules", xs: [13, 23], y: 14 } },
  circle: { body: "M20 1a19 19 0 1 1 0 38a19 19 0 1 1 0-38z", eyes: { kind: "capsules", xs: [14, 22], y: 13, rotate: "rotate(10 20 18)" } },
  arch: { body: "M3 19a17 17 0 0 1 34 0v16a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z", eyes: { kind: "capsules", xs: [13.5, 22.5], y: 15 } },
  pill: { body: "M20 1a15 15 0 0 1 15 15v8a15 15 0 0 1-30 0v-8A15 15 0 0 1 20 1z", eyes: { kind: "capsules", xs: [14, 22], y: 13 } },
  flower: {
    body: "M20 1a7 7 0 0 1 6.2 3.8A7 7 0 0 1 35.2 13.8 7 7 0 0 1 35.2 26.2 7 7 0 0 1 26.2 35.2 7 7 0 0 1 13.8 35.2 7 7 0 0 1 4.8 26.2 7 7 0 0 1 4.8 13.8 7 7 0 0 1 13.8 4.8 7 7 0 0 1 20 1z",
    eyes: { kind: "capsules", xs: [13.5, 22.5], y: 14 },
  },
  drop: { body: "M20 1.5c6 8.5 16 15.5 16 24.5a16 13 0 0 1-32 0c0-9 10-16 16-24.5z", eyes: { kind: "capsules", xs: [14, 22], y: 19, rotate: "rotate(-12 20 24)" } },
  hexagon: { body: "M20 4l14 8v16l-14 8-14-8V12z", stroke: 5, eyes: { kind: "capsules", xs: [14, 22], y: 14 } },
  triangle: { body: "M20 6l15 28H5z", stroke: 6, eyes: { kind: "dots", xs: [16, 24], y: 25 } },
  blob: { body: "M12 36a10 10 0 0 1-2.5-19.7A11 11 0 0 1 30.6 13 9.5 9.5 0 0 1 29 36z", eyes: { kind: "capsules", xs: [14, 22], y: 19, rotate: "rotate(8 20 24)" } },
} as const satisfies Readonly<Record<string, ShapeDef>>;

export type BotAvatarShape = keyof typeof BOT_AVATAR_SHAPES;

const isShape = (shape: string | null | undefined): shape is BotAvatarShape => typeof shape === "string" && shape in BOT_AVATAR_SHAPES;

export const BotAvatar = memo(function BotAvatar(props: {
  readonly shape?: string | null | undefined;
  /** The Bot's color (BotSpec avatar.color); defaults to the inherited `--bot`. */
  readonly color?: string | null | undefined;
  readonly size?: number | undefined;
  readonly className?: string | undefined;
  /** Accessible name; decorative (hidden) when omitted. */
  readonly label?: string | undefined;
}) {
  const shape: ShapeDef = BOT_AVATAR_SHAPES[isShape(props.shape) ? props.shape : "squircle"];
  const size = props.size ?? 28;
  const style: CSSProperties = { color: props.color ?? "var(--bot)" };
  const { eyes } = shape;
  return (
    <svg
      aria-hidden={props.label ? undefined : true}
      aria-label={props.label}
      className={cn("block shrink-0", props.className)}
      height={size}
      role={props.label ? "img" : undefined}
      style={style}
      viewBox="0 0 40 40"
      width={size}
    >
      <path
        d={shape.body}
        fill="currentColor"
        stroke={shape.stroke ? "currentColor" : undefined}
        strokeLinejoin={shape.stroke ? "round" : undefined}
        strokeWidth={shape.stroke}
      />
      {eyes.kind === "dots" ? (
        <g className="fill-white">
          <circle cx={eyes.xs[0]} cy={eyes.y} r="2.6" />
          <circle cx={eyes.xs[1]} cy={eyes.y} r="2.6" />
        </g>
      ) : (
        <g className="fill-white" transform={eyes.rotate}>
          <rect height="9" rx="2" width="4" x={eyes.xs[0]} y={eyes.y} />
          <rect height="9" rx="2" width="4" x={eyes.xs[1]} y={eyes.y} />
        </g>
      )}
    </svg>
  );
});

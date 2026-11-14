/**
 * A Bot's avatar: bot-ui's avatar/BotAvatar.tsx shapes (paths from docs/hld/mockup.html, viewBox
 * 0 0 40 40) drawn with react-native-svg; the eyes stay white in both themes, as bot-web. Keep the
 * paths in step with bot-ui's BOT_AVATAR_SHAPES. An unknown shape draws as a squircle.
 */
import { memo } from "react";
import Svg, { Circle, G, Path, Rect } from "react-native-svg";

type Eyes = { readonly kind: "capsules"; readonly xs: readonly [number, number]; readonly y: number; readonly rotate?: string } | { readonly kind: "dots"; readonly xs: readonly [number, number]; readonly y: number };

const SHAPES: Readonly<Record<string, { readonly body: string; readonly stroke?: number; readonly eyes: Eyes }>> = {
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
};

export const BotAvatar = memo(function BotAvatar(props: { readonly shape?: string | null; readonly color?: string | null; readonly size?: number; readonly fallbackColor: string }) {
  const shape = SHAPES[props.shape ?? "squircle"] ?? SHAPES.squircle!;
  const size = props.size ?? 28;
  const color = props.color ?? props.fallbackColor;
  const { eyes } = shape;
  return (
    <Svg width={size} height={size} viewBox="0 0 40 40" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path d={shape.body} fill={color} stroke={shape.stroke ? color : undefined} strokeLinejoin={shape.stroke ? "round" : undefined} strokeWidth={shape.stroke} />
      {eyes.kind === "dots" ? (
        <G fill="#ffffff">
          <Circle cx={eyes.xs[0]} cy={eyes.y} r={2.6} />
          <Circle cx={eyes.xs[1]} cy={eyes.y} r={2.6} />
        </G>
      ) : (
        <G fill="#ffffff" transform={eyes.rotate}>
          <Rect height={9} rx={2} width={4} x={eyes.xs[0]} y={eyes.y} />
          <Rect height={9} rx={2} width={4} x={eyes.xs[1]} y={eyes.y} />
        </G>
      )}
    </Svg>
  );
});

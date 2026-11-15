/**
 * A Bot's avatar, the one bot-web draws (packages/bot-ui/src/avatar/BotAvatar.tsx `StillAvatar`;
 * SYNC.md: adapted): one of OpenBots' twelve characters (./avatarArt, copied from bot-ui) wearing the
 * family face, in the Bot's color, else the color its `seed` hashes to (bot-kit `lookFor`). Still at
 * every size (bot-web's blink, lean and idle rig is DOM animation); the state picks the expression,
 * as bot-web's does. `RosterAvatar` adds the row's status badge in bot-web's roster colors.
 */
import { lookFor } from "@open-bots/bot-kit/bots";
import type { RosterStatus } from "@open-bots/bot-kit/roster";
import { memo, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { G, Path } from "react-native-svg";

import { avatarPalette } from "../lib/color";
import type { Theme } from "../theme";
import { EXPRESSIONS, FACE, FRAME_BOX, SHAPES, type Expression, type ExpressionName, type Glyph, type ShapePart } from "./avatarArt";

/** What the Bot is doing (bot-ui motion.ts AVATAR_STATES), as the face it wears. */
export type AvatarState = "idle" | "working" | "needs-you" | "done" | "asleep" | "failed";
const STATE_FACE: Readonly<Record<AvatarState, ExpressionName>> = { idle: "neutral", working: "focused", "needs-you": "attentive", done: "happy", asleep: "sleepy", failed: "sad" };

export interface BotAvatarProps {
  readonly shape?: string | null | undefined;
  /** The Bot's color (BotSpec avatar.color); defaults to the seed's color. */
  readonly color?: string | null | undefined;
  /** The Bot's id (its slug): picks the look it did not choose. */
  readonly seed?: string | undefined;
  readonly size?: number | undefined;
  readonly state?: AvatarState | null | undefined;
}

function PartPath(props: { readonly part: ShapePart; readonly palette: ReturnType<typeof avatarPalette> }) {
  const fill = props.palette[props.part.tone ?? "body"];
  const round = props.part.round;
  return <Path d={props.part.d} fill={fill} stroke={round ? fill : undefined} strokeWidth={round} strokeLinejoin={round ? "round" : undefined} />;
}

/** A glyph in ink and, for an eye with one, its catchlight: the light stays top left, so it never mirrors. */
function GlyphPath(props: { readonly glyph: Glyph; readonly x: number; readonly y: number; readonly mirror?: boolean; readonly ink: string; readonly paper: string }) {
  const { glyph } = props;
  const at = `translate(${props.x} ${props.y})`;
  const transform = props.mirror ? `${at} scale(-1 1)` : at;
  return (
    <>
      {glyph.stroke ? <Path d={glyph.d} fill="none" stroke={props.ink} strokeWidth={glyph.stroke} strokeLinecap="round" strokeLinejoin="round" transform={transform} /> : <Path d={glyph.d} fill={props.ink} transform={transform} />}
      {glyph.spark ? <Path d={glyph.spark} fill={props.paper} transform={at} /> : null}
    </>
  );
}

export const BotAvatar = memo(function BotAvatar(props: BotAvatarProps) {
  const seed = props.seed ?? `${props.shape ?? ""}|${props.color ?? ""}`;
  const look = lookFor(seed, { shape: props.shape, color: props.color });
  const shape = SHAPES[look.shape];
  const palette = useMemo(() => avatarPalette(look.color), [look.color]);
  const expression: Expression = EXPRESSIONS[STATE_FACE[props.state ?? "idle"]];
  const size = props.size ?? 28;
  const face = shape.face;
  return (
    <Svg width={size} height={size} viewBox={FRAME_BOX}>
      {"limb" in shape ? shape.limb.parts.map((part) => <PartPath key={part.d} part={part} palette={palette} />) : null}
      {shape.parts.map((part) => (
        <PartPath key={part.d} part={part} palette={palette} />
      ))}
      <G transform={`translate(${face.x} ${face.y}) scale(${face.s})`}>
        <Path d={FACE.cheeks} fill={palette.tint} opacity={0.9} />
        <GlyphPath glyph={expression.left} x={-FACE.eyeX} y={FACE.eyeY} ink={palette.ink} paper={palette.paper} />
        <GlyphPath glyph={expression.right ?? expression.left} mirror={expression.right === undefined} x={FACE.eyeX} y={FACE.eyeY} ink={palette.ink} paper={palette.paper} />
        {expression.mouth ? <GlyphPath glyph={expression.mouth} x={0} y={0} ink={palette.ink} paper={palette.paper} /> : null}
      </G>
    </Svg>
  );
});

/** bot-web's roster badge (features/roster/parts.tsx BADGE): amber needs you, red failed, strong unread, green working, none idle. */
export function badgeColor(status: RosterStatus, theme: Theme): string | null {
  switch (status) {
    case "needs-you":
      return theme.warning;
    case "error":
      return theme.error;
    case "unread":
      return theme.strong;
    case "working":
      return theme.success;
    default:
      return null;
  }
}

/** What a row's avatar acts out (parts.tsx AVATAR_STATE): a failure droops; a card asks for you; unread is at rest. */
export function avatarState(status: RosterStatus): AvatarState {
  return status === "error" ? "failed" : status === "needs-you" || status === "working" ? status : "idle";
}

/** The avatar with its status as a dot at the bottom right, ringed in the surface it sits on (parts.tsx RosterAvatar, ChatPill PillFace). */
export function RosterAvatar(props: { readonly shape: string | null | undefined; readonly color: string | null | undefined; readonly seed: string; readonly status: RosterStatus; readonly size: number; readonly theme: Theme; readonly ring?: string; readonly badgeSize?: number }) {
  const badge = badgeColor(props.status, props.theme);
  const badgeSize = props.badgeSize ?? 14;
  return (
    <View style={{ width: props.size, height: props.size }}>
      <BotAvatar shape={props.shape} color={props.color} seed={props.seed} size={props.size} state={avatarState(props.status)} />
      {badge === null ? null : <View style={[styles.badge, { width: badgeSize, height: badgeSize, borderRadius: badgeSize / 2, backgroundColor: badge, borderColor: props.ring ?? props.theme.canvas }]} />}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { position: "absolute", right: -2, bottom: -2, borderWidth: 2 },
});

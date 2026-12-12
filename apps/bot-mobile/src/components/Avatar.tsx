/**
 * A Bot's avatar, the one bot-web draws when it is still (packages/bot-ui/src/avatar/BotAvatar.tsx
 * `StillAvatar`; SYNC.md: adapted): one of OpenBots' characters (./avatarArt, copied from bot-ui), a
 * body in the Bot's color with its form and two eyes, else the color its `seed` hashes to (bot-kit
 * `lookFor`). Still at every size (bot-web plays the characters' Lottie animations; the phone does
 * not yet); the state picks the pose, as bot-web's does. `RosterAvatar` adds the row's status badge
 * in bot-web's roster colors.
 */
import { lookFor } from "@open-bots/bot-kit/bots";
import type { RosterStatus } from "@open-bots/bot-kit/roster";
import { memo } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { G, Path, Rect } from "react-native-svg";

import type { Theme } from "../theme";
import { PAINT, STILLS, type Pose } from "./avatarArt";

/** What the Bot is doing (bot-ui motion.ts AVATAR_STATES), as the pose it holds. */
export type AvatarState = Exclude<Pose, "rest">;

/** A glint: white in both themes, as bot-web's (the eyes' own colour is in the art). */
const GLINT = "#ffffff";

export interface BotAvatarProps {
  readonly shape?: string | null | undefined;
  /** The Bot's color (BotSpec avatar.color); defaults to the seed's color. */
  readonly color?: string | null | undefined;
  /** The Bot's id (its slug): picks the look it did not choose. */
  readonly seed?: string | undefined;
  readonly size?: number | undefined;
  readonly state?: AvatarState | null | undefined;
}

export const BotAvatar = memo(function BotAvatar(props: BotAvatarProps) {
  const seed = props.seed ?? `${props.shape ?? ""}|${props.color ?? ""}`;
  const look = lookFor(seed, { shape: props.shape, color: props.color });
  const still = STILLS[look.shape]![props.state ?? "idle"];
  const size = props.size ?? 28;
  const { body, eyes } = still;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${still.box} ${still.box}`}>
      <G {...(body.transform === null ? {} : { transform: body.transform })}>
        <Path d={body.d} fill={look.color} {...(body.round === null ? {} : { stroke: look.color, strokeWidth: body.round, strokeLinejoin: "round" as const })} />
        {(PAINT[look.shape] ?? []).map((layer, index) => (
          <Path key={`paint${index}`} d={layer.d} fill={layer.fill} fillOpacity={layer.opacity} />
        ))}
        <G {...(eyes.transform === null ? {} : { transform: eyes.transform })}>
          {eyes.rects.map((rect, index) => (
            <Rect key={index} x={rect.x} y={rect.y} width={rect.w} height={rect.h} {...(rect.r > 0 ? { rx: rect.r } : {})} fill={eyes.color} />
          ))}
          {eyes.glints.map((rect, index) => (
            <Rect key={`glint${index}`} x={rect.x} y={rect.y} width={rect.w} height={rect.h} fill={GLINT} />
          ))}
          {eyes.happy === null ? null : eyes.happy.stroke === null ? <Path d={eyes.happy.d} fill={eyes.color} /> : <Path d={eyes.happy.d} fill="none" stroke={eyes.color} strokeWidth={eyes.happy.stroke} strokeLinecap="round" />}
        </G>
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

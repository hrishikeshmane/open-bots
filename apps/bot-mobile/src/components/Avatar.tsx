/**
 * A Bot's avatar, as bot-web's (packages/bot-ui/src/avatar/BotAvatar.tsx; SYNC.md: adapted): one of
 * OpenBots' characters, a body in the Bot's color with its form and two eyes, else the color its
 * `seed` hashes to (bot-kit `lookFor`). It plays the same animation bot-web plays: the Lottie files'
 * moving parts, compiled into ../avatar/tracks.ts and drawn with react-native-svg, sequenced by
 * bot-ui's performer and state machine (copied into ../avatar). By size, as bot-web's:
 * - under 20 pt: the state's still pose, never animated;
 * - 20 to 47 pt (rows, the chat's title): still unless a `state` is given;
 * - from 48 pt (the pinned faces): alive even without a `state`, with the fuller beats.
 * One clock serves every avatar (../avatar/clock.ts); it stops while the app is away, an avatar off
 * screen holds its pose, and with Reduce Motion every avatar is its state's still pose.
 * `RosterAvatar` adds the row's status badge in bot-web's roster colors.
 */
import { lookFor } from "@open-bots/bot-kit/bots";
import type { RosterStatus } from "@open-bots/bot-kit/roster";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { G, Path, Rect } from "react-native-svg";

import { AvatarActor } from "../avatar/clock";
import { artOf, frameOf, matrixText, poseFrameOf } from "../avatar/evaluate";
import { advance, holdOf, startMachine } from "../avatar/machine.ts";
import type { AvatarState as MotionState, Tier } from "../avatar/motion.ts";
import { avatarClock, avatarNow, useAvatarInView, useReducedMotion } from "../avatar/runtime";
import { FAMILY_TRACKS, type CharacterArt } from "../avatar/tracks";
import type { Theme } from "../theme";

/** What the Bot is doing (bot-ui motion.ts AVATAR_STATES), as the pose it holds. */
export type AvatarState = MotionState;

/** From this size the avatar idles unasked and plays its fuller beats (bot-ui BotAvatar `FULL_FROM`). */
export const FULL_FROM = 48;
/** Below this it is one still drawing (bot-ui `STILL_BELOW`). */
export const STILL_BELOW = 20;

/** A glint: white in both themes, as bot-web's (the eyes' own colour is in the art). */
const GLINT = "#ffffff";

export interface BotAvatarProps {
  readonly shape?: string | null | undefined;
  /** The Bot's color (BotSpec avatar.color); defaults to the seed's color. */
  readonly color?: string | null | undefined;
  /** The Bot's id (its slug): picks the look it did not choose, and its own timing. */
  readonly seed?: string | undefined;
  readonly size?: number | undefined;
  /** What the Bot is doing. Omitted, a row avatar is still and a full one idles; null is still at any size. */
  readonly state?: AvatarState | null | undefined;
}

export const BotAvatar = memo(function BotAvatar(props: BotAvatarProps) {
  const seed = props.seed ?? `${props.shape ?? ""}|${props.color ?? ""}`;
  const look = lookFor(seed, { shape: props.shape, color: props.color });
  const size = props.size ?? 28;
  if (size < STILL_BELOW) return <AvatarArt shape={look.shape} color={look.color} size={size} frame={poseFrameOf(artOf(look.shape).family, props.state ?? null)} />;
  return <LiveAvatar shape={look.shape} color={look.color} seed={seed} size={size} state={props.state} />;
});

function LiveAvatar(props: { readonly shape: string; readonly color: string; readonly seed: string; readonly size: number; readonly state: AvatarState | null | undefined }) {
  const { shape, seed } = props;
  const family = artOf(shape).family;
  const tier: Tier = props.size >= FULL_FROM ? "full" : "row";
  const reduced = useReducedMotion();
  const inView = useAvatarInView(seed);

  // The state shown: a run that ends shows `done` first, and `done` passes back to idle (bot-ui machine.ts).
  const asked = props.state === undefined ? (tier === "full" ? "idle" : null) : props.state;
  const [machine, setMachine] = useState(() => startMachine(asked));
  if (machine.asked !== asked) setMachine(advance(machine, { type: "asked", state: asked }));
  const shown = machine.shown;
  useEffect(() => {
    const hold = holdOf(shown);
    if (hold === null) return;
    const timer = setTimeout(() => setMachine((current) => advance(current, { type: "elapsed" })), hold.ms);
    return () => clearTimeout(timer);
  }, [shown]);

  const plays = !reduced && shown !== null;
  const [frame, setFrame] = useState<number | null>(null);
  const actor = useRef<AvatarActor | null>(null);
  const latest = useRef({ shown, inView });
  latest.current = { shown, inView };

  useEffect(() => {
    if (!plays) return;
    const made = new AvatarActor(avatarClock, family, tier, seed, FAMILY_TRACKS[family].changes, setFrame);
    if (!latest.current.inView) made.setVisible(false);
    made.setState(latest.current.shown, avatarNow(), true);
    actor.current = made;
    return () => {
      made.destroy();
      actor.current = null;
      setFrame(null);
    };
  }, [plays, family, tier, seed]);
  useEffect(() => {
    actor.current?.setState(shown, avatarNow(), false);
  }, [shown]);
  useEffect(() => {
    actor.current?.setVisible(inView);
  }, [inView]);

  return <AvatarArt shape={shape} color={props.color} size={props.size} frame={plays && frame !== null ? frame : poseFrameOf(family, shown)} />;
}

/**
 * The character at a frame of its animation. The svg is the animation's canvas (the grid plus a
 * margin for motion), so it reaches past the avatar's box as bot-web's stage does; the box itself
 * is `size` square.
 */
const AvatarArt = memo(function AvatarArt(props: { readonly shape: string; readonly color: string; readonly size: number; readonly frame: number }) {
  const art = artOf(props.shape);
  const canvas = FAMILY_TRACKS[art.family].canvas;
  const at = frameOf(props.shape, props.frame);
  const outer = (props.size * canvas) / art.box;
  const reach = (outer - props.size) / 2;
  // The body and its form never change within the animation: one element, reused every frame.
  const body = useMemo(() => <Body art={art} color={props.color} />, [art, props.color]);
  return (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={{ width: props.size, height: props.size, overflow: "visible" }}>
      <Svg width={outer} height={outer} viewBox={`0 0 ${canvas} ${canvas}`} style={{ position: "absolute", left: -reach, top: -reach }}>
        <G transform={matrixText(at.spin)}>
          <G transform={matrixText(at.rig)}>
            {body}
            <G transform={matrixText(at.eyes)}>
              {at.happy > 0 ? (
                <G opacity={at.happy}>{art.happy.stroke === null ? <Path d={art.happy.d} fill={art.ink} /> : <Path d={art.happy.d} fill="none" stroke={art.ink} strokeWidth={art.happy.stroke} strokeLinecap="round" />}</G>
              ) : null}
              {at.open > 0 ? (
                <G opacity={at.open}>
                  {at.rects.map((rect, index) => (
                    <Rect key={index} x={rect.x} y={rect.y} width={rect.w} height={rect.h} {...(rect.r > 0 ? { rx: rect.r } : {})} fill={art.ink} />
                  ))}
                </G>
              ) : null}
              {at.glint > 0 && art.glints.length > 0 ? (
                <G opacity={at.glint}>
                  {art.glints.map((rect, index) => (
                    <Rect key={index} x={rect.x} y={rect.y} width={rect.w} height={rect.h} fill={GLINT} />
                  ))}
                </G>
              ) : null}
            </G>
          </G>
        </G>
      </Svg>
    </View>
  );
});

function Body(props: { readonly art: CharacterArt; readonly color: string }) {
  const { body, paint } = props.art;
  return (
    <>
      <Path d={body.d} fill={props.color} {...(body.round === null ? {} : { stroke: props.color, strokeWidth: body.round, strokeLinejoin: "round" as const })} />
      {paint.map((layer, index) => (
        <Path key={index} d={layer.d} fill={layer.fill} fillOpacity={layer.opacity} />
      ))}
    </>
  );
}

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

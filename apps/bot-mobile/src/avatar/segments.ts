// Copied from packages/bot-ui/src/avatar/segments.ts by apps/bot-mobile/scripts/sync-avatar-art.mjs. Do not edit.
/**
 * The segments of a family's timeline: every clip of every state, laid end to end. The generator
 * (./lottie.ts) writes them into each animation as markers and the sequencer (./performer.ts)
 * plays them by name, both from this one table.
 *   `<state>/enter`      the rest pose to the state's pose (played backwards, it leaves the state)
 *   `<state>/leave`      a family with `leave`: what plays as the state ends, in its pose
 *   `<state>/<clip>`     the state's intro, loop and beats
 *   `<state>/!<name>`    a reaction, played over the state
 * A segment of N frames starts at `from`; frame `from + N` holds the pose it ends on, and one more
 * spare frame separates it from the next segment.
 */
import type { AvatarFamily } from "@open-bots/bot-kit/domain";

import { AVATAR_REACTIONS, AVATAR_STATES, MOTION, REST, type Clip, type FamilyMotion, type Pose } from "./motion.ts";

export interface Segment {
  readonly name: string;
  readonly from: number;
  readonly frames: number;
}

/** Every segment in timeline order, with the clip it plays and the pose it plays over. */
export function clipsOf(motion: FamilyMotion): ReadonlyArray<{ readonly name: string; readonly clip: Clip; readonly pose: Pose }> {
  const out: Array<{ name: string; clip: Clip; pose: Pose }> = [];
  for (const state of AVATAR_STATES) {
    const definition = motion.states[state];
    const pose: Pose = { ...REST, ...definition.pose };
    out.push({ name: `${state}/enter`, clip: motion.enter(pose), pose });
    if (motion.leave) out.push({ name: `${state}/leave`, clip: motion.leave(pose), pose });
    const names = new Set<string>();
    if (definition.intro) names.add(definition.intro);
    if (definition.loop) names.add(definition.loop);
    for (const beats of Object.values(definition.beats ?? {})) for (const [, name] of beats.picks) names.add(name);
    for (const name of names) {
      const clip = motion.clips[name];
      if (clip === undefined) throw new Error(`${state} plays an unknown clip: ${name}`);
      out.push({ name: `${state}/${name}`, clip, pose });
    }
    for (const reaction of AVATAR_REACTIONS) out.push({ name: `${state}/!${reaction}`, clip: motion.reactions[reaction], pose });
  }
  return out;
}

export function segmentsOf(motion: FamilyMotion): ReadonlyArray<Segment> {
  let from = 0;
  return clipsOf(motion).map(({ name, clip }) => {
    const frames = Math.round((clip.ms * motion.fps) / 1000);
    const segment = { name, from, frames };
    from += frames + 2;
    return segment;
  });
}

const tables = new Map<AvatarFamily, ReadonlyMap<string, Segment>>();

/** A family's segments by name. */
export function segmentTable(family: AvatarFamily): ReadonlyMap<string, Segment> {
  let table = tables.get(family);
  if (table === undefined) {
    table = new Map(segmentsOf(MOTION[family]).map((segment) => [segment.name, segment]));
    tables.set(family, table);
  }
  return table;
}

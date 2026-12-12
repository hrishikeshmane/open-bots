/**
 * The Bots a group chat can take (New group chat's picker, Room settings › Add a Bot): the
 * directory's Bots with a bot.json and a home chat, not hidden, minus the room's own; a Codex Bot is
 * listed but can't join yet (each seat is isolated by its folder's settings, which Codex Bots can't
 * take: R3). While the directory still reads and nothing is listed, the list is loading, never
 * "no Bots". Pure.
 */
import type { BotRecord } from "@open-bots/bot-kit/bots";

export interface RoomCandidate {
  readonly slug: string;
  readonly name: string;
  readonly avatar: NonNullable<BotRecord["spec"]>["avatar"];
  /** Runs on Codex: shown, not pickable. */
  readonly codex: boolean;
}

export type RoomCandidates =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly error: string }
  | { readonly status: "ready"; readonly bots: ReadonlyArray<RoomCandidate> };

export function roomCandidates(
  directory: { readonly status: string; readonly error: string | null; readonly records: ReadonlyArray<BotRecord>; readonly unread: ReadonlyMap<string, unknown> },
  options: { readonly codexInstanceId: string; readonly exclude?: ReadonlyArray<string> },
): RoomCandidates {
  const exclude = new Set(options.exclude ?? []);
  const bots: Array<RoomCandidate> = [];
  for (const record of directory.records) {
    const spec = record.spec;
    if (spec === null || record.homeThread === null || record.state?.placement.hidden === true || exclude.has(record.slug)) continue;
    bots.push({ slug: record.slug, name: spec.name, avatar: spec.avatar, codex: record.state?.providerInstanceId === options.codexInstanceId });
  }
  if (bots.length > 0) return { status: "ready", bots };
  // Nothing to list yet: the listing or a Bot's bot.json is still being read (or this browser isn't connected yet).
  if (directory.status === "loading" || directory.status === "no-server" || directory.unread.size > 0) return { status: "loading" };
  if (directory.status === "error" || directory.status === "no-control") return { status: "error", error: directory.error ?? "OpenBots couldn't read your Bots." };
  return { status: "ready", bots };
}

/** Why Create is off, in a person's words (the first thing missing), or null when it isn't. */
export function createBlocker(input: { readonly name: string; readonly picked: number; readonly min: number; readonly full: boolean; readonly max: number }): string | null {
  if (input.full) return `You have ${input.max} group chats, the most for now. Delete one to make another.`;
  if (input.picked < input.min) return `Pick at least ${input.min} Bots.`;
  if (input.name.trim() === "") return "Give it a name.";
  return null;
}

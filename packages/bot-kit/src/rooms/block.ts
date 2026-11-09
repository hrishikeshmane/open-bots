/**
 * A handoff block in a member's reply (handoffs-rooms.md R7): the same strict block as a home
 * chat's (`parseHandoffBlock`), read the same way (`replyHandoffs`), with the room's rules on
 * top: `to` is a member of THIS room (its mention name, with or without `@`, its slug, or its
 * display name), never the sender; no `files` yet; `reply` is ignored (the target's reply goes
 * to the room). Pure.
 */
import { parseHandoffBlock, replyHandoffs, type HandoffBlockParse } from "../handoffs/block.ts";

export interface RoomBlockMember {
  readonly slug: string;
  readonly mentionName: string;
  readonly name: string;
}

export type RoomHandoffParse =
  | { readonly ok: true; readonly to: string; readonly task: string; readonly context: string }
  /** `code`: what the room's feed says in plain words (the reason is the block's own, for the log reader). */
  | { readonly ok: false; readonly reason: string; readonly code: "files" | "unknown-bot" | "self" | "nested" | "unreadable" };

/** The first handoff block of a finished reply, checked for this room, or null when the reply has none. */
export function roomReplyHandoff(text: string, options: { readonly from: string; readonly members: ReadonlyArray<RoomBlockMember> }): RoomHandoffParse | null {
  const blocks = replyHandoffs(text);
  const first = blocks[0];
  if (first === undefined) return null;
  return parseRoomHandoff(first.json, { from: options.from, members: options.members, nested: first.nested });
}

export function parseRoomHandoff(json: string | null, options: { readonly from: string; readonly members: ReadonlyArray<RoomBlockMember>; readonly nested?: boolean }): RoomHandoffParse {
  let text = json;
  if (json !== null && options.nested !== true) {
    try {
      const value: unknown = JSON.parse(json);
      if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        const record = { ...(value as Record<string, unknown>) };
        if ("files" in record) return { ok: false, reason: "Files can't be handed over in a group chat yet.", code: "files" };
        if (typeof record.to === "string") {
          const to = record.to.trim().replace(/^@/u, "");
          const byMention = options.members.find((member) => member.mentionName.toLowerCase() === to.toLowerCase());
          record.to = byMention !== undefined ? byMention.slug : to;
        }
        delete record.reply;
        text = JSON.stringify(record);
      }
    } catch {
      // parseHandoffBlock says why.
    }
  }
  const parsed: HandoffBlockParse = parseHandoffBlock(text, {
    index: 0,
    from: options.from,
    bots: options.members.map((member) => ({ botId: member.slug, name: member.name })),
    ...(options.nested === true ? { nested: true } : {}),
  });
  if (!parsed.ok) {
    if (parsed.code === "unknown-bot") return { ok: false, reason: "It names a Bot that isn't in this group chat.", code: "unknown-bot" };
    return { ok: false, reason: parsed.reason, code: parsed.code === "self" || parsed.code === "nested" ? parsed.code : "unreadable" };
  }
  return { ok: true, to: parsed.block.to, task: parsed.block.task, context: parsed.block.context };
}

/**
 * "Allow edits this session" for a Claude Bot (real-Claude QA RC3-08; FOUNDATION §11k): a grant
 * kept in memory per thread and per Claude provider session, so the user's choice lasts the
 * session and not just the turn. The launcher keeps it (handAllows.mjs), so each edit it allows
 * waits for a command of the Bot to end, and every page shows the same one.
 *
 * Why it is needed: for a file edit Claude's only session suggestion is `setMode acceptEdits`, T3
 * forwards it as is, and T3 puts the live process back in the thread's mode before every prompt
 * (ClaudeAdapterV2.ts "Put the live process back in the thread's mode"), so the next turn's write
 * asked again. With a grant, the launcher answers that session's later file-change cards itself,
 * each with Allow once (`accept`): never acceptForSession, which T3 turns into Claude's
 * suggestions or, when there are none (a sensitive file in an acceptEdits turn), a bare session
 * `Write` allow that let later writes outside every folder through (security review of 4168f94).
 * So the grant changes no mode and adds no rule or dir, every edit is checked, and Revoke binds at
 * once. Only these cards:
 *   - a Claude Bot's (the `claude-bots` instance; never Codex, never another instance);
 *   - a live `file-change` request asked by the grant's own provider session, linked by its
 *     native id to a file-change call naming its files;
 *   - files the launcher resolves inside that Bot's folder and that are no persona or protected
 *     path (its editGrant.mjs, links followed); anything else asks;
 *   - each card once, never one the user is answering (the launcher's claims).
 * A grant ends when its session ends or another starts (a restart, a persona save), when the
 * thread's instance changes, on Stop, and on Revoke. It is never written anywhere and never
 * crosses threads. Pure: plain types only (verify:bots-offline (h) imports it as is).
 */
import { linkApprovalTool } from "./policy.ts";
import type { ChatItem, ChatPendingApproval, ThreadChatView } from "./types.ts";

/** The only instance a grant is ever for (the adapter's BOTS_PROVIDER_INSTANCE_ID). */
export const EDIT_GRANT_INSTANCE_ID = "claude-bots";

/** One thread's grant: its session, and what it answered. */
export interface EditGrant {
  readonly providerSessionId: string;
  /**
   * When the grant's session started (T3's session record `createdAt`). T3 keeps the session id
   * across a restart, so a grant is bound to both: a restarted session is another session.
   */
  readonly sessionCreatedAt: string | null;
  readonly instanceId: string;
  readonly grantedAt: string;
  /** Requests answered under it (the card that granted it included): never answered twice. */
  readonly answered: ReadonlyArray<string>;
}

type Chat = Pick<ThreadChatView, "items" | "pending" | "model"> & { readonly providerSession?: ThreadChatView["providerSession"] };

/** The file-change call a request is about, linked by its native id: its files, or why not. */
function linkedFiles(approval: ChatPendingApproval, items: ReadonlyArray<ChatItem>): ReadonlyArray<string> | string {
  const approvalItem = items.find((item) => item.kind === "approval" && item.requestId === approval.requestId) ?? null;
  const link = linkApprovalTool(approval, items, approvalItem);
  if (link === null || link.how !== "native") return "it is not linked to its call";
  if (link.tool.kind !== "file_change") return "it is not a file change";
  const files = link.tool.paths.filter((file) => typeof file === "string" && file !== "");
  if (files.length === 0) return "it names no file";
  // Only an absolute path is the file Claude writes: T3 labels a call without one ("NotebookEdit
  // result"), and `~/x` or a bare name could be another file than the launcher would check.
  if (files.some((file) => !file.startsWith("/"))) return "it names a file by no absolute path";
  return files;
}

/**
 * What a decision on `requestId` would grant: `{ providerSessionId, files }`, or why it grants
 * nothing (the decision is still sent; only no grant follows).
 */
export function editGrantStart(input: { readonly decision: string; readonly requestId: string; readonly chat: Chat | null; readonly attended?: boolean }): { readonly providerSessionId: string; readonly sessionCreatedAt: string | null; readonly files: ReadonlyArray<string> } | string {
  if (input.decision !== "acceptForSession") return "not Allow this session";
  // A card of a handoff run (or of one nobody can attribute) is answered one at a time (docs/hld/handoffs-rooms.md §2.8).
  if (input.attended !== true) return "asked during a handoff: no grant";
  const chat = input.chat;
  if (chat === null) return "the chat isn't loaded";
  if (chat.model.instanceId !== EDIT_GRANT_INSTANCE_ID) return "only a Claude Bot's edits are kept for the session";
  const approval = chat.pending.approvals.find((candidate) => candidate.requestId === input.requestId) ?? null;
  if (approval === null) return "the request is not open";
  if (approval.requestKind !== "file-change") return "only file edits are kept for the session";
  if (!approval.live || !approval.providerSessionId) return "the request has no live session";
  const session = chat.providerSession ?? null;
  if (session === null || session.id !== approval.providerSessionId) return "the session that asked is not the chat's current one";
  // Without its start time a restart (same id, new record) couldn't be told apart: no grant (security r1 NIT).
  if (typeof session.createdAt !== "string" || session.createdAt === "") return "the session's start isn't known";
  const files = linkedFiles(approval, chat.items);
  return typeof files === "string" ? files : { providerSessionId: approval.providerSessionId, sessionCreatedAt: session.createdAt ?? null, files };
}

/** The grant the launcher says holds for the chat now (since `grantedAt`), as the checks here read one: for the session the chat is in. Null: none. */
export function heldGrant(chat: Chat | null, grantedAt: string | null): EditGrant | null {
  const session = chat?.providerSession ?? null;
  return grantedAt === null || session === null ? null : { providerSessionId: session.id, sessionCreatedAt: session.createdAt ?? null, instanceId: EDIT_GRANT_INSTANCE_ID, grantedAt, answered: [] };
}

/** Why `grant` no longer holds for `chat`, or null while it does. */
export function editGrantEnded(grant: EditGrant, chat: Chat | null): string | null {
  if (chat === null) return "the chat isn't loaded";
  if (chat.model.instanceId !== grant.instanceId) return "the chat's provider changed";
  const session = chat.providerSession ?? null;
  if (session === null || session.id !== grant.providerSessionId) return "its Claude session ended";
  if (session.status === "stopped" || session.status === "error") return "its Claude session ended";
  // The same id, a new session record: the session restarted (a persona save, a handoff's delivery).
  // A start time missing on either side is no grant: a restart couldn't be told apart.
  if (grant.sessionCreatedAt === null || typeof session.createdAt !== "string" || session.createdAt === "") return "its Claude session's start isn't known";
  if (session.createdAt !== grant.sessionCreatedAt) return "its Claude session restarted";
  return null;
}

/**
 * Whether `grant` may answer `approval` by itself: `{ files }` to check with the launcher next, or
 * why not (then the card asks).
 */
export function editGrantCandidate(grant: EditGrant, chat: Chat | null, approval: ChatPendingApproval, options: { readonly attended?: boolean } = {}): { readonly files: ReadonlyArray<string> } | string {
  const ended = editGrantEnded(grant, chat);
  if (ended !== null) return ended;
  if (options.attended !== true) return "asked during a handoff: the grant doesn't answer it";
  if (approval.requestKind !== "file-change") return "only file edits are kept for the session";
  if (!approval.live) return "the request has no live session";
  if (approval.providerSessionId !== grant.providerSessionId) return "another session asked";
  if (grant.answered.includes(approval.requestId)) return "already answered";
  const files = linkedFiles(approval, chat!.items);
  return typeof files === "string" ? files : { files };
}

const NONE_ALLOWED: Readonly<Record<string, ReadonlyArray<string>>> = Object.freeze({});

/** A key per thread (`environmentId` and `threadId`). */
export const editGrantKey = (environmentId: string, threadId: string): string => JSON.stringify([environmentId, threadId]);

/**
 * The grants of one launcher, in memory only, with a listener per change (the chat's
 * "Edits allowed this session · Revoke" chip). Never persisted.
 */
export class EditGrants {
  private readonly grants = new Map<string, EditGrant>();
  /** Requests a grant answered by itself, with their files, per thread: kept after the grant ends (the feed's "Allowed (this session) · Edited X"). */
  private readonly auto = new Map<string, Readonly<Record<string, ReadonlyArray<string>>>>();
  private readonly listeners = new Set<() => void>();

  get(key: string): EditGrant | null {
    return this.grants.get(key) ?? null;
  }

  /** What the thread's grants answered by themselves (request id -> files), in this tab (the same object until it changes). */
  autoAllowed(key: string): Readonly<Record<string, ReadonlyArray<string>>> {
    return this.auto.get(key) ?? NONE_ALLOWED;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  start(key: string, grant: { readonly providerSessionId: string; readonly sessionCreatedAt?: string | null; readonly requestId: string; readonly at?: string }): EditGrant {
    const previous = this.grants.get(key);
    // The same session again keeps what it answered; a new one starts over.
    const kept = previous !== undefined && previous.providerSessionId === grant.providerSessionId && previous.sessionCreatedAt === (grant.sessionCreatedAt ?? null) ? previous : null;
    const next: EditGrant = {
      providerSessionId: grant.providerSessionId,
      sessionCreatedAt: grant.sessionCreatedAt ?? null,
      instanceId: EDIT_GRANT_INSTANCE_ID,
      grantedAt: kept?.grantedAt ?? grant.at ?? new Date().toISOString(),
      answered: [...new Set([...(kept?.answered ?? []), grant.requestId])],
    };
    this.grants.set(key, next);
    this.changed();
    return next;
  }

  /** Records a request the grant answers (before it is sent: never twice). */
  answered(key: string, requestId: string, files: ReadonlyArray<string> | null): void {
    const grant = this.grants.get(key);
    if (grant === undefined) return;
    this.grants.set(key, { ...grant, answered: [...new Set([...grant.answered, requestId])] });
    if (files !== null) this.auto.set(key, { ...this.autoAllowed(key), [requestId]: [...files] });
    this.changed();
  }

  /** Ends the thread's grant (Revoke, Stop, an instance change, its session gone). */
  revoke(key: string): boolean {
    const had = this.grants.delete(key);
    if (had) this.changed();
    return had;
  }
}

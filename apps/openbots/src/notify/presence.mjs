// Which Bot chats someone is watching right now (docs/hld/phone-loop.md §6.7; phase 2), so the
// notifier sends nothing about a Bot while you look at it, and never reminds you of a card you
// have seen. In memory only, in the supervisor (the control API's `PUT /v1/presence`), never on
// disk.
//
// Who may say so: a holder of the control API's bearer (that is the control); the route also
// wants an Origin the CORS list allows, which keeps our own scripts out but stops no one who has
// the token. Every report lapses after PRESENCE_TTL_MS unless the tab says it again (it does every
// 20 s while visible). Fable r1: a spoofed signal could silence reminders, hence the short TTL.
//
// Two strengths of evidence (security review of phase 2: a focused tab nobody uses must not
// silence a card for good):
//   - watching (`until`): visible, with input within PRESENCE_IDLE_MS, focused or not. It only
//     holds back the push of the moment; a tab left open on a desk stops counting after it;
//   - attention (`attentionAt`): the last input of a visible AND focused tab, as this clock places
//     it (the report's arrival minus its idle time). The notifier marks a waiting card seen, for
//     good (no reminder), only when that input came after the card arrived. Only the computer's
//     tabs count: a phone's report (a device token, phase C) never does (Fable r1 recommendation),
//     so a stolen or spoofing phone can hold back a push of the moment but never a reminder.
//
//   const presence = createPresence({ onChange: (watching) => notifier.presence(watching) });
//   presence.update(body, { source, remote })   → { ok, ttlMs }   (body: { clientId, view, visible, focused, idleMs })
//   presence.watching()            → [{ slug, threadId, until, attentionAt }]   (epoch ms, or null; the worker checks `until` itself)
//
// `view`: `{ kind: "bot", slug, threadId? }`: the chat the tab shows (side chats, docs/hld/side-chats.md);
// without a threadId (an older tab) it counts as the Bot's home chat.
import { BOT_SLUG } from "../control/botState.mjs";
import { GuardError } from "../control/fsguard.mjs";

export const PRESENCE_TTL_MS = 45_000;
export const PRESENCE_IDLE_MS = 120_000;
/** Open tabs at once, at most (the oldest goes). */
export const PRESENCE_MAX_CLIENTS = 64;
export const MAX_PRESENCE_BODY = 1024;

/**
 * QA's short idle limit (a dev launcher only): OPEN_BOTS_DEV_PRESENCE_IDLE_MS="10000" (5 s to 2 min),
 * else null and PRESENCE_IDLE_MS applies.
 */
export function devPresenceIdle({ dev, env = process.env } = {}) {
  const raw = String(env.OPEN_BOTS_DEV_PRESENCE_IDLE_MS ?? "").trim();
  if (dev !== true || raw === "") return null;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 5000 && value <= PRESENCE_IDLE_MS ? value : null;
}
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/;
const THREAD_ID = /^[A-Za-z0-9:_.%-]{1,200}$/;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** A tab's report, checked strictly (unknown fields and wrong types are 400s). */
export function parsePresence(body) {
  if (!isRecord(body)) throw new GuardError(400, "expected a JSON object");
  for (const key of Object.keys(body)) if (!["clientId", "view", "visible", "focused", "idleMs"].includes(key)) throw new GuardError(400, `unknown field ${key}`);
  if (typeof body.clientId !== "string" || !CLIENT_ID.test(body.clientId)) throw new GuardError(400, "clientId: 8 to 64 letters, digits, - or _");
  let slug = null;
  let threadId = null;
  if (body.view !== null && body.view !== undefined) {
    if (!isRecord(body.view) || body.view.kind !== "bot" || Object.keys(body.view).some((key) => key !== "kind" && key !== "slug" && key !== "threadId")) throw new GuardError(400, 'view: null or { kind: "bot", slug, threadId? }');
    if (typeof body.view.slug !== "string" || !BOT_SLUG.test(body.view.slug)) throw new GuardError(400, "view.slug: not a Bot slug");
    if (body.view.threadId !== undefined && body.view.threadId !== null && (typeof body.view.threadId !== "string" || !THREAD_ID.test(body.view.threadId))) throw new GuardError(400, "view.threadId: not a chat id");
    slug = body.view.slug;
    threadId = typeof body.view.threadId === "string" ? body.view.threadId : null;
  }
  for (const key of ["visible", "focused"]) if (typeof body[key] !== "boolean") throw new GuardError(400, `${key} must be true or false`);
  if (!Number.isInteger(body.idleMs) || body.idleMs < 0 || body.idleMs > 86_400_000) throw new GuardError(400, "idleMs: a whole number of milliseconds, up to a day");
  return { clientId: body.clientId, slug, threadId, visible: body.visible, focused: body.focused, idleMs: body.idleMs };
}

export function createPresence({ now = Date.now, onChange = () => {}, ttlMs = PRESENCE_TTL_MS, idleLimitMs = PRESENCE_IDLE_MS } = {}) {
  /** clientId → { slug, visible, focused, idleMs, at } */
  const clients = new Map();

  const prune = () => {
    const at = now();
    for (const [id, entry] of clients) if (at - entry.at >= ttlMs) clients.delete(id);
    while (clients.size > PRESENCE_MAX_CLIENTS) {
      const oldest = [...clients.entries()].toSorted((a, b) => a[1].at - b[1].at)[0];
      clients.delete(oldest[0]);
    }
  };

  /**
   * `[{ slug, until, attentionAt }]`: the Bots watched now, until when each report holds without a
   * new one (the TTL, or sooner as its last input ages past the idle limit, focused or not), and
   * the newest input of a visible, focused tab on it (null: none).
   */
  function watching() {
    prune();
    // One entry per chat watched (a Bot's home chat: threadId null).
    const byChat = new Map();
    for (const entry of clients.values()) {
      if (entry.slug === null || !entry.visible) continue;
      const until = Math.min(entry.at + ttlMs, entry.at + (idleLimitMs - entry.idleMs));
      if (until <= now()) continue;
      const key = `${entry.slug}\u0000${entry.threadId ?? ""}`;
      const previous = byChat.get(key) ?? { slug: entry.slug, threadId: entry.threadId ?? null, until: 0, attentionAt: null };
      const attentionAt = entry.focused && !entry.remote ? entry.at - entry.idleMs : null;
      byChat.set(key, { ...previous, until: Math.max(previous.until, until), attentionAt: attentionAt === null ? previous.attentionAt : Math.max(previous.attentionAt ?? 0, attentionAt) });
    }
    return [...byChat.values()].toSorted((a, b) => a.slug.localeCompare(b.slug) || (a.threadId ?? "").localeCompare(b.threadId ?? ""));
  }

  return {
    /**
     * `source`: who reports (the computer, or a phone's device id): a clientId is only unique per
     * source. `remote`: a phone's report holds back the push of the moment but never counts as
     * attention (Fable r1: no device can mark a card seen and silence its reminders).
     */
    update(body, { source = "computer", remote = false } = {}) {
      const report = parsePresence(body);
      clients.set(`${source}\u0000${report.clientId}`, { slug: report.slug, threadId: report.threadId, visible: report.visible, focused: report.focused, idleMs: report.idleMs, at: now(), remote: remote === true });
      prune();
      onChange(watching());
      return { ok: true, ttlMs };
    },
    watching,
  };
}

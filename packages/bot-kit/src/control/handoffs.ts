/** Handoffs between Bots (docs/hld/handoffs-rooms.md §2.12): the ledger's records and the owner's taps. */
import { type HandoffSettings, normalizeHandoffSettings } from "../handoffs/policy.ts";
import { type HandoffRecord, normalizeHandoffRecords } from "../handoffs/record.ts";
import { record, records } from "./shape.ts";
import type { ControlResult, Transport } from "./transport.ts";

/** `GET /v1/handoffs?bot=` (bot-kit handoffs): the ledger's records for one Bot, or with `?open=1` every Bot's open ones, the settings, the install's zone. */
export interface HandoffList {
  readonly status: "ok" | "broken";
  readonly problem: string | null;
  readonly records: ReadonlyArray<HandoffRecord>;
  /** The chats the ledger names (security review B1: they outlive their records): every run in one is handoff-class. */
  readonly chats: ReadonlyArray<{ readonly threadId: string; readonly botId: string; readonly recordId: string }>;
  readonly settings: HandoffSettings;
  readonly timeZone: string | null;
}

/** `GET /v1/handoffs` as a `HandoffList` (a malformed record is dropped; anything but "ok" is broken); its stream topic reads the same. */
export function handoffList(result: ControlResult<unknown>): ControlResult<HandoffList> {
  if (!result.ok) return result;
  const value = record(result.value);
  return {
    ok: true,
    value: {
      status: value.status === "ok" ? "ok" : "broken",
      problem: typeof value.problem === "string" ? value.problem : null,
      records: normalizeHandoffRecords(value.records),
      chats: (Array.isArray(value.chats) ? value.chats : []).flatMap((chat: unknown) => {
        const entry = record(chat);
        return typeof entry.threadId === "string" && typeof entry.botId === "string" && typeof entry.recordId === "string" ? [{ threadId: entry.threadId, botId: entry.botId, recordId: entry.recordId }] : [];
      }),
      settings: normalizeHandoffSettings(value.settings),
      timeZone: typeof value.timeZone === "string" ? value.timeZone : null,
    },
  };
}

/** `GET /v1/handoffs/settings` (and its stream topic) as the settings. */
export function handoffSettingsOf(result: ControlResult<unknown>): ControlResult<HandoffSettings> {
  return result.ok ? { ok: true, value: normalizeHandoffSettings(record(result.value).settings) } : result;
}

/** The control client's calls for this area (`makeControlClient` composes them). */
export function handoffsCalls({ call }: Transport) {
  async function handoffAction(id: string, action: "decline" | "answer" | "stop"): Promise<ControlResult<HandoffRecord | null>> {
    const result = await call<unknown>("POST", `/v1/handoffs/${encodeURIComponent(id)}/${action}`, { json: {} });
    return result.ok ? { ok: true, value: normalizeHandoffRecords([record(result.value).record])[0] ?? null } : result;
  }

  return {
    /**
     * Handoffs (docs/hld/handoffs-rooms.md §2.12): the ledger's records for a Bot (both directions),
     * and the owner's taps. `status: "broken"` (with `problem`): the ledger can't be read, nothing
     * is delivered, and every run counts as a handoff run (fail closed).
     */
    handoffs: {
      list: async (botId: string): Promise<ControlResult<HandoffList>> => handoffList(await call<unknown>("GET", `/v1/handoffs?bot=${encodeURIComponent(botId)}`)),
      /** Every Bot's open records in one read (`?open=1`): the roster's lines and the needs-you badge. */
      listOpen: async (): Promise<ControlResult<HandoffList>> => handoffList(await call<unknown>("GET", "/v1/handoffs?open=1")),
      /** Send once, or Always allow (`always`: the pair's rule for this direction, owner-started chains only). */
      send: async (id: string, options: { readonly always?: boolean } = {}): Promise<ControlResult<{ readonly record: HandoffRecord | null; readonly ruleId: string | null }>> => {
        const result = await call<unknown>("POST", `/v1/handoffs/${encodeURIComponent(id)}/send`, { json: options.always === true ? { always: true } : {} });
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { record: normalizeHandoffRecords([value.record])[0] ?? null, ruleId: typeof value.ruleId === "string" ? value.ruleId : null } };
      },
      /** Don't send (a waiting handoff), or Keep here (a waiting answer). */
      decline: (id: string): Promise<ControlResult<HandoffRecord | null>> => handoffAction(id, "decline"),
      /** Send the waiting answer back. */
      sendAnswer: (id: string): Promise<ControlResult<HandoffRecord | null>> => handoffAction(id, "answer"),
      stop: (id: string): Promise<ControlResult<HandoffRecord | null>> => handoffAction(id, "stop"),
      settings: async (): Promise<ControlResult<HandoffSettings>> => handoffSettingsOf(await call<unknown>("GET", "/v1/handoffs/settings")),
      /** The settings, and the launcher's note when the handoff ledger nears what it can read (null otherwise, and from an older launcher). */
      settingsView: async (): Promise<ControlResult<{ readonly settings: HandoffSettings; readonly ledgerWarning: string | null }>> => {
        const result = await call<unknown>("GET", "/v1/handoffs/settings");
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { settings: normalizeHandoffSettings(value.settings), ledgerWarning: typeof value.ledgerWarning === "string" && value.ledgerWarning !== "" ? value.ledgerWarning : null } };
      },
      saveSettings: async (patch: { readonly paused?: boolean; readonly caps?: Partial<HandoffSettings["caps"]> }): Promise<ControlResult<HandoffSettings>> => {
        const result = await call<unknown>("PUT", "/v1/handoffs/settings", { json: patch });
        return result.ok ? { ok: true, value: normalizeHandoffSettings(record(result.value).settings) } : result;
      },
      /** Stop all (and a roster Stop): pause handoffs until the owner turns them back on in Settings (a phone may: it only narrows). */
      /** `stopRuns` (Stop all): every run in a handoff's chat is interrupted too (security review M2). */
      pause: async (options: { readonly stopRuns?: boolean } = {}): Promise<ControlResult<HandoffSettings>> => {
        const result = await call<unknown>("POST", "/v1/handoffs/pause", { json: options.stopRuns === true ? { stopRuns: true } : {} });
        return result.ok ? { ok: true, value: normalizeHandoffSettings(record(result.value).settings) } : result;
      },
    },
  };
}

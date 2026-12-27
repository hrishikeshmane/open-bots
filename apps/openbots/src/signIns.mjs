// Who may be signed in to this install's server: the browsers and phones OpenBots pairs, and nobody
// else. The server also takes another machine or an outside agent with an ordinary pairing code (its
// `/oauth/mcp` routes), and has no switch for that. OpenBots offers neither, so it ends them:
//   - before each server start, in the server's database (`endBeforeStart`: the server is not running);
//   - while it runs, as they sign in (`createSignInWatch`, on the server's own live list).
//
// The server sets the subject by the route a code is spent on. So this is no guarantee: a program with
// a pairing code can spend it as a browser does, and is one from then on. And what a link did before it
// was ended stays done. A Bot's own server tools are no sign-in: their credential lives in the server's
// memory (McpSessionRegistry.ts) and is in neither list.
import * as fs from "node:fs";

import { loadScriptClient } from "./limits/kit.mjs";
import { isUnauthorized, watchFailureMatters } from "./serverGuard.mjs";
import { openDatabase } from "./sqlite.mjs";

/** The server's subject for a linked machine and for an outside agent alike (EnvironmentAuth.ts MCP_CLIENT_SUBJECT). */
const LINK_SUBJECT = "mcp-client";
/** A code that only a link or an agent can use (AuthPairingLinks.ts MCP_APPROVAL_SUBJECT_PREFIX). */
const APPROVAL_SUBJECT = "mcp-approval:";
/** The server ends the label of every code a link makes with this and the link's name (PeerClientPairing.ts). */
const MADE_BY_LINK = / · via \S/;
/** Made on this computer: the server's own command line, and the code it makes for itself at a start. */
const OWN_SUBJECTS = new Set(["cli-issued-session", "cli", "administrative-bootstrap"]);
/** With it, a session makes codes of its own, under any label. */
const MAKES_CODES = "access:write";
/** A used code's session is made a moment after the code is spent. */
const USED_CODE_MS = 5_000;

/** The sign-in watch's own session: it sees who is signed in and ends sign-ins, nothing else. */
export const SIGN_IN_WATCH_SESSION = Object.freeze({ label: "openbots-sign-ins", scopes: Object.freeze(["access:read", "access:write"]) });

const isOwn = (record) => OWN_SUBJECTS.has(record.subject);
const isLinks = (record) => !isOwn(record) && (record.subject === LINK_SUBJECT || record.subject.startsWith(APPROVAL_SUBJECT) || MADE_BY_LINK.test(record.label ?? ""));
const makesCodes = (record) => record.kind === "session" && record.subject !== LINK_SUBJECT && record.scopes.includes(MAKES_CODES);
const inSpan = (record, { from, to, label }) => !isOwn(record) && record.at >= from && record.at <= to && (label === undefined || record.label === label);

/**
 * Which of the records (`{ kind: "session" | "code", id, subject, label, scopes, at }`, `at` in epoch
 * ms) to end. The server doesn't keep who made a code, and a session a link's code made can make
 * more under any label: so whatever was made while such a session was signed in goes too, a browser
 * paired in those moments included. `endedAt` (a session or code already ended) and `usedAt` (a used
 * code): read for what they led to, never answered. `spans`: such times known otherwise. Pure.
 */
export function toEnd(records, spans = []) {
  const ending = new Set();
  const add = (test) => {
    for (const record of records) if (test(record)) ending.add(record);
  };
  add((record) => isLinks(record) || spans.some((span) => inSpan(record, span)));
  // A Set grows while it is walked: a session found here may have made others.
  for (const one of ending) {
    if (makesCodes(one)) add((record) => inSpan(record, { from: one.at, to: one.endedAt ?? Infinity }));
    if (one.usedAt !== undefined) add((record) => record.kind === "session" && inSpan(record, { from: one.usedAt, to: one.usedAt + USED_CODE_MS, label: one.label }));
  }
  return [...ending].filter((record) => record.endedAt === undefined && record.usedAt === undefined);
}

/** A sign-in's name for a log line: its own words, so on one line and short. */
export function signInName(record) {
  const name = (record.label ?? "").replace(/^T3 Code · (?=\S)/, "").replace(/[\p{C}\p{Z}\s]+/gu, " ").trim(); // t3-copy-ok: removed, never shown
  return name === "" ? "an unnamed one" : JSON.stringify(name.slice(0, 80));
}

const endedWords = (record) =>
  record.kind === "code"
    ? `voided a pairing code another machine or agent may have made (${signInName(record)})`
    : isLinks(record)
      ? `signed out ${signInName(record)}: another machine or agent, or a device it paired. OpenBots signs in only browsers and phones`
      : `signed out ${signInName(record)}: made while a device another machine or agent paired was signed in, so it may be that one's. If it is yours, pair it again`;

/** Ends what must not be signed in, in the server's own database, while no server runs. Returns how many. */
export function endBeforeStart({ file, log = () => {}, now = Date.now }) {
  if (!fs.existsSync(file)) return 0;
  let database;
  try {
    database = openDatabase(file, { timeout: 2_000 });
    const table = (name) => database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name) !== undefined;
    // A server that stopped in its first start has none yet.
    if (!table("auth_sessions") || !table("auth_pairing_links")) return 0;
    const time = (name, text) => (text === null ? {} : { [name]: Date.parse(text) });
    const record = (kind) => (row) => ({ kind, id: row.id, subject: row.subject, label: row.label, scopes: String(row.scopes), at: Date.parse(row.at), ...time("endedAt", row.ended), ...time("usedAt", row.used) });
    const records = [
      ...database.prepare("SELECT session_id AS id, subject, client_label AS label, scopes, issued_at AS at, revoked_at AS ended, NULL AS used FROM auth_sessions").all().map(record("session")),
      ...database.prepare("SELECT id, subject, label, scopes, created_at AS at, revoked_at AS ended, consumed_at AS used FROM auth_pairing_links").all().map(record("code")),
    ];
    const ending = toEnd(records);
    if (ending.length === 0) return 0;
    const at = new Date(now()).toISOString();
    database.exec("BEGIN IMMEDIATE");
    const end = { session: database.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE session_id = ?"), code: database.prepare("UPDATE auth_pairing_links SET revoked_at = ? WHERE id = ?") };
    for (const one of ending) end[one.kind].run(at, one.id);
    database.exec("COMMIT");
    for (const one of ending) log(`sign-ins: before the start, ${endedWords(one)}`);
    return ending.length;
  } catch (error) {
    // Said, and the start goes on: the watch ends them once the server runs.
    log(`sign-ins: could not look before the start who is signed in (${error?.message ?? error}); looking again once the server runs`);
    return 0;
  } finally {
    database?.close();
  }
}

/**
 * Follows the server's live list of sign-ins and pairing codes, and ends what must not be there as it
 * appears. `session`: a guarded session of its own (SIGN_IN_WATCH_SESSION). `watch`: tests.
 */
export function createSignInWatch({ t3Url, session, log = () => {}, now = Date.now, watch = null, retryMs = 250, maxRetryMs = 5_000 }) {
  let stopping = false;
  let controller = null;
  /** Times in which a session that was ended may have made others. */
  const spans = [];

  /** One connection: its own list, and what it is ending. */
  const connection = () => {
    const known = new Map();
    const ending = new Set();
    let end = null;
    let open = true;

    const finish = async (record) => {
      for (let wait = retryMs; open; wait = Math.min(wait * 2, maxRetryMs)) {
        try {
          const ended = await end(record.kind, record.id);
          if (makesCodes(record)) spans.push({ from: record.at, to: now() });
          // Used before it was ended: the session it made is on its way here.
          if (record.kind === "code" && !ended) spans.push({ from: record.at, to: now() + USED_CODE_MS, label: record.label });
          known.delete(record.id);
          if (ended) log(`sign-ins: ${endedWords(record)}`);
          look();
          return;
        } catch (error) {
          if (!open) return;
          log(`sign-ins: could not end ${signInName(record)} (${error?.message ?? error}); trying again`);
          await new Promise((resolve) => setTimeout(resolve, wait).unref?.());
        }
      }
    };
    const look = () => {
      for (const record of toEnd([...known.values()], spans)) {
        if (ending.has(record.id)) continue;
        ending.add(record.id);
        void finish(record);
      }
    };
    return {
      onOpen: (ends) => {
        end = ends;
      },
      onEvent: (event) => {
        if (event.type === "gone") known.delete(event.id);
        else for (const record of event.records) known.set(record.id, record);
        look();
      },
      close: () => {
        open = false;
      },
    };
  };

  const run = async () => {
    const watchSignIns = watch ?? (async (options, handlers) => (await loadScriptClient()).watchSignIns(options, handlers));
    let wait = retryMs;
    let failures = 0;
    while (!stopping) {
      controller = new AbortController();
      const one = connection();
      try {
        const token = await session.token();
        await watchSignIns(
          { url: t3Url, token, connection: session.connection(token) },
          {
            signal: controller.signal,
            onOpen: one.onOpen,
            onEvent: (event) => {
              wait = retryMs;
              failures = 0;
              one.onEvent(event);
            },
          },
        );
      } catch (error) {
        if (stopping) break;
        if (isUnauthorized(error)) session.invalidate();
        failures += 1;
        if (watchFailureMatters(error, failures)) log(`sign-ins: could not follow who is signed in: ${error?.message ?? error}`);
      } finally {
        one.close();
      }
      if (stopping) break;
      await new Promise((resolve) => setTimeout(resolve, wait).unref?.());
      wait = Math.min(wait * 2, maxRetryMs);
    }
  };

  return {
    start: () => void run(),
    stop: () => {
      stopping = true;
      controller?.abort();
    },
  };
}

// How the limits worker reaches T3: the adapter's script client (`withRoutinesSession`, one
// WebSocket RPC session per look) with a bearer the launcher mints for itself:
// `t3 auth session issue --label openbots-launcher --scope orchestration:read --scope
// orchestration:operate` (list routines and runs, `scheduledTasks.setEnabled`), 24 hours, cached
// in <state>/run/launcher-t3-session.json (0600), re-minted an hour before it ends or when T3 says
// it is no longer valid. The session it replaces is revoked, and so is the current one when the
// launcher stops (`close()`). `openbots token --prune` only ever revokes `openbots-scripts` sessions.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";

import { diskFullText } from "../diskSpace.mjs";
import { cleanEnv } from "../env.mjs";
import { parseIssuedSession } from "../scriptToken.mjs";
import { isUnauthorized } from "../serverGuard.mjs";
import { loadScriptClient } from "./kit.mjs";

export const LAUNCHER_SESSION_LABEL = "openbots-launcher";
export const LAUNCHER_SESSION_SCOPES = Object.freeze(["orchestration:read", "orchestration:operate"]);
const SESSION_TTL = "24h";
const RENEW_BEFORE_MS = 3_600_000;

const t3Run = ({ command, env = {}, t3Home }, args, timeout) =>
  spawnSync(command, [...args, "--base-dir", t3Home], { cwd: t3Home, encoding: "utf8", env: cleanEnv({ ...env, T3CODE_TELEMETRY_ENABLED: "false" }), timeout });

/**
 * What a failed server command said, for the launcher's log: "its disk is full" when it was that
 * (qa-3 h-05: a full disk logged `failed: }`, the last line of a JSON stack, five times a second),
 * else its last line that holds words and is no stack frame, else its exit status.
 */
export function failureWords(result) {
  const text = `${result.stderr || ""}\n${result.stdout || ""}`;
  if (diskFullText(text)) return "its disk is full";
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => /[A-Za-z]{3}/.test(line) && !/^at\s/.test(line));
  return lines.at(-1) ?? `exit ${result.status}`;
}

/** Mints a session with the pinned `t3` (the supervisor's command and env), against the isolated home: the launcher's own by default. */
export function mintWithT3Cli(t3, { label = LAUNCHER_SESSION_LABEL, scopes = LAUNCHER_SESSION_SCOPES, ttl = SESSION_TTL } = {}) {
  return () => {
    const result = t3Run(t3, ["auth", "session", "issue", "--json", "--ttl", ttl, "--label", label, ...scopes.flatMap((scope) => ["--scope", scope])], 60_000);
    if (result.status !== 0) throw new Error(`the server's \`auth session issue\` failed: ${failureWords(result)}`);
    return parseIssuedSession(result.stdout);
  };
}

/** Revokes one session by id with the pinned `t3` (best effort: a session already gone is fine). */
export function revokeWithT3Cli(t3) {
  return (sessionId) => {
    const result = t3Run(t3, ["auth", "session", "revoke", sessionId], 15_000);
    if (result.status !== 0) throw new Error(`the server's \`auth session revoke\` failed: ${failureWords(result)}`);
  };
}

/**
 * A cached bearer: `token()` mints when there is none or it ends within an hour (revoking the one
 * it replaces); `invalidate()` after a 401; `close()` revokes the current one (the launcher stops).
 */
export function cachedSession({ mint, revoke = null, file = null, now = () => Date.now(), log = () => {} }) {
  let session = null;
  if (file !== null) {
    try {
      session = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      session = null;
    }
  }
  const usable = (value) => typeof value?.token === "string" && Number.isFinite(Date.parse(value.expiresAt ?? "")) && Date.parse(value.expiresAt) - now() > RENEW_BEFORE_MS;
  const drop = (old) => {
    if (revoke === null || typeof old?.sessionId !== "string") return;
    try {
      revoke(old.sessionId);
    } catch (error) {
      log(`limits: could not revoke the old server session: ${error?.message ?? error}`);
    }
  };
  const save = () => {
    if (file === null) return;
    if (session === null) {
      fs.rmSync(file, { force: true });
      return;
    }
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(session)}\n`, { mode: 0o600 });
    fs.renameSync(temp, file);
  };
  const invalidate = () => {
    const old = session;
    session = null;
    save();
    drop(old);
  };
  return {
    token() {
      if (!usable(session)) {
        const old = session;
        session = mint();
        save();
        drop(old);
      }
      return session.token;
    },
    invalidate,
    close: invalidate,
    /** Whether a session is held (minted or read from the file), so one could have been sent. */
    issued: () => session !== null,
  };
}

const unauthorized = (error) => isUnauthorized(error, /\b401\b|unauthori[sz]ed|not authenticated|credential is invalid|revoked|expired|missing required scope/i);

/** `connect(body)` for the limits service: one RPC session per call. */
export function t3Connector({ url, session }) {
  return async (body) => {
    const { withRoutinesSession } = await loadScriptClient();
    try {
      return await withRoutinesSession({ url, token: session.token() }, body);
    } catch (error) {
      if (unauthorized(error)) session.invalidate();
      throw error;
    }
  };
}

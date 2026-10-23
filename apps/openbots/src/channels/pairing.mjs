// Pairing, the launcher's side (docs/hld/channels.md §3.4; the pure steps are bot-kit channels
// `pairing`): the app asks for a code (Settings), the owner DMs it, the gateway labels that DM a
// `pairing` journal line with `codeOk` (it compares the salted hash in pairing.json; it never
// writes this file), the host applies it here (the one writer), and the app's Confirm turns the
// candidate into the owner (principals.mjs). Nothing binds before Confirm; a wrong code only counts,
// the fifth burns it; strangers get silence.
import * as crypto from "node:crypto";

import { GuardError } from "../control/fsguard.mjs";
import { readChannelsJson, writeChannelsJson } from "./config.mjs";
import { loadChannelsKit } from "./kit.mjs";
import { writeOwner } from "./principals.mjs";

export const PAIRING_FILE = "pairing.json";

export const codeHash = (salt, code) => crypto.createHash("sha256").update(`${salt}${code}`).digest("hex");

export function readPairing(paths, surface = "slack") {
  return readChannelsJson(paths, [PAIRING_FILE])?.[surface] ?? null;
}

function writePairing(paths, surface, state) {
  const stored = readChannelsJson(paths, [PAIRING_FILE]) ?? {};
  writeChannelsJson(paths, [PAIRING_FILE], { ...stored, version: 1, [surface]: state });
}

/**
 * A new code (it replaces any earlier one): `{ code, expiresAt }`. Only its salted hash is stored:
 * the code itself is in this answer alone (the app shows it once; reopened, it asks for a new one).
 */
export async function startPairing(paths, surface = "slack", nowMs = Date.now()) {
  const kit = await loadChannelsKit();
  const code = kit.codeFromBytes(crypto.randomBytes(32));
  const salt = crypto.randomBytes(16).toString("hex");
  const expiresAt = new Date(nowMs + kit.PAIRING_TTL_MS).toISOString();
  writePairing(paths, surface, { state: "open", codeHash: codeHash(salt, code), salt, expiresAt, attempts: 0, candidate: null });
  return { code, expiresAt };
}

/** The pairing as the app shows it (never a code: none is stored). */
export async function pairingFor(paths, surface = "slack", { nowMs = Date.now() } = {}) {
  const kit = await loadChannelsKit();
  return kit.pairingView(readPairing(paths, surface), nowMs);
}

/** One `pairing` journal line, applied (the host's). Returns the new phase. */
export async function applyPairingLine(paths, surface, line, { teamId = null, teamName = null, enterpriseId = null, nowMs = Date.now() } = {}) {
  const kit = await loadChannelsKit();
  const before = readPairing(paths, surface);
  const after =
    line.kind === "foreign-code"
      ? kit.noteForeignCode(before, nowMs)
      : kit.applyCodeAttempt(
          before,
          { codeOk: line.pairing?.codeOk === true, teamId: String(line.pairing?.teamId ?? ""), enterpriseId: typeof line.pairing?.enterpriseId === "string" ? line.pairing.enterpriseId : null, teamName, userId: String(line.pairing?.userId ?? ""), convId: String(line.pairing?.convId ?? ""), userName: typeof line.pairing?.userName === "string" && /^@[A-Za-z0-9_]{3,64}$/.test(line.pairing.userName) ? line.pairing.userName : null },
          nowMs,
          // Telegram counts wrong codes per sender: a stranger's guesses never burn the owner's code.
          { teamId, enterpriseId, perSender: surface === "telegram" },
        );
  if (after !== before && after !== null) {
    // Files from before round 2 kept the plaintext code: never written back.
    const { code: _code, ...rest } = after;
    writePairing(paths, surface, rest);
  }
  return kit.pairingView(after, nowMs).state;
}

/** The app's Confirm: the candidate (it must be `userId`) becomes the owner; the code is spent. */
export async function confirmPairing(paths, surface, userId, nowMs = Date.now()) {
  const state = readPairing(paths, surface);
  if (state?.state === "contested") throw new GuardError(409, "Someone else sent this code; start over.", "pairing_contested");
  if (state === null || state.state !== "candidate" || state.candidate === null) throw new GuardError(409, "Nobody has sent the code yet.", "no_candidate");
  if (typeof userId !== "string" || userId !== state.candidate.userId) throw new GuardError(409, "That isn't the account that sent the code.", "wrong_candidate");
  // The workspace's name too (when it is the tokens' own): Settings names where it was paired if the tokens change workspace.
  const principal = { surface, kind: "owner", teamId: state.candidate.teamId, ...(state.candidate.enterpriseId ? { enterpriseId: state.candidate.enterpriseId } : {}), ...(state.candidate.teamName ? { teamName: state.candidate.teamName } : {}), userId: state.candidate.userId, convId: state.candidate.convId, pairedAt: new Date(nowMs).toISOString(), ...(typeof state.candidate.userName === "string" ? { userName: state.candidate.userName } : {}) };
  writeOwner(paths, surface, principal, nowMs);
  writePairing(paths, surface, null);
  return principal;
}

export const cancelPairing = (paths, surface = "slack") => writePairing(paths, surface, null);

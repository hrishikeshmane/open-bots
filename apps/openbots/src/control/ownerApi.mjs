// Control API routes for the owner's name (Settings › General › Your name): one name for the
// whole install, kept by the launcher so the phone and the computer show the same one
// (<state>/control/owner.json, 0600, written atomically like the other small control files).
//
//   GET /v1/owner          { name: string | null }   null: none set (the app shows the computer's name)
//                          + openBotMade: true       once this install's first Bot was made (a new
//                                                     browser never makes it again, even after it
//                                                     and every other Bot are deleted)
//   PUT /v1/owner {name}   { name: string | null }   trimmed, runs of whitespace made one space,
//                                                     invisible format characters stripped,
//                                                     blank → null, ≤ 60 characters, no control
//                                                     characters (400 otherwise)
//   GET /v1/owner/bring-in { answer: "not_now" | "brought" | null }   the answer to the first run's
//                                                     offer to bring in from Claude Code and Codex
//                                                     (<state>/control/bring-in.json): one for the
//                                                     install, so another browser isn't asked again
//   PUT /v1/owner/bring-in {answer}                   "not_now" or "brought" (400 otherwise: nothing
//                                                     clears it); "brought" is never taken back by a
//                                                     later "not_now"
//
// Phone scopes (scopes.mjs): reading is `read` (a paired phone shows the name too); changing it is
// `admin` (the computer's, like every other host-wide setting).
import * as fs from "node:fs";

import { GuardError, readManaged, writeManaged } from "./fsguard.mjs";

export const OWNER_FILE = "owner.json";
/** `<state>/control/openbot-made.json`: this install's first Bot was made once (when). */
export const OPENBOT_MADE_FILE = "openbot-made.json";
/** `<state>/control/bring-in.json`: the answer to the bring-in offer. */
export const BRING_IN_FILE = "bring-in.json";
const BRING_IN_ANSWERS = Object.freeze(["not_now", "brought"]);
/** The longest name, in characters (code points). */
export const MAX_OWNER_NAME = 60;
const MAX_OWNER_BYTES = 4096;
// C0/C1 controls left after whitespace is collapsed: refused.
const FORBIDDEN = /\p{Cc}/u;
// Every invisible format character (\p{Cf}: the bidi marks RLM/LRM/ALM, embeddings, overrides and
// isolates, zero-width spaces, BOM, tag characters…) could make a name read differently from what it
// is: stripped. Except ZWNJ and ZWJ (U+200C, U+200D), which emoji sequences and Indic and Persian
// names need.
const INVISIBLE = /(?![\u200C\u200D])\p{Cf}/gu;

const bad = (message) => new GuardError(400, message, "bad_input");

/**
 * A name as the launcher keeps it: trimmed, whitespace collapsed, blank → null. Throws a 400
 * GuardError for anything but a string or null, a control character, or more than 60 characters.
 */
export function normalizeOwnerName(value) {
  if (value === null) return null;
  if (typeof value !== "string") throw bad("name: a string, or null");
  // Whitespace first (a pasted name's tab or newline is a space), then anything else invisible.
  const name = value.replace(INVISIBLE, "").replace(/\s+/gu, " ").trim();
  if (FORBIDDEN.test(name)) throw bad("name: no control characters");
  if (name === "") return null;
  if ([...name].length > MAX_OWNER_NAME) throw bad(`name: at most ${MAX_OWNER_NAME} characters`);
  return name;
}

/** Whether the first Bot was ever made here (a marker that can't be read says no). */
export function openBotMade(paths) {
  try {
    return readManaged(paths.controlDir, [OPENBOT_MADE_FILE], { maxBytes: 1024 }) !== null;
  } catch {
    return false;
  }
}

/** Records, once, that the first Bot was made. Never throws: a Bot's save doesn't fail over it. */
export function markOpenBotMade(paths, now = () => new Date().toISOString()) {
  try {
    if (openBotMade(paths)) return;
    fs.mkdirSync(paths.controlDir, { recursive: true, mode: 0o700 });
    writeManaged(paths.controlDir, [OPENBOT_MADE_FILE], `${JSON.stringify({ version: 1, at: now() })}\n`);
  } catch {
    // The marker is a convenience; the state write it follows already happened.
  }
}

/** The stored name (null: none, or a file that doesn't read as one), and `openBotMade: true` once the first Bot was made. */
export function readOwner(paths) {
  return { ...readOwnerName(paths), ...(openBotMade(paths) ? { openBotMade: true } : {}) };
}

function readOwnerName(paths) {
  let raw;
  try {
    raw = readManaged(paths.controlDir, [OWNER_FILE], { maxBytes: MAX_OWNER_BYTES });
  } catch (error) {
    if (error instanceof GuardError) return { name: null };
    throw error;
  }
  if (raw === null) return { name: null };
  try {
    const value = JSON.parse(raw.toString("utf8"));
    return { name: normalizeOwnerName(value?.name ?? null) };
  } catch {
    return { name: null };
  }
}

export function writeOwner(paths, name) {
  writeManaged(paths.controlDir, [OWNER_FILE], `${JSON.stringify({ version: 1, name })}\n`);
  return { name };
}

/** The recorded answer to the bring-in offer (null: none, or a file that doesn't read as one). */
export function readBringIn(paths) {
  let raw;
  try {
    raw = readManaged(paths.controlDir, [BRING_IN_FILE], { maxBytes: 1024 });
  } catch (error) {
    if (error instanceof GuardError) return { answer: null };
    throw error;
  }
  if (raw === null) return { answer: null };
  try {
    const answer = JSON.parse(raw.toString("utf8"))?.answer;
    return { answer: BRING_IN_ANSWERS.includes(answer) ? answer : null };
  } catch {
    return { answer: null };
  }
}

/** Records the answer; "brought" stays once given (a later "not_now" answers what is kept). */
export function writeBringIn(paths, answer, now = () => new Date().toISOString()) {
  if (answer === "not_now" && readBringIn(paths).answer === "brought") return { answer: "brought" };
  writeManaged(paths.controlDir, [BRING_IN_FILE], `${JSON.stringify({ version: 1, answer, at: now() })}\n`);
  return { answer };
}

export function ownerRoutes({ paths, readJson }) {
  return [
    ["GET", ["v1", "owner"], () => readOwner(paths)],
    ["PUT", ["v1", "owner"], async (request) => {
      const body = await readJson(request);
      if (body === null || typeof body !== "object" || Array.isArray(body)) throw bad("a JSON object: { name }");
      const extra = Object.keys(body).find((key) => key !== "name");
      if (extra !== undefined) throw bad(`unknown field ${extra}`);
      if (!Object.hasOwn(body, "name")) throw bad("name: a string, or null");
      return writeOwner(paths, normalizeOwnerName(body.name));
    }],
    ["GET", ["v1", "owner", "bring-in"], () => readBringIn(paths)],
    ["PUT", ["v1", "owner", "bring-in"], async (request) => {
      const body = await readJson(request);
      if (body === null || typeof body !== "object" || Array.isArray(body)) throw bad("a JSON object: { answer }");
      const extra = Object.keys(body).find((key) => key !== "answer");
      if (extra !== undefined) throw bad(`unknown field ${extra}`);
      if (!BRING_IN_ANSWERS.includes(body.answer)) throw bad('answer: "not_now" or "brought"');
      return writeBringIn(paths, body.answer);
    }],
  ];
}

/** Their phone scopes (spread into scopes.mjs ROUTE_SCOPES). */
export const OWNER_ROUTE_SCOPES = Object.freeze({
  "GET /v1/owner": "read",
  "PUT /v1/owner": "admin",
  "GET /v1/owner/bring-in": "read",
  "PUT /v1/owner/bring-in": "admin",
});

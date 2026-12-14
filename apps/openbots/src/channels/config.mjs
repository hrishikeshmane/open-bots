// Channels' launcher-side state (docs/hld/channels.md §3.1, §3.7): <state>/channels/ (paths.channelsDir,
// read- and write-denied to Bots like notifications/). config.json is the surfaces' settings and what
// the app may show of the tokens (fingerprints, the workspace's id and name); the tokens themselves
// live in secrets/slack.json and secrets/telegram.json (dir 0700, file 0600), written here once when
// pasted and then read only by the gateway child: no route returns them, nothing else in the
// launcher reads them again. Telegram's "workspace" is the bot itself (`team: { id: <bot id>, name:
// "@<username>" }`): its pairing and principal are bound to that id.
// Every file goes through control/fsguard.mjs (no symlink on the way, atomic rename, 0600).
import * as crypto from "node:crypto";

import { markChanged } from "../control/changed.mjs";
import { GuardError, readManaged, removeManaged, resolveManaged, writeManaged } from "../control/fsguard.mjs";
import { loadChannelsKit, secrets } from "./kit.mjs";

export const CONFIG_FILE = "config.json";
export const SECRETS_DIR = "secrets";
export const SURFACES = Object.freeze(["slack", "telegram"]);
/** The surfaces' names as the owner reads them. */
export const SURFACE_NAMES = Object.freeze({ slack: "Slack", telegram: "Telegram" });
const MAX_FILE = 1024 * 1024;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The channels dir (paths.channelsDir; older test paths: <root>/channels). */
export const channelsDirOf = (paths) => paths.channelsDir ?? `${paths.root}/channels`;

/** `xoxb-…3f9a` (Telegram: `123456789:…3f9a`): the token's kind (or bot id) and last four characters, never more. */
export function fingerprint(token) {
  if (typeof token !== "string" || token.length < 12) return null;
  const bot = secrets.telegramBotId(token);
  if (bot) return `${bot}:…${token.slice(-4)}`;
  const kind = secrets.slackTokenKind(token) ?? "token";
  return `${kind}-…${token.slice(-4)}`;
}

/**
 * A surface's defaults: off, pings title-only, its profile's session limits, only the bound Bot
 * reachable. Slack starts on the locked-down profile; Telegram has no workspace to approve it, so
 * it is always the full profile (12 h idle / 7 days, the owner may shorten them) and sends no files
 * until the owner turns that on.
 */
export async function defaultSurfaceConfig(profile = "locked-down", surface = "slack") {
  const kit = await loadChannelsKit();
  if (surface === "telegram") profile = "full";
  return {
    ...(surface === "telegram" ? { files: false } : {}),
    reachable: [],
    enabled: false,
    profile,
    botId: null,
    botIdentity: null,
    transitAccepted: false,
    notify: { all: false, privacy: "title-only" },
    session: { ...kit.SESSION_DEFAULTS[profile] },
    disclaimer: true,
    team: null,
    fingerprints: null,
  };
}

/** Reads one JSON file of the channels dir (null when missing); a damaged one throws a 500 GuardError. */
export function readChannelsJson(paths, segments) {
  let raw;
  try {
    raw = readManaged(channelsDirOf(paths), segments, { maxBytes: MAX_FILE });
  } catch (error) {
    if (error instanceof GuardError) throw error;
    throw error;
  }
  if (raw === null) return null;
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw new GuardError(500, `channels/${segments.join("/")} is damaged (not JSON); fix it or move it away`, "channels_damaged");
  }
}

/** Channels' state files; what Settings and the roster show of them, and a handoff's channel chats, are read again. */
export function writeChannelsJson(paths, segments, value) {
  writeManaged(channelsDirOf(paths), segments, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  markChanged(["v1", "channels"]);
  markChanged(["v1", "handoffs"]);
}

/** The stored config with every surface filled in (its defaults where missing). */
/** The organization whose workspaces count as the tokens' own: only an org-wide install's (else null: the team alone). */
export const orgWideEnterprise = (team) => (team?.enterpriseInstall === true && typeof team.enterpriseId === "string" && team.enterpriseId !== "" ? team.enterpriseId : null);

export async function readChannelsConfig(paths) {
  const stored = readChannelsJson(paths, [CONFIG_FILE]);
  const surfaces = {};
  for (const surface of SURFACES) {
    const own = isRecord(stored?.surfaces?.[surface]) ? stored.surfaces[surface] : {};
    const base = await defaultSurfaceConfig(own.profile === "full" ? "full" : "locked-down", surface);
    surfaces[surface] = {
      ...base,
      ...own,
      ...(surface === "telegram" ? { profile: "full" } : {}),
      reachable: Array.isArray(own.reachable) ? own.reachable.filter((botId) => typeof botId === "string") : [],
      reachableIdentity: isRecord(own.reachableIdentity) ? own.reachableIdentity : {},
      notify: { ...base.notify, ...(isRecord(own.notify) ? own.notify : {}) },
      session: { ...base.session, ...(isRecord(own.session) ? own.session : {}) },
    };
    // The locked-down profile always carries the AI-generated line.
    if (surfaces[surface].profile === "locked-down") surfaces[surface].disclaimer = true;
  }
  return { version: 1, surfaces };
}

export const writeChannelsConfig = (paths, config) => writeChannelsJson(paths, [CONFIG_FILE], { version: 1, surfaces: config.surfaces });

/**
 * Saves the pasted tokens and what `auth.test` said about them. secrets/ is made 0700; the file
 * 0600. The config keeps only fingerprints and the workspace's id and name.
 */
export async function saveSlackTokens(paths, { appToken, botToken, teamId, teamName, enterpriseId = null, enterpriseInstall = false, botUserId, appId }) {
  const dir = channelsDirOf(paths);
  resolveManaged(dir, [SECRETS_DIR, "slack.json"], { create: true });
  writeManaged(dir, [SECRETS_DIR, "slack.json"], `${JSON.stringify({ appToken, botToken, teamId, teamName, botUserId, appId, savedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  const config = await readChannelsConfig(paths);
  config.surfaces.slack = { ...config.surfaces.slack, team: { id: teamId, name: teamName ?? null, enterpriseId: enterpriseId ?? null, enterpriseInstall: enterpriseId !== null && enterpriseInstall === true }, botUserId: botUserId ?? null, appId: appId ?? null, fingerprints: { app: fingerprint(appToken), bot: fingerprint(botToken) } };
  writeChannelsConfig(paths, config);
  return config.surfaces.slack;
}

/**
 * Saves a pasted Telegram bot token and what `getMe` said about it (secrets/telegram.json, 0600).
 * The config keeps the bot's id and @username (the pairing is bound to that id) and a fingerprint.
 */
export async function saveTelegramToken(paths, { botToken, botId, username, name }) {
  const dir = channelsDirOf(paths);
  resolveManaged(dir, [SECRETS_DIR, "telegram.json"], { create: true });
  writeManaged(dir, [SECRETS_DIR, "telegram.json"], `${JSON.stringify({ botToken, botId, username, name, savedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  const config = await readChannelsConfig(paths);
  config.surfaces.telegram = { ...config.surfaces.telegram, team: { id: botId, name: username ? `@${username}` : null }, telegramBotName: name ?? null, fingerprints: { bot: fingerprint(botToken) } };
  writeChannelsConfig(paths, config);
  return config.surfaces.telegram;
}

/** Whether a surface's tokens are saved (the file exists; never read here). */
export function hasTokens(paths, surface = "slack") {
  return resolveManaged(channelsDirOf(paths), [SECRETS_DIR, `${surface}.json`]).exists;
}

/** The continue links' HMAC key (32 random bytes, made on first use). */
export function linkKey(paths) {
  const dir = channelsDirOf(paths);
  const raw = readManaged(dir, [SECRETS_DIR, "link-key"], { maxBytes: 1024 });
  if (raw !== null && /^[0-9a-f]{64}$/.test(raw.toString("utf8").trim())) return Buffer.from(raw.toString("utf8").trim(), "hex");
  const key = crypto.randomBytes(32);
  resolveManaged(dir, [SECRETS_DIR, "link-key"], { create: true });
  writeManaged(dir, [SECRETS_DIR, "link-key"], `${key.toString("hex")}\n`, { mode: 0o600 });
  return key;
}

/** Removes one file or dir of the channels dir (Disconnect's wipe); true when something went. */
export function removeChannelsEntry(paths, segments, { recursive = false } = {}) {
  const target = resolveManaged(channelsDirOf(paths), segments);
  if (!target.exists) return false;
  removeManaged(channelsDirOf(paths), segments, { recursive });
  markChanged(["v1", "channels"]);
  return true;
}

/**
 * Removes one surface's entry of a file every surface shares (`principals.json`, `pairing.json`,
 * `session.json`, Slack's `cursors.json`): the file goes when no surface's entry is left in it
 * (principals' tombstones don't keep it). True when there was an entry.
 */
export function removeSurfaceEntry(paths, file, surface) {
  const stored = readChannelsJson(paths, [file]);
  if (!isRecord(stored) || !(surface in stored)) return false;
  const { [surface]: _gone, ...rest } = stored;
  if (SURFACES.some((other) => other !== surface && rest[other] !== null && rest[other] !== undefined)) writeChannelsJson(paths, [file], rest);
  else removeChannelsEntry(paths, [file]);
  return true;
}

/**
 * The channel chats (chats.json, the host's): `[{ surface, botId, threadId }]`. Every run in one is
 * channel-class (control/handoffs.mjs `ledgerAttribution` names them): no saved rule, no session
 * allow, no edit grant answers its cards. A file that can't be read names none (the chats then
 * still hold only server-made messages, which are never the owner's: fail closed either way).
 */
export function channelChatEntries(paths) {
  if (!paths?.channelsDir && !paths?.root) return [];
  try {
    const chats = readChannelsJson(paths, ["chats.json"]) ?? {};
    const entries = Object.entries(chats)
      .filter(([, chat]) => isRecord(chat) && typeof chat.threadId === "string" && typeof chat.botId === "string")
      .map(([key, chat]) => ({ surface: typeof chat.surface === "string" ? chat.surface : key.split(":")[0], botId: chat.botId, threadId: chat.threadId }));
    // Every chat a delivery ever went into (words.json, kept through Disconnect): an archived or replaced
    // Slack chat still holds the owner's Slack messages, so it stays channel-class too.
    const words = readChannelsJson(paths, ["words.json"])?.chats ?? {};
    for (const [threadId, chat] of Object.entries(isRecord(words) ? words : {})) {
      if (isRecord(chat) && typeof chat.botId === "string" && !entries.some((entry) => entry.threadId === threadId)) entries.push({ surface: typeof chat.surface === "string" ? chat.surface : "slack", botId: chat.botId, threadId });
    }
    return entries;
  } catch {
    return [];
  }
}

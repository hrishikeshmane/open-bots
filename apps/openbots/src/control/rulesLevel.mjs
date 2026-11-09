// What a card is about, for the Bot's permission level (docs/design/permissions-v07.md): the
// launcher's answerer reads a card (rulesAnswerer.mjs `ruleCard`), names its action class here, and
// answers Allow once when bot-kit's table says the level runs it. Anything this can't name is null:
// the card is the owner's.
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import { qualifyEdit } from "./ruleMatch.mjs";

const inside = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);

/** The real path `file` would be written at: its deepest existing folder resolved, the rest kept. Null for a link or anything unreadable. */
function realTarget(file) {
  try {
    if (fs.lstatSync(file).isSymbolicLink()) return null;
  } catch (error) {
    if (error?.code !== "ENOENT") return null;
  }
  let dir = path.dirname(file);
  const rest = [path.basename(file)];
  for (;;) {
    try {
      return path.join(fs.realpathSync(dir), ...rest);
    } catch (error) {
      if (error?.code !== "ENOENT" || path.dirname(dir) === dir) return null;
      rest.unshift(path.basename(dir));
      dir = path.dirname(dir);
    }
  }
}

/** An edit card: in the Bot folder and no persona or protected file (`edit`), elsewhere in the folder (`edit-protected`), else `edit-outside`. */
export function editAction(file, ctx) {
  if (qualifyEdit("Write", { file_path: file }, ctx).ok) return "edit";
  const real = typeof file === "string" && path.isAbsolute(file) ? realTarget(file) : null;
  return real !== null && inside(real, canonicalPath(ctx.folder)) ? "edit-protected" : "edit-outside";
}

/** Shell words that name a place: an absolute path, a home path, or one that climbs. */
const PLACE_WORDS = /(?:^|[\s=:'"(<>|;&])((?:~|\.\.|\/)[^\s'"()<>|;&]*)/g;

/**
 * Commands that delete, wherever they appear in a pipeline or list: a delete asks under "Ask for
 * important things" whatever the sandbox allows (the table's `delete` row).
 */
const DELETING = /(?:^|[;&|(`]|\$\()\s*(?:sudo\s+|command\s+|exec\s+|xargs(?:\s+-\S+)*\s+)?(?:rm|rmdir|unlink|shred|truncate|srm)\b|\bfind\b[^;&|]*\s-delete\b|\bgit\s+(?:clean\b|reset\s+--hard\b|checkout\s+--\s|restore\b|rm\b|branch\s+-D\b|push\b[^;&|]*--force)|\bdd\b[^;&|]*\bof=/;

/** Does a shell command delete (pure, tested)? */
export function commandDeletes(command) {
  return typeof command === "string" && DELETING.test(command);
}

/**
 * A Bash card: `shell-unsandboxed` unless the sandbox is required and available with no escape;
 * `shell-outside` while a command may start outside the Bot folder or source startup files it
 * wrote, or when it names a place outside the folder (`/dev/null` and the like aside); `delete` when
 * it deletes (commandDeletes); else `shell`.
 */
export function commandAction(command, ctx) {
  if (ctx.sandboxed !== true) return "shell-unsandboxed";
  if (ctx.cwdPinned !== true || ctx.shellPinned !== true) return "shell-outside";
  if (typeof command !== "string" || command.trim() === "") return "shell-outside";
  const folder = canonicalPath(ctx.folder);
  const deletes = commandDeletes(command);
  for (const match of command.matchAll(PLACE_WORDS)) {
    const word = match[1];
    if (word.startsWith("~")) return "shell-outside";
    if (/^\/dev\/(null|stdout|stderr|stdin)$/.test(word)) continue;
    const absolute = path.resolve(folder, word);
    if (!inside(absolute, folder)) return "shell-outside";
  }
  return deletes ? "delete" : "shell";
}

/**
 * The action a read card stands for, or null (the card is the owner's). `card`: ruleCard's,
 * after withRawInput (a web card whose record is a WebSearch comes back `{ ok: false, tool:
 * "WebSearch" }`); `kits.destination`: bot-kit's connector helpers with the Bot's catalog.
 */
export function cardAction(card, ctx, { permissions, destination = null }) {
  if (!card.ok) return card.tool === "WebSearch" ? "search" : null;
  switch (card.kind) {
    case "edit":
      return editAction(card.file, ctx);
    case "command":
      return commandAction(card.command, ctx);
    case "web-host":
      return card.tool === "WebFetch" ? "fetch" : null;
    case "destination": {
      if (destination === null) return null;
      const tool = destination.kit.connectorTool(card.toolName, card.toolSourceKey ?? null, destination.catalog);
      if (tool === null) return null;
      return permissions.connectorAction(destination.kit.classifyConnectorTool(tool, destination.catalog));
    }
    default:
      // A computer confirm is the browser host's own check: always the owner's.
      return null;
  }
}

/**
 * QA only (a dev launcher): the fake agent's card, `{ ok: true, approval, text }` or `{ ok: false,
 * reason }`. T3 keeps only "Ran command" of the fake's call, so its words are the owner's message
 * that started the run ("/approve send it"), read with bot-kit's `fakeAction`. A real Bot's card
 * never comes here.
 */
export function fakeCard(chat, requestId) {
  const approval = (chat?.pending?.approvals ?? []).find((candidate) => candidate.requestId === requestId) ?? null;
  if (approval === null) return { ok: false, reason: "the card is not open" };
  if (!approval.live) return { ok: false, reason: "the card has no live session" };
  const message = (chat.items ?? []).findLast((item) => item.kind === "user" && item.runId === approval.runId && typeof item.text === "string");
  if (message === undefined) return { ok: false, reason: "no message started its run" };
  return { ok: true, approval, text: message.text };
}

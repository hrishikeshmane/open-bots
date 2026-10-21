// Drafts edited in place (research 25 §5 row 7, docs/build/CONNECTORS.md §4 "Edited drafts"). T3
// answers Claude's permission request with the call's own input, so an owner's edit can't ride
// the Allow. bot-web hands it over HERE first, then answers Allow; the Bot's connectors adapter
// takes it when exactly that call arrives (connectors-mcp edits.ts) and sends the edited text,
// once, through the same single call.
//
//   POST   /v1/connectors/:botId/edits {tool, input, fields}
//     `tool`: the connector tool's bare name (`gmail_users_messages_send`), a write or outbound
//     tool of this Bot's installed manifest; `input`: the call's arguments exactly as the card got
//     them (the hash binds the edit to them); `fields`: the owner's text by field (subject, body…:
//     connectors-mcp EDITABLE_FIELDS only, each a string in the Bot's own call; never a
//     destination). One record, `<state>/connectors/<botId>/edits/<key>.json` (0600, read- and
//     write-denied to Bots), expiring in 2 minutes (EDIT_TTL_MS); expired ones are swept on
//     every write. → 200 { expiresAt, fields: [names] }
//   DELETE /v1/connectors/:botId/edits {tool, input}
//     Drops it again (the Allow that followed failed). → 200 { deleted }
//
// 400: a malformed request or an edit that doesn't fit the call (connectors-mcp editProblem's
// words); 409 `not_installed` (no apps installed for the Bot) or `not_editable` (not a write or
// outbound tool of its manifest). The text is never logged.
import * as Connectors from "./connectors.mjs";
import { importKit } from "../kit.mjs";
import { GuardError, listManaged, readManaged, removeManaged, writeManaged } from "./fsguard.mjs";

/** The phone's scopes (control/scopes.mjs): editing a card's text is part of answering it, as Allow is. */
export const DRAFT_EDIT_ROUTE_SCOPES = Object.freeze({
  "POST /v1/connectors/:bot/edits": "approve",
  "DELETE /v1/connectors/:bot/edits": "approve",
});

/** The request body's ceiling: the arguments and the edited text (a long email twice over). */
export const MAX_EDIT_BODY_BYTES = 2 * 1024 * 1024;
/** Tool classes whose calls a card can edit. */
const EDITABLE_CLASSES = new Set(["write", "outbound"]);
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const edits = () => importKit("connectors-mcp/edits");

/** The tool's class in the Bot's installed manifest, or null. */
function manifestClass(paths, botId, tool) {
  const manifest = Connectors.getManifest(paths.connectorsDir, botId);
  const servers = isRecord(manifest?.servers) ? manifest.servers : {};
  for (const server of Object.values(servers)) {
    for (const entry of Array.isArray(server?.tools) ? server.tools : []) {
      if (entry?.name === tool && typeof entry.class === "string") return entry.class;
    }
  }
  return null;
}

function checkCall(paths, botId, body) {
  Connectors.assertBotId(botId);
  if (!isRecord(body) || typeof body.tool !== "string" || body.tool === "" || body.tool.length > 128) throw new GuardError(400, "an edit needs { tool, input, fields }");
  if (!isRecord(body.input)) throw new GuardError(400, "an edit needs the call's arguments as an object");
  if (Connectors.readInstalled(paths.connectorsDir, botId) === null) throw new GuardError(409, "This Bot has no apps installed.", "not_installed");
  const cls = manifestClass(paths, botId, body.tool);
  if (cls === null || !EDITABLE_CLASSES.has(cls)) throw new GuardError(409, "Only a send or a write to an app can be edited.", "not_editable");
}

/** Removes expired (or unreadable) records; returns how many went. */
async function sweep(paths, botId, now) {
  const { parseDraftEdit } = await edits();
  let removed = 0;
  for (const { name } of listManaged(paths.connectorsDir, [botId, "edits"])) {
    let edit = null;
    try {
      const raw = readManaged(paths.connectorsDir, [botId, "edits", name], { maxBytes: 1024 * 1024 });
      edit = raw === null ? null : parseDraftEdit(JSON.parse(raw.toString("utf8")));
    } catch {
      edit = null;
    }
    if (edit !== null && Date.parse(edit.expiresAt) > now.getTime()) continue;
    removeManaged(paths.connectorsDir, [botId, "edits", name]);
    removed += 1;
  }
  return removed;
}

export async function handOverEdit(paths, botId, body, { now = new Date() } = {}) {
  checkCall(paths, botId, body);
  const { editFileName, makeDraftEdit } = await edits();
  let edit;
  try {
    edit = makeDraftEdit({ bot: botId, tool: body.tool, args: body.input, edits: body.fields, now });
  } catch (error) {
    throw new GuardError(400, `This edit can't be sent: ${error instanceof Error ? error.message : String(error)}.`, "edit_invalid");
  }
  await sweep(paths, botId, now);
  writeManaged(paths.connectorsDir, [botId, "edits", editFileName(botId, body.tool, edit.inputHash)], `${JSON.stringify(edit)}\n`);
  return { expiresAt: edit.expiresAt, fields: Object.keys(edit.fields) };
}

export async function dropEdit(paths, botId, body) {
  checkCall(paths, botId, body);
  const { editFileName, editInputHash } = await edits();
  return { deleted: removeManaged(paths.connectorsDir, [botId, "edits", editFileName(botId, body.tool, editInputHash(body.input))]) };
}

export function draftEditRoutes({ paths, readJson }) {
  return [
    ["POST", ["v1", "connectors", ":bot", "edits"], async (request, params) => handOverEdit(paths, params.bot, await readJson(request, MAX_EDIT_BODY_BYTES))],
    ["DELETE", ["v1", "connectors", ":bot", "edits"], async (request, params) => dropEdit(paths, params.bot, await readJson(request, MAX_EDIT_BODY_BYTES))],
  ];
}

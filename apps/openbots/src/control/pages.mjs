// A Bot's Pages (B-DESIGN §3 B3): the `html_render` pages in its chats, served for the Library
// with no network, so a page can't send what it shows to another host.
//
//   GET  /v1/bots/:botId/pages              { pages: PageEntry[] }: the latest page per title, newest first
//   POST /v1/bots/:botId/pages/:page/view   { path }: a one-page view link that works for TICKET_TTL_MS
//   GET  /v1/page-view/<ticket>             a frame for the page (no bearer: a browser tab opens it)
//   GET  /v1/page-view/<ticket>/page        the page itself, inside that frame only
//
// A page is T3's attachment `<t3Home>/userdata/attachments/<id>.html` (HtmlRender.ts publish). The
// launcher reads it only when an `html_render` item in one of this Bot's own chats names it, so a
// view link is for one page of one Bot.
//
// Two documents, because CSP alone can't stop a script navigating its own tab to another host:
//   - the frame (FRAME_CSP) runs no script and lets its child frame load only this origin, so a page
//     that navigates itself elsewhere is blocked by the frame's frame-src;
//   - the page (PAGE_CSP) runs its own inline scripts and styles, fetches, connects and loads
//     nothing, and is sandboxed (opaque origin: never the app's storage, even on one origin; no top
//     navigation, popups or forms).
// WebRTC is outside CSP unless the browser knows `webrtc 'block'` (below). The chat's inline frame keeps T3's own URL and policy, as T3 does.
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import { assertBotId, botFolderPaths } from "./bots.mjs";
import { GuardError } from "./fsguard.mjs";

export const PAGE_ROUTE_SCOPES = Object.freeze({
  "GET /v1/bots/:bot/pages": "files",
  "POST /v1/bots/:bot/pages/:page/view": "files",
});

export const PAGE_VIEW_PREFIX = "/v1/page-view/";

// A per-Page "allow network" setting would widen connect-src and img-src here (and FRAME_CSP's frame-src), for that page only.
export const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "media-src data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
  // CSP3's WebRTC switch. Browsers that don't know it ignore it, so WebRTC stays a gap there. A page
  // only holds what its Bot could already read and send itself, so the gap stays low.
  "webrtc 'block'",
  "sandbox allow-scripts",
].join("; ");

export const FRAME_CSP = ["default-src 'none'", "frame-src 'self'", "style-src 'unsafe-inline'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join("; ");

const COMMON_HEADERS = Object.freeze({ "referrer-policy": "no-referrer", "cross-origin-opener-policy": "same-origin" });

/** T3's `createAttachmentId(threadId, "html")`: `<thread segment>-<uuid>-html`. */
export const PAGE_ID = /^[a-z0-9_]+(?:-[a-z0-9_]+)*-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-html$/;
export const TICKET_TTL_MS = 2 * 60_000;
const TICKET = /^obp_[A-Za-z0-9_-]{43}$/;
const MAX_TICKETS = 200;
/** The newest chats read for pages; a page only in an older chat isn't listed. */
export const MAX_CHAT_READS = 24;
const MAX_PAGES = 100;
/** T3's MAX_PAGE_BYTES. */
const MAX_PAGE_BYTES = 25 * 1024 * 1024;

const digest = (ticket) => createHash("sha256").update(ticket).digest("base64url");
const timeOf = (value) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0);

export const pageFile = (paths, pageId) => path.join(paths.t3Home, "userdata", "attachments", `${pageId}.html`);

function isPageFile(paths, pageId) {
  try {
    return fs.lstatSync(pageFile(paths, pageId)).isFile();
  } catch {
    return false;
  }
}

/** The Bot's own T3 project id in the shell view, by its real folder. */
function projectOf(paths, view, botId) {
  const own = botFolderPaths(paths).find((folder) => path.basename(folder) === botId);
  if (own === undefined) throw new GuardError(404, "no such Bot");
  const folder = canonicalPath(own);
  const projects = [...view.projects.values()].filter((project) => typeof project.workspaceRoot === "string" && canonicalPath(project.workspaceRoot) === folder);
  if (projects.length !== 1) throw new GuardError(404, "this Bot has no chats on the server");
  return projects[0].id;
}

/** `shell()`: the launcher's live view of T3 (rulesAnswerer `shell`), or null while it isn't connected. */
export function createPages({ paths, shell, now = Date.now }) {
  /** sha256(ticket) → { pageId, title, expiresAt }. */
  const tickets = new Map();

  /** Every page in the Bot's newest chats, newest first (every version, not only the latest per title). */
  async function allPages(botId) {
    assertBotId(botId);
    const view = shell();
    if (view === null || view.lookups == null) throw new GuardError(503, "OpenBots isn't connected to the server yet");
    const projectId = projectOf(paths, view, botId);
    const chats = [...view.threads.values()]
      .filter((summary) => summary.projectId === projectId)
      .toSorted((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt))
      .slice(0, MAX_CHAT_READS);
    const found = [];
    for (const summary of chats) {
      const chat = await view.lookups.threadChat(summary.id).catch(() => null);
      for (const item of chat?.items ?? []) {
        const render = item.kind === "tool" ? item.htmlRender : null;
        if (render == null || typeof render.attachmentId !== "string" || !PAGE_ID.test(render.attachmentId)) continue;
        const updatedAt = item.completedAt ?? item.updatedAt ?? item.startedAt ?? null;
        found.push({ id: render.attachmentId, title: String(render.title ?? "").trim() || "Page", threadId: summary.id, updatedAt });
      }
    }
    return found.filter((entry) => isPageFile(paths, entry.id)).toSorted((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt));
  }

  /** The latest page per title, newest first, with how many versions it has. */
  async function list(botId) {
    const latest = new Map();
    for (const entry of await allPages(botId)) {
      const seen = latest.get(entry.title);
      if (seen === undefined) latest.set(entry.title, { ...entry, versions: 1 });
      else seen.versions += 1;
    }
    return { pages: [...latest.values()].slice(0, MAX_PAGES) };
  }

  const prune = (at) => {
    for (const [key, entry] of tickets) if (entry.expiresAt <= at) tickets.delete(key);
    while (tickets.size >= MAX_TICKETS) tickets.delete(tickets.keys().next().value);
  };

  async function view(botId, pageId) {
    if (typeof pageId !== "string" || !PAGE_ID.test(pageId)) throw new GuardError(400, "not a page id");
    const page = (await allPages(botId)).find((entry) => entry.id === pageId);
    if (page === undefined) throw new GuardError(404, "this Bot has no such page");
    const at = now();
    prune(at);
    const ticket = `obp_${randomBytes(32).toString("base64url")}`;
    tickets.set(digest(ticket), { pageId, title: page.title, expiresAt: at + TICKET_TTL_MS });
    return { path: `${PAGE_VIEW_PREFIX}${ticket}` };
  }

  const text = (status, message) => ({ status, body: new TextEncoder().encode(`${message}\n`), headers: { ...COMMON_HEADERS, "content-type": "text/plain; charset=utf-8", "content-security-policy": "default-src 'none'; sandbox" } });
  const escape = (value) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

  /** What `GET /v1/page-view/<rest>` answers: `{ status, body, headers }` for the server to send. */
  function serve(rest) {
    const [ticket, part, ...extra] = rest.split("/");
    if (!TICKET.test(ticket) || extra.length > 0 || (part !== undefined && part !== "page")) return text(404, "This page link isn't valid. Open the Page again from the Library.");
    const entry = tickets.get(digest(ticket));
    if (entry === undefined || entry.expiresAt <= now()) return text(410, "This page link has expired. Open the Page again from the Library.");
    if (part === undefined) {
      const title = escape(entry.title);
      const body = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}</style></head><body><iframe sandbox="allow-scripts" src="${PAGE_VIEW_PREFIX}${ticket}/page" title="${title}"></iframe></body></html>`;
      return { status: 200, body: new TextEncoder().encode(body), headers: { ...COMMON_HEADERS, "content-type": "text/html; charset=utf-8", "content-security-policy": FRAME_CSP, "x-frame-options": "DENY" } };
    }
    let fd;
    try {
      fd = fs.openSync(pageFile(paths, entry.pageId), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_PAGE_BYTES) return text(404, "This page isn't there anymore.");
      return { status: 200, body: fs.readFileSync(fd), headers: { ...COMMON_HEADERS, "content-type": "text/html; charset=utf-8", "content-security-policy": PAGE_CSP, "x-frame-options": "SAMEORIGIN" } };
    } catch {
      return text(404, "This page isn't there anymore.");
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  return { list, view, serve };
}

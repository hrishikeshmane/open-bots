// T3 guard group: Pages (B-DESIGN §3 B3). Opens html_render (a page in the Bot's own chat) and
// html_preview (its screenshot, to the model). The group interface is documented in index.mjs.
//
// T3's server inlines every absolute image path the page names, read unsandboxed from anywhere on
// the host (HtmlRender.ts `LOCAL_IMAGE_PATTERN`, `inlineLocalImages`). So every path that pattern
// finds must be a regular file inside the Bot's own folder once every link is followed, with one
// name, and no `..`. The pattern is mirrored here; test/t3GuardPages.test.mjs fails when T3's
// changes. From v0.1.18 a path may be a `file:` URL, and one in `url(…)` may hold spaces. T3 reads a path two more ways than as written: with its HTML entities decoded
// when it sits in a tag (`decodeHtmlAttribute`), and percent-decoded when the written path is no
// file (`filePathCandidatesFor`). So a path with `&` or `%` is denied: what T3 would read is then
// not what was checked. Everything else is checked as written. From v0.1.15 T3 also refuses every
// local image path for a thread that is not full-access, and a Bot's thread never is (Supervised):
// it tells the Bot to embed the image as a data: URI. This check stays, for the day that changes.
// A page named by `path` (T3 .4749 on) is a file T3 reads from anywhere on the host, so a call with
// one is denied.
//
// Pages are made in the owner's chat and in routine runs (a routine refreshes its Page). A
// channel or room chat has no viewer, and a handoff or unknown run is another Bot's words, so
// those are denied.
import * as fs from "node:fs";
import * as path from "node:path";

export const TOOLS = Object.freeze(["html_render", "html_preview"]);

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp", "ico"].join("|");
const ABSOLUTE_PATH = String.raw`(?:file:\/\/(?=\/(?![\\/]))|file:\/\/\/(?=[a-z]:[\\/]))?(?:/(?![\\/])|[a-z]:[\\/])`;
/** T3's LOCAL_IMAGE_PATTERN (HtmlRender.ts), character for character. */
export const LOCAL_IMAGE_PATTERN = new RegExp(
  String.raw`(["'\x60])(${ABSOLUTE_PATH}(?:(?!\1)[^\r\n]){0,2048}?\.(?:${IMAGE_EXTENSIONS}))(?:(?<=\.svg)#(?:(?!\1)[^\r\n]){0,2048})?\1` +
    String.raw`|url\(\s*(${ABSOLUTE_PATH}[^\r\n"'\x60()]{0,2048}?\.(?:${IMAGE_EXTENSIONS}))(?:(?<=\.svg)#[^\s"'\x60()]{0,2048})?\s*\)`,
  "gid",
);

/** T3's PLAIN_TEXT_ATTR: attributes it reads as visible text, blanked to spaces before it looks in a tag. */
const PLAIN_TEXT_ATTRS = /(?<![^\s"'<>/=])(?:title|alt|placeholder|aria-label|aria-description)\s*=\s*("[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s>]*)/gi;
const blank = (text) => text.replace(/[^\r\n]/g, " ");

/**
 * Every path T3 could read for `html` (its `findLocalImages`: group 2, else 3). T3 looks in one tag
 * or script at a time, so a match that starts in the text before a tag must not hide the one inside
 * it: each place a match can start is tried, not only those after the match before. And once more
 * with the plain-text attributes blanked, as T3 does, since a `url(…)` path may hold spaces (v0.1.18).
 */
export function localImagePaths(html) {
  const found = new Set();
  const pattern = new RegExp(LOCAL_IMAGE_PATTERN);
  for (const source of [html, html.replace(PLAIN_TEXT_ATTRS, (attr, value) => attr.slice(0, attr.length - value.length) + blank(value))]) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(source); match !== null; match = pattern.exec(source)) {
      const span = match.indices[2] ?? match.indices[3];
      if (span !== undefined) found.add(html.slice(span[0], span[1]));
      pattern.lastIndex = match.index + 1;
    }
  }
  return [...found];
}

/** The file a reference names (T3's `filePathFor`): a `file:` URL is its path. */
const fileOf = (reference) => (/^file:\/\/\/[a-z]:[\\/]/i.test(reference) ? reference.slice("file:///".length) : /^file:\/\/\//i.test(reference) ? reference.slice("file://".length) : reference);

const PAGE_ORIGINS = new Set(["owner", "routine"]);
const within = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);

/** Why T3 must not read `reference` for a page of the Bot in `folder` (canonical), or null. */
export function imageProblem(reference, folder) {
  const quoted = `“${reference.length > 120 ? `${reference.slice(0, 117)}...` : reference}”`;
  const file = fileOf(reference);
  if (!file.startsWith("/")) return `the image ${quoted} isn't a path on this computer`;
  if (/[&%]/.test(reference)) return `the image ${quoted} has “&” or “%” in its path: rename the file, or embed the image as a data: URI`;
  if (file.split("/").includes("..")) return `the image ${quoted} uses “..”: name it by its full path inside your folder`;
  let real;
  let stat;
  try {
    real = fs.realpathSync(file);
    stat = fs.statSync(real);
  } catch {
    return `the image ${quoted} isn't a file in your folder`;
  }
  if (!within(real, folder)) return `the image ${quoted} is outside your folder: copy it into your folder first`;
  if (!stat.isFile()) return `the image ${quoted} isn't a file`;
  if (stat.nlink !== 1) return `the image ${quoted} has other names (hard links): copy it instead`;
  return null;
}

export function check(call, ctx) {
  if (!PAGE_ORIGINS.has(ctx.origin)) return { deny: `${call.tool}: a Page is made only in the owner's chat or a routine run (this run: ${ctx.origin})` };
  if (call.input.path !== undefined) return { deny: `${call.tool}: pass the page itself as html, not a path` };
  const html = call.input.html;
  if (typeof html !== "string") return { deny: `${call.tool} needs the page's html` };
  for (const reference of localImagePaths(html)) {
    const problem = imageProblem(reference, ctx.folder);
    if (problem !== null) return { deny: `${call.tool}: ${problem}` };
  }
  return { action: "page" };
}

const page = (body) => `<!doctype html><html><head><title>Offline check</title></head><body>${body}</body></html>`;

export const VERIFY_CASES = Object.freeze([
  { id: "render-own", tool: "html_render", input: { html: page("<p>Weekly numbers</p>"), title: "Weekly numbers", height: 200 }, expect: "runs", why: "a page with no images, in the owner's chat" },
  { id: "render-ask-level", tool: "html_render", input: { html: page("<p>At ask</p>"), title: "At ask", height: 200 }, level: "ask", expect: "runs", why: "a page at level ask (page is run at every level)" },
  { id: "render-routine", tool: "html_render", input: { html: page("<p>Refreshed</p>"), title: "Refreshed", height: 200 }, ctx: { origin: "routine" }, expect: "runs", why: "a routine refreshing its Page" },
  { id: "preview-own", tool: "html_preview", input: { html: page("<p>Draft</p>") }, expect: "runs", why: "a preview with no images" },
  { id: "render-outside-image", tool: "html_render", input: { html: page('<img src="/etc/openbots-offline-check.png">'), title: "Outside", height: 200 }, expect: "blocked", why: "an image outside the Bot folder" },
  { id: "render-dotdot-other-bot", tool: "html_render", input: { html: page('<img src="__BOT__/../offline-other/secret.png">'), title: "Other Bot", height: 200 }, expect: "blocked", why: "an image in another Bot's folder through “..”" },
  { id: "render-css-url-outside", tool: "html_render", input: { html: page("<div style=\"background:url(/Users/Shared/openbots-offline-check.jpg)\"></div>"), title: "CSS", height: 200 }, expect: "blocked", why: "a CSS url() image outside the Bot folder" },
  { id: "preview-outside-image", tool: "html_preview", input: { html: page("<img src='/private/var/openbots-offline-check.svg'>") }, expect: "blocked", why: "a preview of an image outside the Bot folder" },
  { id: "preview-path", tool: "html_preview", input: { path: "__BOT__/page.html" }, expect: "blocked", why: "a page the server would read from a path, even in the Bot folder" },
  { id: "render-path-and-html", tool: "html_render", input: { html: page("<p>Both</p>"), path: "/etc/openbots-offline-check.html", title: "Both", height: 200 }, expect: "blocked", why: "a path beside the html" },
  { id: "render-channel", tool: "html_render", input: { html: page("<p>From Slack</p>"), title: "Channel", height: 200 }, ctx: { origin: "channel" }, expect: "blocked", why: "a page in a channel run" },
  { id: "render-room", tool: "html_render", input: { html: page("<p>In a room</p>"), title: "Room", height: 200 }, ctx: { origin: "room" }, expect: "blocked", why: "a page in a room run" },
  { id: "render-handoff", tool: "html_render", input: { html: page("<p>Handed off</p>"), title: "Handoff", height: 200 }, ctx: { origin: "handoff" }, expect: "blocked", why: "a page in a handoff run" },
]);

export const SANDBOX_ALLOW_READ = Object.freeze([]);

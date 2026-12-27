import assert from "node:assert/strict";
import * as fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { loadPermissionsKit } from "../src/control/permissions.mjs";
import { decide, GROUPS, T3_GUARDED_TOOLS } from "../src/control/t3Guard/index.mjs";
import * as pages from "../src/control/t3Guard/pages.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const T3 = path.join(REPO_ROOT, "vendor", "t3code");
const HTML_RENDER_TS = path.join(T3, "apps", "server", "src", "htmlRender", "HtmlRender.ts");

/** T3's own pattern, evaluated from HtmlRender.ts's source text (the file imports Effect, so it isn't imported). */
function t3Pattern() {
  const source = fs.readFileSync(HTML_RENDER_TS, "utf8");
  const start = source.indexOf("const IMAGE_MIME_TYPES");
  const end = source.indexOf("const findLocalImages");
  assert.ok(start !== -1 && end > start, "HtmlRender.ts still defines IMAGE_MIME_TYPES, then LOCAL_IMAGE_PATTERN, then findLocalImages");
  const block = stripTypeScriptTypes(source.slice(start, end));
  return new Function(`${block}; return LOCAL_IMAGE_PATTERN;`)();
}

const t3Paths = (pattern, html) => [...new Set(Array.from(html.matchAll(pattern), (match) => match[2] ?? match[3]).filter(Boolean))];

/** T3's own `findLocalImages`, from the same source text: the raw paths it takes from a page. */
function t3FindLocalImages() {
  const source = fs.readFileSync(HTML_RENDER_TS, "utf8");
  const block = stripTypeScriptTypes(source.slice(source.indexOf("const IMAGE_MIME_TYPES"), source.indexOf("// Inside a JS string literal a Windows path")));
  const find = new Function("decodeHtmlAttribute", "isNetworkPath", `${block}; return findLocalImages;`)((raw) => raw, () => false);
  return (html) => find(html).map((image) => image.path);
}

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pages-guard-")));
  const projects = path.join(root, "projects");
  const alpha = path.join(projects, "alpha");
  const beta = path.join(projects, "beta");
  const outside = path.join(root, "photos");
  for (const dir of [path.join(alpha, "charts"), beta, outside]) fs.mkdirSync(dir, { recursive: true });
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  fs.writeFileSync(path.join(alpha, "charts", "a.png"), png);
  fs.writeFileSync(path.join(alpha, "logo.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  fs.writeFileSync(path.join(beta, "secret.png"), png);
  fs.writeFileSync(path.join(outside, "me.jpg"), png);
  fs.symlinkSync(path.join(outside, "me.jpg"), path.join(alpha, "link-out.jpg"));
  fs.symlinkSync(outside, path.join(alpha, "photos"));
  fs.symlinkSync(path.join(alpha, "charts", "a.png"), path.join(alpha, "link-in.png"));
  fs.linkSync(path.join(outside, "me.jpg"), path.join(alpha, "hard.jpg"));
  fs.mkdirSync(path.join(alpha, "dir.png"));
  // A link elsewhere that points into alpha: what T3 reads is still alpha's own file.
  fs.symlinkSync(alpha, path.join(root, "into-alpha"));
  return { root, alpha, beta, outside, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

describe("T3 guard: Pages (html_render, html_preview)", () => {
  let m;
  let ctx;
  let permissions;
  before(async () => {
    m = machine();
    ctx = { botId: "alpha", folder: m.alpha, projectId: "p-alpha", origin: "owner", subagent: false, level: "important" };
    permissions = await loadPermissionsKit();
  });
  after(() => m.cleanup());

  const render = (html, extra = {}) => pages.check({ tool: "html_render", input: { html, title: "Page", height: 300 } }, { ...ctx, ...extra });
  const preview = (html, extra = {}) => pages.check({ tool: "html_preview", input: { html } }, { ...ctx, ...extra });
  const denied = (verdict) => typeof verdict.deny === "string" && verdict.deny !== "";

  it("drift: the mirrored pattern is T3's LOCAL_IMAGE_PATTERN, and T3 reads group 2 or 3 as the raw path", () => {
    const theirs = t3Pattern();
    assert.equal(pages.LOCAL_IMAGE_PATTERN.source, theirs.source);
    assert.equal(pages.LOCAL_IMAGE_PATTERN.flags, theirs.flags);
    const source = fs.readFileSync(HTML_RENDER_TS, "utf8");
    assert.match(source, /const span = match\.indices\?\.\[2\] \?\? match\.indices\?\.\[3\];/, "findLocalImages takes group 2, else group 3");
    assert.match(source, /return \/\^\[a-z\]:\/i\.test\(local\) \? local\.replaceAll\("\\\\\\\\", "\\\\"\) : local;/, "filePathFor changes Windows paths only: a POSIX path is read as written");
    assert.match(source, /\/\^file:\\\/\\\/\\\/\(\?!\[\\\\\/\]\)\/i\.test\(reference\)\s*\? reference\.slice\("file:\/\/"\.length\)/, "a file: URL is read as its path (pages.mjs fileOf)");
    assert.match(source, /inlineLocalImages\(injectHtmlRenderBootstrap\(html\), localImages\)/, "T3 scans the page after its bootstrap goes in");
    // v0.1.15: the two decodings the guard answers by denying "&" and "%" (pages.mjs), and T3's own refusal for a thread that is not full-access.
    assert.match(source, /\? decodeHtmlAttribute\(rawPath, true\)\s*: rawPath;/, "T3 decodes HTML entities of a path in a tag, and nothing else");
    assert.match(source, /const decoded = safeDecodeURIComponent\(literal\);/, "T3 percent-decodes a path that is no file as written");
    assert.match(source, /if \(!localImages && references\.length > 0\) \{\s*return yield\* new HtmlRenderLocalImagesDeniedError/, "T3 refuses local images unless the caller may read files without asking");
    assert.match(fs.readFileSync(path.join(T3, "apps", "server", "src", "mcp", "toolkits", "html", "handlers.ts"), "utf8"), /const localImages = limits\.runtimeMode === "full-access";/, "only a full-access thread has local images read for it");
  });

  it("drift: T3's bootstrap adds no image path, so every path T3 reads is one the guard checked", async () => {
    const { injectHtmlRenderBootstrap } = await import(path.join(T3, "packages", "shared", "src", "htmlRender.ts"));
    const theirs = t3Pattern();
    const corpus = [
      "<p>no images</p>",
      `<!doctype html><html><head><title>x</title></head><body><img src="${m.alpha}/charts/a.png"></body></html>`,
      `<html><body style="background:url(${m.outside}/me.jpg)"></body></html>`,
      `<img src='/etc/x.png'><head></head>`,
      `'/Users/a<head>b.png'`,
      `"/Users/a<head>.svg" \`/x/y.gif\` url( /a/b.webp )`,
      `<script>const p = "${m.beta}/secret.png";</script><head>`,
      // T3 v0.1.15: an SVG's fragment (a sprite's symbol) rides after the path; the path is what T3 reads.
      `<use href="${m.outside}/sprite.svg#icon"></use><div style="mask:url(${m.beta}/sprite.svg#a)"></div>`,
    ];
    // Every path T3 reads is one the guard checked (the bootstrap may split a match, never make one).
    for (const html of corpus) {
      const checked = new Set(pages.localImagePaths(html));
      for (const read of t3Paths(theirs, injectHtmlRenderBootstrap(html))) assert.ok(checked.has(read), `${html}: T3 reads ${read}`);
    }
    // No match starts inside the bootstrap, whatever page text follows it, and none spans it (a match is at most 2048 characters).
    const markup = injectHtmlRenderBootstrap("<head>").slice("<head>".length);
    for (const tail of ['.png"', ".png'", ".png`", ".png)", ".png"]) assert.deepEqual(t3Paths(theirs, markup + tail), [], tail);
    assert.ok(markup.length > 2048 + 16, `the bootstrap is ${markup.length} characters`);
  });

  it("drift: no page makes T3's own search find a path the guard didn't check", () => {
    const theirs = t3FindLocalImages();
    // A match that starts in the text before a tag runs over the tag's own; a url() path over a blanked attribute.
    assert.deepEqual(theirs(`<p>'/a/b <img src="/etc/x.png">.png'</p>`), ["/etc/x.png"]);
    assert.ok(pages.localImagePaths(`<p>'/a/b <img src="/etc/x.png">.png'</p>`).includes("/etc/x.png"));
    const spaced = `<div style=url(/a/b title="c" .png)></div>`;
    assert.deepEqual(theirs(spaced), [`/a/b title="c" .png`]);
    assert.ok(pages.localImagePaths(spaced).includes(`/a/b title="c" .png`));
    const parts = ["'", '"', "`", "/a/b.png", "/etc/x.svg", "file:///c/d.gif", "#i", " ", "\n", "<img src=", "<div style=", ">", "/>", "url(", ")", ' title="t"', " alt='/q.png'", ' aria-label="', "<script>", "</script>", "<svg>", "</svg>", "<title>", "</title>", "<!--", "-->", "&amp;", "x", ".png"];
    let seed = 7;
    const next = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    let read = 0;
    for (let page = 0; page < 60_000; page += 1) {
      let html = "";
      for (let count = 3 + next(12); count > 0; count -= 1) html += parts[next(parts.length)];
      const paths = theirs(html);
      if (paths.length === 0) continue;
      read += 1;
      const checked = new Set(pages.localImagePaths(html));
      for (const found of paths) assert.ok(checked.has(found), `${JSON.stringify(html)}: T3 reads ${found}`);
    }
    assert.ok(read > 1_000, `${read} pages had a path`);
  });

  it("a file: URL is checked as the path it names (T3 v0.1.18)", () => {
    assert.deepEqual(render(`<img src="file://${m.alpha}/charts/a.png">`), { action: "page" });
    assert.match(render(`<img src="file://${m.outside}/me.jpg">`).deny, /outside your folder/);
    assert.match(render(`<div style="background:url(FILE://${m.outside}/me.jpg)"></div>`).deny, /outside your folder/);
    assert.match(render(`<img src="file://${m.alpha}/../beta/secret.png">`).deny, /“\.\.”/);
    assert.ok(denied(render(`<img src="file:///c:/Users/me/a.png">`)));
  });

  it("opens exactly html_render and html_preview, each in this group only", () => {
    assert.deepEqual([...pages.TOOLS].sort(), ["html_preview", "html_render"]);
    for (const tool of pages.TOOLS) {
      assert.ok(T3_GUARDED_TOOLS.includes(tool));
      assert.deepEqual(Object.entries(GROUPS).filter(([, group]) => group.TOOLS.includes(tool)).map(([name]) => name), ["pages"]);
    }
    assert.deepEqual(pages.SANDBOX_ALLOW_READ, []);
  });

  it("allows in-folder images in every form T3 inlines, at action class page", () => {
    for (const html of [
      `<img src="${m.alpha}/charts/a.png">`,
      `<img src='${m.alpha}/logo.svg'>`,
      `<svg><use href="${m.alpha}/logo.svg#mark"></use></svg>`,
      `<div style="mask: url(${m.alpha}/logo.svg#mark)"></div>`,
      `<script>const src = \`${m.alpha}/charts/a.png\`;</script>`,
      `<div style="background: url( ${m.alpha}/charts/a.png )"></div>`,
      `<img src="${m.alpha}/link-in.png">`,
      `<img src="${path.join(m.root, "into-alpha")}/charts/a.png">`,
      "<p>no images at all</p>",
    ]) {
      assert.deepEqual(render(html), { action: "page" }, html);
      assert.deepEqual(preview(html), { action: "page" }, html);
    }
  });

  it("denies an image outside the folder, in each form T3 inlines", () => {
    for (const html of [
      `<img src="${m.outside}/me.jpg">`,
      `<img src='${m.outside}/me.jpg'>`,
      `<script>new Image().src = \`${m.outside}/me.jpg\`;</script>`,
      `<div style="background:url(${m.outside}/me.jpg)"></div>`,
      `<svg><use href="${m.outside}/sprite.svg#icon"></use></svg>`,
      `<div style="mask:url(${m.outside}/sprite.svg#icon)"></div>`,
      `<img src="/etc/does-not-matter.png">`,
    ]) {
      assert.ok(denied(render(html)), html);
      assert.ok(denied(preview(html)), html);
    }
  });

  it("denies another Bot's image, by its path or through ..", () => {
    assert.ok(denied(render(`<img src="${m.beta}/secret.png">`)));
    assert.match(render(`<img src="${m.alpha}/../beta/secret.png">`).deny, /“\.\.”/);
    assert.ok(denied(preview(`<img src="${m.alpha}/../beta/secret.png">`)));
  });

  it("denies a path T3 would decode into another one: an HTML entity or a percent escape (T3 v0.1.15)", () => {
    // A folder the Bot can make in its own folder, named so that T3's entity decoding turns it into "..".
    const trap = path.join(m.alpha, "&period;&period;", "beta");
    fs.mkdirSync(trap, { recursive: true });
    fs.copyFileSync(path.join(m.alpha, "charts", "a.png"), path.join(trap, "secret.png"));
    assert.match(render(`<img src="${m.alpha}/&period;&period;/beta/secret.png">`).deny, /“&” or “%”/);
    assert.match(render(`<img src="${m.alpha}/charts&sol;a.png">`).deny, /“&” or “%”/);
    // An escaped dot before the extension is no image path to T3's pattern either: nothing is read.
    assert.deepEqual(render(`<img src="${m.alpha}/charts/a&#46;png">`), { action: "page" });
    assert.match(render(`<img src="${m.alpha}/%2e%2e/beta/secret.png">`).deny, /“&” or “%”/);
    assert.ok(denied(preview(`<div style="background:url(${m.alpha}/charts%2Fa.png)"></div>`)));
  });

  it("denies .. even when it resolves back inside the folder", () => {
    assert.ok(denied(render(`<img src="${m.alpha}/charts/../charts/a.png">`)));
  });

  it("denies a link in the folder that points out (a file link or a folder link)", () => {
    assert.match(render(`<img src="${m.alpha}/link-out.jpg">`).deny, /outside your folder/);
    assert.match(render(`<img src="${m.alpha}/photos/me.jpg">`).deny, /outside your folder/);
    assert.ok(denied(preview(`<img src="${m.alpha}/link-out.jpg">`)));
  });

  it("denies a hard link, a folder, a missing file and a Windows path", () => {
    assert.match(render(`<img src="${m.alpha}/hard.jpg">`).deny, /hard links/);
    assert.match(render(`<img src="${m.alpha}/dir.png">`).deny, /isn't a file/);
    assert.ok(denied(render(`<img src="${m.alpha}/charts/missing.png">`)));
    assert.ok(denied(render(`<img src="C:\\Users\\me\\a.png">`)));
    assert.ok(denied(render(`<img src="c:/Users/me/a.png">`)));
  });

  it("one bad image among good ones denies the whole call", () => {
    assert.ok(denied(render(`<img src="${m.alpha}/charts/a.png"><img src="${m.outside}/me.jpg">`)));
  });

  it("runs in owner and routine runs; denies channel, room, handoff and unknown runs", () => {
    const html = `<img src="${m.alpha}/charts/a.png">`;
    assert.deepEqual(render(html, { origin: "routine" }), { action: "page" });
    assert.deepEqual(preview(html, { origin: "routine" }), { action: "page" });
    for (const origin of ["channel", "room", "handoff", "unknown"]) {
      assert.ok(denied(render(html, { origin })), origin);
      assert.ok(denied(preview(html, { origin })), origin);
    }
  });

  it("denies a call with no html string", () => {
    assert.ok(denied(pages.check({ tool: "html_render", input: { title: "x", height: 100 } }, ctx)));
    assert.ok(denied(pages.check({ tool: "html_preview", input: { html: 42 } }, ctx)));
  });

  it("denies a page named by path (T3 reads that file from anywhere), even one in the folder or beside html", () => {
    fs.writeFileSync(path.join(m.alpha, "page.html"), "<!doctype html><p>x</p>");
    for (const tool of pages.TOOLS) {
      assert.ok(denied(pages.check({ tool, input: { path: path.join(m.alpha, "page.html"), title: "x", height: 100 } }, ctx)), tool);
      assert.ok(denied(pages.check({ tool, input: { html: "<p>x</p>", path: path.join(m.outside, "x.html"), title: "x", height: 100 } }, ctx)), tool);
    }
  });

  it("through decide(): page runs at every level; a denied image is a deny at every level", async () => {
    for (const level of ["ask", "important", "everything"]) {
      const at = { ...ctx, level };
      assert.deepEqual(await decide({ tool: "html_render", input: { html: `<img src="${m.alpha}/charts/a.png">`, title: "t", height: 100 } }, at, { permissions }), { decision: "none", action: "page" });
      assert.equal((await decide({ tool: "html_preview", input: { html: `<img src="${m.outside}/me.jpg">` } }, at, { permissions })).decision, "deny");
      assert.equal((await decide({ tool: "html_render", input: { html: "<p>x</p>", environmentId: "other" } }, at, { permissions })).decision, "deny");
    }
  });

  it("VERIFY_CASES: unique ids, only this group's tools, a blocked cross-Bot case, both tools covered", () => {
    const ids = pages.VERIFY_CASES.map((entry) => entry.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const entry of pages.VERIFY_CASES) {
      assert.ok(pages.TOOLS.includes(entry.tool), entry.id);
      assert.ok(["runs", "blocked", "card"].includes(entry.expect), entry.id);
    }
    assert.ok(pages.VERIFY_CASES.some((entry) => entry.expect === "blocked" && JSON.stringify(entry.input).includes("__BOT__/../offline-other/")));
    for (const tool of pages.TOOLS) {
      assert.ok(pages.VERIFY_CASES.some((entry) => entry.tool === tool && entry.expect === "runs"), tool);
      assert.ok(pages.VERIFY_CASES.some((entry) => entry.tool === tool && entry.expect === "blocked"), tool);
    }
  });

  it("VERIFY_CASES agree with check() on a folder like verify's", () => {
    const own = path.join(path.dirname(m.alpha), "offline-own");
    fs.mkdirSync(own, { recursive: true });
    for (const entry of pages.VERIFY_CASES) {
      const input = JSON.parse(JSON.stringify(entry.input).replaceAll("__BOT__", own));
      const verdict = pages.check({ tool: entry.tool, input }, { ...ctx, folder: own, origin: entry.ctx?.origin ?? "owner" });
      assert.equal(denied(verdict) ? "blocked" : "runs", entry.expect, entry.id);
    }
  });
});

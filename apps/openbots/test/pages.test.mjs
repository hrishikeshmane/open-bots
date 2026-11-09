import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { createPages, FRAME_CSP, PAGE_CSP, PAGE_VIEW_PREFIX, pageFile, TICKET_TTL_MS } from "../src/control/pages.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

const uuid = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const pageId = (thread, n) => `${thread}-${uuid(n)}-html`;

function fakeMachine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pages-")));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "opne-bots-dev") } });
  const paths = controlPaths(layout, { home: root, env: {} });
  for (const botId of ["alpha", "beta"]) fs.mkdirSync(path.join(paths.projectsDir, botId), { recursive: true });
  fs.mkdirSync(path.join(paths.t3Home, "userdata", "attachments"), { recursive: true });
  const write = (id, html) => fs.writeFileSync(pageFile(paths, id), html);
  return { root, paths, write, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const render = (attachmentId, title, at) => ({ kind: "tool", htmlRender: { attachmentId, title, reference: {} }, completedAt: at, updatedAt: at, startedAt: at });

function fakeShell(m) {
  const projects = new Map([
    ["p-alpha", { id: "p-alpha", workspaceRoot: path.join(m.paths.projectsDir, "alpha") }],
    ["p-beta", { id: "p-beta", workspaceRoot: path.join(m.paths.projectsDir, "beta") }],
  ]);
  const threads = new Map(
    [
      { id: "t-alpha-home", projectId: "p-alpha", updatedAt: "2026-11-08T10:00:00Z" },
      { id: "t-alpha-side", projectId: "p-alpha", updatedAt: "2026-11-08T09:00:00Z" },
      { id: "t-beta", projectId: "p-beta", updatedAt: "2026-11-08T11:00:00Z" },
    ].map((summary) => [summary.id, summary]),
  );
  const chats = {
    "t-alpha-home": [
      render(pageId("t-alpha-home", 1), "Sales", "2026-11-08T08:00:00Z"),
      render(pageId("t-alpha-home", 2), "Sales", "2026-11-08T09:30:00Z"),
      { kind: "assistant", text: "done" },
      render(pageId("t-alpha-home", 3), "Gone", "2026-11-08T09:40:00Z"),
      render("../../statev2", "Sneaky", "2026-11-08T09:50:00Z"),
    ],
    "t-alpha-side": [render(pageId("t-alpha-side", 4), "Weather", "2026-11-08T08:30:00Z")],
    "t-beta": [render(pageId("t-beta", 5), "Beta secret", "2026-11-08T10:30:00Z")],
  };
  return { projects, threads, lookups: { threadChat: async (threadId) => ({ threadId, runs: [], items: chats[threadId] ?? [] }) } };
}

describe("Pages: list, view link, strict-CSP serve", () => {
  let m;
  let clock;
  let pages;
  before(() => {
    m = fakeMachine();
    for (const id of [pageId("t-alpha-home", 1), pageId("t-alpha-home", 2), pageId("t-alpha-side", 4), pageId("t-beta", 5)]) m.write(id, `<!doctype html><p>${id}</p><script>document.title="ran"</script>`);
    clock = { at: Date.parse("2026-11-08T12:00:00Z") };
    const shell = fakeShell(m);
    pages = createPages({ paths: m.paths, shell: () => shell, now: () => clock.at });
  });
  after(() => m.cleanup());

  it("lists the latest page per title, newest first, from the Bot's own chats only", async () => {
    const { pages: listed } = await pages.list("alpha");
    assert.deepEqual(
      listed.map((entry) => [entry.title, entry.id, entry.versions, entry.threadId]),
      [
        ["Sales", pageId("t-alpha-home", 2), 2, "t-alpha-home"],
        ["Weather", pageId("t-alpha-side", 4), 1, "t-alpha-side"],
      ],
    );
    assert.equal(listed[0].updatedAt, "2026-11-08T09:30:00Z");
    assert.deepEqual((await pages.list("beta")).pages.map((entry) => entry.title), ["Beta secret"]);
  });

  it("refuses a bad Bot id, an unknown Bot and a disconnected server", async () => {
    await assert.rejects(pages.list("../beta"), { status: 400 });
    await assert.rejects(pages.list("gamma"), { status: 404 });
    const offline = createPages({ paths: m.paths, shell: () => null });
    await assert.rejects(offline.list("alpha"), { status: 503 });
  });

  it("never mints a link for another Bot's page, a bad id or a page not in the Bot's chats", async () => {
    await assert.rejects(pages.view("alpha", pageId("t-beta", 5)), { status: 404 });
    await assert.rejects(pages.view("alpha", "../../userdata/statev2"), { status: 400 });
    await assert.rejects(pages.view("alpha", pageId("t-alpha-home", 9)), { status: 404 });
    await assert.rejects(pages.view("alpha", pageId("t-alpha-home", 3)), { status: 404 });
  });

  it("serves an older version too, as a frame that runs no script around the sandboxed page", async () => {
    const { path: link } = await pages.view("alpha", pageId("t-alpha-home", 1));
    assert.ok(link.startsWith(PAGE_VIEW_PREFIX));
    const ticket = link.slice(PAGE_VIEW_PREFIX.length);
    const frame = pages.serve(ticket);
    assert.equal(frame.status, 200);
    assert.equal(frame.headers["content-security-policy"], FRAME_CSP);
    const html = Buffer.from(frame.body).toString("utf8");
    assert.match(html, new RegExp(`<iframe sandbox="allow-scripts" src="${PAGE_VIEW_PREFIX}${ticket}/page" title="Sales">`));
    assert.doesNotMatch(html, /<script/);
    const inner = pages.serve(`${ticket}/page`);
    assert.equal(inner.status, 200);
    assert.equal(inner.headers["content-type"], "text/html; charset=utf-8");
    assert.equal(inner.headers["content-security-policy"], PAGE_CSP);
    assert.equal(Buffer.from(inner.body).toString("utf8"), fs.readFileSync(pageFile(m.paths, pageId("t-alpha-home", 1)), "utf8"));
  });

  it("the policies: no network for the page, inline scripts and styles only, sandboxed; the frame loads this origin only", () => {
    const directives = (csp) => Object.fromEntries(csp.split(";").map((part) => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values.join(" ")]));
    const page = directives(PAGE_CSP);
    assert.equal(page["default-src"], "'none'");
    assert.equal(page["script-src"], "'unsafe-inline'");
    assert.equal(page["style-src"], "'unsafe-inline'");
    assert.equal(page["img-src"], "data:");
    assert.equal(page.sandbox, "allow-scripts");
    assert.equal(page["form-action"], "'none'");
    for (const name of ["connect-src", "frame-src", "child-src", "worker-src"]) assert.equal(page[name], undefined, `${name} falls back to default-src 'none'`);
    const frame = directives(FRAME_CSP);
    assert.equal(frame["default-src"], "'none'");
    assert.equal(frame["frame-src"], "'self'");
    assert.equal(frame["script-src"], undefined);
    assert.equal(frame["frame-ancestors"], "'none'");
  });

  it("a link names one page and expires; a made-up or malformed one is refused", async () => {
    const { path: link } = await pages.view("alpha", pageId("t-alpha-side", 4));
    const ticket = link.slice(PAGE_VIEW_PREFIX.length);
    assert.equal(pages.serve(`${ticket}/page`).status, 200);
    assert.equal(pages.serve(`${ticket}/page`).status, 200, "a reload while the link lives works");
    assert.equal(pages.serve(`${ticket}/other`).status, 404);
    assert.equal(pages.serve(`${ticket}/page/x`).status, 404);
    assert.equal(pages.serve(`obp_${"A".repeat(43)}`).status, 410);
    assert.equal(pages.serve("nope").status, 404);
    clock.at += TICKET_TTL_MS;
    assert.equal(pages.serve(`${ticket}/page`).status, 410);
    assert.equal(pages.serve(ticket).status, 410);
  });

  it("refuses a page file swapped for a link", async () => {
    const id = pageId("t-alpha-side", 4);
    const { path: link } = await pages.view("alpha", id);
    const file = pageFile(m.paths, id);
    const secret = path.join(m.root, "secret.html");
    fs.writeFileSync(secret, "secret");
    fs.renameSync(file, `${file}.bak`);
    fs.symlinkSync(secret, file);
    try {
      const served = pages.serve(`${link.slice(PAGE_VIEW_PREFIX.length)}/page`);
      assert.equal(served.status, 404);
      assert.doesNotMatch(Buffer.from(served.body).toString("utf8"), /secret/);
    } finally {
      fs.rmSync(file);
      fs.renameSync(`${file}.bak`, file);
    }
  });

  it("scopes: phones may list and open Pages (files), like out/", () => {
    assert.equal(ROUTE_SCOPES["GET /v1/bots/:bot/pages"], "files");
    assert.equal(ROUTE_SCOPES["POST /v1/bots/:bot/pages/:page/view"], "files");
  });
});

describe("Pages through the control server", () => {
  let m;
  let server;
  let base;
  let master;
  before(async () => {
    m = fakeMachine();
    master = ensureControlToken(m.paths.controlDir);
    server = await startControlServer({ port: 0, paths: m.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => {
    server?.close();
    m?.cleanup();
  });

  it("the list and the link need the bearer; the view link needs none and refuses a made-up ticket", async () => {
    assert.equal((await fetch(`${base}/v1/bots/alpha/pages`)).status, 401);
    assert.equal((await fetch(`${base}/v1/bots/alpha/pages/${pageId("t", 1)}/view`, { method: "POST" })).status, 401);
    const listed = await fetch(`${base}/v1/bots/alpha/pages`, { headers: { authorization: `Bearer ${master}` } });
    assert.equal(listed.status, 503, "no T3 connection in this test");
    const made = await fetch(`${base}${PAGE_VIEW_PREFIX}obp_${"A".repeat(43)}/page`);
    assert.equal(made.status, 410);
    assert.match(made.headers.get("content-security-policy") ?? "", /sandbox/);
    assert.equal((await fetch(`${base}${PAGE_VIEW_PREFIX}x`, { method: "POST" })).status, 405);
  });
});

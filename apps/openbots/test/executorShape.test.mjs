// Apps v2 (research 22 §3, §5, §8): Executor's shapes as OpenBots shows them: a catalog entry's icons
// from our own origin, a requirement's sign-in methods (a key's fields, an OAuth issuer), each app's
// status from the overview, the icon cache, and the live feed fanned out to tabs.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { writeExecutorConfig } from "../src/control/executor.mjs";
import { appIcons, catalogIcons, iconFile, iconReply, readIcon } from "../src/control/executorIcons.mjs";
import { createExecutorLive, parseSseBlock } from "../src/control/executorLive.mjs";
import { appStatus, fieldLabel, keyFamily, methodFields, overviewStatuses, requirementView, secretField } from "../src/control/executorShape.mjs";
import { resolveLayout } from "../src/paths.mjs";

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-shape-")));
  const state = path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  return { root, paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

// Shapes as a beta.18 runtime answered them (GET only, 2026-10-20): the legacy keys beta.37 still sends.
const GMAIL = {
  id: "app_gmail",
  slug: "gmail",
  owner: "local",
  name: "Gmail",
  activeDeployment: "dpl_1",
  copiedFrom: { reference: "https://catalog.executor.sh/apps/gmail.json", name: "@executor.sh/gmail", commit: null },
  requirements: {
    accounts: {
      gmail: {
        scope: "user",
        provider: "prv_gmail",
        definition: { name: "Gmail", auth: { oauth: { type: "oauth2", discover: "https://accounts.google.com", scopes: ["https://mail.google.com/"] } }, hosts: ["gmail.googleapis.com"] },
        cardinality: "many",
        health: true,
      },
    },
    icons: [{ src: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", mimeType: "image/svg+xml" }, { src: "https://evil.example/x.svg" }],
  },
};
const RESEND = {
  id: "app_resend",
  slug: "resend",
  name: "Resend",
  activeDeployment: "dpl_2",
  requirements: { accounts: { resend: { scope: "user", provider: "prv_resend", definition: { name: "Resend", auth: { apiKey: { type: "secrets", label: "API key", fields: { type: "object", properties: { token: { type: "string", minLength: 1 } }, required: ["token"] } } } }, cardinality: "many" } } },
};

describe("catalog entries and requirements", () => {
  it("icons only from catalog.executor.sh's hashed files, as OpenBots' own route; installed apps' data: icons pass through", () => {
    assert.equal(iconFile("https://catalog.executor.sh/icons/4a255e631f5e08a0.svg"), "4a255e631f5e08a0.svg");
    for (const bad of ["https://catalog.executor.sh/icons/../x.svg", "https://catalog.executor.sh/icons/4a255e631f5e08a0.svg.exe", "http://catalog.executor.sh/icons/4a255e631f5e08a0.svg", "https://cdn.example/icons/4a255e631f5e08a0.svg", 7]) assert.equal(iconFile(bad), null, String(bad));
    assert.deepEqual(catalogIcons([{ src: "https://catalog.executor.sh/icons/4177bc284eafc7d3.svg", theme: "light" }, { src: "https://catalog.executor.sh/icons/44dadc391ac58875.svg", theme: "dark" }, { src: "https://cdn.example/a.svg" }]), [
      { url: "/v1/executor/icons/4177bc284eafc7d3.svg", theme: "light" },
      { url: "/v1/executor/icons/44dadc391ac58875.svg", theme: "dark" },
    ]);
    assert.deepEqual(appIcons(GMAIL.requirements.icons), [{ url: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", theme: null }]);
    assert.deepEqual(appIcons([{ src: "data:text/html;base64,PGI+" }, { src: `data:image/png;base64,${"A".repeat(60_000)}` }]), []);
  });

  it("a key's fields come from its method's schema; an OAuth method names its key family", () => {
    const resend = requirementView("resend", RESEND.requirements.accounts.resend);
    assert.deepEqual(resend.methods, [{ method: "apiKey", type: "secrets", label: "API key", fields: [{ name: "token", label: "API key", secret: true, required: true, hint: null }] }]);
    const gmail = requirementView("gmail", GMAIL.requirements.accounts.gmail);
    assert.equal(gmail.cardinality, "many");
    assert.deepEqual(gmail.methods, [{ method: "oauth", type: "oauth2", label: "Sign in with Gmail", family: "google", issuer: "https://accounts.google.com" }]);
    const two = methodFields({ fields: { properties: { baseUrl: { type: "string" }, apiKey: { type: "string", description: "From Settings › API." } }, required: ["apiKey"] } }, "API key");
    assert.deepEqual(two.map((field) => [field.name, field.label, field.secret, field.required, field.hint]), [
      ["baseUrl", "Base URL", false, false, null],
      ["apiKey", "API key", true, true, "From Settings › API."],
    ]);
    assert.equal(fieldLabel("workspace_id"), "Workspace ID");
    assert.equal(secretField("subdomain", {}), false);
    assert.equal(secretField("anything", { format: "password" }), true);
    assert.equal(keyFamily("https://login.microsoftonline.com/common/v2.0"), "microsoft");
    assert.equal(keyFamily("https://oauth2.googleapis.com/token"), "google");
    assert.equal(keyFamily("https://slack.com/oauth/v2/authorize"), null);
  });
});

describe("each app's status (research 22 §5)", () => {
  const account = (id, signIn = "saved", status = null) => ({ id, label: `${id}@example.com`, provider: "prv_gmail", method: "oauth", signIn: { state: signIn }, health: { apps: [{ app: "app_gmail", checkable: true, check: status === null ? null : { status, checkedAt: "2026-10-20T00:00:00Z" } }] } });
  const overview = (accounts, links = accounts.map((entry) => ({ app: "app_gmail", account: entry.id }))) => ({ apps: [GMAIL], links, accounts });

  it("not deployed, no sign-in, not signed in, signed out, down, connected", () => {
    assert.equal(appStatus({ ...GMAIL, activeDeployment: null }, overview([])), "not_deployed");
    // After beta.18 it is activeVersion, and activeDeployment is still sent; either key is read.
    assert.equal(appStatus({ ...GMAIL, activeDeployment: undefined, activeVersion: "ver_1" }, overview([])), "not_signed_in");
    assert.equal(appStatus({ ...GMAIL, activeDeployment: null, activeVersion: null }, overview([])), "not_deployed");
    assert.equal(appStatus({ ...GMAIL, requirements: { accounts: {} } }, overview([])), "no_sign_in");
    assert.equal(appStatus(GMAIL, overview([])), "not_signed_in");
    assert.equal(appStatus(GMAIL, overview([account("a", "reconnect")])), "signed_out");
    assert.equal(appStatus(GMAIL, overview([account("a", "saved", "credentials_rejected")])), "signed_out");
    assert.equal(appStatus(GMAIL, overview([account("a", "saved", "forbidden")])), "signed_out");
    assert.equal(appStatus(GMAIL, overview([account("a", "saved", "upstream_unavailable")])), "down");
    assert.equal(appStatus(GMAIL, overview([account("a", "saved", "healthy")])), "connected");
    assert.equal(appStatus(GMAIL, overview([account("a", "reconnect"), account("b")])), "connected", "one working account is enough");
  });

  it("the overview by app, without the management app, each with its linked accounts", () => {
    const statuses = overviewStatuses({ ...overview([account("a", "reconnect")]), apps: [GMAIL, { id: "app_exec", slug: "executor", activeDeployment: "d", requirements: { accounts: { executor: {} } } }] });
    assert.deepEqual([...statuses.keys()], ["app_gmail"]);
    assert.deepEqual(statuses.get("app_gmail").accounts.map((entry) => [entry.id, entry.signIn, entry.health]), [["a", "reconnect", null]]);
  });

  it("an app-scoped link (beta.87's appLinks, which links leaves out) counts, once", () => {
    const appLink = { app: "app_gmail", requirement: "gmail", account: "a", provider: "prv_gmail", label: "a@example.com" };
    const shared = { ...overview([account("a", "saved", "healthy")], []), appLinks: [appLink] };
    assert.equal(appStatus(GMAIL, shared), "connected");
    assert.deepEqual(overviewStatuses(shared).get("app_gmail").accounts.map((entry) => entry.id), ["a"]);
    const both = { ...overview([account("a", "saved", "healthy")]), appLinks: [appLink] };
    assert.deepEqual(overviewStatuses(both).get("app_gmail").accounts.map((entry) => entry.id), ["a"], "a pair in both lists is one account");
    assert.equal(appStatus(GMAIL, { ...overview([account("a")], []), appLinks: "not a list" }), "not_signed_in");
  });
});

describe("the icon cache (GET /v1/executor/icons/:file)", () => {
  const m = machine();
  after(() => m.cleanup());
  it("fetches an icon once, keeps it on disk (0600), and serves it with its own type and a CSP", async () => {
    let fetched = 0;
    const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>");
    const fetchImpl = async (url) => {
      fetched += 1;
      assert.equal(String(url), "https://catalog.executor.sh/icons/4a255e631f5e08a0.svg");
      return new Response(svg, { status: 200 });
    };
    const [one, two] = await Promise.all([readIcon(m.paths, "4a255e631f5e08a0.svg", { fetchImpl }), readIcon(m.paths, "4a255e631f5e08a0.svg", { fetchImpl })]);
    assert.equal(fetched, 1, "two pages asking at once fetch it once");
    assert.deepEqual([...one.bytes], [...svg]);
    assert.equal(two.mime, "image/svg+xml");
    const file = path.join(m.paths.executorDir, "icon-cache", "4a255e631f5e08a0.svg");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    await readIcon(m.paths, "4a255e631f5e08a0.svg", { fetchImpl: () => assert.fail("cached: no fetch") });
    const reply = await iconReply(m.paths, "4a255e631f5e08a0.svg");
    assert.equal(reply.headers["content-type"], "image/svg+xml");
    assert.match(reply.headers["content-security-policy"], /default-src 'none'/);
    await assert.rejects(readIcon(m.paths, "../../secrets/api.key"), /not an app icon/);
    await assert.rejects(readIcon(m.paths, "0000000000000000.png", { fetchImpl: async () => new Response("", { status: 404 }) }), /no such icon/);
    await assert.rejects(readIcon(m.paths, "1111111111111111.png", { fetchImpl: async () => new Response(new Uint8Array(300 * 1024)) }), /too large/);
  });
});

describe("the live feed (one upstream stream, fanned out)", () => {
  it("parses Executor's SSE, derives statuses, tells every tab once per revision, and stops when the last tab leaves", async () => {
    const m = machine();
    const keyFile = path.join(m.root, "api.key");
    fs.writeFileSync(keyFile, "k".repeat(43), { mode: 0o600 });
    // A stand-in Executor port (never contacted: the stream is injected).
    writeExecutorConfig(m.paths, { version: 1, mode: "external", url: "http://127.0.0.1:4999", keyFile, dataDir: path.join(m.root, "data") }, { dev: true });
    const snapshot = (revision, signIn) => `data: ${JSON.stringify({ type: "snapshot", revision, value: { apps: [GMAIL], links: [{ app: "app_gmail", account: "a" }], accounts: [{ id: "a", label: "pat@example.com", signIn: { state: signIn } }] } })}\n\n`;
    let opened = 0;
    let push;
    let aborted = false;
    const openStream = async (_config, signal) => {
      opened += 1;
      signal.addEventListener("abort", () => (aborted = true));
      return (async function* () {
        yield new TextEncoder().encode(`data: {"type":"heartbeat"}\n\n${snapshot(1, "saved")}`);
        while (!signal.aborted) {
          const next = await new Promise((resolve) => (push = resolve));
          if (next === null) return;
          yield new TextEncoder().encode(next);
        }
      })();
    };
    let invalidated = 0;
    const live = createExecutorLive({ paths: m.paths, dev: true, openStream, invalidate: () => (invalidated += 1) });
    const seenA = [];
    const seenB = [];
    const offA = live.subscribe((event, data) => seenA.push([event, data]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const offB = live.subscribe((event, data) => seenB.push([event, data]));
    assert.equal(opened, 1, "one upstream stream for every tab");
    assert.deepEqual(seenA.map(([event, data]) => [event, data.revision, data.apps?.[0]?.status]), [["apps", 1, "connected"]]);
    assert.deepEqual(seenB.map(([event]) => event), ["apps"], "a new tab gets the last snapshot at once");
    push(snapshot(1, "saved"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(seenA.length, 1, "the same revision again is no news");
    push(snapshot(2, "reconnect"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(seenA.at(-1)[1].apps[0].status, "signed_out");
    assert.equal(invalidated, 2, "each new revision drops the catalog cache");
    assert.equal(live.state().up, true);
    offA();
    offB();
    live.close();
    assert.equal(aborted, true);
    assert.deepEqual(parseSseBlock('event: x\ndata: {"a":1}'), { a: 1 });
    assert.equal(parseSseBlock(": comment"), null);
    m.cleanup();
  });

  it("a tab's stream on the control API: SSE, a hello, then changes OpenBots makes", async () => {
    const m = machine();
    const { ensureControlToken } = await import("../src/control/token.mjs");
    const { startControlServer } = await import("../src/control/server.mjs");
    const { invalidateCatalog } = await import("../src/control/executor.mjs");
    const token = ensureControlToken(m.paths.controlDir);
    const server = await startControlServer({ port: 0, paths: m.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    const port = server.address().port;
    const got = await new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, path: "/v1/executor/live", headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}` } }, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          text += chunk;
          if (text.includes("event: hello") && !text.includes("event: change")) invalidateCatalog();
          if (text.includes("event: change")) {
            req.destroy();
            resolve({ type: res.headers["content-type"], text });
          }
        });
      });
      req.on("error", (error) => (error.code === "ECONNRESET" ? null : reject(error)));
      req.end();
    });
    assert.match(got.type, /text\/event-stream/);
    assert.match(got.text, /event: hello/);
    await new Promise((resolve) => server.close(resolve));
    m.cleanup();
  });
});

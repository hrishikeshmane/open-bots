// Apps v2 §2 (research 22 §11 steps 1, 4, 5, 7): signing in inside OpenBots, end to end against the
// fake Executor over HTTP and its fake authorization server (scripts/qa/fake-executor-http.mjs).
// A browser sign-in returns to OpenBots' own /apps/callback; Google's apps need the owner's sign-in
// key (one per issuer covers them all); a key is checked with the service before it is saved;
// accounts can be added, renamed and signed in again.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";

import { startFakeExecutorHttp } from "../../../scripts/qa/fake-executor-http.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { ExecutorError, writeExecutorConfig } from "../src/control/executor.mjs";
import { allowReturnOrigin, parseCallbackUrl, reasonCode, returnOrigin, signInFailure } from "../src/control/executorSignIn.mjs";
import { managedCommand } from "../src/control/executorSidecar.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

const WEB = "http://127.0.0.1:5399";
const KEY = "s".repeat(43);

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try {
          json = raw ? JSON.parse(raw) : null;
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, json, headers: res.headers, raw });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/** What a person does on the fake service's page: Allow (as `email`) or Deny; the browser lands on our return page. */
async function decide(authorizationUrl, decision, email = "pat@example.com") {
  const page = await fetch(authorizationUrl);
  assert.equal(page.status, 200, "the service's sign-in page opens");
  const authorize = new URL(authorizationUrl);
  const decideUrl = new URL("/fake-auth/decide", authorize.origin);
  decideUrl.searchParams.set("state", authorize.searchParams.get("state"));
  decideUrl.searchParams.set("redirect_uri", authorize.searchParams.get("redirect_uri"));
  decideUrl.searchParams.set("decision", decision);
  decideUrl.searchParams.set("email", email);
  const back = await fetch(decideUrl, { redirect: "manual" });
  assert.equal(back.status, 302);
  return back.headers.get("location");
}

describe("pure parts", () => {
  it("a sign-in returns only to an allowed loopback bot-web origin, never a phone's", () => {
    const allowed = (origin) => origin === WEB;
    assert.equal(returnOrigin({ origin: WEB, allowed }), WEB);
    assert.throws(() => returnOrigin({ origin: WEB, remote: true, allowed }), (error) => error.code === "phone");
    assert.throws(() => returnOrigin({ origin: "http://127.0.0.1:5398", allowed }), (error) => error.code === "no_return");
    assert.throws(() => returnOrigin({ origin: "https://box.tail1234.ts.net", allowed: () => true }), (error) => error.code === "no_return");
    assert.throws(() => returnOrigin({ origin: undefined, allowed }), (error) => error.code === "no_return");
  });

  it("the return page's URL is our path on an allowed origin; the services' reasons have codes", () => {
    const allowed = (origin) => origin === WEB;
    assert.equal(parseCallbackUrl(`${WEB}/apps/callback?code=a&state=b`, { allowed }).searchParams.get("code"), "a");
    for (const bad of [`${WEB}/apps/callbackx?code=a`, "http://127.0.0.1:5398/apps/callback?code=a", "https://evil.example/apps/callback?code=a", "nope", 7]) assert.throws(() => parseCallbackUrl(bad, { allowed }), /return page|origin/, String(bad));
    assert.deepEqual(["access_denied", "denied", "redirect_uri_mismatch", "sign_in_expired", "scope_exceeded", "client_registration_required", "service_unavailable", "weird"].map(reasonCode), ["cancelled", "cancelled", "redirect_mismatch", "expired", "missing_permission", "client_required", "down", "failed"]);
  });

  it("beta.87's AccountCheckRefused (the app's own check refused the account while saving) is a refused key, in the app's words", () => {
    const error = new ExecutorError(409, "Executor: AccountCheckRefused: The app's check refused the account (unauthorized).", "AccountCheckRefused");
    error.executor = { status: 422, tag: "AccountCheckRefused", message: "The app's check refused the account (unauthorized).", fields: { _tag: "AccountCheckRefused", app: "app_x", requirement: "service", kind: "unauthorized", appMessage: "Bad token" } };
    const refused = signInFailure(error);
    assert.deepEqual([refused.status, refused.code], [422, "key_rejected"]);
  });
});

describe("a managed Executor learns a new return origin once", () => {
  it("bot-web's registered origins are in EXECUTOR_URL_ALLOW_HTTP_ORIGINS from the start; another is recorded and Executor restarts", async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-origins-")));
    try {
      const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
      fs.mkdirSync(layout.root, { recursive: true });
      const paths = controlPaths(layout, { home: root });
      addAllowedOrigins(paths.controlDir, [WEB, "https://box.tail1234.ts.net"]);
      const config = writeExecutorConfig(paths, { version: 1, mode: "managed" }, { dev: true });
      const runtime = { runtime: { binary: "/x/executor" } };
      assert.equal(managedCommand(paths, config, runtime).env.EXECUTOR_URL_ALLOW_HTTP_ORIGINS, JSON.stringify([WEB]), "loopback http origins only");
      let restarts = 0;
      assert.equal(await allowReturnOrigin(paths, config, WEB, { restart: async () => restarts++ }), config);
      assert.equal(restarts, 0, "already allowed: no restart");
      const next = await allowReturnOrigin(paths, config, "http://localhost:5399", { restart: async () => restarts++ });
      assert.equal(restarts, 1);
      assert.deepEqual(next.callbackOrigins, ["http://localhost:5399"]);
      assert.deepEqual(JSON.parse(managedCommand(paths, next, runtime).env.EXECUTOR_URL_ALLOW_HTTP_ORIGINS).sort(), ["http://127.0.0.1:5399", "http://localhost:5399"]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("signing in against the fake Executor over HTTP", () => {
  let root;
  let paths;
  let fake;
  let server;
  let port;
  let token;
  const browser = () => ({ authorization: `Bearer ${token}`, "content-type": "application/json", origin: WEB });
  const post = (url, value, headers = browser()) => request(port, { method: "POST", url, headers, body: JSON.stringify(value) });
  const catalog = async () => (await request(port, { url: "/v1/executor/catalog?fresh=1", headers: browser() })).json;
  const appOf = async (slug) => (await catalog()).apps.find((app) => app.slug === slug);

  before(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-signin-")));
    const state = path.join(root, "state");
    fs.mkdirSync(state, { recursive: true });
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
    paths = controlPaths(layout, { home: root });
    const keyFile = path.join(root, "executor.key");
    fs.writeFileSync(keyFile, KEY, { mode: 0o600 });
    fake = await startFakeExecutorHttp({ key: KEY, allowHttpOrigins: [WEB] });
    writeExecutorConfig(paths, { version: 1, mode: "external", url: fake.url, keyFile, dataDir: path.join(root, "executor-data") }, { dev: true });
    token = ensureControlToken(paths.controlDir);
    addAllowedOrigins(paths.controlDir, [WEB]);
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    port = server.address().port;
  });
  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await fake.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("lists the feed with icons on our origin, and adds Gmail", async () => {
    const listed = (await request(port, { url: "/v1/executor/available", headers: browser() })).json;
    const gmail = listed.entries.find((entry) => entry.id === "gmail");
    assert.equal(gmail.rank, 0);
    assert.equal(gmail.category, "email");
    assert.match(gmail.icons[0].url, /^\/v1\/executor\/icons\/[0-9a-f]{16}\.svg$/);
    assert.ok(!JSON.stringify(listed).includes("catalog.executor.sh"), "no remote address reaches the page");
    const added = await post("/v1/executor/apps", { entry: "gmail" });
    assert.equal(added.status, 200, JSON.stringify(added.json));
    const app = await appOf("gmail");
    assert.equal(app.status, "not_signed_in");
    assert.equal(app.copiedFrom, "@executor.sh/gmail");
    assert.equal(app.requirements[0].cardinality, "many");
    assert.deepEqual(app.requirements[0].methods.map((method) => [method.type, method.family]), [["oauth2", "google"]]);
    assert.match(app.icons[0].url, /^data:image\/svg\+xml;base64,/);
  });

  it("Google without a sign-in key: the guided card (client-required) with our fixed return address", async () => {
    const app = await appOf("gmail");
    const started = await post("/v1/executor/sign-in", { app: app.id, requirement: "gmail" });
    assert.equal(started.status, 200, JSON.stringify(started.json));
    assert.equal(started.json.kind, "client-required");
    assert.equal(started.json.family, "google");
    assert.equal(started.json.issuer, "https://accounts.google.com");
    assert.equal(started.json.redirectUri, `${WEB}/apps/callback`);
  });

  it("the sign-in key is saved under Google's issuer (never returned); then Gmail signs in in the popup and returns to /apps/callback", async () => {
    assert.equal((await request(port, { method: "PUT", url: "/v1/executor/sign-in-keys/google", headers: browser(), body: JSON.stringify({ clientId: "123.apps.googleusercontent.com" }) })).json.code, "client_secret");
    const saved = await request(port, { method: "PUT", url: "/v1/executor/sign-in-keys/google", headers: browser(), body: JSON.stringify({ clientId: "123.apps.googleusercontent.com", clientSecret: "GOCSPX-secret" }) });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual(saved.json.keys.map((entry) => [entry.family, entry.clientId, entry.issuers]), [["google", "123.apps.googleusercontent.com", ["https://accounts.google.com"]]]);
    assert.ok(!JSON.stringify(saved.json).includes("GOCSPX"), "the secret never comes back");
    assert.equal(fake.state.clients[0].secret, "GOCSPX-secret");

    const app = await appOf("gmail");
    const started = await post("/v1/executor/sign-in", { app: app.id, requirement: "gmail" });
    assert.equal(started.json.kind, "redirect", JSON.stringify(started.json));
    assert.equal(new URL(started.json.authorizationUrl).searchParams.get("redirect_uri"), `${WEB}/apps/callback`);
    assert.equal(new URL(started.json.authorizationUrl).searchParams.get("client_id"), "123.apps.googleusercontent.com", "the stored key, named on the start");
    const callbackUrl = await decide(started.json.authorizationUrl, "allow");
    assert.ok(callbackUrl.startsWith(`${WEB}/apps/callback?`), callbackUrl);
    const done = await post("/v1/executor/sign-in/complete", { callbackUrl });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.account.label, "pat@example.com");
    assert.equal(done.json.app, app.id);
    assert.equal((await appOf("gmail")).status, "connected");
    assert.ok(fake.seen.filter((call) => call.path.startsWith("/v1/")).every((call) => call.path !== "/account-connect"), "no Executor page");
  });

  it("another account, a Deny (cancelled, nothing saved), renaming, and signing in again keeps the same account", async () => {
    const app = await appOf("gmail");
    const second = await post("/v1/executor/sign-in", { app: app.id, requirement: "gmail" });
    await post("/v1/executor/sign-in/complete", { callbackUrl: await decide(second.json.authorizationUrl, "allow", "work@example.com") });
    assert.deepEqual((await appOf("gmail")).accounts.map((account) => account.label).sort(), ["pat@example.com", "work@example.com"]);

    const denied = await post("/v1/executor/sign-in", { app: app.id, requirement: "gmail" });
    const refused = await post("/v1/executor/sign-in/complete", { callbackUrl: await decide(denied.json.authorizationUrl, "deny") });
    assert.equal(refused.status, 409);
    assert.equal(refused.json.code, "cancelled");
    assert.equal(refused.json.detail.app, app.id);
    assert.equal((await appOf("gmail")).accounts.length, 2);

    const work = (await appOf("gmail")).accounts.find((account) => account.label === "work@example.com");
    const renamed = await post(`/v1/executor/accounts/${work.id}/rename`, { label: "Work" });
    assert.equal(renamed.json.account.label, "Work");
    assert.equal((await post(`/v1/executor/accounts/${work.id}/rename`, { label: "two\nlines" })).json.code, "bad_label");

    fake.setAccount(work.id, { signIn: "reconnect" });
    assert.equal((await appOf("gmail")).accounts.find((account) => account.id === work.id).signIn, "reconnect");
    const again = await post("/v1/executor/sign-in", { app: app.id, requirement: "gmail", account: work.id });
    await post("/v1/executor/sign-in/complete", { callbackUrl: await decide(again.json.authorizationUrl, "allow") });
    const after = await appOf("gmail");
    assert.equal(after.accounts.length, 2, "the same account, not a third");
    assert.equal(after.accounts.find((account) => account.id === work.id).signIn, "saved");
  });

  it("a key: its fields from the app, checked with the service first; a refused key and an unchecked one say so; Connect anyway saves", async () => {
    await post("/v1/executor/apps", { entry: "resend" });
    const app = await appOf("resend");
    const started = await post("/v1/executor/sign-in", { app: app.id, requirement: "resend" });
    assert.equal(started.json.kind, "fields", JSON.stringify(started.json));
    assert.deepEqual(started.json.fields.map((field) => [field.name, field.label, field.secret]), [["token", "API key", true]]);
    const bad = await post("/v1/executor/sign-in/submit", { connection: started.json.connection, method: started.json.method, fields: { token: "bad-key" } });
    assert.equal(bad.status, 422);
    assert.equal(bad.json.code, "key_rejected");
    const unchecked = await post("/v1/executor/sign-in/submit", { connection: started.json.connection, method: started.json.method, fields: { token: "unchecked-key" } });
    assert.equal(unchecked.json.code, "check_failed");
    const anyway = await post("/v1/executor/sign-in/submit", { connection: started.json.connection, method: started.json.method, fields: { token: "unchecked-key" }, check: false });
    assert.equal(anyway.status, 200, JSON.stringify(anyway.json));
    assert.equal((await appOf("resend")).status, "connected");
    assert.equal((await post("/v1/executor/sign-in/submit", { connection: started.json.connection, method: "apiKey", fields: { token: 5 } })).json.code, "fields_invalid");
  });

  it("an app with dynamic registration signs in with no key; a two-method app can be asked for its key instead", async () => {
    await post("/v1/executor/apps", { entry: "airtable" });
    const airtable = await appOf("airtable");
    const started = await post("/v1/executor/sign-in", { app: airtable.id, requirement: "airtable" });
    assert.equal(started.json.kind, "redirect");
    await post("/v1/executor/sign-in/complete", { callbackUrl: await decide(started.json.authorizationUrl, "allow") });
    assert.equal((await appOf("airtable")).status, "connected");

    await post("/v1/executor/apps", { entry: "slack" });
    const slack = await appOf("slack");
    assert.deepEqual(slack.requirements[0].methods.map((method) => method.type), ["secrets", "oauth2"]);
    assert.equal((await post("/v1/executor/sign-in", { app: slack.id, requirement: "slack" })).json.kind, "client-required", "a browser sign-in first");
    assert.equal((await post("/v1/executor/sign-in", { app: slack.id, requirement: "slack", method: "token" })).json.kind, "fields");
    assert.equal((await post("/v1/executor/sign-in", { app: slack.id, requirement: "slack", method: "nope" })).json.code, "bad_method");
  });

  it("an Executor that refuses our return address says so in a code (external: its owner adds the origin)", async () => {
    const other = "http://127.0.0.1:5398";
    addAllowedOrigins(paths.controlDir, [other]);
    const app = await appOf("airtable");
    const refused = await post("/v1/executor/sign-in", { app: app.id, requirement: "airtable" }, { ...browser(), origin: other });
    assert.equal(refused.status, 409, JSON.stringify(refused.json));
    assert.equal(refused.json.code, "return_refused");
    assert.match(refused.json.detail.raw, /redirect/i, "Executor's own words only in detail (Diagnostics)");
  });

  it("Microsoft's key goes under both of its issuers; Remove takes each away", async () => {
    const saved = await request(port, { method: "PUT", url: "/v1/executor/sign-in-keys/microsoft", headers: browser(), body: JSON.stringify({ clientId: "00000000-aaaa-bbbb-cccc-000000000000", clientSecret: "ms-secret" }) });
    assert.deepEqual(saved.json.keys.find((entry) => entry.family === "microsoft").issuers.sort(), ["https://login.microsoftonline.com/common/oauth2/v2.0/token", "https://login.microsoftonline.com/common/v2.0"]);
    const replaced = await request(port, { method: "PUT", url: "/v1/executor/sign-in-keys/microsoft", headers: browser(), body: JSON.stringify({ clientId: "11111111-aaaa-bbbb-cccc-000000000000", clientSecret: "ms-secret-2" }) });
    assert.equal(replaced.json.keys.find((entry) => entry.family === "microsoft").clientId, "11111111-aaaa-bbbb-cccc-000000000000");
    assert.equal(fake.state.clients.filter((client) => client.issuer.includes("microsoftonline")).length, 2, "replaced, not added");
    const removed = await request(port, { method: "DELETE", url: "/v1/executor/sign-in-keys/microsoft", headers: browser() });
    assert.deepEqual(removed.json.keys.map((entry) => entry.family), ["google"]);
    assert.equal((await request(port, { method: "DELETE", url: "/v1/executor/sign-in-keys/yahoo", headers: browser() })).status, 404);
  });

  // What the pinned Executor does with each of these: scripts/qa/cancelled-sign-in-real.mjs.
  describe("a sign-in cancelled in OpenBots", () => {
    const COMPLETE = "/v1/account-connections/oauth/complete";
    const start = async (more = {}) => {
      const app = await appOf("airtable");
      const started = await post("/v1/executor/sign-in", { app: app.id, requirement: "airtable", ...more });
      assert.equal(started.json.kind, "redirect", JSON.stringify(started.json));
      return started.json;
    };
    const cancel = (connection, body = {}) => post(`/v1/executor/connections/${connection}/cancel`, body);
    const complete = async (started) => post("/v1/executor/sign-in/complete", { callbackUrl: await decide(started.authorizationUrl, "allow", "late@example.com") });
    const stateOf = async (connection) => (await request(port, { url: `/v1/executor/connections/${connection}`, headers: browser() })).json;
    const held = async () => ({ linked: (await appOf("airtable")).accounts.map((account) => account.id), saved: fake.state.accounts.map((account) => account.id) });
    /** At a service that takes nothing back by itself, unless a test says so: an undo then signs nobody else out. */
    beforeEach(() => void (fake.state.revokes = false));
    afterEach(() => void Object.assign(fake.state, { revokes: true, reuses: false }));
    const seenCompletes = () => fake.seen.filter((call) => call.path === COMPLETE).length;

    it("Allow in the window left open connects nothing, and is told it was cancelled", async () => {
      const before = await held();
      const started = await start();
      assert.equal((await cancel(started.connection)).json.state, "cancelled");
      const asked = seenCompletes();
      const late = await complete(started);
      assert.deepEqual([late.status, late.json.code, late.json.detail.connection], [409, "cancelled", started.connection]);
      assert.equal(seenCompletes(), asked, "the service's answer goes no further");
      assert.deepEqual(await held(), before);
      assert.equal((await stateOf(started.connection)).state, "cancelled");
    });

    it("still refused by a launcher that started since (Executor remembers the Cancel)", async () => {
      const started = await start();
      await fetch(`${fake.url}/v1/account-connections/${started.connection}/cancel`, { method: "POST", headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: "{}" });
      const asked = seenCompletes();
      assert.equal((await complete(started)).json.code, "cancelled");
      assert.equal(seenCompletes(), asked);
    });

    it("one that finished just before the Cancel is undone: its account is unlinked and removed", async () => {
      const before = await held();
      const started = await start();
      assert.equal((await complete(started)).status, 200);
      assert.equal((await held()).linked.length, before.linked.length + 1);
      const ended = (await cancel(started.connection)).json;
      assert.deepEqual([ended.state, ended.account], ["cancelled", undefined]);
      assert.deepEqual(await held(), before);
      assert.equal((await stateOf(started.connection)).state, "cancelled", "Executor still calls it completed");
      assert.equal((await complete(started)).json.code, "cancelled", "nor does its window bring it back");
      assert.deepEqual(await held(), before);
    });

    it("cancelled while its answer is on the way: undone, and the return page hears it was cancelled", async () => {
      const before = await held();
      const started = await start();
      const asked = seenCompletes();
      const release = fake.holdAnswer(COMPLETE);
      const finishing = complete(started);
      while (seenCompletes() === asked) await new Promise((resolve) => setTimeout(resolve, 5));
      const ended = await cancel(started.connection);
      release();
      const late = await finishing;
      assert.equal(ended.json.state, "cancelled");
      assert.deepEqual([late.status, late.json.code], [409, "cancelled"]);
      assert.deepEqual(await held(), before);
    });

    it("an account signed in again is never removed by a Cancel: it is said to be connected", async () => {
      const before = await held();
      const started = await start({ account: before.linked[0] });
      assert.equal((await complete(started)).status, 200);
      const ended = (await cancel(started.connection)).json;
      assert.deepEqual([ended.state, ended.account.id], ["completed", before.linked[0]]);
      assert.deepEqual(await held(), before);
    });

    describe("removes only the account it made", () => {
      const as = async (started, email) => post("/v1/executor/sign-in/complete", { callbackUrl: await decide(started.authorizationUrl, "allow", email) });
      const all = () => ({ saved: fake.state.accounts.map((account) => account.id), links: fake.state.links.map((link) => `${link.app} ${link.account}`).sort() });
      /** Airtable again, as another app: the same provider, or another one of the same service. */
      const another = async (provider) => {
        const first = fake.state.apps.find((app) => app.slug === "airtable");
        const copy = structuredClone(first);
        Object.assign(copy, { id: "app_airtable_two", slug: "airtable-two", name: "Airtable two" });
        if (provider) copy.requirements.accounts.airtable.provider = provider;
        fake.state.apps.push(copy);
        return copy;
      };
      let before;
      let kept;
      beforeEach(async () => {
        // One account, Pat's, on Airtable alone.
        kept = structuredClone({ apps: fake.state.apps, accounts: fake.state.accounts, links: fake.state.links });
        fake.state.accounts = [];
        fake.state.links = [];
        assert.equal((await as(await start(), "pat@example.com")).status, 200);
        before = all();
      });
      afterEach(() => void Object.assign(fake.state, kept));
      /** Finished, then Cancel. */
      const finishThenCancel = async (email = "pat@example.com", target = {}) => {
        const started = await start(target);
        const finished = await as(started, email);
        assert.equal(finished.status, 200, JSON.stringify(finished.json));
        return { account: finished.json.account.id, ended: (await cancel(started.connection)).json };
      };
      const stays = ({ account, ended }) => assert.deepEqual([ended.state, ended.account?.id], ["completed", account]);

      it("the same person again, as a new account: that one goes, the one from before stays", async () => {
        const { ended } = await finishThenCancel();
        assert.equal(ended.state, "cancelled");
        assert.deepEqual(all(), before);
      });

      it("the same person again, handed the account from before: it stays, and is said to be connected", async () => {
        fake.state.reuses = true;
        const said = await finishThenCancel();
        assert.equal(said.account, before.saved[0]);
        stays(said);
        assert.deepEqual(all(), before);
      });

      it("handed one that was saved and linked to nothing: it stays", async () => {
        fake.state.links = [];
        fake.state.reuses = true;
        stays(await finishThenCancel());
        assert.deepEqual(all(), before);
      });

      it("handed another app's account: it stays, on both", async () => {
        const two = await another();
        fake.state.reuses = true;
        const said = await finishThenCancel("pat@example.com", { app: two.id });
        assert.equal(said.account, before.saved[0]);
        stays(said);
        assert.deepEqual(all(), { saved: before.saved, links: [...before.links, `${two.id} ${said.account}`].sort() });
      });

      it("handed one that was linked but not listed: it stays", async () => {
        fake.state.accounts[0].hidden = true;
        fake.state.reuses = true;
        stays(await finishThenCancel());
        assert.deepEqual(all(), before);
      });

      it("one that another sign-in made while this one waited: it stays", async () => {
        const started = await start();
        const other = (await as(await start(), "sam@example.com")).json.account.id;
        fake.state.reuses = true;
        assert.equal((await as(started, "sam@example.com")).json.account.id, other);
        assert.equal((await cancel(started.connection)).json.state, "completed");
        assert.ok(all().saved.includes(other));
      });

      it("one given to another app since: it stays, on both", async () => {
        const two = await another();
        const started = await start();
        const account = (await as(started, "sam@example.com")).json.account.id;
        fake.state.links.push({ app: two.id, account, requirement: "airtable" });
        const now = all();
        stays({ account, ended: (await cancel(started.connection)).json });
        assert.deepEqual(all(), now);
      });

      it("its return page loaded twice doesn't make the new account an old one", async () => {
        const started = await start();
        const callbackUrl = await decide(started.authorizationUrl, "allow", "sam@example.com");
        for (let load = 0; load < 2; load += 1) assert.equal((await post("/v1/executor/sign-in/complete", { callbackUrl })).status, 200);
        assert.equal((await cancel(started.connection)).json.state, "cancelled");
        assert.deepEqual(all(), before);
      });

      it("one this launcher knows nothing of (it started since) is never removed", async () => {
        const direct = async (route, body) => (await fetch(`${fake.url}${route}`, { method: "POST", headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
        const resend = await appOf("resend");
        const { id } = await direct("/v1/account-connections", { target: { app: resend.id, requirement: "resend" } });
        const account = (await direct("/v1/account-connections/submit", { connection: id, method: "token", fields: { token: "good-key" } })).id;
        stays({ account, ended: (await cancel(id)).json });
        assert.ok(all().saved.includes(account));
      });

      it("nor when Executor couldn't say what was there", async () => {
        const refuse = fake.refuse("/dashboard/api/overview");
        const started = await start();
        const account = (await as(started, "sam@example.com")).json.account.id;
        refuse();
        stays({ account, ended: (await cancel(started.connection)).json });
      });

      it("what an earlier try found isn't used when it can't be read again", async () => {
        const started = await start();
        const back = new URL(await decide(started.authorizationUrl, "allow", "sam@example.com"));
        const spoiled = new URL(back);
        spoiled.searchParams.set("code", "not-a-code");
        assert.notEqual((await post("/v1/executor/sign-in/complete", { callbackUrl: spoiled.href })).status, 200);
        const other = (await as(await start(), "sam@example.com")).json.account.id;
        fake.state.reuses = true;
        const refuse = fake.refuse("/dashboard/api/overview");
        assert.equal((await post("/v1/executor/sign-in/complete", { callbackUrl: back.href })).json.account.id, other);
        refuse();
        stays({ account: other, ended: (await cancel(started.connection)).json });
      });

      it("an app that takes one account gets back the one the sign-in took the place of", async () => {
        const app = fake.state.apps.find((candidate) => candidate.slug === "airtable");
        app.requirements.accounts.airtable.cardinality = "one";
        const started = await start();
        const account = (await as(started, "sam@example.com")).json.account.id;
        assert.deepEqual(all().links, [`${app.id} ${account}`]);
        const route = `/dashboard/api/apps/${app.id}/accounts/user/airtable/${before.saved[0]}`;
        const refuse = fake.refuse(route);
        stays({ account, ended: (await cancel(started.connection)).json });
        assert.deepEqual(all().links, [`${app.id} ${account}`], "couldn't be put back: the app keeps the new one");
        refuse();
        assert.equal((await cancel(started.connection)).json.state, "cancelled");
        assert.deepEqual(all(), before);
      });

      it("one disconnected while the sign-in was on is not brought back", async () => {
        const started = await start();
        assert.equal((await as(started, "sam@example.com")).status, 200);
        fake.state.links = fake.state.links.filter((link) => link.account !== before.saved[0]);
        assert.equal((await cancel(started.connection)).json.state, "cancelled");
        assert.deepEqual(all(), { saved: before.saved, links: [] });
      });

      describe("at a service that takes a removed account back (it can end the person's other sign-ins too)", () => {
        beforeEach(() => void (fake.state.revokes = true));

        it("beside another account of the app: it stays, and is said to be connected", async () => {
          stays(await finishThenCancel());
          assert.equal(all().saved.length, 2);
        });

        it("beside another app's account of the same service: it stays", async () => {
          const two = await another("prv_other");
          fake.state.links = [];
          fake.state.accounts[0].provider = "prv_other";
          stays(await finishThenCancel("pat@example.com"));
          assert.ok(two);
        });

        it("beside one whose service Executor can't name: it stays", async () => {
          fake.state.accounts[0].provider = "prv_gone";
          stays(await finishThenCancel("sam@example.com"));
        });

        it("when it is its own service Executor can't name: it stays", async () => {
          const providerOf = (slug) => Object.values(fake.state.apps.find((app) => app.slug === slug).requirements.accounts)[0].provider;
          for (const provider of ["prv_gone", providerOf("resend")]) {
            fake.state.accounts = fake.state.accounts.slice(0, 1);
            fake.state.accounts[0].provider = providerOf("gmail");
            const started = await start();
            const account = (await as(started, "sam@example.com")).json.account.id;
            fake.state.accounts.find((each) => each.id === account).provider = provider;
            stays({ account, ended: (await cancel(started.connection)).json });
          }
        });

        it("beside a key, or another service's account: it goes", async () => {
          const resend = await appOf("resend");
          fake.state.accounts[0].provider = fake.state.apps.find((app) => app.id === resend.id).requirements.accounts.resend.provider;
          assert.equal((await finishThenCancel("sam@example.com")).ended.state, "cancelled");
          assert.equal(all().saved.length, 1);
        });

        it("alone: it goes", async () => {
          fake.state.accounts = [];
          fake.state.links = [];
          assert.equal((await finishThenCancel()).ended.state, "cancelled");
          assert.deepEqual(all(), { saved: [], links: [] });
        });
      });
    });

    it("an account that can't be unlinked is said to be connected, never silent", async () => {
      const started = await start();
      const account = (await complete(started)).json.account.id;
      const app = await appOf("airtable");
      const refuse = fake.refuse(`/dashboard/api/apps/${app.id}/accounts/user/airtable/${account}`);
      const ended = (await cancel(started.connection)).json;
      refuse();
      assert.deepEqual([ended.state, ended.account.id], ["completed", account]);
      assert.ok((await held()).linked.includes(account));
      assert.equal((await stateOf(started.connection)).state, "completed");
      assert.equal((await cancel(started.connection)).json.state, "cancelled", "a second Cancel undoes it");
    });

    it("Executor can't be told: the Cancel says so, and a late Allow is still refused here", async () => {
      const before = await held();
      const started = await start();
      const refuse = fake.refuse(`/v1/account-connections/${started.connection}/cancel`);
      assert.ok((await cancel(started.connection)).status >= 400);
      refuse();
      assert.equal((await complete(started)).json.code, "cancelled");
      assert.deepEqual(await held(), before);
    });

    it("the page's time limit (`keep`) closes one that waits as timed out, and leaves a finished one connected", async () => {
      const waiting = await start();
      assert.equal((await cancel(waiting.connection, { keep: true })).json.state, "cancelled");
      assert.equal((await complete(waiting)).json.code, "expired");
      const started = await start();
      const account = (await complete(started)).json.account.id;
      const ended = (await cancel(started.connection, { keep: true })).json;
      assert.deepEqual([ended.state, ended.account.id], ["completed", account]);
      assert.ok((await held()).linked.includes(account));
    });

    it("a key saved just before the Cancel goes too", async () => {
      const app = await appOf("resend");
      const before = app.accounts.length;
      const started = (await post("/v1/executor/sign-in", { app: app.id, requirement: "resend" })).json;
      assert.equal((await post("/v1/executor/sign-in/submit", { connection: started.connection, method: started.method, fields: { token: "good-key" } })).status, 200);
      assert.equal((await cancel(started.connection)).json.state, "cancelled");
      assert.equal((await appOf("resend")).accounts.length, before);
    });
  });

  it("a phone can't start a sign-in, and a request from an unknown origin is refused before it reaches Executor", async () => {
    const before = fake.seen.length;
    const unknown = await post("/v1/executor/sign-in", { app: "app_x", requirement: "x" }, { ...browser(), origin: "http://127.0.0.1:5397" });
    assert.equal(unknown.status, 403);
    assert.equal(fake.seen.length, before);
  });
});

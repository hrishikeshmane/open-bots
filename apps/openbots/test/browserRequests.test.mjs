// "Connect this browser" without a terminal (control/pairingRequests.mjs): an unpaired browser on
// this computer asks for a code, the owner types it where OpenBots is signed in on the computer,
// and only then can that browser collect a /pair link, once. Every refusal is here: another site's
// page, no Origin, a rebinding Host, a remote request, a phone's token, no bearer, a wrong or
// replayed code, a wrong secret, another Origin, an expired or declined request.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { createDevices } from "../src/control/devices.mjs";
import { ALIVE_MS, ASKS_PER_MINUTE, browserLabel, createPairingRequests, MAX_WAITING, MAX_WRONG, normalizeRequestCode, REQUEST_TTL_MS } from "../src/control/pairingRequests.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { createTickets } from "../src/control/tickets.mjs";
import { addAllowedOrigins, ensureControlToken, readControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { updateRemote } from "../src/remote/config.mjs";
import { scratchDir } from "./scratch.mjs";

const WEB = "http://127.0.0.1:5174";
const OTHER_WEB = "http://127.0.0.1:5175";
const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const json = { "content-type": "application/json" };

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const length = payload === undefined ? {} : { "content-length": Buffer.byteLength(payload) };
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...length, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, json: raw.length > 0 && String(res.headers["content-type"]).includes("json") ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

describe("the request registry", () => {
  let clock;
  let requests;
  beforeEach(() => {
    clock = Date.parse("2026-11-14T12:00:00Z");
    requests = createPairingRequests({ now: () => clock });
  });
  /** A page that asked and shows its code: it collects at once, so the computer is asked about it. */
  const open = () => {
    const asked = requests.open({ origin: WEB, agent: CHROME }).value;
    requests.collect({ id: asked.id, secret: asked.secret, origin: WEB });
    return asked;
  };
  const poll = (asked) => requests.collect({ id: asked.id, secret: asked.secret, origin: WEB });

  it("a code is six characters, read as people type them, and names one waiting request", () => {
    const asked = open();
    assert.match(asked.code, /^[0-9A-HJKMNP-TV-Z]{3}-[0-9A-HJKMNP-TV-Z]{3}$/);
    assert.equal(normalizeRequestCode(` ${asked.code.toLowerCase().replace("-", " ")} `), asked.code.replace("-", ""));
    assert.equal(normalizeRequestCode("oil-0il"), "011011");
    assert.equal(normalizeRequestCode("ABC-DE"), null);
    assert.deepEqual(requests.waiting().map((entry) => [entry.id, entry.agent, entry.origin]), [[asked.id, "Chrome on macOS", WEB]]);
    assert.ok(!JSON.stringify(requests.waiting()).includes(asked.code.replace("-", "")), "the computer's list never shows a code");
    assert.equal(requests.approve(asked.code.toLowerCase()).request.id, asked.id);
    assert.deepEqual(requests.waiting(), [], "an approved request waits no more");
  });

  it("only the asker collects, from its own Origin, once", () => {
    const asked = open();
    assert.equal(requests.collect({ id: asked.id, secret: asked.secret, origin: WEB }).state, "waiting");
    requests.approve(asked.code);
    assert.deepEqual(requests.collect({ id: asked.id, secret: `oprs_${"A".repeat(43)}`, origin: WEB }), { state: "refused", code: "request_unknown" }, "another secret");
    assert.deepEqual(requests.collect({ id: asked.id, secret: asked.secret, origin: OTHER_WEB }), { state: "refused", code: "request_unknown" }, "another Origin");
    const collected = requests.collect({ id: asked.id, secret: asked.secret, origin: WEB });
    assert.equal(collected.state, "approved");
    collected.done();
    assert.deepEqual(requests.collect({ id: asked.id, secret: asked.secret, origin: WEB }), { state: "refused", code: "request_unknown" }, "a replay");
  });

  it("five wrong codes void every waiting request; a right code after a wrong one still works", () => {
    const first = open();
    assert.equal(requests.approve("AAA-AAA").code, "bad_code");
    assert.equal(requests.approve(first.code).ok, true, "a right code resets the count");
    const second = open();
    for (let index = 0; index < MAX_WRONG - 1; index += 1) assert.equal(requests.approve("AAA-AAA").code, "bad_code");
    assert.equal(requests.approve("AAA-AAA").code, "codes_voided");
    assert.equal(requests.approve(second.code).code, "bad_code", "a voided request can't be approved");
    assert.deepEqual(requests.collect({ id: second.id, secret: second.secret, origin: WEB }), { state: "refused", code: "request_declined" });
  });

  it("expires after five minutes, and an approval leaves a minute to collect", () => {
    const stale = open();
    clock += REQUEST_TTL_MS;
    assert.equal(requests.approve(stale.code).code, "bad_code");
    assert.deepEqual(requests.collect({ id: stale.id, secret: stale.secret, origin: WEB }), { state: "refused", code: "request_expired" });
    const late = open();
    // Its page polls all along (a page that stops is gone sooner: below).
    for (let left = REQUEST_TTL_MS - 1_000; left > 0; left -= 10_000) {
      clock += Math.min(10_000, left);
      poll(late);
    }
    assert.equal(requests.approve(late.code).ok, true);
    clock += 30_000;
    assert.equal(requests.collect({ id: late.id, secret: late.secret, origin: WEB }).state, "approved");
  });

  it("at most a few wait at once, and a few asks a minute", () => {
    const first = open();
    for (let index = 1; index < MAX_WAITING; index += 1) open();
    // A full queue gives its oldest place to the new ask: asking alone can't keep the owner's browser out.
    const newest = open();
    assert.equal(requests.waiting().length, MAX_WAITING);
    assert.equal(requests.approve(first.code).ok, false, "the oldest gave up its place");
    assert.equal(requests.approve(newest.code).ok, true);
    requests.declineAll();
    for (let index = MAX_WAITING + 1; index < ASKS_PER_MINUTE; index += 1) {
      assert.equal(requests.open({ origin: WEB, agent: CHROME }).ok, true);
      requests.declineAll();
    }
    assert.deepEqual(requests.open({ origin: WEB, agent: CHROME }), { ok: false, code: "rate_limited" });
    clock += 60_001;
    assert.equal(requests.open({ origin: WEB, agent: CHROME }).ok, true);
  });

  it("asks the computer only about a request whose page shows its code, and drops one whose page is gone (qa-fresh Q-07)", () => {
    const unanswered = requests.open({ origin: WEB, agent: CHROME }).value;
    assert.deepEqual(requests.waiting(), [], "an ask whose page never got the answer (it navigated away) prompts nobody");
    const first = poll(unanswered);
    assert.equal(first.state, "waiting");
    assert.equal(first.shown, true, "the first poll says it is shown now, so the server tells the computer");
    assert.equal(poll(unanswered).shown, false);
    assert.deepEqual(requests.waiting().map((entry) => entry.id), [unanswered.id]);
    clock += ALIVE_MS - 1_000;
    assert.equal(poll(unanswered).state, "waiting", "a page that keeps asking keeps its request");
    clock += ALIVE_MS - 1_000;
    assert.equal(requests.waiting().length, 1);
    clock += 2_000;
    assert.deepEqual(requests.waiting(), [], "its page stopped asking: gone from the computer's list");
    assert.equal(requests.approve(unanswered.code).code, "bad_code", "and it can't be approved");
    assert.deepEqual(poll(unanswered), { state: "refused", code: "request_expired" });
    const never = requests.open({ origin: WEB, agent: CHROME }).value;
    clock += ALIVE_MS + 1;
    assert.deepEqual(poll(never), { state: "refused", code: "request_expired" }, "an ask never collected ends as soon");
  });

  it("liveness never lengthens a request: a page polling all along still ends at five minutes", () => {
    const asked = open();
    for (let elapsed = 0; elapsed < REQUEST_TTL_MS; elapsed += 10_000) {
      clock += 10_000;
      poll(asked);
    }
    assert.deepEqual(poll(asked), { state: "refused", code: "request_expired" });
  });

  it("only the asker withdraws its request: its secret from its own Origin", () => {
    const mine = open();
    const theirs = open();
    assert.deepEqual(requests.withdraw({ id: theirs.id, secret: mine.secret, origin: WEB }), { ok: false, code: "request_unknown" }, "another request's id with my secret");
    assert.deepEqual(requests.withdraw({ id: theirs.id, origin: WEB }), { ok: false, code: "request_unknown" }, "no secret");
    assert.deepEqual(requests.withdraw({ id: theirs.id, secret: `oprs_${"A".repeat(43)}`, origin: WEB }), { ok: false, code: "request_unknown" }, "a guessed secret");
    assert.deepEqual(requests.withdraw({ id: theirs.id, secret: theirs.secret, origin: OTHER_WEB }), { ok: false, code: "request_unknown" }, "its own secret from another Origin");
    assert.deepEqual(requests.withdraw({ id: "opr_zz", secret: theirs.secret, origin: WEB }), { ok: false, code: "request_unknown" });
    assert.deepEqual(requests.waiting().map((entry) => entry.id).sort(), [mine.id, theirs.id].sort(), "none of those touched a request");
    assert.deepEqual(requests.withdraw({ id: mine.id, secret: mine.secret, origin: WEB }), { ok: true, withdrawn: true });
    assert.deepEqual(requests.waiting().map((entry) => entry.id), [theirs.id], "only mine is gone");
    assert.equal(requests.approve(mine.code).code, "bad_code", "a withdrawn request can't be approved");
    assert.deepEqual(poll(mine), { state: "refused", code: "request_unknown" }, "nor collected");
    assert.deepEqual(requests.withdraw({ id: mine.id, secret: mine.secret, origin: WEB }), { ok: true, withdrawn: false }, "twice is harmless");
    requests.approve(theirs.code);
    assert.deepEqual(requests.withdraw({ id: theirs.id, secret: theirs.secret, origin: WEB }), { ok: true, withdrawn: true }, "an approved one too, before its link is made");
    assert.deepEqual(poll(theirs), { state: "refused", code: "request_unknown" });
  });

  it("names the browser from its User-Agent, as a hint only", () => {
    assert.equal(browserLabel(CHROME), "Chrome on macOS");
    assert.equal(browserLabel("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"), "Firefox on Linux");
    assert.equal(browserLabel("curl/8.0"), "A browser");
  });
});

describe("browser requests on the control API", () => {
  let root;
  let paths;
  let server;
  let port;
  let token;
  let devices;
  let phoneToken;
  let clock = Date.parse("2026-11-14T12:00:00Z");
  const minted = [];
  /** The browser each server pairing was labelled for (browsers.mjs browserSessionLabel). */
  const labelled = [];
  let mintGate = null;
  let pairingFails = false;

  before(async () => {
    root = fs.realpathSync(scratchDir("openbots-browser-requests-"));
    const state = path.join(root, "opne-bots-dev");
    fs.mkdirSync(state, { recursive: true });
    paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home: root });
    ensureControlToken(paths.controlDir);
    addAllowedOrigins(paths.controlDir, [WEB, OTHER_WEB]);
    token = readControlToken(paths.controlDir);
    updateRemote(paths.controlDir, () => ({
      version: 1,
      provider: "tailscale-serve",
      state: "on",
      host: HOST,
      ports: { web: 443, server: 8443, launcher: 9443 },
      targets: { web: 5174, server: 4776, launcher: 4779 },
      owner: { login: OWNER },
      hostHeader: "preserved",
      enabledAt: new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
    }));
    devices = createDevices({ controlDir: paths.controlDir });
    phoneToken = devices.claim({ code: devices.mintCode().code, label: "iPhone", origin: `https://${HOST}` }).token;
    const browserPairing = {
      serverUrl: "http://127.0.0.1:4773",
      mint: (browserId) => {
        labelled.push(browserId);
        if (pairingFails) throw new Error("the server's `auth pairing create` failed");
        const code = `PAIRCODE${minted.length}`;
        minted.push(code);
        // A pairing made off the launcher's thread: the answer comes once the test lets it.
        return mintGate === null ? code : mintGate.then(() => code);
      },
    };
    server = await startControlServer({
      port: 0,
      paths,
      launcherVersion: "0.0.1",
      t3Version: "test",
      dev: true,
      ensureOnStart: false,
      devices,
      tickets: createTickets({ now: () => clock }),
      browserRequests: createPairingRequests({ now: () => clock }),
      browserPairing,
    });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const ask = (headers = { origin: WEB, "user-agent": CHROME }) => request(port, { method: "POST", url: "/v1/pairing/browser-requests", headers: { ...json, ...headers }, body: {} });
  const collect = (asked, headers = { origin: WEB }) => request(port, { method: "POST", url: "/v1/pairing/browser-requests/collect", headers: { ...json, ...headers }, body: { id: asked.id, secret: asked.secret } });
  const withdraw = (body, headers = { origin: WEB }) => request(port, { method: "POST", url: "/v1/pairing/browser-requests/withdraw", headers: { ...json, ...headers }, body });
  const master = () => ({ authorization: `Bearer ${token}` });
  const approve = (code, headers = master()) => request(port, { method: "POST", url: "/v1/pairing/browser-requests/approve", headers: { ...json, ...headers }, body: { code } });
  const list = (headers = master()) => request(port, { method: "GET", url: "/v1/pairing/browser-requests", headers });
  const decline = () => request(port, { method: "DELETE", url: "/v1/pairing/browser-requests", headers: master() });
  const remote = (extra = {}) => ({ host: `${HOST}:9443`, "tailscale-user-login": OWNER, origin: `https://${HOST}`, "x-forwarded-for": "100.64.0.7", ...extra });

  it("asks, shows on the computer without its code, is approved by the typed code, and collects a /pair link once", async () => {
    const asked = await ask();
    assert.equal(asked.status, 200);
    assert.equal(asked.headers["access-control-allow-origin"], WEB);
    assert.equal(asked.headers["cache-control"], "no-store");
    assert.match(asked.json.secret, /^oprs_/);
    assert.deepEqual((await list()).json.requests, [], "not on the computer until its page shows the code");
    assert.equal((await collect(asked.json)).status, 202, "its page shows the code and polls");
    const listed = await list();
    assert.deepEqual(listed.json.requests.map((entry) => [entry.id, entry.agent]), [[asked.json.id, "Chrome on macOS"]]);
    assert.ok(!JSON.stringify(listed.json).includes(asked.json.secret) && !JSON.stringify(listed.json).includes(asked.json.code.replace("-", "")));
    assert.equal((await collect(asked.json)).status, 202, "still waiting");
    const approved = await approve(asked.json.code);
    assert.equal(approved.status, 200);
    assert.equal(approved.json.approved.id, asked.json.id);
    const collected = await collect(asked.json);
    assert.equal(collected.status, 200);
    assert.equal(collected.json.state, "approved");
    const link = new URL(collected.json.link, WEB);
    assert.equal(link.origin, WEB, "a path on the asking browser's own origin");
    assert.equal(link.pathname, "/pair");
    assert.equal(link.searchParams.get("host"), "http://127.0.0.1:4773");
    assert.equal(link.searchParams.get("control"), `http://127.0.0.1:${port}`);
    const fragment = new URLSearchParams(link.hash.slice(1));
    assert.equal(fragment.get("token"), minted.at(-1), "the server pairing is minted at collect time");
    assert.ok(!collected.json.link.includes(token), "the link never carries the master token");
    const redeemed = await request(port, { method: "POST", url: "/v1/pairing/redeem", headers: { ...json, origin: WEB }, body: { ticket: fragment.get("controlTicket") } });
    assert.match(redeemed.json.controlToken, /^obb_brw_[0-9a-f]{16}\./, "its ticket swaps for a browser's own token as a printed link's does");
    assert.equal(redeemed.json.browser.id, labelled.at(-1), "the server pairing names the browser the ticket signs in");
    const again = await collect(asked.json);
    assert.equal(again.status, 401, "a replayed collect");
    assert.equal(again.json.code, "request_unknown");
    assert.equal(minted.length, 1, "no second pairing for a replay");
  });

  it("two collects of one approved request at once make one pairing: the second finds it collected", async () => {
    const asked = await ask();
    assert.equal((await collect(asked.json)).status, 202);
    assert.equal((await approve(asked.json.code)).status, 200);
    const before = minted.length;
    let release;
    mintGate = new Promise((resolve) => (release = resolve));
    try {
      const first = collect(asked.json);
      while (minted.length === before) await new Promise((resolve) => setTimeout(resolve, 5));
      const second = collect(asked.json);
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(minted.length, before + 1, "the second waits while the first's pairing is made");
      release();
      const [one, two] = await Promise.all([first, second]);
      assert.equal(one.status, 200);
      assert.equal(one.json.state, "approved");
      assert.equal(two.status, 401);
      assert.equal(two.json.code, "request_unknown");
      assert.equal(minted.length, before + 1, "one pairing for one approved browser");
    } finally {
      // Never left waiting, whatever failed above (an open request would hold the server's close).
      release();
      mintGate = null;
    }
  });

  it("Sign out others ends an ask still waiting, one approved and not collected, and one whose link is being made", async () => {
    const signOutOthers = () => request(port, { method: "DELETE", url: "/v1/browsers", headers: master() });
    const waitingAsk = await ask();
    assert.equal((await collect(waitingAsk.json)).status, 202);
    const approvedAsk = await ask();
    assert.equal((await collect(approvedAsk.json)).status, 202);
    assert.equal((await approve(approvedAsk.json.code)).status, 200);
    assert.equal((await signOutOthers()).status, 200);
    for (const asked of [waitingAsk, approvedAsk]) {
      const answer = await collect(asked.json);
      assert.equal(answer.status, 403);
      assert.equal(answer.json.code, "request_declined");
    }
    clock += 61_000; // the asks a minute
    const making = await ask();
    assert.equal((await collect(making.json)).status, 202);
    assert.equal((await approve(making.json.code)).status, 200);
    const before = minted.length;
    let release;
    mintGate = new Promise((resolve) => (release = resolve));
    try {
      const collecting = collect(making.json);
      while (minted.length === before) await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal((await signOutOthers()).status, 200);
      release();
      const answer = await collecting;
      assert.equal(answer.status, 403, "no link for a browser signed out while it was made");
      assert.equal(answer.json.code, "request_declined");
      assert.equal(answer.json.link, undefined);
    } finally {
      release();
      mintGate = null;
      clock += 61_000;
    }
  });

  it("refuses an ask from another site, without an Origin, as text, through a rebinding Host or over remote access", async () => {
    assert.equal((await ask({ origin: "http://evil.example" })).status, 403, "another site's page");
    const bare = await ask({ "user-agent": "curl/8" });
    assert.equal(bare.status, 403);
    assert.equal(bare.json.code, "browser_only");
    assert.equal((await request(port, { method: "POST", url: "/v1/pairing/browser-requests", headers: { "content-type": "text/plain", origin: WEB }, body: "{}" })).status, 415, "JSON only, so a cross-site form can't send it");
    assert.equal((await ask({ origin: WEB, host: `evil.example:${port}` })).status, 421, "DNS rebinding");
    assert.equal((await ask({ origin: WEB, host: "localhost.evil.example" })).status, 421);
    const viaTailnet = await ask(remote());
    assert.equal(viaTailnet.status, 403, "a request through remote access");
    assert.equal(viaTailnet.json.code, "local_only");
    assert.equal((await list()).json.requests.length, 0, "none of them made a request");
  });

  it("only the computer's own token lists, approves or declines: no bearer, a phone, the master token remotely", async () => {
    const asked = (await ask()).json;
    assert.equal((await list({})).status, 401, "no bearer");
    assert.equal((await approve(asked.code, {})).status, 401);
    assert.equal((await approve(asked.code, { authorization: `Bearer ${phoneToken}` })).status, 401, "a phone's token on a local request is no credential");
    const phone = await approve(asked.code, { ...remote(), authorization: `Bearer ${phoneToken}` });
    assert.equal(phone.status, 403, "a phone through remote access");
    assert.equal(phone.json.code, "local_only");
    assert.equal((await list({ ...remote(), authorization: `Bearer ${phoneToken}` })).json.code, "local_only");
    const masterRemote = await approve(asked.code, { ...remote(), ...master() });
    assert.equal(masterRemote.status, 403);
    assert.equal(masterRemote.json.code, "local_only");
    assert.equal((await approve(asked.code, { ...master(), origin: "http://evil.example" })).status, 403, "the master token from another site's page");
    assert.equal((await collect(asked)).status, 202, "none of those approved it");
    assert.equal((await decline()).json.declined, 1);
    const declined = await collect(asked);
    assert.equal(declined.status, 403);
    assert.equal(declined.json.code, "request_declined");
  });

  it("a wrong code is refused, five void every waiting request, and the right one can't approve after", async () => {
    const asked = (await ask()).json;
    const wrong = await approve("AAA-AAA");
    assert.equal(wrong.status, 409);
    assert.equal(wrong.json.code, "bad_code");
    for (let index = 0; index < 3; index += 1) await approve("AAA-AAA");
    assert.equal((await approve("AAA-AAA")).json.code, "codes_voided");
    assert.equal((await approve(asked.code)).json.code, "bad_code");
    assert.equal((await collect(asked)).json.code, "request_declined");
  });

  it("a collect needs the request's secret and its own Origin, and an expired request says so", async () => {
    const asked = (await ask()).json;
    await approve(asked.code);
    assert.equal((await collect({ id: asked.id, secret: `oprs_${"B".repeat(43)}` })).status, 401, "another secret");
    assert.equal((await collect(asked, { origin: OTHER_WEB })).status, 401, "another allowed Origin");
    assert.equal((await collect(asked, {})).status, 403, "no Origin");
    assert.equal((await collect(asked, { origin: "http://evil.example" })).status, 403, "another site");
    assert.equal((await request(port, { method: "GET", url: "/v1/pairing/browser-requests/collect", headers: { origin: WEB } })).status, 405);
    assert.equal((await collect(asked)).status, 200, "the refused tries spent nothing");
    const stale = (await ask()).json;
    clock += REQUEST_TTL_MS;
    const expired = await collect(stale);
    assert.equal(expired.status, 410);
    assert.equal(expired.json.code, "request_expired");
  });

  it("a browser withdraws only its own request: the same proof as a collect, over the API (qa-fresh Q-07)", async () => {
    await decline();
    const mine = (await ask()).json;
    const theirs = (await ask()).json;
    await collect(mine);
    await collect(theirs);
    assert.equal((await withdraw({ id: theirs.id })).status, 401, "another browser's id, no secret");
    assert.equal((await withdraw({ id: theirs.id, secret: mine.secret })).status, 401, "another browser's id with my secret");
    assert.equal((await withdraw({ id: theirs.id, secret: theirs.secret }, { origin: OTHER_WEB })).status, 401, "from another Origin");
    assert.equal((await withdraw({ id: theirs.id, secret: theirs.secret }, {})).status, 403, "no Origin");
    assert.equal((await withdraw({ id: theirs.id, secret: theirs.secret }, { origin: "http://evil.example" })).status, 403, "another site");
    assert.equal((await withdraw({ id: theirs.id, secret: theirs.secret }, { ...remote(), origin: WEB })).status, 403, "through remote access");
    assert.equal((await request(port, { method: "POST", url: "/v1/pairing/browser-requests/withdraw", headers: { "content-type": "text/plain", origin: WEB }, body: JSON.stringify({ id: theirs.id, secret: theirs.secret }) })).status, 415, "JSON only");
    assert.equal((await request(port, { method: "GET", url: "/v1/pairing/browser-requests/withdraw", headers: { origin: WEB } })).status, 405);
    assert.deepEqual((await list()).json.requests.map((entry) => entry.id).sort(), [mine.id, theirs.id].sort(), "theirs is still waiting");
    const done = await withdraw({ id: mine.id, secret: mine.secret });
    assert.equal(done.status, 200);
    assert.equal(done.json.withdrawn, true);
    assert.deepEqual((await list()).json.requests.map((entry) => entry.id), [theirs.id], "only mine left the list");
    assert.equal((await approve(mine.code)).json.code, "bad_code", "a withdrawn code approves nothing");
    assert.equal((await collect(mine)).status, 401);
    await decline();
  });

  it("a server that can't pair leaves the approval for the next collect", async () => {
    const asked = (await ask()).json;
    await approve(asked.code);
    pairingFails = true;
    const failed = await collect(asked);
    assert.equal(failed.status, 503);
    assert.equal(failed.json.code, "pairing_failed");
    pairingFails = false;
    assert.equal((await collect(asked)).status, 200);
  });
});

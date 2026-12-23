// The other pinned safety lookups look names up on the event loop too (boundedLookup.mjs
// boundedLookupAll): a Web Push (notify/webpush.mjs sendWebPush: the launcher's test push and the
// notifier worker), the ntfy server check (notify/config.mjs checkNotificationsServer), and Slack and
// Telegram (channels/egress.mjs resolveSlackTarget and telegramRequest: both gateways, Socket Mode
// through wsClient.mjs, and the launcher's token checks). Each checks every address the lookup
// answers and connects only to one it checked, so the lookup changes what is asked, never what a
// check lets through. And a lookup in flight no longer holds the exit.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as http from "node:http";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { boundedLookupAll } from "../src/boundedLookup.mjs";
import { checkSlackUrl, resolveSlackTarget, slackRequest, telegramRequest } from "../src/channels/egress.mjs";
import { checkNotificationsServer } from "../src/notify/config.mjs";
import { sendWebPush } from "../src/notify/webpush.mjs";
import { dnsServer, exitHeld, noSystemLookup, systemStyle } from "./stubDns.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const src = (file) => JSON.stringify(pathToFileURL(path.join(here, "../src", file)).href);
const require = createRequire(import.meta.url);

/** One A record per name: a public one, this machine, a metadata address. */
const ANSWERS = {
  "local.test": "127.0.0.1",
  "meta.test": "169.254.169.254",
  "fcm.googleapis.com": "127.0.0.1",
  "updates.push.services.mozilla.com": "169.254.169.254",
  "slack.com": "93.184.215.14",
  "wss-local.slack.com": "127.0.0.1",
  "files-meta.slack.com": "169.254.169.254",
  "api.telegram.org": "93.184.215.14",
};

function subscriptionFor(endpoint) {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") } };
}
const sign = () => "vapid t=test, k=test";

/**
 * Every https.request the channels make, recorded and failed at once (no packet leaves): the host,
 * the TLS name, and the one address its pinned `lookup` hands the socket.
 */
async function recordingHttps(run) {
  const https = require("node:https");
  const real = https.request;
  const seen = [];
  https.request = (options) => {
    const request = new EventEmitter();
    request.end = () => {};
    request.destroy = () => {};
    options.lookup(options.host, { all: true }, (_error, list) => {
      seen.push({ host: options.host, servername: options.servername, connectsTo: list.map((entry) => entry.address) });
      process.nextTick(() => request.emit("error", Object.assign(new Error("no upstream in this test"), { code: "ECONNREFUSED" })));
    });
    return request;
  };
  syncBuiltinESMExports();
  try {
    await run();
  } finally {
    https.request = real;
    syncBuiltinESMExports();
  }
  return seen;
}

const outcome = (promise) => promise.then((value) => ({ ok: true, value }), (error) => ({ ok: false, code: error.code }));

describe("the address a pinned check passes is the address connected to, with either lookup", () => {
  let dns;
  let localServer;
  let got;
  before(async () => {
    dns = await dnsServer(ANSWERS);
    got = [];
    localServer = http.createServer((req, res) => {
      got.push({ host: req.headers.host, address: req.socket.localAddress });
      req.resume();
      res.statusCode = 201;
      res.end();
    });
    await new Promise((resolve) => localServer.listen(0, "127.0.0.1", resolve));
  });
  after(async () => {
    await dns.close();
    await new Promise((resolve) => localServer.close(resolve));
  });

  const lookups = () => ({ bounded: boundedLookupAll({ servers: [dns.server], systemLookup: noSystemLookup }), system: systemStyle(ANSWERS) });

  for (const kind of ["bounded", "system"]) {
    it(`a Web Push (${kind} lookup): sent to the checked address; a known push service on a local or metadata address refused, nothing sent`, { timeout: 20_000 }, async () => {
      const lookup = lookups()[kind];
      got.length = 0;
      const port = localServer.address().port;
      const testService = `http://local.test:${port}`;
      const sent = await sendWebPush(subscriptionFor(`${testService}/push/1`), Buffer.from("hi"), { sign, testService, lookup, loopbackPorts: new Set() });
      assert.equal(sent.status, 201);
      assert.deepEqual(got, [{ host: `local.test:${port}`, address: "127.0.0.1" }], "the push reached the address the check passed");
      const local = await outcome(sendWebPush(subscriptionFor("https://fcm.googleapis.com/fcm/send/x"), Buffer.from("hi"), { sign, lookup }));
      assert.deepEqual(local, { ok: false, code: "private_address" });
      const meta = await outcome(sendWebPush(subscriptionFor("https://updates.push.services.mozilla.com/wpush/v2/x"), Buffer.from("hi"), { sign, lookup }));
      assert.deepEqual(meta, { ok: false, code: "blocked_address" });
      assert.equal(got.length, 1, "nothing was sent to a refused address");
    });

    it(`the ntfy server check (${kind} lookup): the same answers as before`, { timeout: 20_000 }, async () => {
      const lookup = lookups()[kind];
      const check = (server, allowPrivateNetwork) => outcome(checkNotificationsServer({ server, allowPrivateNetwork }, { lookup, loopbackPorts: new Set() }));
      assert.deepEqual(await check("http://local.test:8080", true), { ok: true, value: { host: "local.test", private: true, warning: null } });
      assert.deepEqual(await check("https://local.test", false), { ok: false, code: "private_address" });
      assert.deepEqual(await check("https://meta.test", true), { ok: false, code: "blocked_address" });
      const unknown = await check("https://nowhere.test", false);
      assert.equal(unknown.ok, true);
      assert.match(unknown.value.warning, /Couldn't find nowhere\.test/);
    });

    it(`Slack and Telegram (${kind} lookup): each request connects to the checked address only; local and metadata ones refused before any request`, { timeout: 20_000 }, async () => {
      const lookup = lookups()[kind];
      const results = {};
      const seen = await recordingHttps(async () => {
        results.slack = await outcome(slackRequest("https://slack.com/api/auth.test", { lookup }));
        results.local = await outcome(slackRequest("https://wss-local.slack.com/link", { lookup }));
        results.meta = await outcome(slackRequest("https://files-meta.slack.com/file", { lookup }));
        results.telegram = await outcome(telegramRequest("https://api.telegram.org/bot1:x/getMe", { lookup }));
      });
      assert.deepEqual(results, { slack: { ok: false, code: "network" }, local: { ok: false, code: "private_address" }, meta: { ok: false, code: "blocked_address" }, telegram: { ok: false, code: "network" } });
      assert.deepEqual(seen, [
        { host: "slack.com", servername: "slack.com", connectsTo: ["93.184.215.14"] },
        { host: "api.telegram.org", servername: "api.telegram.org", connectsTo: ["93.184.215.14"] },
      ]);
    });
  }

  it("the defaults ask the DNS servers and keep the same checks", { timeout: 20_000 }, async () => {
    // This process's DNS servers are the stub for the test: each caller with no `lookup` passed
    // refuses the local or metadata answer before any request, and the stub was asked.
    const nodeDns = require("node:dns");
    const servers = nodeDns.getServers();
    nodeDns.setServers([dns.server]);
    ANSWERS["api.telegram.org"] = "127.0.0.1";
    try {
      const code = (promise) => promise.then(() => "passed", (error) => error.code);
      const seen = await recordingHttps(async () => {
        assert.equal(await code(sendWebPush(subscriptionFor("https://updates.push.services.mozilla.com/wpush/v2/x"), Buffer.from("x"), { sign })), "blocked_address");
        assert.equal(await code(checkNotificationsServer({ server: "https://meta.test", allowPrivateNetwork: true })), "blocked_address");
        assert.equal(await code(slackRequest("https://files-meta.slack.com/file")), "blocked_address");
        assert.equal(await code(resolveSlackTarget(checkSlackUrl("wss://wss-local.slack.com/link"))), "private_address");
        assert.equal(await code(telegramRequest("https://api.telegram.org/bot1:x/getMe")), "private_address");
      });
      assert.deepEqual(seen, [], "no request was made");
      for (const name of ["updates.push.services.mozilla.com", "meta.test", "files-meta.slack.com", "wss-local.slack.com", "api.telegram.org"]) assert.ok(dns.asked.includes(`A ${name}`), `${name} went to the DNS servers`);
    } finally {
      ANSWERS["api.telegram.org"] = "93.184.215.14";
      nodeDns.setServers(servers);
    }
  });
});

describe("a pinned lookup in flight can't hold the exit", () => {
  let dns;
  let root;
  before(async () => {
    dns = await dnsServer({}, { drop: true });
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oblpx-")));
  });
  after(async () => {
    await dns.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** Each caller's start, with `lookup` (the old default's shape) or with its own default (null). */
  const CALLERS = {
    "a Web Push": {
      name: "fcm.googleapis.com",
      start: (lookup) => `const { sendWebPush } = await import(${src("notify/webpush.mjs")});
const { createECDH } = await import("node:crypto"); const ecdh = createECDH("prime256v1"); ecdh.generateKeys();
sendWebPush({ endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: Buffer.alloc(16, 1).toString("base64url") } }, Buffer.from("x"), { sign: () => "v"${lookup ? `, lookup: ${lookup}` : ""} }).catch(() => {});`,
    },
    "the ntfy server check": {
      name: "push.example.test",
      start: (lookup) => `const { checkNotificationsServer } = await import(${src("notify/config.mjs")});
checkNotificationsServer({ server: "https://push.example.test", allowPrivateNetwork: false }${lookup ? `, { lookup: ${lookup} }` : ""}).catch(() => {});`,
    },
    "the Slack token check": {
      name: "slack.com",
      start: (lookup) => `const { validateSlackTokens } = await import(${src("channels/slack.mjs")});
validateSlackTokens({ appToken: "xapp-1-A0123-4567-abcdef", botToken: "xoxb-1234-5678-abcdefgh" }${lookup ? `, { lookup: ${lookup} }` : ""}).catch(() => {});`,
    },
    "Slack's Socket Mode link": {
      name: "wss-primary.slack.com",
      start: (lookup) => `const { resolveSlackTarget, checkSlackUrl } = await import(${src("channels/egress.mjs")});
resolveSlackTarget(checkSlackUrl("wss://wss-primary.slack.com/link")${lookup ? `, { lookup: ${lookup} }` : ""}).catch(() => {});`,
    },
    "the Telegram token check": {
      name: "api.telegram.org",
      start: (lookup) => `const { validateTelegramToken } = await import(${src("channels/telegram.mjs")});
validateTelegramToken("123456:abcdefghijklmnopqrstuvwxyzABCDEFGHI"${lookup ? `, { lookup: ${lookup} }` : ""}).catch(() => {});`,
    },
  };

  let n = 0;
  for (const [caller, { name, start }] of Object.entries(CALLERS)) {
    it(`control: ${caller} with the system's lookup holds the exit`, { timeout: 20_000 }, async () => {
      const run = await exitHeld(root, `c${(n += 1)}`, { dnsServerAddress: dns.server, start: start("systemLookup"), asked: () => dns.asked.includes(`A ${name}`) });
      assert.equal(run.held, true, `exited ${run.exitMs} ms after process.exit: this check can't see a held exit`);
    });
    it(`${caller}: the process exits as soon as it asks`, { timeout: 20_000 }, async () => {
      const run = await exitHeld(root, `d${(n += 1)}`, { dnsServerAddress: dns.server, start: start(null), asked: () => dns.asked.includes(`A ${name}`) });
      assert.equal(run.held, false, "process.exit waited for a lookup in the thread pool");
      assert.ok(dns.asked.includes(`A ${name}`), `${name} went to the DNS servers, not the system's lookup`);
    });
  }
});

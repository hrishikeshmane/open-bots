// The gates (computer/gates.mjs): tokens and summaries, grants, the registrable domain, and what
// a paused request is decided as. Pure; the browser box test drives them for real.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { classifyUrl, createGates, decideRequest, fieldNames, navigateSummary, normalizeUrl, registrableDomain, secretField, sendSummary, TOKEN_PATTERN, TOKEN_TTL_MS } from "../src/computer/gates.mjs";

const ctxA = { threadId: "t1", sessionId: "s1", callId: null, connId: 1 };
const ctxB = { threadId: "t2", sessionId: "s2", callId: null, connId: 2 };

function clockGates() {
  let now = 1_000_000;
  const gates = createGates({ now: () => now });
  return { gates, tick: (ms) => (now += ms) };
}

const issue = (gates, ctx = ctxA, botId = "bot-1") => gates.issue({ botId, ctx, summary: navigateSummary("shop.example", "https://shop.example/cart"), site: "shop.example", url: "https://shop.example/cart", act: { tool: "preview_navigate", args: { url: "https://shop.example/cart" } } });

describe("tokens", () => {
  it("are cu_ and 22 base64url characters, with the host's summary", () => {
    const { gates } = clockGates();
    const issued = issue(gates);
    assert.match(issued.token, TOKEN_PATTERN);
    assert.equal(issued.token.length, 25);
    assert.equal(issued.summary, "Open shop.example? https://shop.example/cart");
    assert.notEqual(issue(gates).token, issued.token);
  });

  it("confirm records a session grant and gives back the act to replay", () => {
    const { gates } = clockGates();
    const issued = issue(gates);
    assert.equal(gates.granted("bot-1", ctxA, "shop.example"), false);
    const confirmed = gates.confirm({ botId: "bot-1", ctx: ctxA, token: issued.token, summary: issued.summary });
    assert.equal(confirmed.ok, true);
    assert.deepEqual(confirmed.act, { tool: "preview_navigate", args: { url: "https://shop.example/cart" } });
    const { key, grantedAt, ...grant } = confirmed.grant;
    assert.deepEqual(grant, { kind: "browser-site", botId: "bot-1", threadId: "t1", providerSessionId: "s1", site: "shop.example", scope: "session", fromToken: issued.token });
    assert.match(grantedAt, /^\d{4}-\d\d-\d\dT/);
    assert.equal(gates.granted("bot-1", ctxA, "shop.example"), true);
    assert.equal(gates.granted("bot-1", ctxB, "shop.example"), false, "another session has no grant");
    assert.equal(gates.granted("bot-2", ctxA, "shop.example"), false, "another Bot has no grant");
  });

  it("refuse a forged summary, byte for byte", () => {
    const { gates } = clockGates();
    const issued = issue(gates);
    for (const summary of ["Open evil.example? https://evil.example/", `${issued.summary} `, issued.summary.toUpperCase(), issued.summary.normalize("NFD").replace("?", "？"), undefined]) {
      assert.equal(gates.confirm({ botId: "bot-1", ctx: ctxA, token: issued.token, summary }).code, "summary_mismatch", String(summary));
    }
    assert.equal(gates.confirm({ botId: "bot-1", ctx: ctxA, token: issued.token, summary: issued.summary }).ok, true, "the right summary still works after a wrong one");
  });

  it("refuse an expired token", () => {
    const { gates, tick } = clockGates();
    const issued = issue(gates);
    tick(TOKEN_TTL_MS + 1);
    assert.equal(gates.confirm({ botId: "bot-1", ctx: ctxA, token: issued.token, summary: issued.summary }).code, "expired");
    assert.deepEqual(gates.pending("bot-1"), []);
  });

  it("are good just under 10 minutes", () => {
    const { gates, tick } = clockGates();
    const issued = issue(gates);
    tick(TOKEN_TTL_MS - 1);
    assert.equal(gates.confirm({ botId: "bot-1", ctx: ctxA, token: issued.token, summary: issued.summary }).ok, true);
  });

  it("refuse a reused token", () => {
    const { gates } = clockGates();
    const issued = issue(gates);
    assert.equal(gates.confirm({ botId: "bot-1", ctx: ctxA, token: issued.token, summary: issued.summary }).ok, true);
    assert.equal(gates.confirm({ botId: "bot-1", ctx: ctxA, token: issued.token, summary: issued.summary }).code, "bad_token");
  });

  it("refuse a token from another session, another Bot, or never issued", () => {
    const { gates } = clockGates();
    const issued = issue(gates);
    assert.equal(gates.confirm({ botId: "bot-1", ctx: ctxB, token: issued.token, summary: issued.summary }).code, "bad_token");
    assert.equal(gates.confirm({ botId: "bot-1", ctx: { ...ctxA, threadId: "t9" }, token: issued.token, summary: issued.summary }).code, "bad_token", "another thread of the same session");
    assert.equal(gates.confirm({ botId: "bot-2", ctx: ctxA, token: issued.token, summary: issued.summary }).code, "bad_token");
    assert.equal(gates.confirm({ botId: "bot-1", ctx: ctxA, token: "cu_AAAAAAAAAAAAAAAAAAAAAA", summary: issued.summary }).code, "bad_token");
    assert.equal(gates.confirm({ botId: "bot-1", ctx: ctxA, token: "not-a-token", summary: issued.summary }).code, "bad_token");
    assert.equal(gates.confirm({ botId: "bot-1", ctx: ctxA, token: issued.token, summary: issued.summary }).ok, true, "control: its own session");
  });

  it("key a session nothing names on its MCP connection, which ends its grants", () => {
    const { gates } = clockGates();
    const anon = { threadId: null, sessionId: null, callId: null, connId: 7 };
    const issued = issue(gates, anon);
    assert.equal(gates.confirm({ botId: "bot-1", ctx: { ...anon, connId: 8 }, token: issued.token, summary: issued.summary }).code, "bad_token");
    assert.equal(gates.confirm({ botId: "bot-1", ctx: anon, token: issued.token, summary: issued.summary }).ok, true);
    assert.equal(gates.granted("bot-1", anon, "shop.example"), true);
    gates.endConnection("bot-1", 7);
    assert.equal(gates.granted("bot-1", anon, "shop.example"), false);
  });

  it("list pending approvals without their token values", () => {
    const { gates } = clockGates();
    const issued = issue(gates);
    const pending = gates.pending("bot-1");
    assert.equal(pending.length, 1);
    assert.deepEqual(Object.keys(pending[0]).sort(), ["issuedAt", "method", "site", "summary", "url"]);
    assert.equal(JSON.stringify(pending).includes(issued.token), false);
  });

  it("once grants last until spent; dropBot ends everything", () => {
    const { gates } = clockGates();
    const issued = gates.issue({ botId: "bot-1", ctx: ctxA, summary: "x", site: "pay.example", scope: "once", act: {} });
    gates.confirm({ botId: "bot-1", ctx: ctxA, token: issued.token, summary: "x" });
    assert.equal(gates.granted("bot-1", ctxA, "pay.example"), false, "a once grant is not a session grant");
    assert.equal(gates.grantedOnce("bot-1", ctxA, "pay.example"), true);
    gates.spendOnce("bot-1", ctxA);
    assert.equal(gates.grantedOnce("bot-1", ctxA, "pay.example"), false);
    const again = issue(gates);
    gates.confirm({ botId: "bot-1", ctx: ctxA, token: again.token, summary: again.summary });
    issue(gates);
    gates.dropBot("bot-1");
    assert.deepEqual(gates.grantsOf("bot-1"), []);
    assert.deepEqual(gates.pending("bot-1"), []);
  });
});

describe("the registrable domain", () => {
  const cases = {
    "example.com": "example.com",
    "www.example.com": "example.com",
    "a.b.c.example.com": "example.com",
    "WWW.Example.COM.": "example.com",
    "shop.example.co.uk": "example.co.uk",
    "example.co.uk": "example.co.uk",
    "news.bbc.co.uk": "bbc.co.uk",
    "foo.github.io": "foo.github.io",
    "bar.foo.github.io": "foo.github.io",
    "a.b.com.au": "b.com.au",
    "x.y.co.jp": "y.co.jp",
    "app.vercel.app": "app.vercel.app",
    "93.184.216.34": "93.184.216.34",
    "[2606:4700::1111]": "2606:4700::1111",
    localhost: "localhost",
    "": "",
  };
  for (const [host, site] of Object.entries(cases)) it(`${host || "(empty)"} -> ${site || "(empty)"}`, () => assert.equal(registrableDomain(host), site));
});

describe("urls", () => {
  it("open only http, https and about:blank on public hosts", () => {
    assert.deepEqual(classifyUrl("https://shop.example/cart"), { ok: true, site: "shop.example", url: "https://shop.example/cart" });
    assert.equal(classifyUrl("about:blank").ok, true);
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi", "chrome://settings", "ftp://example.com/", "view-source:https://example.com/", "blob:https://example.com/x", "about:config"]) assert.equal(classifyUrl(url).ok, false, url);
    for (const url of ["http://localhost:3773/", "http://127.0.0.1/", "http://[::1]/", "http://169.254.169.254/", "http://10.1.2.3/", "http://printer.local/", "http://intranet/", "http://0.0.0.0/", "http://[::ffff:127.0.0.1]/", "http://2130706433/"]) assert.equal(classifyUrl(url).ok, false, url);
    assert.equal(classifyUrl("https://user:pw@example.com/").ok, false);
    // A fully qualified spelling is the same host (verify:computer-offline found `localhost.` got past).
    for (const url of ["http://localhost.:4543/", "http://LOCALHOST./", "http://printer.local./", "http://foo.localhost../", "http://intranet./"]) assert.equal(classifyUrl(url).ok, false, url);
    assert.equal(classifyUrl("https://example.com./").site, "example.com");
  });
  it("take a schemeless host as https, like T3", () => {
    assert.equal(normalizeUrl("example.com/x"), "https://example.com/x");
    assert.equal(normalizeUrl("http://example.com/"), "http://example.com/");
    assert.equal(normalizeUrl("about:blank"), "about:blank");
  });
});

describe("secret fields", () => {
  it("refuse passwords, one-time codes, cards and look-alikes", () => {
    for (const facts of [{ type: "password" }, { autocomplete: "current-password" }, { autocomplete: "section-x new-password" }, { autocomplete: "one-time-code" }, { autocomplete: "cc-number" }, { autocomplete: "cc-csc" }, { name: "otp" }, { label: "Card number" }, { placeholder: "CVV" }, { id: "passcode" }]) {
      assert.ok(secretField(facts), JSON.stringify(facts));
    }
  });
  it("let ordinary fields be (controls)", () => {
    for (const facts of [{ type: "text", name: "q" }, { type: "email", autocomplete: "email" }, { type: "search", label: "Search" }, null]) assert.equal(secretField(facts), null, JSON.stringify(facts));
  });
});

describe("paused requests", () => {
  const none = () => false;
  const decide = (request, extra = {}) => decideRequest({ resourceType: "Document", isMainFrame: true, pageUrl: "https://one.example/", granted: none, ...extra, request: { method: "GET", headers: {}, ...request } });

  it("gate a page of a site not granted, with its full URL", () => {
    assert.deepEqual(decide({ url: "https://two.example/a?b=1" }), { action: "gate", kind: "navigate", site: "two.example", method: "GET", url: "https://two.example/a?b=1", fields: [], scope: "session", pageSite: "one.example" });
    assert.equal(decide({ url: "https://www.two.example/" }, { granted: (site) => site === "two.example" }).action, "continue", "a granted site's subdomain");
  });
  it("gate a form sent to another site even when it is granted, once", () => {
    const decision = decide({ url: "https://two.example/pay", method: "POST", postData: "card=4111&name=x", headers: { "Content-Type": "application/x-www-form-urlencoded" } }, { granted: () => true });
    assert.equal(decision.action, "gate");
    assert.equal(decision.scope, "once");
    assert.deepEqual(decision.fields, ["card", "name"]);
    assert.equal(sendSummary(decision), "Send a form (POST) from one.example to two.example? https://two.example/pay (fields: card, name)");
    assert.equal(decide({ url: "https://two.example/pay", method: "POST" }, { granted: () => true, grantedOnce: () => true }).action, "continue", "its replay");
    assert.equal(decide({ url: "https://www.one.example/pay", method: "POST" }, { granted: () => true }).action, "continue", "control: to the page's own site");
  });
  it("gate a script's POST to a site not granted, and let it through once granted", () => {
    assert.equal(decide({ url: "https://api.three.example/x", method: "POST" }, { resourceType: "XHR", isMainFrame: false }).action, "gate");
    assert.equal(decide({ url: "https://api.three.example/x", method: "POST" }, { resourceType: "Fetch", granted: (site) => site === "three.example" }).action, "continue");
    assert.equal(decide({ url: "https://cdn.three.example/x.js" }, { resourceType: "Script" }).action, "continue", "a GET subresource goes (the proxy still filters it)");
  });
  it("refuse local and other-scheme requests outright", () => {
    assert.equal(decide({ url: "http://127.0.0.1:4779/v1/" }, { resourceType: "XHR" }).action, "fail");
    assert.equal(decide({ url: "http://169.254.169.254/" }).action, "fail");
    assert.equal(decide({ url: "file:///etc/passwd" }).action, "fail");
    assert.equal(decide({ url: "data:text/plain,x" }, { resourceType: "Image" }).action, "continue");
  });
  it("let the owner's own browsing go while they hold the browser", () => {
    assert.equal(decide({ url: "https://bank.example/login", method: "POST" }, { owner: true }).action, "continue");
    assert.equal(decide({ url: "http://127.0.0.1/" }, { owner: true }).action, "fail", "the proxy's table still holds for the owner");
  });
  it("name form fields, never values", () => {
    assert.deepEqual(fieldNames("a=1&b=2&a=3", "application/x-www-form-urlencoded"), ["a", "b"]);
    assert.deepEqual(fieldNames('{"user":"x","pass":"y"}', "application/json"), ["user", "pass"]);
    assert.deepEqual(fieldNames('--X\r\nContent-Disposition: form-data; name="file"\r\n\r\nzzz', "multipart/form-data; boundary=X"), ["file"]);
    assert.deepEqual(fieldNames(undefined), []);
  });
});

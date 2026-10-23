// The channels transport (docs/hld/channels.md §3.1): the gateway's own WebSocket codec and the
// Slack egress allowlist. Offline: loopback servers only.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as http from "node:http";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as net from "node:net";
import * as path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { checkSlackUrl, isSlackHost, parseTestOrigin, resolveSlackTarget, retryAfterMs, slackRequest } from "../src/channels/egress.mjs";
import { APP_TOKEN, BOT_TOKEN, createSlackWeb, MAX_RECONNECT_RATE_LIMIT_MS, redactTokens, SlackError, SocketModeClient, validateSlackTokens } from "../src/channels/slack.mjs";
import { acceptKey, acceptWebSocket, CLOSE_CODES, connectWebSocket, decodeFrame, encodeFrame, OPCODES, WsProtocolError } from "../src/channels/wsClient.mjs";

/** A loopback WebSocket server; `onConnection(ws, rawSocket)` for each link. */
async function wsServer(onConnection, { maxMessageBytes } = {}) {
  const server = http.createServer((_request, response) => response.writeHead(404).end());
  const sockets = new Set();
  server.on("upgrade", (request, socket, head) => {
    sockets.add(socket);
    const ws = acceptWebSocket(request, socket, head, maxMessageBytes ? { maxMessageBytes } : {});
    if (ws) onConnection(ws, socket);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const target = { url: new URL(`http://127.0.0.1:${port}`), host: "127.0.0.1", port, address: "127.0.0.1", family: 4 };
  return {
    target,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const once = (emitter, event) => new Promise((resolve) => emitter.once(event, (...args) => resolve(args)));

describe("the WebSocket frame codec", () => {
  it("masks client frames with the key, and decodes them back", () => {
    const key = Buffer.from([1, 2, 3, 4]);
    const frame = encodeFrame(OPCODES.text, Buffer.from("hello"), { mask: key });
    assert.equal(frame[0], 0x81);
    assert.equal(frame[1], 0x80 | 5);
    assert.deepEqual(frame.subarray(2, 6), key);
    assert.notDeepEqual(frame.subarray(6), Buffer.from("hello"));
    const decoded = decodeFrame(frame);
    assert.equal(decoded.masked, true);
    assert.equal(decoded.payload.toString(), "hello");
    assert.equal(decoded.bytes, frame.length);
    // A random key each time.
    assert.notDeepEqual(encodeFrame(OPCODES.text, "x", { mask: true }).subarray(2, 6), encodeFrame(OPCODES.text, "x", { mask: true }).subarray(2, 6));
  });

  it("spells 16- and 64-bit lengths and waits for a whole frame", () => {
    for (const size of [125, 126, 65535, 65536, 200_000]) {
      const frame = encodeFrame(OPCODES.binary, Buffer.alloc(size, 7));
      assert.equal(decodeFrame(frame).payload.length, size);
      assert.equal(decodeFrame(frame.subarray(0, frame.length - 1)), null);
    }
    assert.equal(decodeFrame(Buffer.from([0x81])), null);
  });

  it("refuses reserved bits, unknown opcodes, big or fragmented control frames, and a frame over the cap", () => {
    assert.throws(() => decodeFrame(Buffer.from([0xc1, 0x00])), WsProtocolError);
    assert.throws(() => decodeFrame(Buffer.from([0x83, 0x00])), /opcode/);
    assert.throws(() => decodeFrame(encodeFrame(OPCODES.ping, Buffer.alloc(126))), /control frame/);
    assert.throws(() => decodeFrame(encodeFrame(OPCODES.ping, Buffer.alloc(1), { fin: false })), /control frame/);
    // The cap is checked from the header alone, before the payload arrives.
    const header = encodeFrame(OPCODES.text, Buffer.alloc(2 * 1024 * 1024)).subarray(0, 10);
    assert.throws(() => decodeFrame(header), (error) => error instanceof WsProtocolError && error.code === CLOSE_CODES.tooBig);
  });

  it("computes RFC 6455's accept value", () => {
    assert.equal(acceptKey("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
  });
});

describe("the WebSocket client", () => {
  it("connects, sends masked text, gets text, answers pings and closes cleanly", async () => {
    const seen = [];
    const server = await wsServer((ws) => {
      ws.on("message", (text) => {
        seen.push(text);
        ws.send(`echo:${text}`);
      });
      ws.on("pong", (data) => seen.push(`pong:${data}`));
      ws.ping(Buffer.from("p1"));
    });
    const ws = connectWebSocket(server.target, { path: "/link/?ticket=1" });
    await once(ws, "open");
    ws.send("hi");
    const [reply] = await once(ws, "message");
    assert.equal(reply, "echo:hi");
    assert.ok(seen.includes("hi"));
    assert.ok(seen.includes("pong:p1"));
    ws.close(1000, "bye");
    const [code] = await once(ws, "close");
    assert.equal(code, 1000);
    await server.close();
  });

  it("joins fragments, with a ping between them", async () => {
    const server = await wsServer((_ws, socket) => {
      socket.write(encodeFrame(OPCODES.text, Buffer.from("frag"), { fin: false }));
      socket.write(encodeFrame(OPCODES.ping, Buffer.from("between")));
      socket.write(encodeFrame(OPCODES.continuation, Buffer.from("men"), { fin: false }));
      socket.write(encodeFrame(OPCODES.continuation, Buffer.from("ted ✓"), { fin: true }));
    });
    const ws = connectWebSocket(server.target);
    const pinged = once(ws, "ping");
    const [text] = await once(ws, "message");
    assert.equal(text, "fragmented ✓");
    assert.equal((await pinged)[0].toString(), "between");
    ws.terminate();
    await server.close();
  });

  it("closes with 1009 on a message over the cap (fragments counted together) and 1002 on a masked server frame", async () => {
    const server = await wsServer((_ws, socket) => {
      socket.write(encodeFrame(OPCODES.text, Buffer.alloc(600, 97), { fin: false }));
      socket.write(encodeFrame(OPCODES.continuation, Buffer.alloc(600, 97), { fin: true }));
    });
    const ws = connectWebSocket(server.target, { maxMessageBytes: 1000 });
    ws.on("error", () => {});
    let got = false;
    ws.on("message", () => {
      got = true;
    });
    const [code] = await once(ws, "close");
    assert.equal(code, CLOSE_CODES.tooBig);
    assert.equal(got, false);
    await server.close();

    const masked = await wsServer((_ws, socket) => socket.write(encodeFrame(OPCODES.text, Buffer.from("x"), { mask: true })));
    const second = connectWebSocket(masked.target);
    second.on("error", () => {});
    assert.equal((await once(second, "close"))[0], CLOSE_CODES.protocolError);
    await masked.close();
  });

  it("refuses unmasked client frames on the server side", async () => {
    let closed;
    const server = await wsServer((ws) => {
      ws.on("error", () => {});
      closed = once(ws, "close");
    });
    // A hand-made client that doesn't mask.
    const socket = net.connect(server.target.port, "127.0.0.1");
    await once(socket, "connect");
    socket.write("GET / HTTP/1.1\r\nhost: x\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-version: 13\r\nsec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n");
    await once(socket, "data");
    socket.write(encodeFrame(OPCODES.text, Buffer.from("plain")));
    assert.equal((await closed)[0], CLOSE_CODES.protocolError);
    socket.destroy();
    await server.close();
  });

  it("fails on a wrong Sec-WebSocket-Accept, and on a plain HTTP answer", async () => {
    const server = net.createServer((socket) => {
      socket.once("data", () => socket.write("HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: bogus\r\n\r\n"));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const ws = connectWebSocket({ url: new URL(`http://127.0.0.1:${port}`), host: "127.0.0.1", port, address: "127.0.0.1", family: 4 });
    const [error] = await once(ws, "error");
    assert.equal(error.code, "bad_handshake");
    await new Promise((resolve) => server.close(resolve));

    const plain = http.createServer((_request, response) => response.writeHead(403).end("no"));
    await new Promise((resolve) => plain.listen(0, "127.0.0.1", resolve));
    const plainPort = plain.address().port;
    const refused = connectWebSocket({ url: new URL(`http://127.0.0.1:${plainPort}`), host: "127.0.0.1", port: plainPort, address: "127.0.0.1", family: 4 });
    const [plainError] = await once(refused, "error");
    assert.equal(plainError.status, 403);
    plain.closeAllConnections();
    await new Promise((resolve) => plain.close(resolve));
  });
});

describe("the Slack egress allowlist", () => {
  it("knows Slack's hosts and nothing else", () => {
    for (const host of ["slack.com", "files.slack.com", "wss-primary.slack.com", "SLACK.COM"]) assert.equal(isSlackHost(host), true, host);
    for (const host of ["evil.com", "slack.com.evil.com", "notslack.com", "slack.co", "evil.com/slack.com", "xslack.com", "-a.slack.com", ""]) assert.equal(isSlackHost(host), false, host);
  });

  it("takes https and wss to Slack on 443, refuses everything else", () => {
    assert.equal(checkSlackUrl("https://slack.com/api/auth.test").kind, "slack");
    assert.equal(checkSlackUrl("wss://wss-primary.slack.com/link/?ticket=1&app_id=A1").path, "/link/?ticket=1&app_id=A1");
    assert.equal(checkSlackUrl("https://files.slack.com:443/files-pri/x").port, 443);
    const refused = (url, code) => assert.throws(() => checkSlackUrl(url), (error) => error.code === code, url);
    refused("https://evil.com/api", "not_slack");
    refused("https://slack.com.evil.com/api", "not_slack");
    refused("http://slack.com/api/auth.test", "https_required");
    refused("ws://wss-primary.slack.com/link", "https_required");
    refused("ftp://slack.com/x", "https_required");
    refused("https://slack.com:8443/api", "not_slack");
    refused("https://user:pw@slack.com/api", "bad_url");
    refused("not a url", "bad_url");
    refused("http://127.0.0.1:4555/api/auth.test", "not_slack");
  });

  it("takes the dev test origin only exactly, and only on a free port", () => {
    const origin = parseTestOrigin("http://127.0.0.1:4555");
    assert.deepEqual({ ...origin }, { origin: "http://127.0.0.1:4555", port: 4555 });
    assert.equal(parseTestOrigin(null), null);
    for (const bad of ["http://127.0.0.1:3773", "http://127.0.0.1:3774", "http://127.0.0.1:4773", "http://127.0.0.1:4779", "http://127.0.0.1:5174", "http://127.0.0.1:5284", "http://localhost:4555", "https://127.0.0.1:4555", "http://127.0.0.1:4555/", "http://127.0.0.2:4555", "http://127.0.0.1", "http://127.0.0.1:80", "", 4555]) {
      assert.throws(() => parseTestOrigin(bad), (error) => error.code === "bad_test_origin", String(bad));
    }
    assert.equal(checkSlackUrl("http://127.0.0.1:4555/api/x", { testOrigin: origin }).kind, "test");
    assert.equal(checkSlackUrl("ws://127.0.0.1:4555/link/?ticket=1", { testOrigin: origin }).kind, "test");
    assert.throws(() => checkSlackUrl("http://127.0.0.1:4556/api/x", { testOrigin: origin }), (error) => error.code === "not_slack");
    assert.throws(() => checkSlackUrl("http://localhost:4555/api/x", { testOrigin: origin }), (error) => error.code === "not_slack");
  });

  it("pins Slack's public address and refuses a private or metadata one", async () => {
    const checked = checkSlackUrl("https://slack.com/api/auth.test");
    const pinned = await resolveSlackTarget(checked, { lookup: async () => [{ address: "52.1.2.3", family: 4 }] });
    assert.equal(pinned.address, "52.1.2.3");
    assert.equal(pinned.host, "slack.com");
    for (const address of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "::1", "fd00:ec2::254"]) {
      await assert.rejects(resolveSlackTarget(checked, { lookup: async () => [{ address, family: address.includes(":") ? 6 : 4 }] }), (error) => ["private_address", "blocked_address"].includes(error.code), address);
    }
    // One bad address in the answer refuses the name.
    await assert.rejects(resolveSlackTarget(checked, { lookup: async () => [{ address: "52.1.2.3", family: 4 }, { address: "10.1.1.1", family: 4 }] }));
  });

  it("refuses a redirect off the allowlist, and caps the body", async () => {
    const server = http.createServer((request, response) => {
      if (request.url === "/api/off-host") response.writeHead(302, { location: "https://evil.com/steal" }).end();
      else if (request.url === "/api/to-loopback") response.writeHead(307, { location: "http://127.0.0.1:1/x" }).end();
      else if (request.url === "/api/to-slack") response.writeHead(302, { location: "https://slack.com/api/x" }).end();
      else if (request.url === "/api/loop") response.writeHead(302, { location: "/api/loop" }).end();
      else if (request.url === "/api/same") response.writeHead(302, { location: "/api/ok" }).end();
      else if (request.url === "/api/big") response.writeHead(200).end(Buffer.alloc(5000));
      else response.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const testOrigin = parseTestOrigin(`http://127.0.0.1:${server.address().port}`);
    const at = (route) => `${testOrigin.origin}${route}`;
    for (const route of ["/api/off-host", "/api/to-loopback", "/api/to-slack"]) {
      await assert.rejects(slackRequest(at(route), { testOrigin }), (error) => error.code === "redirect_refused", route);
    }
    await assert.rejects(slackRequest(at("/api/loop"), { testOrigin }), (error) => error.code === "redirect_refused" && /more than 3/.test(error.message));
    const same = await slackRequest(at("/api/same"), { testOrigin });
    assert.equal(same.status, 200);
    assert.equal(same.url, at("/api/ok"));
    await assert.rejects(slackRequest(at("/api/big"), { testOrigin, maxBytes: 1000 }), (error) => error.code === "too_large");
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
});

describe("TLS to Slack (sec R2)", () => {
  it("asks for certificate verification explicitly on every https request and the wss connect", async () => {
    // Swap node:https's request for a spy (the modules' `import * as https` follows the CJS export).
    const httpsModule = createRequire(import.meta.url)("node:https");
    const original = httpsModule.request;
    const seen = [];
    httpsModule.request = (options) => {
      seen.push(options);
      const request = new EventEmitter();
      request.end = () => setImmediate(() => request.emit("error", Object.assign(new Error("refused by the test"), { code: "ECONNREFUSED" })));
      request.destroy = () => {};
      return request;
    };
    syncBuiltinESMExports();
    const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    try {
      const lookup = async () => [{ address: "52.1.2.3", family: 4 }];
      await assert.rejects(slackRequest("https://slack.com/api/auth.test", { method: "POST", lookup }), (error) => error.code === "network");
      const target = await resolveSlackTarget(checkSlackUrl("wss://wss-primary.slack.com/link/?ticket=x"), { lookup });
      const ws = connectWebSocket(target, { path: "/link/?ticket=x" });
      ws.on("error", () => {});
      await once(ws, "close");
    } finally {
      httpsModule.request = original;
      syncBuiltinESMExports();
      if (previous === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous;
    }
    assert.equal(seen.length, 2);
    for (const options of seen) {
      assert.equal(options.rejectUnauthorized, true);
      assert.equal(options.servername, options.host);
      assert.equal(options.agent, false);
    }
    assert.deepEqual(seen.map((options) => options.host), ["slack.com", "wss-primary.slack.com"]);
  });
});

describe("Slack's Web API client", () => {
  it("reads Retry-After as seconds or a date, with a floor and a ceiling", () => {
    assert.equal(retryAfterMs("3"), 3000);
    assert.equal(retryAfterMs("0"), 1000);
    assert.equal(retryAfterMs("1.5"), 1500);
    assert.equal(retryAfterMs(undefined), 1000);
    assert.equal(retryAfterMs("soon", { fallbackMs: 2500 }), 2500);
    assert.equal(retryAfterMs("999999"), 3_600_000);
    const now = Date.parse("2026-10-22T10:00:00Z");
    assert.equal(retryAfterMs("Thu, 22 Oct 2026 10:00:07 GMT", { now }), 7000);
    assert.equal(retryAfterMs(["4"]), 4000);
  });

  it("turns a 429 into ratelimited with retryAfterMs, and an ok:false into Slack's error", async () => {
    let calls = 0;
    const server = http.createServer((request, response) => {
      calls += 1;
      if (request.url === "/api/chat.postMessage" && calls === 1) return response.writeHead(429, { "retry-after": "2" }).end('{"ok":false,"error":"ratelimited"}');
      if (request.url === "/api/chat.postMessage") return response.writeHead(200, { "content-type": "application/json" }).end('{"ok":false,"error":"channel_not_found"}');
      if (request.url === "/api/conversations.history" && calls < 4) return response.writeHead(429, { "retry-after": "0" }).end();
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, messages: [], auth: request.headers.authorization }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const web = createSlackWeb({ botToken: "xoxb-test-0000-secret", appToken: "xapp-1-test-secret", testOrigin: parseTestOrigin(`http://127.0.0.1:${server.address().port}`) });
    await assert.rejects(web.postMessage({ channel: "D1", text: "x" }), (error) => error instanceof SlackError && error.code === "ratelimited" && error.retryAfterMs === 2000);
    await assert.rejects(web.postMessage({ channel: "D1", text: "x" }), (error) => error.code === "channel_not_found" && error.permanent === true);
    // History waits a Retry-After out (up to its retries).
    const page = await web.history({ channel: "D1", oldest: "1.0" });
    assert.equal(page.auth, "Bearer xoxb-test-0000-secret");
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it("caps a 429's Retry-After on apps.connections.open at 5 min when reconnecting (sec S3)", async () => {
    assert.equal(MAX_RECONNECT_RATE_LIMIT_MS, 300_000);
    const web = { connectionsOpen: async () => Promise.reject(new SlackError("apps.connections.open: rate limited", "ratelimited", { status: 429, retryAfterMs: 3_600_000 })) };
    const socket = new SocketModeClient({ web, onEnvelope: async () => {} });
    const notes = [];
    socket.on("note", (text) => notes.push(text));
    socket.start();
    try {
      for (let i = 0; i < 100 && notes.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    } finally {
      socket.stop();
    }
    assert.match(notes[0], /retrying in 300 s$/);
    // A Retry-After under the cap is kept as is.
    const short = new SocketModeClient({ web: { connectionsOpen: async () => Promise.reject(new SlackError("x", "ratelimited", { retryAfterMs: 7000 })) }, onEnvelope: async () => {} });
    const shortNotes = [];
    short.on("note", (text) => shortNotes.push(text));
    short.start();
    try {
      for (let i = 0; i < 100 && shortNotes.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    } finally {
      short.stop();
    }
    assert.match(shortNotes[0], /retrying in 7 s$/);
  });

  it("checks token shapes and redacts every token", () => {
    assert.ok(APP_TOKEN.test("xapp-1-A0123-4567-abcdef"));
    assert.ok(BOT_TOKEN.test("xoxb-1234-5678-abcdefgh"));
    assert.ok(!BOT_TOKEN.test("xoxp-1234-5678-abcdefgh"));
    assert.ok(!APP_TOKEN.test("xoxb-1234-5678-abcdefgh"));
    const text = redactTokens("auth with xoxb-1234-5678-abcdefgh and xapp-1-A0-secret, user xoxp-9-9-9 ok");
    assert.equal(text, "auth with xoxb-[redacted] and xapp-[redacted], user xoxp-[redacted] ok");
  });

  it("validates a token pair against the Web API without opening a socket", async () => {
    const stubFile = path.resolve(import.meta.dirname, "..", "..", "..", "scripts", "qa", "stubs", "slack.mjs");
    const { startSlackStub } = await import(pathToFileURL(stubFile).href);
    const appToken = "xapp-1-A0STUB-1-validappsecret";
    const botToken = "xoxb-1-2-validbotsecret";
    const slack = await startSlackStub({ teamId: "T0ACME", teamName: "Acme", botUserId: "U0BOT", botId: "B0BOT", appId: "A0STUB", appToken, botToken });
    try {
      assert.deepEqual(await validateSlackTokens({ appToken, botToken }, { slackApi: slack.url }), { ok: true, teamId: "T0ACME", teamName: "Acme", enterpriseId: null, enterpriseInstall: false, botUserId: "U0BOT", botId: "B0BOT", appId: "A0STUB" });
      assert.equal(slack.connections, 0);
      const code = async (tokens) => {
        try {
          await validateSlackTokens(tokens, { slackApi: slack.url });
          return "ok";
        } catch (error) {
          assert.ok(!/validappsecret|validbotsecret/.test(error.message));
          return error.code;
        }
      };
      assert.equal(await code({ appToken: "nope", botToken }), "bad_app_token");
      assert.equal(await code({ appToken, botToken: "xoxp-1-2-userTokenHere" }), "bad_bot_token");
      assert.equal(await code({ appToken, botToken: "xoxb-1-2-wrongbotsecret" }), "bad_bot_token");
      assert.equal(await code({ appToken: "xapp-1-A0STUB-1-wrongappsecret", botToken }), "bad_app_token");
    } finally {
      await slack.close();
    }
    // Nothing listening: a network error, not a bad token.
    const closed = net.createServer();
    await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = closed.address().port;
    await new Promise((resolve) => closed.close(resolve));
    await assert.rejects(validateSlackTokens({ appToken, botToken }, { slackApi: `http://127.0.0.1:${port}` }), (error) => error.code === "network");
  });
});

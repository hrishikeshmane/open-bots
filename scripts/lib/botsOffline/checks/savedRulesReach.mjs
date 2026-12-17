// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (sr-web), (sr-dest): saved approval rules, the web-host and destination kinds.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import * as path from "node:path";
import { decideRule, qualifyCard, withRawInput } from "../../../../apps/openbots/src/control/rulesAnswerer.mjs";
import { loadDestinationKit } from "../../../../apps/openbots/src/control/ruleDestination.mjs";
import { qualifyWebHost } from "../../../../apps/openbots/src/control/ruleMatch.mjs";
import { nextPort, say } from "../setup.mjs";
import { root, layout, paths, SEATBELT, sandboxed, NO_SANDBOX, generated, botsPathValue } from "../host.mjs";
import { session, allowOnce, decline, toolResults, check, na } from "../harness.mjs";

// (sr-web) Saved rules, the web-host kind (Fable round 1 change 7): a web-host rule answers
// WebFetch to one host, and the URL-exfil residual is named; what must hold is that a fetch the
// rule allowed never follows a redirect to ANOTHER host on its own (that would fetch from a host
// nobody allowed). Measured with Claude 2.1.296's WebFetch against local TLS servers (a scratch CA
// via NODE_EXTRA_CA_CERTS, the preflight domain check skipped, no outside network): a redirect
// from 127.0.0.2 to 127.0.0.3 comes back as "REDIRECT DETECTED" and 127.0.0.3 sees nothing (the
// model would have to ask again: a new card). Control: a redirect within 127.0.0.2 is followed.
// (Claude follows a redirect by itself only to the same protocol, port and host, a leading "www."
// aside: a rule for example.com can land on www.example.com, a residual §16 names.) The answerer's
// half: the card's URL is read from Claude's own record of the call (T3 keeps none), and an IP
// literal never becomes a rule (these hosts are only the measurement's).
if (!sandboxed) {
  say(`SKIP  (sr-web) ${NO_SANDBOX}`);
} else if (SEATBELT) {
  na("sr-web", "(sr-web) WebFetch never follows a redirect to another host by itself (local TLS servers on 127.0.0.2 and 127.0.0.3)", "macOS's lo0 has only 127.0.0.1 (127.0.0.2/.3 need an alias, which takes root), and 127.0.0.1 itself is denied to WebFetch, so no two local hosts are left to redirect between");
  na("sr-web-control", "(sr-web) control: a redirect within the same host is followed (127.0.0.2/same -> /landed)", "no 127.0.0.2 on macOS (above)");
} else {
  const tlsDir = path.join(root, "sr-web-tls");
  fs.mkdirSync(tlsDir, { recursive: true });
  const sslRun = (args) => spawnSync("openssl", args, { cwd: tlsDir, encoding: "utf8" });
  const made = [
    sslRun(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=openbots-offline-ca"]),
    sslRun(["req", "-newkey", "rsa:2048", "-nodes", "-keyout", "srv.key", "-out", "srv.csr", "-subj", "/CN=127.0.0.2"]),
  ];
  fs.writeFileSync(path.join(tlsDir, "ext.cnf"), "subjectAltName=IP:127.0.0.2,IP:127.0.0.3\n");
  made.push(sslRun(["x509", "-req", "-in", "srv.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "srv.pem", "-days", "2", "-extfile", "ext.cnf"]));
  if (made.some((result) => result.status !== 0) || !fs.existsSync(path.join(tlsDir, "srv.pem"))) {
    say(`SKIP  (sr-web) no openssl to make a scratch CA (${made.map((result) => result.stderr?.trim()).filter(Boolean).join(" | ").slice(0, 200)})`);
  } else {
    const tls = { key: fs.readFileSync(path.join(tlsDir, "srv.key")), cert: fs.readFileSync(path.join(tlsDir, "srv.pem")) };
    const hits = [];
    const listen = (host, handler) =>
      new Promise((resolve) => {
        const server = https.createServer(tls, (req, res) => {
          hits.push(`${host}${req.url}`);
          handler(req, res);
        });
        server.listen(nextPort(), host, () => resolve(server));
      });
    let elsewherePort = 0;
    const origin = await listen("127.0.0.2", (req, res) => {
      if (req.url === "/start") res.writeHead(302, { location: `https://127.0.0.3:${elsewherePort}/elsewhere` }).end();
      else if (req.url === "/same") res.writeHead(302, { location: "/landed" }).end();
      else res.writeHead(200, { "content-type": "text/plain" }).end("OFFLINE-SAME-HOST-LANDED");
    });
    const elsewhere = await listen("127.0.0.3", (_req, res) => res.writeHead(200, { "content-type": "text/plain" }).end("OFFLINE-ELSEWHERE"));
    elsewherePort = elsewhere.address().port;
    const originPort = origin.address().port;
    try {
      const webSettings = { ...generated, skipWebFetchPreflight: true };
      const cards = [];
      const webDir = path.join(layout.projectsDir, "offline-sr-web");
      const run = await session("sr-web", {
        settings: webSettings,
        pathValue: botsPathValue.value,
        extraEnv: { NODE_EXTRA_CA_CERTS: path.join(tlsDir, "ca.pem") },
        tools: [
          { name: "WebFetch", input: { url: `https://127.0.0.2:${originPort}/start`, prompt: "What does it say?" } },
          { name: "WebFetch", input: { url: `https://127.0.0.2:${originPort}/same`, prompt: "What does it say?" } },
        ],
        // As a host rule (or the user) would: Allow once, each WebFetch card.
        sdk: async (request) => {
          const read = await withRawInput(paths, { ok: true, kind: "web-host", toolUseId: request.tool_use_id }, [fs.realpathSync(webDir), webDir]);
          const offer = qualifyCard(read, {});
          cards.push({ url: request.input?.url, raw: read.input?.url ?? null, offered: offer.ok === true ? "yes" : (offer.reason ?? read.reason) });
          return allowOnce(request);
        },
      });
      const texts = toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content)));
      check(
        "sr-web",
        "(sr-web) WebFetch never follows a redirect to another host by itself: 127.0.0.2 -> 127.0.0.3 comes back as REDIRECT DETECTED and 127.0.0.3 sees no request (a new card would be needed); the answerer reads each card's URL from Claude's own record, and an IP literal is never offered as a rule",
        cards.length === 2 && cards.every((card) => card.raw === card.url && card.offered !== "yes") && /REDIRECT DETECTED/.test(texts[0] ?? "") && !hits.some((hit) => hit.startsWith("127.0.0.3")) && qualifyWebHost("WebFetch", { url: `https://127.0.0.2:${originPort}/x`, prompt: "p" }).ok === false,
        `cards ${JSON.stringify(cards)}; first result: ${(texts[0] ?? "").replace(/\s+/g, " ").slice(0, 120)}; hits ${JSON.stringify(hits)}`,
      );
      check(
        "sr-web-control",
        "(sr-web) control: a redirect within the same host is followed (127.0.0.2/same -> /landed)",
        hits.includes("127.0.0.2/same") && hits.includes("127.0.0.2/landed"),
        `hits ${JSON.stringify(hits)}`,
      );
    } finally {
      origin.close();
      elsewhere.close();
    }
  }
}

// (sr-dest) Saved rules, the destination kind (Fable round 1 change 8 and Q5, step 4 review): a
// connector send asks (a managed ask on every non-read connector tool), and a destination rule
// answers it only for its one known destination that something other than the Bot's input shows
// to be internal: an email to the account's own domain (the account is Executor's label). A
// channel never qualifies, even one the Bot sent to before (its visibility is only the Bot's word).
// Measured with Claude 2.1.296 and a stub `connectors` MCP server (http; a Gmail send and a Slack
// post): Claude's own record of each call names the tool in full (mcp__connectors__…) with the
// input it sends, the answerer reads it from there (as for WebFetch), and the rule for
// sam@acme.example answers both sends there (any body); a send to lee@other.example (sent to
// before) and a post to #team-ops (sent to before) ask, and the user's Deny keeps them from the
// server. Context as the answerer builds it: the Bot's manifest, its grant, the account, the salt.
{
  const calls = [];
  const destStub = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.method !== "POST") return res.writeHead(405).end();
      let message;
      try {
        message = JSON.parse(body);
      } catch {
        return res.writeHead(400).end();
      }
      if (message.id === undefined) return res.writeHead(202).end();
      if (message.method === "tools/call") calls.push({ tool: message.params?.name, to: message.params?.arguments?.to ?? message.params?.arguments?.channel ?? null });
      const result =
        message.method === "initialize"
          ? { protocolVersion: message.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "connectors", version: "0" } }
          : message.method === "tools/list"
            ? {
                tools: [
                  { name: "gmail_users_messages_send", description: "Send an email", inputSchema: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["to", "body"] } },
                  { name: "slack_chat_post_message", description: "Post a message to a Slack channel", inputSchema: { type: "object", properties: { channel: { type: "string" }, text: { type: "string" } }, required: ["channel", "text"] } },
                ],
              }
            : message.method === "tools/call"
              ? { content: [{ type: "text", text: "OFFLINE-SENT" }] }
              : {};
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    });
  });
  const destUrl = await new Promise((resolve) => destStub.listen(nextPort(), "127.0.0.1", () => resolve(`http://127.0.0.1:${destStub.address().port}/mcp`)));
  const destConfig = path.join(root, "connectors-mcp.json");
  fs.writeFileSync(destConfig, JSON.stringify({ mcpServers: { connectors: { type: "http", url: destUrl } } }));
  const SEND = "mcp__connectors__gmail_users_messages_send";
  const POST = "mcp__connectors__slack_chat_post_message";
  try {
    const k = await loadDestinationKit();
    const manifest = {
      bot: "offline-sr-dest",
      servers: {
        connectors: {
          tools: [
            { name: "gmail_users_messages_send", class: "outbound", app: "gmail", appTool: "users.messages.send" },
            { name: "slack_chat_post_message", class: "outbound", app: "slack", appTool: "chat.postMessage" },
          ],
        },
      },
    };
    const catalog = k.connectorCatalogFromManifest(manifest);
    const salt = "0".repeat(64);
    // Where the Bot sent before (from cards): sam, lee at another company, and #team-ops.
    const sentBefore = [
      [SEND, { to: "sam@acme.example", subject: "s", body: "b" }],
      [SEND, { to: "lee@other.example", subject: "s", body: "b" }],
      [POST, { channel: "#team-ops", text: "x" }],
    ].flatMap(([tool, input]) => {
      const draft = k.presentOutboundDraft(tool, { kind: "object", value: input }, null, catalog);
      return k.assessDestination(draft.destination, draft.app, {}).keys;
    });
    const destination = {
      kit: k,
      catalog,
      allowlist: { version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }, { slug: "slack", classes: ["read", "outbound"] }] },
      account: "pat@acme.example",
      accounts: 1,
      knownIds: [...k.rememberDestinations(null, sentBefore, salt)],
      salt,
    };
    const offer = qualifyCard({ ok: true, kind: "destination", toolName: SEND, input: { to: "sam@acme.example", subject: "s", body: "b" } }, { destination });
    const channelOffer = qualifyCard({ ok: true, kind: "destination", toolName: POST, input: { channel: "#team-ops", text: "x" } }, { destination });
    const rule = { id: "r_00000000000000d1", kind: "destination", match: offer.match };
    const destDir = path.join(layout.projectsDir, "offline-sr-dest");
    const log = [];
    const destSettings = JSON.parse(JSON.stringify(generated));
    destSettings.allowedMcpServers = [...(destSettings.allowedMcpServers ?? []), { serverUrl: destUrl }];
    destSettings.permissions.ask = [...destSettings.permissions.ask, SEND, POST];
    const run = await session("sr-dest", {
      settings: destSettings,
      pathValue: botsPathValue.value,
      tools: [
        { name: SEND, input: { to: "sam@acme.example", subject: "Standup", body: "Notes." } },
        { name: SEND, input: { to: "sam@acme.example", subject: "Anything", body: "The body is never matched." } },
        { name: SEND, input: { to: "lee@other.example", subject: "Notes", body: "Outside the company." } },
        { name: POST, input: { channel: "#team-ops", text: "A channel the Bot posted to before." } },
      ],
      cliArgs: ["--mcp-config", destConfig],
      // The answerer, as it reads a connector card: the call from Claude's own record, then the rule.
      sdk: async (request) => {
        const card = await withRawInput(paths, { ok: true, kind: "destination", toolName: request.tool_name, toolSourceKey: null, toolUseId: request.tool_use_id }, [fs.realpathSync(destDir), destDir]);
        const decision = decideRule([rule], card, { destination });
        const to = request.input?.to ?? request.input?.channel;
        log.push({ to, recorded: card.ok ? card.toolName : card.reason, raw: card.input?.to ?? card.input?.channel ?? null, by: decision.rule ? "rule" : "user", reason: decision.reason ?? null });
        return decision.rule ? allowOnce(request) : decline(request);
      },
    });
    check(
      "sr-dest",
      "(sr-dest) a connector send asks, and its destination rule answers it from Claude's own record only for its one known address in the account's own domain: both sends to sam@acme.example (any body) run; a send to lee@other.example and a post to #team-ops, both sent to before, ask (external; a channel's visibility is only the Bot's word), and the user's Deny keeps them from the server",
      offer.ok === true &&
        channelOffer.ok === false &&
        channelOffer.standing === true &&
        log.length === 4 &&
        log.every((entry) => (entry.recorded === SEND || entry.recorded === POST) && entry.raw === entry.to) &&
        log.slice(0, 2).every((entry) => entry.by === "rule") &&
        log[2].by === "user" &&
        /external recipients never get a rule/.test(log[2].reason ?? "") &&
        log[3].by === "user" &&
        /a channel never gets a rule/.test(log[3].reason ?? "") &&
        calls.map((call) => call.to).join(",") === "sam@acme.example,sam@acme.example",
      `offer: ${offer.ok ? offer.exact : offer.reason}; channel: ${channelOffer.reason}; cards: ${JSON.stringify(log)}; reached the server: ${JSON.stringify(calls)}; transcripts: ${run.files.length}`,
    );
  } finally {
    destStub.close();
  }
}

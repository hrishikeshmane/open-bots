// A stand-in for Tailscale Serve, offline (remote-e2e.ts): HTTPS on 127.0.0.1 for each mapping in
// fake-tailscale.mjs's state file, terminated with a throwaway CA's certificate for the tailnet
// name, proxied to the mapping's loopback target as Serve does it:
//   - the Host passes through (or, with `state.rewriteHost`, becomes the target's 127.0.0.1:port);
//   - client-sent Tailscale-User-* headers are dropped, and Tailscale-User-Login is set to the
//     tailnet owner (the self node's user), as for a request from one of the owner's devices;
//   - X-Forwarded-For, X-Forwarded-Proto: https and X-Forwarded-Host are added;
//   - WebSocket upgrades are relayed.
// Test-only request headers stand in for other senders, and are removed before forwarding:
//   x-e2e-as: <login>   another person's device on the tailnet (their login);
//   x-e2e-funnel: 1     a Funnel request from the internet (no tailnet identity at all).
// The mappings are re-read every 300 ms; a mapping removed closes its listener.
import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import * as path from "node:path";

const HOP = new Set(["connection", "keep-alive", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);
/** The user's own T3 servers: a fake mapping may name them, and nothing is ever sent there. */
const USER_SERVER_PORTS = new Set([3773, 3774]);

/** A throwaway CA and a certificate for `host` signed by it (openssl), in `dir`: { ca, cert, key, spki }. */
export function makeCertificates(dir, host) {
  fs.mkdirSync(dir, { recursive: true });
  const at = (name) => path.join(dir, name);
  const run = (...args) => execFileSync("openssl", args, { stdio: ["ignore", "pipe", "pipe"] });
  run("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", at("ca.key"));
  run("req", "-x509", "-new", "-key", at("ca.key"), "-sha256", "-days", "2", "-subj", "/CN=OpenBots e2e throwaway CA", "-out", at("ca.pem"));
  run("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", at("leaf.key"));
  run("req", "-new", "-key", at("leaf.key"), "-subj", `/CN=${host}`, "-out", at("leaf.csr"));
  fs.writeFileSync(at("leaf.ext"), `subjectAltName=DNS:${host}\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n`);
  run("x509", "-req", "-in", at("leaf.csr"), "-CA", at("ca.pem"), "-CAkey", at("ca.key"), "-CAcreateserial", "-days", "2", "-sha256", "-extfile", at("leaf.ext"), "-out", at("leaf.pem"));
  const cert = fs.readFileSync(at("leaf.pem"), "utf8");
  const spki = crypto.createHash("sha256").update(new crypto.X509Certificate(cert).publicKey.export({ type: "spki", format: "der" })).digest("base64");
  return { caFile: at("ca.pem"), ca: fs.readFileSync(at("ca.pem"), "utf8"), cert, key: fs.readFileSync(at("leaf.key"), "utf8"), spki };
}

/** Starts the fake Serve on the state file; `{ stop, requests }` (`requests`: what reached each target, for checks). */
export function startFakeServe({ statePath, cert, key, log = () => {} }) {
  const listeners = new Map();
  const requests = [];
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(statePath, "utf8"));
    } catch {
      return null;
    }
  };
  const ownerOf = (state) => state?.status?.User?.[String(state?.status?.Self?.UserID)]?.LoginName ?? null;
  const headersFor = (request, state, target) => {
    const headers = {};
    for (const [name, value] of Object.entries(request.headers)) {
      const lower = name.toLowerCase();
      if (HOP.has(lower) || lower.startsWith("tailscale-") || lower.startsWith("x-e2e-") || lower.startsWith("x-forwarded-")) continue;
      headers[lower] = value;
    }
    const as = request.headers["x-e2e-as"];
    const funnel = request.headers["x-e2e-funnel"] === "1";
    if (!funnel) headers["tailscale-user-login"] = typeof as === "string" ? as : ownerOf(state);
    headers["x-forwarded-for"] = funnel ? "203.0.113.9" : "100.64.0.2";
    headers["x-forwarded-proto"] = "https";
    headers["x-forwarded-host"] = request.headers.host ?? "";
    if (state?.rewriteHost === true) headers.host = `127.0.0.1:${target}`;
    return headers;
  };
  const serverFor = (port) =>
    https.createServer({ cert, key }, (request, response) => {
      const state = read();
      const target = targetOf(state, port);
      if (target === null) {
        response.writeHead(502);
        response.end();
        return;
      }
      const headers = headersFor(request, state, target);
      requests.push({ port, target, method: request.method, url: request.url, headers });
      const upstream = http.request({ host: "127.0.0.1", port: target, method: request.method, path: request.url, headers }, (answer) => {
        const out = {};
        for (const [name, value] of Object.entries(answer.headers)) if (!HOP.has(name.toLowerCase())) out[name] = value;
        response.writeHead(answer.statusCode ?? 502, out);
        answer.pipe(response);
      });
      upstream.on("error", () => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
      request.pipe(upstream);
    });
  const relayUpgrade = (port) => (request, socket, head) => {
    const state = read();
    const target = targetOf(state, port);
    if (target === null) return socket.destroy();
    const headers = headersFor(request, state, target);
    const lines = [`${request.method} ${request.url} HTTP/1.1`, ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`), "Connection: Upgrade", `Upgrade: ${request.headers.upgrade}`, "", ""];
    const upstream = net.connect(target, "127.0.0.1", () => {
      upstream.write(lines.join("\r\n"));
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    upstream.on("close", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
  };
  const targetOf = (state, port) => {
    const host = String(state?.status?.Self?.DNSName ?? "").replace(/\.$/, "");
    const proxy = state?.serve?.Web?.[`${host}:${port}`]?.Handlers?.["/"]?.Proxy;
    const match = typeof proxy === "string" ? /^http:\/\/127\.0\.0\.1:(\d+)$/.exec(proxy) : null;
    // A mapping to the user's own server (3773/3774) stands for its own Tailscale HTTPS in the e2e's
    // coexistence checks: it is in the state, and never connected to (502).
    return match && !USER_SERVER_PORTS.has(Number(match[1])) ? Number(match[1]) : null;
  };
  const sync = () => {
    const state = read();
    const wanted = new Set(Object.entries(state?.serve?.TCP ?? {}).filter(([, tcp]) => tcp?.HTTPS === true).map(([port]) => Number(port)));
    for (const [port, server] of listeners) {
      if (!wanted.has(port)) {
        server.close();
        server.closeAllConnections?.();
        listeners.delete(port);
        log(`fake Serve: stopped :${port}`);
      }
    }
    for (const port of wanted) {
      if (listeners.has(port)) continue;
      const server = serverFor(port);
      server.on("upgrade", relayUpgrade(port));
      server.on("error", (error) => log(`fake Serve :${port}: ${error.message}`));
      server.listen(port, "127.0.0.1");
      listeners.set(port, server);
      log(`fake Serve: https on :${port}`);
    }
  };
  sync();
  const timer = setInterval(sync, 300);
  return {
    requests,
    stop() {
      clearInterval(timer);
      for (const server of listeners.values()) {
        server.close();
        server.closeAllConnections?.();
      }
      listeners.clear();
    },
  };
}

// As its own process (remote-e2e.ts runs it so: its own synchronous CLI calls would block a fake
// Serve in the same event loop): node fake-serve.mjs <state.json> <cert.pem> <key.pem>
if (import.meta.url === `file://${process.argv[1]}`) {
  const [statePath, certFile, keyFile] = process.argv.slice(2);
  const served = startFakeServe({ statePath, cert: fs.readFileSync(certFile, "utf8"), key: fs.readFileSync(keyFile, "utf8"), log: (line) => process.stdout.write(`${line}\n`) });
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => {
    served.stop();
    process.exit(0);
  });
}

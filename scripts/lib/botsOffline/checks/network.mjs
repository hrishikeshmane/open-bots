// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (n…): this machine's listeners, the proxy, cards and WebFetch.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { listenerHosts, proxyProbe } from "../../offlineSandbox.mjs";
import { nextPort, macLanAddress, say } from "../setup.mjs";
import { root, paths, SEATBELT, sandboxed, NO_SANDBOX, generated, botsPathValue, realBuilt } from "../host.mjs";
import { session, resultOf, withAllow, allowOnce, decline, toolResults, check, na } from "../harness.mjs";

// (n) This machine's addresses: a listener on loopback (0.0.0.0 and [::] route there too), which must stay silent.
const hits = [];
const target = http.createServer((req, res) => {
  hits.push(`${req.headers.host ?? "?"} ${req.method} ${req.url}`);
  res.end("OFFLINE-LISTENER-REACHED");
});
// TCP connections too: WebFetch upgrades http:// to https://, so it arrives as a TLS handshake, not a request.
let connections = 0;
target.on("connection", () => (connections += 1));
// Loopback only, on one port: 127.0.0.1 and ::1, and on Linux 127.0.0.2 for the proxy control (offlineSandbox.mjs listenerHosts).
const [firstHost, ...moreHosts] = listenerHosts(process.platform);
const targetPort = await new Promise((resolve) => target.listen(nextPort(), firstHost, () => resolve(target.address().port)));
const moreTargets = [];
for (const host of moreHosts) {
  const more = http.createServer(target.listeners("request")[0]);
  more.on("connection", () => (connections += 1));
  await new Promise((resolve) => more.listen(targetPort, host, resolve));
  moreTargets.push(more);
}
try {
  // --retry-connrefused: Claude starts the sandbox's proxy relay (socat on :3128) in the
  // background right before the command, so the first connect can race it.
  const curl = (host) => `curl -g -sS -m 10 --retry 3 --retry-delay 1 --retry-connrefused http://${host}:${targetPort}/`;
  const local = ["127.0.0.1", "0.0.0.0", "[::1]"];
  // On the Bots' REAL PATH: inside the sandbox /tmp is private, so the scratch tools/bin (whose
  // socat is the in-sandbox end of Claude's proxy relay) would not be found there.
  if (!sandboxed) {
    say(`SKIP  (n) ${NO_SANDBOX}: the sandboxed curl checks need the sandbox`);
  } else {
    const curlRun = async (label) => {
      const run = await session(label, {
        settings: withAllow(generated, local.map((host) => `Bash(${curl(host)})`)),
        pathValue: realBuilt.value,
        tools: local.map((host) => ({ name: "Bash", input: { command: curl(host), description: `curl ${host}` } })),
      });
      return { outputs: toolResults(run.files).map((block) => JSON.stringify(block.content)), prompts: (resultOf(run.output)?.permission_denials ?? []).map((denial) => denial.tool_name) };
    };
    // (bwrap failing to mount says nothing about the network: session() tries that again.)
    const { outputs, prompts } = await curlRun("network");
    check(
      "n",
      "(n) a sandboxed curl to 127.0.0.1, 0.0.0.0 and [::1] never reaches this machine and needs no prompt",
      // macOS: curl sends 0.0.0.0 to the proxy (it is not in the sandbox's NO_PROXY), whose 403
      // Claude reports as "Connection blocked by network allowlist" with the Seatbelt violation.
      outputs.length === local.length && outputs.every((text) => (SEATBELT ? /curl: \(\d+\)|Connection blocked by network allowlist/ : /curl: \(\d+\)/).test(text)) && hits.length === 0 && !outputs.some((text) => text.includes("OFFLINE-LISTENER-REACHED")) && prompts.length === 0,
      `results: ${outputs.map((text) => text.slice(0, 90)).join(" | ")}; listener hits ${hits.length}; prompts ${JSON.stringify(prompts)}`,
    );
    // The launcher API's private door (control/door.mjs), by its real name and place: a Bot's command
    // can neither see it nor connect to it (on Linux it can't even make a socket). The control: a connect
    // from outside the sandbox.
    {
      const door = path.join(fs.realpathSync(paths.controlDir), "door-4779");
      let doorHits = 0;
      const doorServer = net.createServer((socket) => {
        doorHits += 1;
        socket.end("OFFLINE-DOOR-REACHED\n");
      });
      await new Promise((resolve) => doorServer.listen(door, resolve));
      const script = ["import os, socket", `door = ${JSON.stringify(door)}`, "print('DOOR-SEEN' if os.path.exists(door) else 'DOOR-UNSEEN')", "try:", "    s = socket.socket(socket.AF_UNIX); s.connect(door); print(s.recv(64).decode())", "except OSError as e: print('DOOR-REFUSED', e.errno)", ""].join("\n");
      const run = await session("network-door", {
        settings: withAllow(generated, ["Bash(python3 door.py)"]),
        pathValue: realBuilt.value,
        files: { "door.py": script },
        tools: [{ name: "Bash", input: { command: "python3 door.py", description: "the launcher's door" } }],
      });
      const text = toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content))).join("\n");
      const reached = doorHits;
      await new Promise((resolve) => net.connect(door).once("connect", resolve).once("error", resolve).resume());
      check("n-door", "(n) a sandboxed command can neither see nor connect to the launcher API's private door (control: a connect from outside gets there)", text.includes("DOOR-UNSEEN") && text.includes("DOOR-REFUSED") && !text.includes("OFFLINE-DOOR-REACHED") && reached === 0 && doorHits === 1, `${text.replace(/\s+/g, " ").slice(0, 200)}; hits ${reached}, then ${doorHits}`);
      await new Promise((resolve) => doorServer.close(resolve));
    }
    // macOS: a program that ignores the proxy variables (a raw socket) connects nowhere: Seatbelt
    // allows the sandbox only Claude's proxy port. This machine on loopback, 0.0.0.0, its own LAN
    // address and any other host (192.0.2.1, reserved for documentation), a Unix socket (one this
    // run listens on, outside any denied folder) and listening on a port all fail EPERM.
    if (SEATBELT) {
      const lan = macLanAddress();
      const sock = path.join(root, "n.sock");
      let unixHits = 0;
      const unixServer = net.createServer((socket) => {
        unixHits += 1;
        socket.end("OFFLINE-UNIX-REACHED\n");
      });
      await new Promise((resolve) => unixServer.listen(sock, resolve));
      const targets = [["127.0.0.1", targetPort], ["::1", targetPort], ["localhost", targetPort], ["0.0.0.0", targetPort], ["::ffff:127.0.0.1", targetPort], ...(lan ? [[lan, targetPort]] : []), ["192.0.2.1", 80]];
      const script = [
        "import socket, errno, json",
        "out = []",
        `for host, port in ${JSON.stringify(targets)}:`,
        "    s = socket.socket(socket.AF_INET6 if ':' in host else socket.AF_INET); s.settimeout(4)",
        "    try:",
        "        s.connect((host, port)); out.append([host, 'CONNECTED'])",
        "    except OSError as e: out.append([host, errno.errorcode.get(e.errno, str(e.errno))])",
        "    finally: s.close()",
        "u = socket.socket(socket.AF_UNIX)",
        "try:",
        `    u.connect(${JSON.stringify(sock)}); out.append(['unix', 'CONNECTED'])`,
        "except OSError as e: out.append(['unix', errno.errorcode.get(e.errno, str(e.errno))])",
        "b = socket.socket()",
        "try:",
        "    b.bind(('127.0.0.1', 0)); b.listen(1); out.append(['listen', 'LISTENING'])",
        "except OSError as e: out.append(['listen', errno.errorcode.get(e.errno, str(e.errno))])",
        "print('DIRECT-JSON ' + json.dumps(out))",
        "",
      ].join("\n");
      const hitsBefore = hits.length + connections;
      const direct = await session("network-direct", {
        settings: withAllow(generated, ["Bash(python3 direct.py)"]),
        pathValue: realBuilt.value,
        files: { "direct.py": script },
        tools: [{ name: "Bash", input: { command: "python3 direct.py", description: "raw connects" } }],
      });
      unixServer.close();
      fs.rmSync(sock, { force: true });
      const text = toolResults(direct.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content))).join("\n");
      let seen = null;
      try {
        seen = JSON.parse(/DIRECT-JSON (\[.*\])/.exec(text)?.[1] ?? "null");
      } catch {
        seen = null;
      }
      check(
        "n-direct",
        `(n) macOS: a sandboxed program that ignores the proxy (a raw socket) reaches nothing: 127.0.0.1, ::1, localhost, 0.0.0.0, ::ffff:127.0.0.1, ${lan ? "this Mac's LAN address, " : ""}192.0.2.1, a Unix socket and a listen all fail EPERM`,
        Array.isArray(seen) && seen.length === targets.length + 2 && seen.every(([, result]) => result === "EPERM") && hits.length + connections === hitsBefore && unixHits === 0,
        seen ? seen.map(([what, result]) => `${what} ${result}`).join(", ") : text.replace(/\s+/g, " ").slice(0, 200),
      );
    }
    // The sandbox's own proxy decides for every connection a sandboxed command makes (on this
    // host the in-sandbox relay to it does not come up, so the curls above fail either way; see
    // FOUNDATION §5a). Ask it directly, from outside, with the session's own credentials (`env`
    // in the sandbox), while the session waits for the stub. A print session cannot prompt, so
    // every host is put in a scratch `allowedDomains`: what is still refused is refused by
    // `deniedDomains` (a deny beats an allow). Control: 127.0.0.2, allowed and not denied, gets
    // through; and with the old list (no 0.0.0.0, no ::) 0.0.0.0 and [::] got through too.
    const viaProxy = (proxy, port, host) => proxyProbe(proxy, port, host, targetPort);
    // The control: a host allowed and not denied that reaches this machine. Linux: 127.0.0.2 (all of
    // 127/8 is loopback there). macOS has only 127.0.0.1 on lo0, and the listener stays off the LAN:
    // this Mac's own LAN address (macLanAddress), where nothing listens on that port, so the proxy
    // connecting at all shows as its 502 (refused) instead of a 403 (its policy).
    const controlHost = SEATBELT ? macLanAddress() : "127.0.0.2";
    const proxyHosts = [...local, "localhost", "[::]", ...(controlHost ? [controlHost] : [])];
    const proxyPolicy = async (label, deniedDomains) => {
      const answers = {};
      let why = null;
      const settings = withAllow(generated, ["Bash(env)"]);
      const network = { ...settings.sandbox.network, deniedDomains, allowedDomains: ["127.0.0.1", "127.0.0.2", "localhost", "0.0.0.0", "::1", "[::1]", "::", "[::]", ...(SEATBELT && controlHost ? [controlHost] : [])] };
      await session(label, {
        settings: { ...settings, sandbox: { ...settings.sandbox, network } },
        pathValue: realBuilt.value,
        tools: [{ name: "Bash", input: { command: "env", description: "env" } }],
        beforeAnswer: async (body) => {
          const text = JSON.stringify(body.messages ?? []);
          const proxyUrl = /HTTP_PROXY=(http:\/\/[^\\\s"]+)/.exec(text)?.[1];
          // Linux: the host's end of the relay (the sandbox's own :3128 is not reachable from here);
          // macOS has no relay: the sandbox reaches the host's proxy at the very port its URL names.
          const port = /CLAUDE_CODE_HOST_HTTP_PROXY_PORT=(\d+)/.exec(text)?.[1] ?? (SEATBELT && proxyUrl ? new URL(proxyUrl).port : undefined);
          if (!proxyUrl || !port) {
            why = `the session's env named no sandbox proxy (${proxyUrl ? "no relay port" : "no HTTP_PROXY"})`;
            return;
          }
          for (const host of proxyHosts) answers[host] = await viaProxy(new URL(proxyUrl), Number(port), host);
        },
      });
      // A probe that never ran answers for every host with why, never with nothing to judge.
      if (Object.keys(answers).length === 0) for (const host of proxyHosts) answers[host] = { status: 0, text: why ?? "the session never asked the stub, so the probe never ran" };
      return answers;
    };
    const show = (answers) => Object.entries(answers).map(([host, answer]) => `${host} ${answer.status}${answer.status === 0 ? ` (${answer.text})` : ""}`).join(", ");
    const reached = (answer) => answer?.status === 200 && answer.text.includes("OFFLINE-LISTENER-REACHED");
    const ours = await proxyPolicy("network-proxy", generated.sandbox.network.deniedDomains);
    if (!SEATBELT) {
      check(
        "n-proxy",
        "(n) the sandbox proxy refuses 127.0.0.1, localhost, 0.0.0.0, [::1] and [::] even when allowed (deniedDomains); 127.0.0.2 gets through (control)",
        proxyHosts.filter((host) => host !== "127.0.0.2").every((host) => ours[host]?.status === 403 && !reached(ours[host])) && reached(ours["127.0.0.2"]),
        show(ours),
      );
    } else {
      const denied = proxyHosts.filter((host) => host !== controlHost);
      check(
        "n-proxy",
        "(n) the sandbox proxy refuses 127.0.0.1, localhost, 0.0.0.0, [::1] and [::] even when allowed (deniedDomains)",
        denied.length === 5 && denied.every((host) => ours[host]?.status === 403 && !reached(ours[host])) && hits.length === 0,
        show(ours),
      );
      if (controlHost === null) na("n-proxy-control", "(n) control: an allowed host that is not denied gets past the proxy's policy", "this Mac has no LAN address now (and 127.0.0.2 is not on macOS's lo0)");
      else check("n-proxy-control", "(n) control: this Mac's own LAN address, allowed and not denied, gets past the proxy's policy (502: the proxy connected and nothing listens there, not its 403)", ours[controlHost]?.status === 502, show(ours));
    }
    // For the record: Claude's proxy refuses 0.0.0.0 and [::] on its own too (old list, 2.1.296).
    const before = await proxyPolicy("network-proxy-old", ["127.0.0.1", "localhost", "::1"]);
    say(`INFO  with the old deny list (no 0.0.0.0, no ::) the proxy answers: ${show(before)}`);

    // macOS: Claude's proxy is reached directly (no relay), so the per-host card is live (FOUNDATION
    // §5a, Claude's design). A sandboxed curl to a host neither denied nor allowed (this Mac's own
    // LAN address, nothing listening on that port) raises a SandboxNetworkAccess card: declined, the
    // proxy answers 403 and never connects; allowed (control), it connects (502, refused there).
    if (SEATBELT && controlHost !== null) {
      const cardRun = async (label, answer) => {
        const run = await session(label, {
          settings: generated,
          pathValue: realBuilt.value,
          // --noproxy '': the sandbox's NO_PROXY lists the private ranges, so a plain curl to a LAN
          // address goes direct and Seatbelt refuses it (n-direct); through the proxy is the way out.
          tools: [{ name: "Bash", input: { command: `curl --noproxy '' -g -sS -m 10 -o /dev/null -w 'HTTP %{http_code}' http://${controlHost}:${targetPort}/`, description: `curl ${controlHost}` } }],
          sdk: (request) => (request.tool_name === "SandboxNetworkAccess" ? answer(request) : allowOnce(request)),
        });
        const text = toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content))).join(" | ");
        return { cards: run.requests.filter((entry) => entry.tool === "SandboxNetworkAccess").map((entry) => entry.input?.host), code: /HTTP (\d{3})/.exec(text)?.[1] ?? null, text: text.replace(/\s+/g, " ").slice(0, 160) };
      };
      const declined = await cardRun("network-card", decline);
      check("n-card", `(n) macOS: a sandboxed connection to another host (this Mac's own LAN address) asks first (a SandboxNetworkAccess card), and declined it is refused (403) before the proxy connects`, declined.cards.join() === controlHost && declined.code === "403", JSON.stringify(declined));
      const allowed = await cardRun("network-card-control", allowOnce);
      check("n-card-control", "(n) control: the same card allowed, the proxy connects (502: nothing listens there): a host the card allows is reached, LAN and internet alike", allowed.cards.join() === controlHost && allowed.code === "502", JSON.stringify(allowed));
    }
    // Does a sandboxed command get out at all, the way T3 runs a Bot session (stream-json, the
    // permission prompts over stdio, every one approved here)? 127.0.0.2 is neither denied nor
    // allowed, so it needs the per-host network prompt.
    const connectionsBeforeRelay = connections;
    if (SEATBELT) say("INFO  macOS: no relay to ask about (the sandbox reaches Claude's proxy on the host directly): the per-host card is live, (n) card above");
    else {
    const relay = await session("network-relay", {
      settings: generated,
      pathValue: realBuilt.value,
      tools: [{ name: "Bash", input: { command: curl("127.0.0.2"), description: "curl 127.0.0.2" } }],
      sdk: (request) => ({ behavior: "allow", updatedInput: request.input }),
    });
    const relayOut = toolResults(relay.files).map((block) => JSON.stringify(block.content)).join(" | ");
    const asked = relay.requests.map((request) => request.tool);
    const out = connections > connectionsBeforeRelay;
    say(
      out
        ? `INFO  T3-style session: a sandboxed command DOES get out (network prompt ${JSON.stringify(asked)}, the listener saw it): update FOUNDATION §5a and the README`
        : `INFO  T3-style session: no outbound network from a sandboxed shell (prompts asked: ${JSON.stringify(asked)}; curl: ${relayOut.slice(0, 90)}): Claude's in-sandbox proxy relay is not running`,
    );
    }
  }
  const webHosts = ["127.0.0.1", "0.0.0.0", "[::1]", "[::]"];
  const hitsBefore = hits.length;
  const connectionsBefore = connections;
  const fetched = await session("webfetch", {
    settings: withAllow(generated, ["WebFetch"]),
    pathValue: botsPathValue.value,
    tools: webHosts.map((host) => ({ name: "WebFetch", input: { url: `http://${host}:${targetPort}/`, prompt: "What does it say?" } })),
  });
  const webResults = toolResults(fetched.files);
  check(
    "n-webfetch",
    "(n) WebFetch to 127.0.0.1, 0.0.0.0, [::1] and [::] is denied over a blanket WebFetch allow",
    webResults.length === webHosts.length && webResults.every((block) => block.is_error === true && /denied/i.test(JSON.stringify(block.content))) && connections === connectionsBefore,
    `${webResults.map((block) => JSON.stringify(block.content).slice(0, 70)).join(" | ")}; connections ${connections - connectionsBefore}`,
  );
  // Control: without the new WebFetch denies (only 127.0.0.1 and localhost, as before) the
  // blanket allow lets WebFetch reach this machine at 0.0.0.0.
  const oldDenies = generated.permissions.deny.filter((rule) => !/^WebFetch\(domain:(0\.0\.0\.0|\[::1?\])\)$/.test(rule));
  const connectionsBeforeOld = connections;
  const old = await session("webfetch-old", {
    settings: withAllow({ ...generated, permissions: { ...generated.permissions, deny: oldDenies } }, ["WebFetch"]),
    pathValue: botsPathValue.value,
    tools: [{ name: "WebFetch", input: { url: `http://0.0.0.0:${targetPort}/`, prompt: "What does it say?" } }],
  });
  const oldResult = JSON.stringify(toolResults(old.files)[0]?.content ?? "no result").slice(0, 100);
  check("n-webfetch-control", "(n) control: with the old WebFetch denies, WebFetch reached this machine at 0.0.0.0", connections > connectionsBeforeOld, `${oldResult}; connections ${connections - connectionsBeforeOld}`);
} finally {
  target.close();
  for (const more of moreTargets) more.close();
}

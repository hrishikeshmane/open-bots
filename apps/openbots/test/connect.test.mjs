// `openbots connect` (src/connect.mjs) and the browser opener it shares with `openbots open`
// (src/browser.mjs): the ssh arguments (T3's flags, same-port forwards), the remote script, the
// checks on what the remote sends back, redaction, the refusals, and one whole run on a stand-in
// ssh (no network): the link goes to the browser only, a dropped tunnel comes back, Ctrl-C ends it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";

import { browserLauncher } from "../src/browser.mjs";
import { busyLocalPorts, connectMain, localLink, OUTPUT_MARKER, pairingFromRemote, parseConnectArgs, parseRemoteOutput, redact, remoteScript, sshExecArgs, tunnelArgs } from "../src/connect.mjs";
import { scratchDir } from "./scratch.mjs";

const TOKEN = "KA4TZEYL23NP";
// A pairing link carries a one-time launcher ticket (control/tickets.mjs), never the master token.
const CONTROL_TICKET = "obt_ticket-for-the-test-0123456789abcdefghijklm";

function remoteLine(ports, overrides = {}) {
  const link = `http://127.0.0.1:${ports.web}/pair?host=${encodeURIComponent(`http://127.0.0.1:${ports.server}`)}&control=${encodeURIComponent(`http://127.0.0.1:${ports.control}`)}#token=${TOKEN}&controlTicket=${CONTROL_TICKET}`;
  return { openbots: "0.5.0", serverVersion: "0.0.0", environmentId: "env-remote", home: "/home/u/.openbots", ports, expiresIn: "15m", link, ...overrides };
}

async function freePorts(count) {
  const servers = [];
  for (let i = 0; i < count; i += 1) {
    const server = net.createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
  }
  const ports = servers.map((server) => server.address().port);
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  return ports;
}

describe("connect's arguments", () => {
  it("takes one ssh destination and refuses anything ssh would read as an option", () => {
    assert.deepEqual(parseConnectArgs(["me@box"]), { help: false, target: "me@box", remoteHome: null, print: false });
    assert.equal(parseConnectArgs(["box", "--remote-home", "~/x", "--print"]).remoteHome, "~/x");
    assert.equal(parseConnectArgs(["--help"]).help, true);
    for (const bad of [[], ["a", "b"], ["--", "-oProxyCommand=evil"], ["me@box;rm"], ["me box"], ["box", "--remote-home", " "]]) {
      assert.throws(() => parseConnectArgs(bad), Error, JSON.stringify(bad));
    }
  });

  it("runs the remote script with T3's ssh hygiene and tunnels with T3's flags, the same port on both ends", () => {
    assert.deepEqual(sshExecArgs("me@box"), ["-o", "BatchMode=no", "-o", "ConnectTimeout=10", "--", "me@box", "sh", "-l", "-s"]);
    const args = tunnelArgs("me@box", { web: 5284, server: 4883, control: 4889 });
    for (const flag of ["ExitOnForwardFailure=yes", "ControlMaster=no", "ControlPath=none", "ControlPersist=no", "ServerAliveInterval=15", "ServerAliveCountMax=3"]) assert.ok(args.includes(flag), flag);
    assert.deepEqual(args.filter((_, i) => args[i - 1] === "-L"), ["127.0.0.1:5284:127.0.0.1:5284", "127.0.0.1:4883:127.0.0.1:4883", "127.0.0.1:4889:127.0.0.1:4889"]);
    assert.deepEqual(args.slice(-2), ["--", "me@box"]);
    assert.ok(args.includes("-N") && args.includes("-n"));
  });
});

describe("the remote script", () => {
  /** Runs the script in sh with HOME=home, its `openbots` a stub that logs what it was run with. */
  function run(script, { home, shim = true, pathDir = null }) {
    const log = path.join(home, "calls.log");
    if (shim) {
      fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
      fs.writeFileSync(path.join(home, ".local", "bin", "openbots"), `#!/bin/sh\necho "$* home=\${OPEN_BOTS_HOME:-unset}" >> ${JSON.stringify(log)}\n[ "$1" = start ] && echo "[openbots] already running"\n[ "$1" = pair ] && echo '{"ok":true}'\nexit 0\n`, { mode: 0o755 });
    }
    const result = spawnSync("/bin/sh", ["-s"], { input: script, encoding: "utf8", env: { HOME: home, PATH: pathDir ?? "/usr/bin:/bin" } });
    return { ...result, calls: fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [] };
  }

  it("starts the install quietly (its output on stderr), then prints the marker and the pairing JSON", () => {
    const home = scratchDir("openbots-connect-");
    const result = run(remoteScript({ mode: "pair" }), { home });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.calls, ["start --quiet home=unset", "pair --json home=unset"]);
    assert.match(result.stderr, /already running/);
    assert.deepEqual(parseRemoteOutput(result.stdout), { ok: true });
    assert.deepEqual(run(remoteScript({ mode: "check" }), { home: scratchDir("openbots-connect-") }).calls.at(-1), "status --json home=unset");
  });

  it("--remote-home: ~ is the remote's home; a folder that isn't an install is refused before anything runs", () => {
    const home = scratchDir("openbots-connect-");
    fs.mkdirSync(path.join(home, "my-openbots"));
    const unmarked = run(remoteScript({ mode: "pair", remoteHome: "~/my-openbots" }), { home });
    assert.equal(unmarked.status, 65, "an existing folder without the state marker is no install");
    assert.deepEqual(unmarked.calls, []);
    fs.writeFileSync(path.join(home, "my-openbots", ".openbots-state"), "{}\n");
    assert.deepEqual(run(remoteScript({ mode: "pair", remoteHome: "~/my-openbots" }), { home }).calls[0], `start --quiet home=${home}/my-openbots`);
    const missing = run(remoteScript({ mode: "pair", remoteHome: "/Users/me/my-openbots" }), { home: scratchDir("openbots-connect-") });
    assert.equal(missing.status, 65);
    assert.match(missing.stderr, /openbots-connect: no-home \/Users\/me\/my-openbots/);
    assert.deepEqual(missing.calls, []);
    // A quote in the path stays a path.
    const quoted = run(remoteScript({ mode: "pair", remoteHome: "it's'; touch pwned; '" }), { home });
    assert.equal(quoted.status, 65);
    assert.equal(fs.existsSync(path.join(home, "pwned")), false);
  });

  it("says when OpenBots isn't installed there", () => {
    const result = run(remoteScript({ mode: "pair" }), { home: scratchDir("openbots-connect-"), shim: false, pathDir: scratchDir("openbots-connect-empty-path-") });
    assert.equal(result.status, 64);
    assert.match(result.stderr, /openbots-connect: not-installed/);
  });

  it("finds the JSON after the marker, whatever a login shell printed first", () => {
    assert.deepEqual(parseRemoteOutput(`motd {"not":"this"}\n${OUTPUT_MARKER}\n{"a":1}\n`), { a: 1 });
    assert.equal(parseRemoteOutput('{"a":1}\n'), null);
  });
});

describe("what the remote sends back", () => {
  const ports = { web: 5284, server: 4883, control: 4889 };

  it("rebuilds the loopback link from checked parts", () => {
    const pairing = pairingFromRemote(remoteLine(ports));
    assert.equal(pairing.token, TOKEN);
    assert.equal(localLink(pairing), remoteLine(ports).link);
    const bare = remoteLine(ports, { link: `http://127.0.0.1:5284/pair?host=${encodeURIComponent("http://127.0.0.1:4883")}#token=${TOKEN}` });
    assert.equal(localLink(pairingFromRemote(bare)), bare.link);
  });

  it("refuses reserved ports, repeated ports and any link that isn't exactly the install's", () => {
    const refusals = [
      [remoteLine({ ...ports, server: 3773 }), /port 3773/],
      [remoteLine({ ...ports, web: 3774 }), /port 3774/],
      [remoteLine({ ...ports, control: 4883 }), /same port twice/],
      [remoteLine(ports, { link: remoteLine(ports).link.replace("127.0.0.1:5284", "evil.example:5284") }), /loopback/],
      [remoteLine(ports, { link: remoteLine(ports).link.replace("127.0.0.1%3A4883", "127.0.0.1%3A3773") }), /server is not/],
      [remoteLine(ports, { link: remoteLine(ports).link.replace("/pair?", "/pair?next=x&") }), /query/],
      [remoteLine(ports, { link: `${remoteLine(ports).link}&extra=1` }), /fragment/],
      [remoteLine(ports, { link: remoteLine(ports).link.replace(`token=${TOKEN}`, "token=a b") }), /pairing code/],
      [null, /no pairing/],
    ];
    for (const [line, why] of refusals) assert.throws(() => pairingFromRemote(line), why);
  });

  it("never opens a link that carries the master launcher token (an OpenBots there from before tickets)", () => {
    const old = remoteLine(ports, { link: remoteLine(ports).link.replace(`controlTicket=${CONTROL_TICKET}`, "controlToken=master-token-0123456789") });
    assert.throws(() => pairingFromRemote(old), /launcher token in the pairing link.*update OpenBots there/);
    assert.match(localLink(pairingFromRemote(remoteLine(ports))), /#token=[^&]+&controlTicket=obt_/);
    assert.doesNotMatch(localLink(pairingFromRemote(remoteLine(ports))), /controlToken/);
  });

  it("redacts the secrets, T3's credential keys and link parameters", () => {
    const text = `x ${TOKEN} {"credential":"abc123456"} #token=zzz&controlToken=yyy&controlTicket=www ${CONTROL_TICKET}`;
    const out = redact(text, [TOKEN, CONTROL_TICKET]);
    for (const secret of [TOKEN, CONTROL_TICKET, "abc123456", "zzz", "yyy", "www"]) assert.ok(!out.includes(secret), secret);
  });

  it("finds a local port another program holds", async () => {
    const server = net.createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const [free] = await freePorts(1);
    assert.deepEqual(await busyLocalPorts({ a: server.address().port, b: free }), [server.address().port]);
    server.close();
  });
});

describe("the browser opener", () => {
  it("opens with open on macOS and xdg-open in a Linux desktop session, never from an SSH session", () => {
    assert.equal(browserLauncher({ platform: "darwin", env: {} }).command, "open");
    assert.equal(browserLauncher({ platform: "linux", env: { DISPLAY: ":0" } }).command, "xdg-open");
    assert.equal(browserLauncher({ platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" } }).command, "xdg-open");
    assert.equal(browserLauncher({ platform: "linux", env: {} }).command, null);
    assert.equal(browserLauncher({ platform: "darwin", env: { SSH_CONNECTION: "1.2.3.4 5 6.7.8.9 22" } }).command, null);
    assert.equal(browserLauncher({ platform: "linux", env: { DISPLAY: ":0", SSH_TTY: "/dev/pts/1" } }).command, null);
    assert.equal(browserLauncher({ platform: "win32", env: {} }).command, null);
  });
});

/**
 * A stand-in for the system ssh (and the browser opener): the remote exec answers `pair --json` and
 * `status --json` for `remote`; a tunnel serves the remote's /openbots.json and environment on the
 * forwarded ports (as a real forward would reach them) until it is killed or `drop()`ped.
 */
function standInSsh(remote) {
  const calls = [];
  const tunnels = [];
  const opened = [];
  const spawnImpl = (command, args) => {
    calls.push([command, ...args]);
    const child = new EventEmitter();
    child.exitCode = null;
    child.signalCode = null;
    if (command === "xdg-open" || command === "open") {
      opened.push(args[0]);
      child.unref = () => {};
      setImmediate(() => child.emit("spawn"));
      return child;
    }
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    if (!args.includes("-N")) {
      child.stdin = new PassThrough();
      let script = "";
      child.stdin.on("data", (chunk) => (script += chunk));
      child.stdin.on("end", () => {
        const json = script.includes("pair --json") ? remote.pair() : remote.status();
        child.stdout.end(`[motd]\n${OUTPUT_MARKER}\n${JSON.stringify(json)}\n`);
        child.stderr.end();
        setImmediate(() => child.emit("close", 0));
      });
      child.kill = () => {};
      return child;
    }
    const servers = [];
    const end = (code, signal = null) => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      for (const server of servers) server.close();
      child.exitCode = code;
      child.signalCode = signal;
      child.stderr.end(code === 255 ? "Timeout, server box not responding.\n" : "");
      setImmediate(() => child.emit("close", code, signal));
    };
    child.kill = () => end(null, "SIGTERM");
    child.drop = () => end(255);
    const { ports } = remote.pair();
    for (const port of [ports.web, ports.server]) {
      const server = http.createServer((request, response) => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(request.url === "/openbots.json" ? { defaultServerUrl: `http://127.0.0.1:${ports.server}` } : { environmentId: "env-remote" }));
      });
      server.listen(port, "127.0.0.1");
      servers.push(server);
    }
    tunnels.push(child);
    return child;
  };
  return { spawnImpl, calls, tunnels, opened };
}

function sink() {
  const stream = new PassThrough();
  let text = "";
  stream.on("data", (chunk) => (text += chunk));
  return { stream, text: () => text };
}

async function until(test, what) {
  const deadline = Date.now() + 15_000;
  while (!test()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("connect, whole, on a stand-in ssh", () => {
  it("opens the link in the browser only, comes back after a drop, and Ctrl-C ends it", async () => {
    const [web, server, control] = await freePorts(3);
    const ports = { web, server, control };
    const ssh = standInSsh({ pair: () => remoteLine(ports), status: () => ({ running: true, ports: { t3: server, web, control } }) });
    const out = sink();
    const err = sink();
    const signals = new EventEmitter();
    const done = connectMain(["me@box"], { spawnImpl: ssh.spawnImpl, platform: "linux", env: { DISPLAY: ":0", PATH: process.env.PATH }, out: out.stream, err: err.stream, signals, sleep: () => Promise.resolve() });
    await until(() => ssh.opened.length === 1, "the browser opened");
    assert.equal(ssh.opened[0], remoteLine(ports).link);
    // The browser opener's argv (readable by any local user) carries the one-time ticket only.
    const opener = ssh.calls.find(([command]) => command === "xdg-open");
    assert.ok(opener[1].includes(`controlTicket=${CONTROL_TICKET}`));
    assert.doesNotMatch(opener.join(" "), /controlToken/);
    await until(() => /connected\. Ctrl-C/.test(out.text()), "connected");
    ssh.tunnels[0].drop();
    await until(() => /reconnected/.test(out.text()), "reconnected");
    assert.match(out.text(), /connection lost \(Timeout, server box not responding\.\); reconnecting in 1 s/);
    assert.equal(ssh.opened.length, 1, "a reconnect opens nothing new");
    signals.emit("SIGINT");
    assert.equal(await done, 0, err.text());
    assert.match(out.text(), /disconnected; OpenBots keeps running on me@box/);
    assert.equal(ssh.tunnels.length, 2);
    assert.ok(ssh.tunnels.every((tunnel) => tunnel.signalCode === "SIGTERM" || tunnel.exitCode === 255));
    const everything = out.text() + err.text() + JSON.stringify(ssh.calls.filter(([command]) => command === "ssh"));
    for (const secret of [TOKEN, CONTROL_TICKET]) assert.ok(!everything.includes(secret), "no secret in the output or an ssh argv");
    assert.equal(signals.listenerCount("SIGINT"), 0);
  });

  it("--print prints the link (and the QR code) instead of opening a browser", async () => {
    const [web, server, control] = await freePorts(3);
    const ports = { web, server, control };
    const ssh = standInSsh({ pair: () => remoteLine(ports), status: () => ({}) });
    const out = sink();
    const signals = new EventEmitter();
    const done = connectMain(["me@box", "--print"], { spawnImpl: ssh.spawnImpl, platform: "linux", env: {}, out: out.stream, err: sink().stream, signals, qr: async () => "[qr]" });
    await until(() => /connected\./.test(out.text()), "connected");
    assert.ok(out.text().includes(`${remoteLine(ports).link}\n[qr]\n`));
    assert.equal(ssh.opened.length, 0);
    signals.emit("SIGINT");
    assert.equal(await done, 0);
  });

  it("refuses with one line: no browser here, a local port taken, ports changed after a drop", async () => {
    const headless = sink();
    assert.equal(await connectMain(["me@box"], { spawnImpl: () => assert.fail("no ssh"), platform: "linux", env: {}, out: sink().stream, err: headless.stream, signals: new EventEmitter() }), 1);
    assert.match(headless.text(), /no browser to open the link in \(there is no desktop session here\): `openbots connect me@box --print`/);

    const holder = net.createServer();
    await new Promise((resolve) => holder.listen(0, "127.0.0.1", resolve));
    const [server, control] = await freePorts(2);
    const taken = { web: holder.address().port, server, control };
    const busy = sink();
    const ssh = standInSsh({ pair: () => remoteLine(taken), status: () => ({}) });
    assert.equal(await connectMain(["me@box"], { spawnImpl: ssh.spawnImpl, platform: "darwin", env: {}, out: sink().stream, err: busy.stream, signals: new EventEmitter() }), 1);
    assert.match(busy.text(), new RegExp(`port ${taken.web} on this computer is taken`));
    assert.equal(ssh.calls.filter(([command, ...args]) => command === "ssh" && args.includes("-N")).length, 0, "no tunnel");
    holder.close();

    const [w, s, c] = await freePorts(3);
    const moved = standInSsh({ pair: () => remoteLine({ web: w, server: s, control: c }), status: () => ({ ports: { t3: s + 1, web: w, control: c } }) });
    const out = sink();
    const err = sink();
    const done = connectMain(["me@box"], { spawnImpl: moved.spawnImpl, platform: "darwin", env: {}, out: out.stream, err: err.stream, signals: new EventEmitter(), sleep: () => Promise.resolve() });
    await until(() => moved.tunnels.length === 1 && /connected\./.test(out.text()), "connected");
    moved.tunnels[0].drop();
    assert.equal(await done, 1);
    assert.match(err.text(), /now runs on other ports/);
  });
});

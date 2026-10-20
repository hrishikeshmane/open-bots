#!/usr/bin/env node
// A stand-in for the system `ssh`, for scripts/qa/connect-e2e.mjs: the "remote computer" is a
// network namespace on this machine (`unshare -Urn`, its own loopback), so the remote install's
// ports and this computer's forwards can have the same numbers, as on two real machines, and
// nothing inside can reach the network (or the user's own servers on the host's loopback).
//
//   node fake-ssh.mjs --relay DIR       inside the namespace: <DIR>/fwd.sock takes a connection,
//                                       reads "<port>\n" and joins it to 127.0.0.1:<port> there
//   ssh [options] -- host <command…>    runs <command…> with `sh -c` inside the namespace (nsenter
//                                       into the relay's), stdio passed through, HOME=$FAKE_SSH_HOME
//   ssh [options] -N -L a:h:b … -- host listens on this computer's 127.0.0.1:a for each -L and
//                                       carries every connection to the namespace's 127.0.0.1:b
//                                       until killed; a port it can't bind ends it with 255, as
//                                       ExitOnForwardFailure=yes does
// $FAKE_SSH_DIR holds the relay's socket and pid, calls.jsonl (every argv) and tunnels.jsonl
// (each tunnel's pid, so the e2e can drop one).
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";

const argv = process.argv.slice(2);

if (argv[0] === "--relay") {
  const dir = argv[1];
  const socketPath = path.join(dir, "fwd.sock");
  fs.rmSync(socketPath, { force: true });
  const server = net.createServer((client) => {
    let head = Buffer.alloc(0);
    const onData = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf(10);
      if (end === -1) return;
      client.off("data", onData);
      const port = Number(head.subarray(0, end).toString());
      const upstream = net.connect({ port, host: "127.0.0.1" });
      upstream.on("error", () => client.destroy());
      client.on("error", () => upstream.destroy());
      if (head.length > end + 1) upstream.write(head.subarray(end + 1));
      client.pipe(upstream).pipe(client);
    };
    client.on("data", onData);
  });
  server.listen(socketPath, () => fs.writeFileSync(path.join(dir, "relay.pid"), `${process.pid}\n`));
  process.on("SIGTERM", () => process.exit(0));
} else {
  const dir = process.env.FAKE_SSH_DIR;
  if (!dir) {
    process.stderr.write("fake ssh: FAKE_SSH_DIR is not set\n");
    process.exit(255);
  }
  fs.appendFileSync(path.join(dir, "calls.jsonl"), `${JSON.stringify(argv)}\n`);
  const forwards = [];
  let noCommand = false;
  let index = 0;
  for (; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") {
      index += 1;
      break;
    }
    if (arg === "-o" || arg === "-p" || arg === "-i" || arg === "-l" || arg === "-F" || arg === "-J") index += 1;
    else if (arg === "-L") forwards.push(argv[++index]);
    else if (arg === "-N") noCommand = true;
    else if (!arg.startsWith("-")) break;
  }
  const host = argv[index];
  const command = argv.slice(index + 1);
  if (!host) {
    process.stderr.write("usage: ssh … -- host [command]\n");
    process.exit(255);
  }
  const relayPid = fs.readFileSync(path.join(dir, "relay.pid"), "utf8").trim();
  if (noCommand) {
    const servers = [];
    const specs = forwards.map((spec) => {
      const parts = spec.split(":");
      const [bind, localPort, , remotePort] = parts.length === 4 ? parts : ["127.0.0.1", ...parts];
      return { bind, localPort: Number(localPort), remotePort: Number(remotePort) };
    });
    for (const spec of specs) {
      const server = net.createServer((client) => {
        const upstream = net.connect(path.join(dir, "fwd.sock"));
        upstream.write(`${spec.remotePort}\n`);
        upstream.on("error", () => client.destroy());
        client.on("error", () => upstream.destroy());
        client.pipe(upstream).pipe(client);
      });
      const bound = await new Promise((resolve) => {
        server.once("error", () => resolve(false));
        server.listen({ port: spec.localPort, host: spec.bind, exclusive: true }, () => resolve(true));
      });
      if (!bound) {
        process.stderr.write(`bind [${spec.bind}]:${spec.localPort}: Address already in use\nchannel_setup_fwd_listener_tcpip: cannot listen to port: ${spec.localPort}\nCould not request local forwarding.\n`);
        process.exit(255);
      }
      servers.push(server);
    }
    fs.appendFileSync(path.join(dir, "tunnels.jsonl"), `${JSON.stringify({ pid: process.pid, host, forwards })}\n`);
    process.on("SIGTERM", () => process.exit(0));
    setInterval(() => {}, 60_000);
  } else {
    const env = { ...process.env, HOME: process.env.FAKE_SSH_HOME };
    for (const name of ["FAKE_SSH_DIR", "FAKE_SSH_HOME", "DISPLAY", "WAYLAND_DISPLAY", "SSH_CONNECTION", "SSH_TTY"]) delete env[name];
    const child = spawn("nsenter", ["-t", relayPid, "-U", "-n", "--preserve-credentials", "--", "sh", "-c", command.join(" ")], { stdio: "inherit", env, cwd: env.HOME });
    child.on("exit", (code, signal) => process.exit(code ?? (signal ? 255 : 0)));
  }
}

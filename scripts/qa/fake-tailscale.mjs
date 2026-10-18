#!/usr/bin/env node
// A stand-in `tailscale` CLI for remote-e2e.ts (no tailnet, no tailscaled, no root). Its state is a
// JSON file, the first argument (the e2e writes a wrapper script that passes it, then points
// OPEN_BOTS_TAILSCALE at the wrapper):
//
//   { "status": <`tailscale status --json`>, "serve": <ServeConfig, `tailscale serve status --json`> }
//
// It answers what the launcher reads and runs:
//   status --json | serve status --json
//   serve --bg --https=<port> http://127.0.0.1:<target>   (adds the mapping)
//   serve --https=<port> off                               (removes it)
//   funnel --bg <port> | funnel <port> on|off              (AllowFunnel, as Funnel would)
// fake-serve.mjs reads the same file and serves those mappings over TLS.
import * as fs from "node:fs";

const [statePath, ...args] = process.argv.slice(2);
const read = () => JSON.parse(fs.readFileSync(statePath, "utf8"));
const write = (state) => {
  const temp = `${statePath}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`);
  fs.renameSync(temp, statePath);
};
const fail = (message) => {
  process.stderr.write(`${message}\n`);
  process.exit(1);
};
const host = (state) => String(state.status?.Self?.DNSName ?? "").replace(/\.$/, "");

if (!statePath) fail("fake tailscale: no state file");
const state = read();
const joined = args.join(" ");

if (joined === "status --json") {
  process.stdout.write(`${JSON.stringify(state.status, null, 2)}\n`);
} else if (joined === "serve status --json") {
  if (state.serveDenied === true) fail("access denied: serve config denied (run `sudo tailscale set --operator=$USER`)");
  process.stdout.write(`${JSON.stringify(state.serve ?? {}, null, 2)}\n`);
} else if (args[0] === "serve") {
  const https = args.map((arg) => /^--https=(\d+)$/.exec(arg)).find(Boolean);
  if (!https) fail(`fake tailscale: unsupported: ${joined}`);
  const port = https[1];
  const serve = state.serve ?? {};
  serve.TCP ??= {};
  serve.Web ??= {};
  const key = `${host(state)}:${port}`;
  if (args.at(-1) === "off") {
    delete serve.TCP[port];
    delete serve.Web[key];
    if (serve.AllowFunnel) delete serve.AllowFunnel[key];
  } else {
    const target = args.at(-1);
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(target)) fail(`fake tailscale: unsupported target ${target}`);
    serve.TCP[port] = { HTTPS: true };
    serve.Web[key] = { Handlers: { "/": { Proxy: target } } };
  }
  state.serve = serve;
  write(state);
  process.stdout.write(`Available within your tailnet:\n\nhttps://${key}/\n|-- proxy ${args.at(-1)}\n`);
} else if (args[0] === "funnel") {
  const port = args.find((arg) => /^\d+$/.test(arg));
  if (!port) fail(`fake tailscale: unsupported: ${joined}`);
  const on = args.at(-1) !== "off";
  state.serve ??= {};
  state.serve.AllowFunnel ??= {};
  if (on) state.serve.AllowFunnel[`${host(state)}:${port}`] = true;
  else delete state.serve.AllowFunnel[`${host(state)}:${port}`];
  write(state);
} else {
  fail(`fake tailscale: unsupported: ${joined}`);
}

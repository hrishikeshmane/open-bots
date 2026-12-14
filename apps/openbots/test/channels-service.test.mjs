// Channels, the service (security review 1, R2 and R3): the gateway child gets an allowlisted
// environment (none of the launcher's provider keys, proxy tokens or TLS overrides), and new tokens
// pasted over saved ones stop the gateway on the old pair, revoke the old bot token and start it again.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { controlPaths } from "../src/control/config.mjs";
import { readChannelsConfig, saveSlackTokens, writeChannelsConfig } from "../src/channels/config.mjs";
import { createChannelsService, defaultSpawn, GATEWAY_ENV, gatewayEnv } from "../src/channels/service.mjs";
import { onChanged } from "../src/control/changed.mjs";
import { touches } from "../src/control/launcherEvents.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function machine() {
  const root = fs.realpathSync(scratchDir("openbots-channels-service-"));
  const state = path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const runDir = path.join(root, "run");
  fs.mkdirSync(runDir, { recursive: true });
  return { root, runDir, paths: controlPaths(layout, { home: root }) };
}

describe("channels service: the gateway's environment (R2)", () => {
  const hostile = { PATH: "/usr/bin", HOME: "/h", LANG: "C", ANTHROPIC_AUTH_TOKEN: "sk-ant-x", AWS_SECRET_ACCESS_KEY: "x", AWS_PROFILE: "p", CLAUDEX_PROXY_TOKEN: "t", NODE_TLS_REJECT_UNAUTHORIZED: "0", NODE_OPTIONS: "--require /tmp/x.js", HTTPS_PROXY: "http://p", OPEN_BOTS_HOME: "/x", SSL_CERT_FILE: "/etc/ssl/cert.pem" };

  it("keeps only the allowlist", () => {
    assert.deepEqual(Object.keys(gatewayEnv(hostile)).sort(), ["HOME", "LANG", "PATH", "SSL_CERT_FILE"]);
    assert.ok(!GATEWAY_ENV.includes("NODE_TLS_REJECT_UNAUTHORIZED") && !GATEWAY_ENV.includes("NODE_OPTIONS"));
  });

  it("the spawned child sees nothing else", async () => {
    const m = machine();
    const saved = { ...process.env };
    Object.assign(process.env, hostile, { PATH: process.env.PATH });
    let child;
    try {
      child = defaultSpawn(path.join(m.runDir, "x.json"), path.join(m.runDir, "gw.log"), [], { entry: path.join(here, "fixtures", "channels-env-probe.mjs") });
    } finally {
      for (const key of Object.keys(hostile)) if (saved[key] === undefined) delete process.env[key];
      Object.assign(process.env, saved);
    }
    const names = await new Promise((resolve, reject) => {
      child.on("message", (message) => message?.type === "env" && resolve(message.names));
      child.on("error", reject);
      setTimeout(() => reject(new Error("no answer from the probe")), 10_000).unref();
    });
    // What the node runtime adds by itself on this host (a wrapper script: LD_LIBRARY_PATH, PWD, SHLVL) isn't ours.
    const own = new Set(Object.keys(JSON.parse(spawnSync(process.execPath, ["-e", "process.stdout.write(JSON.stringify(process.env))"], { env: {}, encoding: "utf8" }).stdout || "{}")));
    for (const name of names) assert.ok(GATEWAY_ENV.includes(name) || own.has(name), `the gateway got ${name}`);
    assert.ok(!names.includes("ANTHROPIC_AUTH_TOKEN") && !names.includes("NODE_TLS_REJECT_UNAUTHORIZED") && !names.includes("AWS_PROFILE"));
  });
});

describe("channels service: rotated tokens (R3)", () => {
  it("stops the gateway on the old pair, revokes the old bot token, saves, then starts again on the new pair", async () => {
    const m = machine();
    const events = [];
    const fakeChild = (args) => {
      const child = new EventEmitter();
      child.exitCode = null;
      child.signalCode = null;
      child.stdout = new EventEmitter();
      child.send = (message) => {
        events.push(`send:${message.type}`);
        if (message.type === "stop") setImmediate(() => {
          child.exitCode = 0;
          child.emit("exit", 0, null);
        });
      };
      child.kill = () => child.emit("exit", null, "SIGTERM");
      if (args.includes("--revoke")) {
        setImmediate(() => {
          child.stdout.emit("data", '{"ok":true}\n');
          child.exitCode = 0;
          child.emit("exit", 0, null);
        });
      }
      return child;
    };
    const service = createChannelsService({
      paths: m.paths,
      runDir: m.runDir,
      logFile: path.join(m.runDir, "channels.log"),
      t3Url: "http://127.0.0.1:1",
      session: { token: () => "t" },
      connect: async () => null,
      saveToInbox: () => ({}),
      readModels: () => null,
      spawnGateway: (_file, _log, args) => {
        events.push(args.includes("--revoke") ? "spawn:revoke" : "spawn:gateway");
        return fakeChild(args);
      },
      hostOptions: { watch: async (_o, { signal }) => new Promise((resolve) => signal.addEventListener("abort", resolve)) },
    });
    await saveSlackTokens(m.paths, { appToken: "xapp-1-A-1-oldoldoldoldold", botToken: "xoxb-1-2-oldoldoldoldoldold", teamId: "T1", teamName: "Acme", botUserId: "U", appId: "A" });
    const config = await readChannelsConfig(m.paths);
    config.surfaces.slack.enabled = true;
    writeChannelsConfig(m.paths, config);
    const marks = [];
    const offMarks = onChanged((segments) => marks.push(segments));
    await service.reload();
    offMarks();
    assert.ok(marks.some((segments) => touches(segments, "/v1/channels")), "the gateway's state changing marks the channels list for the stream");
    assert.deepEqual(events, ["spawn:gateway"]);
    const revoked = await service.rotateTokens(async () => {
      events.push("save");
      await saveSlackTokens(m.paths, { appToken: "xapp-1-A-1-newnewnewnewnew", botToken: "xoxb-1-2-newnewnewnewnewnew", teamId: "T1", teamName: "Acme", botUserId: "U", appId: "A" });
    });
    await service.reload();
    assert.equal(revoked, "ok");
    assert.deepEqual(events, ["spawn:gateway", "send:stop", "spawn:revoke", "save", "spawn:gateway"]);
    await service.stop();
  });
});

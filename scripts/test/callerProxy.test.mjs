// scripts/lib/callerProxy.mjs and offlineSandbox.mjs proxyProbe: an offline safety suite never
// depends on the caller's proxy variables, and its (n) proxy probe says why when it cannot run.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { callerProxyLine, callerProxySettings, RERUN_MARK, rerunWithoutCallerProxy, withoutCallerProxy } from "../lib/callerProxy.mjs";
import { proxyProbe } from "../lib/offlineSandbox.mjs";

const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../lib");

test("finds every proxy variable and Node's switch, and removes only those", () => {
  const env = { PATH: "/bin", HTTPS_PROXY: "http://p:1", no_proxy: "x", NODE_USE_ENV_PROXY: "1", NODE_OPTIONS: "--max-old-space-size=99 --use-env-proxy", HOME: "/h" };
  const settings = callerProxySettings(env, ["--use-env-proxy"]);
  assert.deepEqual(settings.names, ["HTTPS_PROXY", "no_proxy", "NODE_USE_ENV_PROXY"]);
  assert.equal(settings.nodeOptions, true);
  assert.equal(settings.flag, true);
  assert.deepEqual(withoutCallerProxy(env), { PATH: "/bin", NODE_OPTIONS: "--max-old-space-size=99", HOME: "/h" });
  assert.deepEqual(withoutCallerProxy({ NODE_OPTIONS: "--use-env-proxy" }), {});
  assert.match(callerProxyLine(settings) ?? "", /not used by this suite .*removed HTTPS_PROXY, no_proxy, NODE_USE_ENV_PROXY, --use-env-proxy in NODE_OPTIONS, --use-env-proxy$/u);
  assert.equal(callerProxySettings({ PATH: "/bin" }, []).any, false);
  assert.equal(callerProxyLine(callerProxySettings({}, [])), null);
});

test("runs itself again once without them, says so first, and exits with the second run's code", () => {
  const said = [];
  const calls = [];
  const code = rerunWithoutCallerProxy({
    env: { PATH: "/bin", HTTP_PROXY: "http://p:1" },
    execArgv: ["--use-env-proxy", "--no-warnings"],
    argv: ["/node", "/repo/scripts/verify-bots-offline.mjs", "--ports", "1-2"],
    execPath: "/node",
    say: (line) => said.push(line),
    run: (file, args, options) => {
      calls.push({ file, args, env: options.env, said: said.length });
      return { status: 3 };
    },
  });
  assert.equal(code, 3);
  assert.deepEqual(calls, [{ file: "/node", args: ["--no-warnings", "/repo/scripts/verify-bots-offline.mjs", "--ports", "1-2"], env: { PATH: "/bin", [RERUN_MARK]: "1" }, said: 1 }]);
  assert.match(said[0], /removed HTTP_PROXY, --use-env-proxy/u);
  // The second run never runs again, even if something put a proxy back: it says so and goes on.
  const again = [];
  assert.equal(rerunWithoutCallerProxy({ env: { HTTP_PROXY: "http://p:1", [RERUN_MARK]: "1" }, execArgv: [], say: (line) => again.push(line), run: () => assert.fail("ran a third time") }), null);
  assert.match(again[0], /still set after the rerun/u);
  // Nothing to remove: no second run.
  assert.equal(rerunWithoutCallerProxy({ env: { PATH: "/bin" }, execArgv: [], run: () => assert.fail("ran again") }), null);
});

test("a probe that throws before it is sent resolves with why", async () => {
  const throwing = () => {
    throw Object.assign(new TypeError("The property 'Host in options.headers' must match the request authority"), { code: "ERR_INVALID_ARG_VALUE" });
  };
  const answer = await proxyProbe(new URL("http://u:p@localhost:1"), 1, "127.0.0.1", 2, { request: throwing });
  assert.equal(answer.status, 0);
  assert.match(answer.text, /could not be sent: ERR_INVALID_ARG_VALUE/u);
});

/** A listener on 127.0.0.1 that records each request's target and answers 200 with `name`. */
function recorder(name) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    res.end(name);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, port: server.address().port })));
}

function runNode(script, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

test("under Node's env proxy with no loopback in NO_PROXY: the probe says why, and the suite's rerun reaches the sandbox proxy directly", async () => {
  const sandboxProxy = await recorder("SANDBOX-PROXY");
  const callerProxy = await recorder("CALLER-PROXY");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "caller-proxy-"));
  try {
    const probe = (rerun) => `
      import { rerunWithoutCallerProxy } from ${JSON.stringify(pathToFileURL(path.join(lib, "callerProxy.mjs")).href)};
      import { proxyProbe } from ${JSON.stringify(pathToFileURL(path.join(lib, "offlineSandbox.mjs")).href)};
      ${rerun ? "const code = rerunWithoutCallerProxy({ say: (line) => console.log('HEADER ' + line) }); if (code !== null) process.exit(code);" : ""}
      const answer = await proxyProbe(new URL("http://u:p@localhost:${sandboxProxy.port}"), ${sandboxProxy.port}, "127.0.0.2", 9);
      console.log("ANSWER " + JSON.stringify(answer));
    `;
    fs.writeFileSync(path.join(dir, "plain.mjs"), probe(false));
    fs.writeFileSync(path.join(dir, "rerun.mjs"), probe(true));
    const env = { PATH: process.env.PATH ?? "", HOME: dir, NODE_USE_ENV_PROXY: "1", HTTP_PROXY: `http://127.0.0.1:${callerProxy.port}`, HTTPS_PROXY: `http://127.0.0.1:${callerProxy.port}` };

    // Without the rerun Node routes the probe by the env proxy and refuses it before sending: an answer with why.
    const plain = await runNode(path.join(dir, "plain.mjs"), env);
    const plainAnswer = JSON.parse(/ANSWER (.*)/u.exec(plain.out)?.[1] ?? "null");
    assert.equal(plainAnswer?.status, 0, plain.out);
    assert.match(plainAnswer.text, /ERR_INVALID_ARG_VALUE/u);

    // With it: the header names what was removed, the probe reaches the sandbox proxy, the caller's sees nothing.
    const rerun = await runNode(path.join(dir, "rerun.mjs"), env);
    assert.equal(rerun.code, 0, rerun.out);
    assert.match(rerun.out, /HEADER your shell's proxy settings are not used by this suite .*removed HTTP_PROXY, HTTPS_PROXY, NODE_USE_ENV_PROXY/u);
    assert.deepEqual(JSON.parse(/ANSWER (.*)/u.exec(rerun.out)?.[1] ?? "null"), { status: 200, text: "SANDBOX-PROXY" });
    assert.deepEqual(sandboxProxy.seen, ["http://127.0.0.2:9/"]);
    assert.deepEqual(callerProxy.seen, []);
  } finally {
    sandboxProxy.server.close();
    callerProxy.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

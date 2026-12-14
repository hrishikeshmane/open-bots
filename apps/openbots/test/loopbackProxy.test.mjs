// Loopback never goes through a proxy (src/loopbackProxy.mjs, qa-4 s-01): with Node's proxy switch on
// and HTTP(S)_PROXY set, a launcher call to its own server carried its bearer token to the proxy.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { describe, it } from "node:test";

import { envProxyOn, keepLoopbackOffProxy, LOOPBACK_NO_PROXY } from "../src/loopbackProxy.mjs";
import { scratchDir } from "./scratch.mjs";

const BIN = path.join(import.meta.dirname, "..", "bin", "openbots.mjs");
const MODULE = path.join(import.meta.dirname, "..", "src", "loopbackProxy.mjs");
const LOOPBACK = LOOPBACK_NO_PROXY.join(",");
const never = () => assert.fail("Node's proxy settings were read again with the switch off");

describe("keepLoopbackOffProxy", () => {
  it("changes nothing where no proxy is set and Node's switch is off", () => {
    const env = { PATH: "/usr/bin" };
    assert.deepEqual(keepLoopbackOffProxy({ env, execArgv: [], setGlobalProxyFromEnv: never }), []);
    assert.deepEqual(env, { PATH: "/usr/bin" });
  });

  it("adds the loopback names to both spellings of NO_PROXY, after the person's own, once", () => {
    const env = { HTTPS_PROXY: "http://proxy.example:3128", no_proxy: "corp.example, .internal.example" };
    assert.deepEqual(keepLoopbackOffProxy({ env, execArgv: [], setGlobalProxyFromEnv: never }), LOOPBACK_NO_PROXY);
    assert.equal(env.NO_PROXY, `corp.example,.internal.example,${LOOPBACK}`);
    assert.equal(env.no_proxy, env.NO_PROXY);
    assert.deepEqual(keepLoopbackOffProxy({ env, execArgv: [], setGlobalProxyFromEnv: never }), [], "a second call adds nothing");
    assert.equal(env.NO_PROXY, `corp.example,.internal.example,${LOOPBACK}`);
  });

  it("keeps `*` (nothing goes through the proxy already) and a list that has them all", () => {
    const star = { http_proxy: "http://proxy.example:3128", NO_PROXY: "*" };
    assert.deepEqual(keepLoopbackOffProxy({ env: star, execArgv: [], setGlobalProxyFromEnv: never }), []);
    assert.equal(star.no_proxy, "*");
    const full = { HTTP_PROXY: "http://proxy.example:3128", NO_PROXY: `localhost,${LOOPBACK}` };
    assert.deepEqual(keepLoopbackOffProxy({ env: full, execArgv: [], setGlobalProxyFromEnv: never }), []);
  });

  it("with Node's switch on (the variable, NODE_OPTIONS or the flag) has Node read the settings again", () => {
    for (const [env, execArgv] of [
      [{ NODE_USE_ENV_PROXY: "1", HTTP_PROXY: "http://proxy.example:3128" }, []],
      [{ NODE_OPTIONS: "--max-old-space-size=4096 --use-env-proxy", HTTPS_PROXY: "http://proxy.example:3128" }, []],
      [{ HTTPS_PROXY: "http://proxy.example:3128" }, ["--use-env-proxy"]],
    ]) {
      const read = [];
      assert.equal(envProxyOn(env, execArgv), true);
      keepLoopbackOffProxy({ env, execArgv, setGlobalProxyFromEnv: (given) => read.push({ ...given }) });
      assert.equal(read.length, 1, JSON.stringify(env));
      assert.ok(read[0].NO_PROXY.split(",").includes("127.0.0.1"), "it reads the list with loopback in it");
    }
    assert.equal(envProxyOn({ NODE_USE_ENV_PROXY: "0" }, []), false);
  });
});

/** A proxy that refuses everything and records what reached it (the Authorization header too). */
async function recordingProxy() {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, authorization: req.headers.authorization ?? null });
    res.writeHead(502).end("refused by the test's proxy");
  });
  server.on("connect", (req, socket) => {
    seen.push({ url: `CONNECT ${req.url}`, authorization: req.headers["proxy-authorization"] ?? null });
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

describe("a Node with its proxy switch on", () => {
  it("sends loopback calls straight to loopback with their token, and the rest still to the proxy", async () => {
    const proxy = await recordingProxy();
    const direct = [];
    const local = http.createServer((req, res) => {
      direct.push(req.url);
      res.end("direct");
    });
    await new Promise((resolve) => local.listen(0, "127.0.0.1", resolve));
    const port = local.address().port;
    // The child asks for loopback by fetch and http.get, with a bearer, then an outside name.
    const script = `
      import http from "node:http";
      import { keepLoopbackOffProxy } from ${JSON.stringify(MODULE)};
      keepLoopbackOffProxy();
      const headers = { authorization: "Bearer test-only-not-a-token" };
      const viaGet = (url) => new Promise((resolve) => http.get(url, { headers }, (r) => { r.resume(); r.on("end", () => resolve(r.statusCode)); }).on("error", (e) => resolve(e.code)));
      const answers = [
        (await fetch("http://127.0.0.1:${port}/fetch", { headers })).status,
        await viaGet("http://localhost:${port}/get"),
        await viaGet("http://outside.invalid/elsewhere"),
      ];
      process.stdout.write(JSON.stringify(answers));
    `;
    try {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
        env: { ...process.env, NODE_USE_ENV_PROXY: "1", HTTP_PROXY: proxy.url, HTTPS_PROXY: proxy.url, NO_PROXY: "", no_proxy: "" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (err += chunk));
      const code = await new Promise((resolve) => child.on("close", resolve));
      assert.equal(code, 0, err);
      assert.deepEqual(JSON.parse(out), [200, 200, 502], "loopback answered by the server, the outside name by the proxy");
      assert.deepEqual(direct.sort(), ["/fetch", "/get"]);
      assert.deepEqual(proxy.seen, [{ url: "http://outside.invalid/elsewhere", authorization: "Bearer test-only-not-a-token" }], "the proxy saw only the outside call");
    } finally {
      await new Promise((resolve) => local.close(resolve));
      await proxy.close();
    }
  });

  it("the openbots command keeps loopback off the proxy for itself and every program it starts", () => {
    const scratch = scratchDir("loopback-proxy-");
    const seenFile = path.join(scratch, "no-proxy.txt");
    // Read at the command's exit: what it set is what each program it starts inherits.
    const preload = path.join(scratch, "record.mjs");
    fs.writeFileSync(preload, `process.on("exit", () => process.getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(seenFile)}, String(process.env.NO_PROXY)));\n`);
    const result = spawnSync(process.execPath, ["--import", preload, BIN, "--version"], {
      env: { ...process.env, HTTPS_PROXY: "http://proxy.example:3128", NO_PROXY: "corp.example", no_proxy: "" },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(seenFile, "utf8"), `corp.example,${LOOPBACK}`);
  });
});

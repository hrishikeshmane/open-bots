#!/usr/bin/env node
// The simulator check for apps/bot-mobile with no tap tool: serves the app's dev-only QA driver
// (src/dev/qa.ts) one step at a time on 127.0.0.1:<port> and screenshots the simulator after each
// (xcrun simctl). Metro must run with EXPO_PUBLIC_OPENBOTS_QA_DRIVER=http://127.0.0.1:<port>.
//
//   node scripts/qa-driver.mjs --device <udid> --shots DIR --steps steps.json [--port 8099]
//
// steps.json: [{ "kind": "pair", "link": "…" } | { "kind": "pairFresh", "env": {…} } | { "kind": "open", "slug", "threadId" }
//   | { "kind": "send", "text" } | { "kind": "answer", "decision" } | { "kind": "back" | "hosts" | "bots" },
//   each with optional "wait" (ms before the shot, default 2500) and "shot" (a file name)]. `pairFresh` mints a
//   pairing link right before (`openbots --dev pair --json` with `env`, an isolated dev stack's: never the user's).
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { device: { type: "string" }, shots: { type: "string" }, steps: { type: "string" }, port: { type: "string", default: "8099" } } });
if (!values.device || !values.shots || !values.steps) throw new Error("usage: --device <udid> --shots DIR --steps steps.json");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const steps = JSON.parse(fs.readFileSync(values.steps, "utf8"));
fs.mkdirSync(values.shots, { recursive: true });

const shot = (name) => execFileSync("xcrun", ["simctl", "io", values.device, "screenshot", path.join(values.shots, name)], { stdio: "ignore" });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let pending = null;
let resolveDone = null;
const server = http.createServer((request, response) => {
  if (request.url === "/next") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(pending ?? { id: 0, kind: "idle" }));
    pending = null;
    return;
  }
  if (request.url === "/done" && request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      response.end("ok");
      resolveDone?.(JSON.parse(body));
    });
    return;
  }
  response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(Number(values.port), "127.0.0.1", resolve));

let id = 0;
for (const step of steps) {
  id += 1;
  let command = { ...step, id };
  if (step.kind === "pairFresh") {
    for (const port of [step.env.OPEN_BOTS_SERVER_PORT, step.env.OPEN_BOTS_CONTROL_PORT]) {
      if (["3773", "3774", "4773", "4779"].includes(String(port))) throw new Error(`port ${port} isn't an isolated stack's`);
    }
    const out = execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", "pair", "--json"], { env: { ...process.env, ...step.env }, encoding: "utf8" });
    command = { id, kind: "pair", link: JSON.parse(out.trim().split("\n").at(-1)).link };
  }
  if (command.kind !== "shot") {
    const done = new Promise((resolve) => (resolveDone = resolve));
    pending = command;
    const result = await Promise.race([done, sleep(15_000).then(() => ({ result: "timeout" }))]);
    process.stdout.write(`${id} ${step.kind}: ${result.result}\n`);
  }
  await sleep(step.wait ?? 2500);
  if (step.shot) shot(step.shot);
}
server.close();

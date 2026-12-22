// `openbots sessions --revoke <id>`: the browser's launcher key ends before its server session, and
// "signed out" is said from what the server lists afterwards. The stand-in server keeps its sessions
// and links in a file; while it ends a session it makes the browser a new link and sign-in when that
// browser's key still works (what a browser holding its key could do in that moment).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { createBrowsers } from "../src/control/browsers.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { createDevices } from "../src/control/devices.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli, plantStandInServer } from "./standInServer.mjs";

const PHONE = "dev_0123456789abcdef";
const session = (sessionId, label) => ({ sessionId, subject: "one-time-token", method: "bearer-access-token", client: { label, deviceType: "desktop", os: "Linux", browser: "Chrome" }, issuedAt: "2026-12-20T09:00:00.000Z", expiresAt: "2027-01-19T09:00:00.000Z", lastConnectedAt: null, connected: false });

/** A server CLI over `file`: `{ sessions, links, stuck: [ids it never ends], failLists: n (the n-th list and later fail), idle (its browsers make nothing), log }`. */
const SERVER = (file, browsersFile) => `const fs = require("node:fs");
const read = () => JSON.parse(fs.readFileSync(${JSON.stringify(file)}, "utf8"));
const state = read();
const [, kind, verb, id] = process.argv.slice(2);
state.log.push([kind, verb, ...(verb === "revoke" ? [id] : [])].join(" "));
let status = 0;
if (verb === "list") {
  state.lists = (state.lists ?? 0) + 1;
  if (state.failLists && state.lists >= state.failLists) { console.error("the database is locked"); status = 1; }
  else console.log(JSON.stringify(kind === "session" ? state.sessions : state.links));
} else if (verb === "revoke") {
  const all = kind === "session" ? "sessions" : "links";
  const key = kind === "session" ? "sessionId" : "id";
  const one = state[all].find((entry) => entry[key] === id);
  if (!state.stuck.includes(id)) state[all] = state[all].filter((entry) => entry[key] !== id);
  const browser = /^bot-web:(brw_[0-9a-f]{16})$/.exec(one?.client?.label ?? "")?.[1];
  const keyWorks = browser && fs.existsSync(${JSON.stringify(browsersFile)}) && JSON.parse(fs.readFileSync(${JSON.stringify(browsersFile)}, "utf8")).browsers.some((entry) => entry.id === browser);
  if (keyWorks && !state.idle) state.sessions.push({ ...one, sessionId: "made-with-its-key-" + state.sessions.length });
}
fs.writeFileSync(${JSON.stringify(file)}, JSON.stringify(state));
process.exit(status);
`;

function install(initial, extraEnv = {}) {
  const root = fs.realpathSync(scratchDir("openbots-cli-signout-"));
  const state = path.join(root, "state");
  const env = { ...baseEnv(), HOME: path.join(root, "home"), OPEN_BOTS_HOME: state, OPEN_BOTS_GLIBC_COMPAT: "0", ...extraEnv };
  fs.mkdirSync(env.HOME);
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: state } });
  const { controlDir } = controlPaths(layout, { home: env.HOME });
  fs.mkdirSync(layout.t3Home, { recursive: true });
  const file = path.join(root, "server.json");
  plantStandInServer(state, { auth: SERVER(file, path.join(controlDir, "browsers.json")) });
  const browsers = createBrowsers({ controlDir });
  const issued = browsers.issue({ agent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36", origin: "http://127.0.0.1:5174" }).browser.id;
  const label = `bot-web:${issued}`;
  const server = { stuck: [], links: [], log: [], ...initial(label) };
  fs.writeFileSync(file, JSON.stringify(server));
  return { controlDir, issued, browsers, now: () => JSON.parse(fs.readFileSync(file, "utf8")), revoke: (id) => cli(["sessions", "--revoke", id], env) };
}
const ids = (list) => list.map((one) => one.sessionId);

describe("openbots sessions --revoke", () => {
  it("ends the browser's key before its session, so no new sign-in is made in between; its unused link goes too", async () => {
    const box = install((label) => ({ sessions: [session("lost", label), session("other", "bot-web")], links: [{ id: "link", label }, { id: "someone-else", label: "bot-web" }] }));
    const said = await box.revoke("lost");
    assert.equal(said.status, 0, said.stderr);
    assert.match(said.stdout, /revoked session lost: that browser is signed out/);
    assert.deepEqual(box.browsers.list(), [], "its key is ended");
    assert.deepEqual(ids(box.now().sessions), ["other"]);
    assert.ok(!box.now().log.some((line) => line.includes("made-with-its-key")), `no sign-in was made meanwhile: ${box.now().log.join(", ")}`);
    assert.deepEqual(box.now().links.map((link) => link.id), ["someone-else"]);
  });

  it("another sign-in of the same browser goes with it, and nobody else's", async () => {
    const box = install((label) => ({ sessions: [session("lost", label), session("lost-again", label), session("plain", "bot-web")] }));
    assert.equal((await box.revoke("lost")).status, 0);
    assert.deepEqual(ids(box.now().sessions), ["plain"]);
    assert.equal((await box.revoke("plain")).status, 0, "a browser from before per-browser keys");
    assert.deepEqual(box.now().sessions, []);
  });

  it("a session the server still lists is never said to be signed out", async () => {
    const box = install((label) => ({ sessions: [session("lost", label)], stuck: ["lost"] }));
    const said = await box.revoke("lost");
    assert.equal(said.status, 1);
    assert.equal(said.stdout, "");
    assert.match(said.stderr, /session lost's browser is still signed in: the server was told to end it and still lists session lost\. Run this again\./);
    assert.match(said.stderr, /\bSERVER_COMMAND_FAILED\b/);
  });

  it("no answer after the ending is said as not known", async () => {
    const box = install((label) => ({ sessions: [session("lost", label)], failLists: 2 }));
    const said = await box.revoke("lost");
    assert.equal(said.status, 1);
    assert.equal(said.stdout, "");
    assert.match(said.stderr, /session lost may still be signed in: /);
    assert.deepEqual(box.browsers.list(), [], "its key is ended all the same");
  });

  it("a key that can't be ended is said, and the session is ended all the same", async () => {
    const preload = path.join(scratchDir("openbots-cli-signout-"), "no-key-writes.mjs");
    fs.writeFileSync(
      preload,
      `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const real = fs.renameSync;
fs.renameSync = (from, to) => {
  if (String(to).endsWith("browsers.json")) throw Object.assign(new Error("EIO: i/o error"), { code: "EIO" });
  return real(from, to);
};
syncBuiltinESMExports();
`,
    );
    const box = install((label) => ({ sessions: [session("lost", label)], idle: true }), { NODE_OPTIONS: `--import ${preload}` });
    const said = await box.revoke("lost");
    assert.equal(said.status, 1);
    assert.equal(said.stdout, "");
    assert.match(said.stderr, /session lost is ended, but that browser isn't signed out\. That browser's key to OpenBots on this computer still works \(EIO: i\/o error\)/);
    assert.equal(box.browsers.list().length, 1, "its key still works");
    assert.deepEqual(box.now().sessions, [], "its session is ended");
    // The same, with a browser that uses its key meanwhile: both are said.
    const busy = install((label) => ({ sessions: [session("lost", label)] }), { NODE_OPTIONS: `--import ${preload}` });
    assert.match((await busy.revoke("lost")).stderr, /still signed in: .* Run this again\. That browser's key to OpenBots on this computer still works/);
  });

  it("sends a paired phone to `devices --revoke`, and ends what is left of one that isn't paired any more", async () => {
    const box = install(() => ({ sessions: [session("s-gone", `openbots-device:${PHONE}`)] }));
    const devices = createDevices({ controlDir: box.controlDir });
    const { device } = devices.claim({ code: devices.mintCode().code, label: "Pixel", origin: "https://box.example" });
    const file = box.now();
    fs.writeFileSync(path.join(path.dirname(path.dirname(box.controlDir)), "server.json"), JSON.stringify({ ...file, sessions: [...file.sessions, session("s-phone", `openbots-device:${device.id}`)] }));
    const refused = await box.revoke("s-phone");
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, new RegExp(`session s-phone is phone ${device.id}'s: .*devices --revoke ${device.id}`));
    const ended = await box.revoke("s-gone");
    assert.equal(ended.status, 0, ended.stderr);
    assert.match(ended.stdout, /that phone is signed out/);
    assert.deepEqual(ids(box.now().sessions), ["s-phone"]);
  });
});

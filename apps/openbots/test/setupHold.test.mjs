// `openbots setup` run again while a Bot replies (setup.mjs setUpBots): the server ends every reply of
// an instance it rewrites, so an update the launcher holds for it (its answer's `instanceWaits`; the
// rule is providerPickup.mjs's, held in providerPickup.test.mjs) is left to the launcher.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { recordLauncher } from "../src/control/door.mjs";
import { writeOwnerProviderNames } from "../src/control/sandboxProviderEnv.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { importKit } from "../src/kit.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { setUpBots } from "../src/setup.mjs";
import { scratchDir } from "./scratch.mjs";

const kit = await importKit("t3-adapter/botsInstance");

describe("setup again while a Bot replies", () => {
  const root = fs.realpathSync(scratchDir("openbots-setup-hold-"));
  const home = path.join(root, "user");
  fs.mkdirSync(home, { recursive: true });
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state"), OPEN_BOTS_DEDICATED_HOME: "0" } });
  const paths = controlPaths(layout, { home, env: {} });
  const settingsFile = path.join(layout.t3Home, "userdata", "settings.json");
  const ownerSettings = path.join(root, "owner-claude-settings.json");
  const owner = (vars) => fs.writeFileSync(ownerSettings, JSON.stringify({ env: vars }));
  const PATH = { name: "PATH", value: "/usr/bin:/bin" };
  const before_ = process.env.OPEN_BOTS_CLAUDE_SETTINGS;
  let launcher;
  let calls;
  let waits;

  /** claude-bots as the server's settings hold it. */
  const instance = (environment, over = {}) => {
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify({ providerInstances: { "claude-bots": { ...kit.botsProviderInstanceConfig(paths.claudeBotsDir, environment, true), ...over } } }));
  };
  let answered;
  const setup = async (server = {}) => {
    const changes = [];
    const t3 = {
      upsertProviderInstance: (id, value) => (calls.push({ upsert: id, names: (value.environment ?? []).map((entry) => entry.name).toSorted() }), Promise.resolve()),
      refreshProvider: (id) => (calls.push({ refresh: id }), Promise.resolve()),
      providers: Promise.resolve([]),
      ...server,
    };
    const result = await setUpBots(
      {
        layout: { ...layout, userHome: home },
        ports: { control: launcher.address().port },
        t3Url: "http://127.0.0.1:9",
        verifyTargets: async () => {},
        t3Cli: (args) => (args[2] === "issue" ? JSON.stringify({ sessionId: "s", token: "t".repeat(40), scopes: [] }) : ""),
        loadScriptClient: async () => ({ withT3Script: async (_options, body) => body(t3) }),
      },
      paths,
      { changes, waitMs: 0 },
    );
    assert.equal(result.problem, null, "setup's step went through");
    answered = result.signedIn;
    return changes;
  };
  const upserts = () => calls.filter((call) => call.upsert);

  before(async () => {
    process.env.OPEN_BOTS_CLAUDE_SETTINGS = ownerSettings;
    ensureControlToken(paths.controlDir);
    launcher = http.createServer((request, response) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ configDir: paths.claudeBotsDir, providerEnvironment: [PATH], ...(waits === null ? {} : { instanceWaits: waits }) })));
    await new Promise((resolve) => launcher.listen(0, "127.0.0.1", resolve));
    // As the launcher API does: setup sends its key to no other program (door.mjs).
    recordLauncher(paths.controlDir, launcher.address().port);
  });
  after(async () => {
    if (before_ === undefined) delete process.env.OPEN_BOTS_CLAUDE_SETTINGS;
    else process.env.OPEN_BOTS_CLAUDE_SETTINGS = before_;
    await new Promise((resolve) => launcher.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });
  beforeEach(() => {
    calls = [];
    waits = true;
    writeOwnerProviderNames(paths.controlDir, []);
  });

  it("leaves an update the launcher holds to the launcher, probing nothing", async () => {
    owner({ AWS_REGION: "eu-west-1" });
    instance([PATH]);
    assert.deepEqual(await setup(), [], "setup says it changed nothing");
    assert.deepEqual(calls, []);
  });

  it("writes it now when the launcher holds nothing, or is an older one that doesn't say", async () => {
    owner({ AWS_REGION: "eu-west-1" });
    instance([PATH]);
    for (const answer of [false, null]) {
      calls = [];
      waits = answer;
      assert.deepEqual(await setup(), ["Bots' instance"]);
      assert.deepEqual(upserts(), [{ upsert: "claude-bots", names: ["AWS_REGION", "PATH"] }]);
    }
  });

  it("says not signed in when the server's check says so, also when that check took all the time setup waits", async () => {
    owner({});
    for (const [authStatus, says] of [["unauthenticated", false], ["authenticated", true]]) {
      fs.rmSync(settingsFile, { force: true });
      // As the server does it: a refresh ends once its check has. The time setup waits here is 0.
      const row = { instanceId: "claude-bots", enabled: true, authStatus: "unknown", checkedAt: "2026-01-01T00:00:00.000Z" };
      const server = {
        refreshProvider: async () => {
          const checkedAt = new Date().toISOString();
          await new Promise((resolve) => setTimeout(resolve, 20));
          Object.assign(row, { authStatus, checkedAt });
        },
        get providers() {
          return Promise.resolve([row]);
        },
      };
      await setup(server);
      assert.equal(answered, says, authStatus);
    }
    // A check from before it asked is an old answer: nothing is said.
    fs.rmSync(settingsFile, { force: true });
    await setup({ providers: Promise.resolve([{ instanceId: "claude-bots", enabled: true, authStatus: "unauthenticated", checkedAt: "2026-01-01T00:00:00.000Z" }]) });
    assert.equal(answered, null);
  });

  it("takes a variable away: one the owner's settings dropped, or changed", async () => {
    waits = false;
    writeOwnerProviderNames(paths.controlDir, ["AWS_REGION"]);
    owner({});
    instance([PATH, { name: "AWS_REGION", value: "eu-west-1" }]);
    await setup();
    assert.deepEqual(upserts(), [{ upsert: "claude-bots", names: ["PATH"] }]);
    calls = [];
    owner({ AWS_REGION: "us-east-1" });
    await setup();
    assert.equal(upserts().length, 1, "a changed value");
  });

  it("writes at once what is not the environment's, whatever the launcher holds: an instance off or on another folder, none yet", async () => {
    owner({});
    instance([PATH], { enabled: false });
    await setup();
    instance([PATH], { config: { homePath: "/elsewhere" } });
    await setup();
    fs.writeFileSync(settingsFile, JSON.stringify({ providerInstances: {} }));
    await setup();
    assert.equal(upserts().length, 3);
  });

  it("keeps the variables the owner set on the instance themselves", async () => {
    owner({ AWS_REGION: "eu-west-1" });
    instance([PATH, { name: "MY_OWN", value: "1" }]);
    waits = false;
    await setup();
    assert.deepEqual(upserts(), [{ upsert: "claude-bots", names: ["AWS_REGION", "MY_OWN", "PATH"] }]);
  });
});

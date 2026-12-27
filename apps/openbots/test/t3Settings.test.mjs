import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import {
  agentBrowserStatus,
  BOTS_TEXT_GENERATION,
  botsTextGenerationModel,
  builtInInstanceHomes,
  builtInInstancesStatus,
  CODEX_ENVIRONMENT_NAMES,
  launcherT3Settings,
  readT3Settings,
  textGenerationFallback,
  textGenerationStatus,
  withManagedEnvironment,
  pinnedSettingsStatus,
  pinSettingsOff,
  pinnedOffHistory,
  pinnedOffLogLine,
  pinSettingsTick,
  watchSettings,
  recordPinnedOff,
} from "../src/t3Settings.mjs";
import { until } from "./until.mjs";
import { botsModelsInfo } from "../src/control/botsSettingsState.mjs";

const fakeAgent = { commandPath: "/usr/bin/node", commandArgs: ["/repo/packages/fake-agent/src/main.ts"] };
const botsInstance = { driver: "claudeAgent", displayName: "Bots (Claude)", enabled: true, environment: [{ name: "PATH", value: "/s/tools/bin:/usr/bin" }], config: { homePath: "/s/claude-bots", idleCompaction: "beforeCacheExpires" } };

const homes = builtInInstanceHomes("/s/t3/builtin-homes");
const offBuiltIns = { codex: { driver: "codex", enabled: false, config: { homePath: "/s/t3/builtin-homes/codex" } }, claudeAgent: { driver: "claudeAgent", enabled: false, config: { homePath: "/s/t3/builtin-homes/claudeAgent" } } };

describe("the T3 settings the launcher writes", () => {
  it("pins T3's text generation to claude-bots on a cheap model, in prod, and keeps everything else but the built-in instances", () => {
    const user = {
      textGenerationModelSelection: { instanceId: "codex", model: "gpt-6-luna", options: [{ id: "reasoningEffort", value: "low" }] },
      providerInstances: { codex: { driver: "codex", enabled: true }, "claude-bots": botsInstance, "claude-work": { driver: "claudeAgent", enabled: true, config: { homePath: "~/.claude-work" } } },
      defaultModelSelection: { instanceId: "codex", model: "gpt-6" },
      sourceControlWriterModelSelection: null,
      projectSettingsOverrides: { p1: { defaultRuntimeMode: "approval-required" } },
    };
    const next = launcherT3Settings(user, { builtInHomes: homes });
    assert.deepEqual(next.textGenerationModelSelection, { instanceId: "claude-bots", model: "claude-haiku-5-5" });
    assert.deepEqual(BOTS_TEXT_GENERATION, { instanceId: "claude-bots", model: "claude-haiku-5-5" });
    // Prod: T3's built-in codex and claudeAgent off on their own empty homes; claude-bots and a user's own instance untouched.
    assert.deepEqual(next.providerInstances, { ...offBuiltIns, "claude-bots": botsInstance, "claude-work": user.providerInstances["claude-work"] });
    assert.deepEqual(next.defaultModelSelection, user.defaultModelSelection);
    assert.deepEqual(next.projectSettingsOverrides, user.projectSettingsOverrides);
    assert.equal(next.sourceControlWriterModelSelection, null);
    // Pure: the input is unchanged.
    assert.equal(user.textGenerationModelSelection.instanceId, "codex");
    assert.equal(user.providerInstances.codex.enabled, true);
    // A missing or odd file starts from nothing but the launcher's keys.
    for (const empty of [undefined, null, [], "x"]) {
      assert.deepEqual(launcherT3Settings(empty, { builtInHomes: homes }), { providerInstances: offBuiltIns, autoResumeLimitedThreads: true, continueThreadsAfterServerUpdate: false, textGenerationModelSelection: { ...BOTS_TEXT_GENERATION }, enableAgentBrowserAccess: false, enableProviderUpdateChecks: false, promptSuggestionsEnabled: false, guestSharingEnabled: false, workflowsEnabled: false });
    }
  });

  it("resumes a run the plan's limit stopped once it resets, and compacts a long idle Bot chat before its cache expires, unless the file says otherwise", () => {
    const old = { ...botsInstance, config: { homePath: "/s/claude-bots" } };
    const next = launcherT3Settings({ providerInstances: { "claude-bots": old } }, { builtInHomes: homes });
    assert.equal(next.autoResumeLimitedThreads, true);
    assert.deepEqual(next.providerInstances["claude-bots"].config, { homePath: "/s/claude-bots", idleCompaction: "beforeCacheExpires" });
    assert.deepEqual(launcherT3Settings({ providerInstances: { "claude-bots": { ...old, config: { homePath: "/s/claude-bots", idleCompaction: "default" } } } }, { builtInHomes: homes }).providerInstances["claude-bots"].config.idleCompaction, "beforeCacheExpires");
    // The owner's own choices stay.
    const chosen = launcherT3Settings({ autoResumeLimitedThreads: false, providerInstances: { "claude-bots": { ...old, config: { homePath: "/s/claude-bots", idleCompaction: "off" } } } }, { builtInHomes: homes });
    assert.equal(chosen.autoResumeLimitedThreads, false);
    assert.equal(chosen.providerInstances["claude-bots"].config.idleCompaction, "off");
    // No claude-bots, none invented.
    assert.equal("claude-bots" in launcherT3Settings({}, { builtInHomes: homes }).providerInstances, false);
  });

  it("keeps the computer awake while Bots work only where that works here: off where the sleep inhibitor is refused, back on where it works, left alone when not asked", () => {
    for (const dev of [null, { fakeAgent: { commandPath: "/node", commandArgs: ["/fake.ts"] } }]) {
      for (const before of [{}, { keepAwakeWhileAgentsWork: true }, { keepAwakeWhileAgentsWork: false }]) {
        assert.equal(launcherT3Settings(before, { dev, builtInHomes: homes, keepAwake: false }).keepAwakeWhileAgentsWork, false, JSON.stringify({ dev, before }));
        assert.equal(launcherT3Settings(before, { dev, builtInHomes: homes, keepAwake: true }).keepAwakeWhileAgentsWork, true, JSON.stringify({ dev, before }));
        assert.equal(launcherT3Settings(before, { dev, builtInHomes: homes }).keepAwakeWhileAgentsWork, before.keepAwakeWhileAgentsWork, JSON.stringify({ dev, before }));
      }
    }
  });

  it("never lets the server start a turn by itself after a restart, in dev and prod, whatever the file or a project said (qa-fresh Q-05)", () => {
    for (const dev of [null, { fakeAgent: { commandPath: "/node", commandArgs: ["/fake.ts"] } }]) {
      for (const before of [{}, { continueThreadsAfterServerUpdate: true }]) assert.equal(launcherT3Settings(before, { dev, builtInHomes: homes }).continueThreadsAfterServerUpdate, false, JSON.stringify({ dev, before }));
    }
    const projects = { p1: { continueThreadsAfterServerUpdate: true, defaultRuntimeMode: "approval-required" }, p2: { defaultRuntimeMode: "full-access" } };
    const next = launcherT3Settings({ projectSettingsOverrides: projects }, { builtInHomes: homes });
    assert.deepEqual(next.projectSettingsOverrides, { p1: { continueThreadsAfterServerUpdate: false, defaultRuntimeMode: "approval-required" }, p2: projects.p2 });
    assert.equal(projects.p1.continueThreadsAfterServerUpdate, true);
  });

  it("writes the built-ins off in dev, dev --with-claude and prod, whatever they were, dropping their config", () => {
    const user = {
      providerInstances: {
        codex: { driver: "codex", enabled: true, displayName: "Mine", config: { homePath: "", shadowHomePath: "~/.codex-t3/personal", setupMode: "managed", binaryPath: "/opt/codex" } },
        claudeAgent: { driver: "claudeAgent", config: { enabled: true, homePath: "~/.claude", launchArgs: "--chrome" } },
      },
    };
    for (const dev of [null, { withClaude: false, fakeAgent }, { withClaude: true, fakeAgent }]) {
      const next = launcherT3Settings(user, { dev, builtInHomes: homes });
      assert.deepEqual(next.providerInstances.codex, offBuiltIns.codex, JSON.stringify(dev));
      assert.deepEqual(next.providerInstances.claudeAgent, offBuiltIns.claudeAgent, JSON.stringify(dev));
      assert.deepEqual(builtInInstancesStatus(next, { homes }).warning, null, JSON.stringify(dev));
    }
    // No homes given: still off, with no config at all (so no shadow home, no managed setup).
    const bare = launcherT3Settings(user);
    assert.deepEqual(bare.providerInstances.codex, { driver: "codex", enabled: false });
    assert.deepEqual(bare.providerInstances.claudeAgent, { driver: "claudeAgent", enabled: false });
  });

  it("turns off a project override that turns a built-in back on, and leaves every other override alone", () => {
    const overrides = {
      p1: { defaultRuntimeMode: "approval-required", providerInstances: { claudeAgent: { enabled: true }, "claude-bots": { enabled: true } } },
      p2: { providerInstances: { codex: { enabled: true }, claudeAgent: { enabled: false } } },
      p3: { providerInstances: { "claude-work": { enabled: true } } },
      p4: null,
    };
    const next = launcherT3Settings({ projectSettingsOverrides: overrides }, { builtInHomes: homes });
    assert.deepEqual(next.projectSettingsOverrides, {
      p1: { defaultRuntimeMode: "approval-required", providerInstances: { claudeAgent: { enabled: false }, "claude-bots": { enabled: true } } },
      p2: { providerInstances: { codex: { enabled: false }, claudeAgent: { enabled: false } } },
      p3: overrides.p3,
      p4: null,
    });
    assert.equal(overrides.p1.providerInstances.claudeAgent.enabled, true);
    // Nothing to change: the same object back.
    const quiet = { p1: { providerInstances: { codex: { enabled: false } } } };
    assert.equal(launcherT3Settings({ projectSettingsOverrides: quiet }).projectSettingsOverrides, quiet);
  });

  it("dev: the fake agent is the default; claude-bots is off without --with-claude", () => {
    const next = launcherT3Settings({ providerInstances: { "claude-bots": botsInstance, "fake-wt-1a2b": { driver: "acpRegistry", enabled: true } } }, { dev: { withClaude: false, fakeAgent }, builtInHomes: homes });
    assert.deepEqual(next.defaultModelSelection, { instanceId: "fake", model: "default" });
    assert.equal(next.providerInstances.fake.enabled, true);
    assert.equal(next.providerInstances.fake.driver, "acpRegistry");
    assert.deepEqual(next.providerInstances.fake.config, { source: "local", commandPath: "/usr/bin/node", commandArgs: ["/repo/packages/fake-agent/src/main.ts"] });
    assert.deepEqual(next.providerInstances.codex, offBuiltIns.codex);
    assert.deepEqual(next.providerInstances.claudeAgent, offBuiltIns.claudeAgent);
    // The bots instance keeps its config and environment, only switched off (RC-08: fake QA must not make real calls).
    assert.deepEqual(next.providerInstances["claude-bots"], { ...botsInstance, enabled: false });
    // A worktree's own fake agent stays.
    assert.deepEqual(next.providerInstances["fake-wt-1a2b"], { driver: "acpRegistry", enabled: true });
    // Titles go to the fake instance, which writes none: T3 does not check that claude-bots is on (RC2-04).
    assert.deepEqual(next.textGenerationModelSelection, { instanceId: "fake", model: "default" });
    const status = textGenerationStatus(next);
    assert.equal(status.instanceId, "fake");
    assert.equal(status.warning, null, "no warning: no model runs, nothing leaves the bots instance");
    assert.equal(textGenerationFallback(next), null, "and nothing to fall back to: the built-ins are off");
    // A project moving it to an unhardened instance still warns.
    assert.match(textGenerationStatus({ ...next, projectSettingsOverrides: { p1: { textGenerationModelSelection: { instanceId: "codex", model: "m" } } } }).warning, /1 project move/);
    // With --with-claude (and in prod) it is the bots instance again.
    assert.deepEqual(launcherT3Settings(next, { dev: { withClaude: true, fakeAgent }, builtInHomes: homes }).textGenerationModelSelection, BOTS_TEXT_GENERATION);
    assert.deepEqual(launcherT3Settings(next, { builtInHomes: homes }).textGenerationModelSelection, BOTS_TEXT_GENERATION);
  });

  it("dev: an existing codex-bots is on only with --with-codex (the user's codex stays off); none is invented", () => {
    const codexBots = { driver: "codex", displayName: "Bots (Codex)", enabled: true, config: { homePath: "/s/codex-bots", launchArgs: "--strict-config" } };
    const off = launcherT3Settings({ providerInstances: { "codex-bots": codexBots } }, { dev: { withClaude: false, fakeAgent } });
    assert.deepEqual(off.providerInstances["codex-bots"], { ...codexBots, enabled: false });
    const on = launcherT3Settings({ providerInstances: { "codex-bots": { ...codexBots, enabled: false } } }, { dev: { withClaude: false, withCodex: true, fakeAgent } });
    assert.deepEqual(on.providerInstances["codex-bots"], codexBots);
    assert.equal(on.providerInstances.codex.enabled, false);
    assert.equal(Object.hasOwn(launcherT3Settings({}, { dev: { withCodex: true, fakeAgent } }).providerInstances, "codex-bots"), false);
    // Prod never toggles it.
    assert.deepEqual(launcherT3Settings({ providerInstances: { "codex-bots": codexBots } }).providerInstances["codex-bots"], codexBots);
  });

  it("refreshes codex-bots' managed environment at start (PATH, the home pointers, the host's extra environment) and keeps its own variables", async () => {
    const { CODEX_MANAGED_ENV_NAMES } = await import("../src/control/codexBotsConfig.mjs");
    assert.deepEqual([...CODEX_ENVIRONMENT_NAMES], [...CODEX_MANAGED_ENV_NAMES]);
    const env = { OPEN_BOTS_HOME_POINTERS: "WRAPPER_HOME=.wrapper", OPEN_BOTS_PROVIDER_ENV: "WRAPPER_SKIP_SETUP=1" };
    const codexBots = { driver: "codex", enabled: true, environment: [{ name: "PATH", value: "/old" }, { name: "MY_VAR", value: "1" }, { name: "WRAPPER_HOME", value: "/stale" }], config: { homePath: "/s/codex-bots" } };
    const fresh = [{ name: "PATH", value: "/new" }, { name: "WRAPPER_SKIP_SETUP", value: "1" }, { name: "WRAPPER_HOME", value: "/home/u/.wrapper" }, { name: "NOT_MANAGED", value: "x" }];
    const next = launcherT3Settings({ providerInstances: { "codex-bots": codexBots } }, { codexEnvironment: fresh, env });
    assert.deepEqual(next.providerInstances["codex-bots"].environment, [
      { name: "MY_VAR", value: "1" },
      { name: "PATH", value: "/new" },
      { name: "WRAPPER_SKIP_SETUP", value: "1" },
      { name: "WRAPPER_HOME", value: "/home/u/.wrapper" },
    ]);
    // Without the host's variables set, their names are the user's own again.
    assert.deepEqual(launcherT3Settings({ providerInstances: { "codex-bots": codexBots } }, { codexEnvironment: fresh, env: {} }).providerInstances["codex-bots"].environment, [
      { name: "MY_VAR", value: "1" },
      { name: "WRAPPER_HOME", value: "/stale" },
      { name: "PATH", value: "/new" },
    ]);
    // No codex-bots, nothing invented.
    assert.equal(Object.hasOwn(launcherT3Settings({}, { codexEnvironment: fresh, env }).providerInstances, "codex-bots"), false);
  });

  it("text generation on codex-bots is a hardened selection, not a finding", () => {
    const status = textGenerationStatus({ textGenerationModelSelection: { instanceId: "codex-bots", model: "openai.gpt-5.6-luna" }, providerInstances: { "codex-bots": { driver: "codex", enabled: true } } });
    assert.equal(status.botsInstance, true);
    assert.equal(status.warning, null);
  });

  it("dev --with-claude: only an existing claude-bots goes on (never T3's built-in claudeAgent); no claude-bots is invented", () => {
    const on = launcherT3Settings({ providerInstances: { "claude-bots": { ...botsInstance, enabled: false } } }, { dev: { withClaude: true, fakeAgent }, builtInHomes: homes });
    assert.deepEqual(on.providerInstances.claudeAgent, offBuiltIns.claudeAgent);
    assert.deepEqual(on.providerInstances.codex, offBuiltIns.codex);
    assert.equal(on.providerInstances["claude-bots"].enabled, true);
    assert.deepEqual(on.providerInstances["claude-bots"].config, botsInstance.config);
    const fresh = launcherT3Settings({}, { dev: { withClaude: true, fakeAgent } });
    assert.equal(Object.hasOwn(fresh.providerInstances, "claude-bots"), false);
    assert.equal(fresh.providerInstances.claudeAgent.enabled, false);
    const freshOff = launcherT3Settings({}, { dev: { withClaude: false, fakeAgent } });
    assert.equal(Object.hasOwn(freshOff.providerInstances, "claude-bots"), false);
  });
});

describe("the bots instance's managed environment, refreshed at every start (FOUNDATION §11h)", () => {
  const managed = [
    { name: "PATH", value: "/s/tools/bin:/usr/bin:/u/.wrapper/bin" },
    { name: "AWS_CONFIG_FILE", value: "/u/.aws/config" },
    { name: "TMPDIR", value: "/s/bot-tmp" },
  ];

  it("replaces every managed name and keeps the user's own variables and secrets", () => {
    const current = [
      { name: "PATH", value: "/old" },
      { name: "AWS_SHARED_CREDENTIALS_FILE", value: "/gone/credentials" },
      { name: "MY_FLAG", value: "x" },
      { name: "MY_TOKEN", value: "", sensitive: true },
    ];
    assert.deepEqual(withManagedEnvironment(current, managed), [{ name: "MY_FLAG", value: "x" }, { name: "MY_TOKEN", value: "", sensitive: true }, ...managed]);
    assert.deepEqual(withManagedEnvironment(undefined, managed), managed);
    // A name the launcher does not manage is never added from the managed list.
    assert.deepEqual(withManagedEnvironment([], [{ name: "HOME", value: "/u" }]), []);
  });

  it("applies to an existing claude-bots only, in dev and prod, and leaves every other instance alone", () => {
    for (const dev of [null, { withClaude: true, fakeAgent }]) {
      const next = launcherT3Settings({ providerInstances: { "claude-bots": botsInstance, "claude-work": { driver: "claudeAgent", environment: [{ name: "PATH", value: "/mine" }] } } }, { dev, botsEnvironment: managed });
      assert.deepEqual(next.providerInstances["claude-bots"].environment, managed, JSON.stringify(dev));
      assert.deepEqual(next.providerInstances["claude-bots"].config, botsInstance.config);
      assert.deepEqual(next.providerInstances["claude-work"].environment, [{ name: "PATH", value: "/mine" }]);
    }
    assert.equal(Object.hasOwn(launcherT3Settings({}, { botsEnvironment: managed }).providerInstances, "claude-bots"), false);
    // Without one (older callers), the instance's environment is as it was.
    assert.deepEqual(launcherT3Settings({ providerInstances: { "claude-bots": botsInstance } }).providerInstances["claude-bots"], botsInstance);
  });
});

describe("T3's built-in instances (readiness)", () => {
  it("are quiet as the launcher writes them", () => {
    const status = builtInInstancesStatus(launcherT3Settings({}, { builtInHomes: homes }), { homes });
    assert.deepEqual(status, {
      instances: [
        { instanceId: "codex", enabled: false, configured: true, isolated: true },
        { instanceId: "claudeAgent", enabled: false, configured: true, isolated: true },
      ],
      projectOverrides: [],
      warning: null,
    });
    assert.deepEqual(builtInInstancesStatus(null), { instances: [], projectOverrides: [], warning: null });
  });

  it("count an instance T3 runs by default (no entry) as on, on the user's own home", () => {
    const status = builtInInstancesStatus({}, { homes });
    assert.deepEqual(status.instances.map((entry) => [entry.instanceId, entry.enabled, entry.configured, entry.isolated]), [
      ["codex", true, false, false],
      ["claudeAgent", true, false, false],
    ]);
    assert.match(status.warning, /The server's built-in Codex and Claude instances are on: the server checks them with your own ~\/\.codex and ~\/\.claude/);
    assert.match(status.warning, /Restart the launcher/);
  });

  it("warn when T3's UI turned one back on, saying whose home it runs on", () => {
    const launched = launcherT3Settings({}, { builtInHomes: homes });
    // Re-enabled in T3's UI: the launcher's empty home stays.
    const reEnabled = { ...launched, providerInstances: { ...launched.providerInstances, claudeAgent: { ...launched.providerInstances.claudeAgent, enabled: true } } };
    const isolated = builtInInstancesStatus(reEnabled, { homes });
    assert.deepEqual(isolated.instances[1], { instanceId: "claudeAgent", enabled: true, configured: true, isolated: true });
    assert.match(isolated.warning, /Claude instance is on \(in the empty home the launcher gave it, not your own\)/);
    // …or with its home cleared too, or pointed at ~/.claude.
    for (const config of [{}, { homePath: "" }, { homePath: "~/.claude" }, { homePath: "/s/elsewhere" }]) {
      const exposed = builtInInstancesStatus({ providerInstances: { ...launched.providerInstances, claudeAgent: { driver: "claudeAgent", enabled: true, config } } }, { homes });
      assert.equal(exposed.instances[1].isolated, false, JSON.stringify(config));
      assert.match(exposed.warning, /built-in Claude instance is on: the server checks it with your own ~\/\.claude/);
    }
    // An explicit false on the envelope or in the config wins, as in T3.
    for (const entry of [{ driver: "codex", enabled: false, config: { enabled: true, homePath: homes.codex } }, { driver: "codex", enabled: true, config: { enabled: false, homePath: homes.codex } }, { driver: "codex", config: { enabled: false, homePath: homes.codex } }]) {
      assert.equal(builtInInstancesStatus({ providerInstances: { ...launched.providerInstances, codex: entry } }, { homes }).instances[0].enabled, false, JSON.stringify(entry));
    }
    assert.equal(builtInInstancesStatus({ providerInstances: { ...launched.providerInstances, codex: { driver: "codex", config: { homePath: homes.codex } } } }, { homes }).instances[0].enabled, true);
  });

  it("warn on project overrides that turn one on, and on an off one still on the user's home", () => {
    const launched = launcherT3Settings({}, { builtInHomes: homes });
    const overridden = builtInInstancesStatus({ ...launched, projectSettingsOverrides: { p2: { providerInstances: { codex: { enabled: true }, claudeAgent: { enabled: true } } }, p1: { providerInstances: { claudeAgent: { enabled: true }, "claude-bots": { enabled: true } } }, p3: null } }, { homes });
    assert.deepEqual(overridden.projectOverrides, [
      { projectId: "p1", instanceId: "claudeAgent" },
      { projectId: "p2", instanceId: "claudeAgent" },
      { projectId: "p2", instanceId: "codex" },
    ]);
    assert.match(overridden.warning, /3 project overrides turn the server's built-in Claude and Codex back on/);
    // Off, but an older launcher (or a hand edit) left no home: T3's usage reader reads ~/.claude/projects.
    const old = builtInInstancesStatus({ providerInstances: { codex: { driver: "codex", enabled: false }, claudeAgent: { driver: "claudeAgent", enabled: false } } }, { homes });
    assert.deepEqual(old.instances.map((entry) => entry.isolated), [false, false]);
    assert.match(old.warning, /The server's built-in Codex and Claude are off but still point at your own ~\/\.codex and ~\/\.claude/);
    // Without the expected homes, any home of its own counts.
    assert.equal(builtInInstancesStatus({ providerInstances: { codex: { driver: "codex", enabled: false, config: { homePath: "/x" } }, claudeAgent: { driver: "claudeAgent", enabled: false, config: { homePath: "/y" } } } }).warning, null);
  });
});
describe("the title model: the host's own Haiku, else the newest cheapest that resolves on this host", () => {
  const restricted = (available, hostHaiku = null) => ({ restricted: true, available, source: "modelOverrides", hostHaiku });

  it("is Haiku 5.5 when every model resolves, and the newest Haiku when listed: never Haiku 4.5 before it (FI-02)", () => {
    for (const models of [null, undefined, { restricted: false, available: [] }, restricted(["claude-opus-5-5", "claude-haiku-4-5", "claude-sonnet-5-5", "claude-haiku-5-5"])]) {
      assert.equal(botsTextGenerationModel(models), "claude-haiku-5-5", JSON.stringify(models));
    }
    // A host's list (a wrapper's overrides): 4.5 is listed first, 5.5 is picked.
    assert.equal(botsTextGenerationModel(restricted(["claude-haiku-4-5", "claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5"])), "claude-haiku-5-5");
    // Haiku 4.5 only when it is the only Haiku.
    assert.equal(botsTextGenerationModel(restricted(["claude-haiku-4-5", "claude-sonnet-5-5"])), "claude-haiku-4-5");
  });

  it("prefers the host's default Haiku (ANTHROPIC_DEFAULT_HAIKU_MODEL) when it resolves", () => {
    assert.equal(botsTextGenerationModel(restricted(["claude-haiku-4-5", "claude-haiku-5-5", "claude-haiku-6"], "claude-haiku-5-5")), "claude-haiku-5-5");
    // Not listed: ignored (an unlisted model would run Opus).
    assert.equal(botsTextGenerationModel(restricted(["claude-haiku-4-5", "claude-sonnet-5-5"], "claude-haiku-5-5")), "claude-haiku-4-5");
    assert.equal(botsTextGenerationModel({ restricted: false, available: [], hostHaiku: "claude-haiku-6" }), "claude-haiku-6");
  });

  it("picks another Haiku, then a Sonnet, then anything, the plain id before its 1M variant", () => {
    assert.equal(botsTextGenerationModel(restricted(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"])), "claude-haiku-5-5");
    // Newest first within a family: Sonnet 5.5 before 4.6 (and before its own 1M variant).
    assert.equal(botsTextGenerationModel(restricted(["claude-opus-5-5[1m]", "claude-sonnet-5-5[1m]", "claude-sonnet-5-5", "claude-sonnet-4-6"])), "claude-sonnet-5-5");
    assert.equal(botsTextGenerationModel(restricted(["claude-opus-5-5[1m]", "claude-opus-5-5"])), "claude-opus-5-5");
    assert.equal(botsTextGenerationModel(restricted(["claude-fable-5[1m]"])), "claude-fable-5[1m]");
  });

  it("is what the launcher writes, and what readiness expects", () => {
    const models = restricted(["claude-sonnet-5-5", "claude-opus-5-5"]);
    const written = launcherT3Settings({ providerInstances: { "claude-bots": botsInstance } }, { models });
    assert.deepEqual(written.textGenerationModelSelection, { instanceId: "claude-bots", model: "claude-sonnet-5-5" });
    assert.deepEqual(textGenerationStatus(written, { models }), { instanceId: "claude-bots", model: "claude-sonnet-5-5", botsInstance: true, pinned: true, projectOverrides: [], warning: null, reason: null });
    // Haiku 5.5 pinned on a host where it does not resolve: Claude would run Opus for every title.
    const stale = launcherT3Settings({ providerInstances: { "claude-bots": botsInstance } });
    const status = textGenerationStatus(stale, { models });
    assert.equal(status.pinned, false);
    assert.equal(status.reason, "unresolved");
    assert.match(status.warning, /claude-haiku-5-5, which does not resolve on this host.*Opus.*it picks claude-sonnet-5-5/);
    // A pin from an older launcher (Haiku 4.5) on a host whose own Haiku is 5.5: not what it picks now.
    const older = { ...stale, textGenerationModelSelection: { instanceId: "claude-bots", model: "claude-haiku-4-5" } };
    assert.equal(textGenerationStatus(older, { models: restricted(["claude-haiku-4-5", "claude-haiku-5-5"], "claude-haiku-5-5") }).pinned, false);
    // Unrestricted hosts never warn about the model.
    assert.equal(textGenerationStatus(stale, { models: { restricted: false, available: [] } }).warning, null);
  });
});

describe("the host's own default Haiku (botsModelsInfo hostHaiku)", () => {
  const overrides = { "claude-haiku-4-5": "global.anthropic.claude-haiku-4-5-20251001-v1:0", "claude-haiku-5-5": "global.anthropic.claude-haiku-5-5", "claude-sonnet-5-5": "global.anthropic.claude-sonnet-5-5" };

  it("names ANTHROPIC_DEFAULT_HAIKU_MODEL as a listed slug, a Bedrock id mapped back, the bots settings' env first", () => {
    assert.deepEqual(botsModelsInfo({ modelOverrides: overrides }, { env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-5-5" } }), {
      restricted: true,
      available: ["claude-haiku-4-5", "claude-haiku-5-5", "claude-sonnet-5-5"],
      source: "modelOverrides",
      hostHaiku: "claude-haiku-5-5",
    });
    assert.equal(botsModelsInfo({ modelOverrides: overrides }, { env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: "global.anthropic.claude-haiku-5-5" } }).hostHaiku, "claude-haiku-5-5");
    assert.equal(botsModelsInfo({ modelOverrides: overrides, env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-4-5" } }, { env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-5-5" } }).hostHaiku, "claude-haiku-4-5");
    // Unlisted, unset or odd: none (an unlisted model would run Opus).
    assert.equal(botsModelsInfo({ modelOverrides: overrides }, { env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-9" } }).hostHaiku, null);
    assert.equal(botsModelsInfo({ modelOverrides: overrides }, { env: {} }).hostHaiku, null);
    assert.equal(botsModelsInfo({ modelOverrides: overrides }, { env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude haiku; rm -rf" } }).hostHaiku, null);
    // Unrestricted: a Haiku id as given.
    assert.deepEqual(botsModelsInfo(null, { env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-5-5" } }), { restricted: false, available: [], source: null, hostHaiku: "claude-haiku-5-5" });
    // And the title model follows it.
    assert.equal(botsTextGenerationModel(botsModelsInfo({ modelOverrides: overrides }, { env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-4-5" } })), "claude-haiku-4-5");
    assert.equal(botsTextGenerationModel(botsModelsInfo({ modelOverrides: overrides }, { env: {} })), "claude-haiku-5-5");
  });
});

describe("T3's provider update checks (QA v0.6 P1: nothing leaves the computer by itself)", () => {
  it("are off in every T3 settings file the launcher writes, prod and dev, whatever they were", () => {
    for (const dev of [null, { withClaude: false, fakeAgent }, { withClaude: true, fakeAgent }]) {
      for (const before of [{}, { enableProviderUpdateChecks: true }]) assert.equal(launcherT3Settings(before, { dev }).enableProviderUpdateChecks, false, JSON.stringify({ dev, before }));
    }
  });
});

describe("T3's agent browser access (the Bots' computer, FOUNDATION §11e)", () => {
  it("is off in every T3 settings file the launcher writes, prod and dev, whatever it was", () => {
    for (const dev of [null, { withClaude: false, fakeAgent }, { withClaude: true, fakeAgent }]) {
      assert.equal(launcherT3Settings({ enableAgentBrowserAccess: true }, { dev }).enableAgentBrowserAccess, false, JSON.stringify(dev));
    }
    // The user's other browser settings stay.
    const next = launcherT3Settings({ browserDefaultProfileId: "work", browserProfiles: [{ id: "work", name: "Work", kind: "persistent" }] });
    assert.equal(next.browserDefaultProfileId, "work");
    assert.equal(next.browserProfiles.length, 1);
  });

  it("reports T3's setting and the projects that turn it back on", () => {
    assert.deepEqual(agentBrowserStatus(null), { t3Enabled: null, projectOverrides: [], warning: null });
    assert.deepEqual(agentBrowserStatus(launcherT3Settings({})), { t3Enabled: false, projectOverrides: [], warning: null });
    // T3's default is on.
    assert.match(agentBrowserStatus({}).warning, /lets agents drive its preview browser/);
    const overridden = agentBrowserStatus({
      enableAgentBrowserAccess: false,
      projectSettingsOverrides: { p2: { enableAgentBrowserAccess: true }, p3: { enableAgentBrowserAccess: false }, p4: null },
      projectAgentBrowserAccessOverrides: { p1: true, p5: false },
    });
    assert.deepEqual(overridden.projectOverrides, ["p1", "p2"]);
    assert.match(overridden.warning, /2 projects turn the server's agent browser access back on/);
  });
});

describe("where T3's text generation runs (readiness)", () => {
  const pinned = launcherT3Settings({ providerInstances: { "claude-bots": botsInstance } });

  it("is quiet on the pin with a set-up bots instance", () => {
    assert.deepEqual(textGenerationStatus(pinned), { instanceId: "claude-bots", model: "claude-haiku-5-5", botsInstance: true, pinned: true, projectOverrides: [], warning: null, reason: null });
  });

  it("warns on T3's default (codex), another instance, a missing or disabled bots instance, and project overrides", () => {
    const unset = textGenerationStatus({});
    assert.equal(unset.instanceId, "codex");
    assert.equal(unset.botsInstance, false);
    assert.match(unset.warning, /"codex", an instance OpenBots does not harden/);
    assert.match(textGenerationStatus({ textGenerationModelSelection: { instanceId: "claudeAgent", model: "claude-haiku-4-5" } }).warning, /"claudeAgent"/);
    // With the built-ins off (as the launcher writes them) T3 has nowhere else to go: a missing bots
    // instance fails titles; a disabled one still runs them (TextGeneration.ts never checks `enabled`).
    assert.match(textGenerationStatus(launcherT3Settings({})).warning, /not set up yet, and the server has no other instance to fall back to: chat titles and git texts fail/);
    // Readiness titles each case by its reason (FI-09: "may run outside" only when titles may).
    assert.equal(textGenerationStatus(launcherT3Settings({})).reason, "missing");
    assert.equal(unset.reason, "unhardened");
    assert.equal(textGenerationStatus({ textGenerationModelSelection: BOTS_TEXT_GENERATION }).reason, "falls-back");
    assert.equal(textGenerationStatus(launcherT3Settings({ providerInstances: { "claude-bots": { ...botsInstance, enabled: false } } })).reason, "disabled");
    assert.match(textGenerationStatus(launcherT3Settings({ providerInstances: { "claude-bots": { ...botsInstance, enabled: false } } })).warning, /is disabled, and the server has no other instance to fall back to, so it still runs a requested title there/);
    // A file the launcher has not rewritten yet: T3 falls back to its built-in codex, on ~/.codex.
    assert.match(textGenerationStatus({ textGenerationModelSelection: BOTS_TEXT_GENERATION }).warning, /not set up yet, so the server writes chat titles on "codex" instead, the server's built-in instance on your own ~\/\.codex until it is/);
    const reEnabled = launcherT3Settings({ providerInstances: { "claude-bots": { ...botsInstance, enabled: false } } });
    reEnabled.providerInstances.claudeAgent.enabled = true;
    assert.match(textGenerationStatus(reEnabled).warning, /is disabled, so the server writes chat titles on "claudeAgent" instead, the server's built-in instance on your own ~\/\.claude/);
    const overridden = textGenerationStatus({ ...pinned, projectSettingsOverrides: { p1: { textGenerationModelSelection: { instanceId: "codex", model: "m" } }, p2: { textGenerationModelSelection: { instanceId: "claude-bots", model: "m" } }, p3: null } });
    assert.deepEqual(overridden.projectOverrides, [{ projectId: "p1", instanceId: "codex" }]);
    assert.match(overridden.warning, /1 project move the server's text generation .*\(codex\)/);
    // Another model on the bots instance is not the pin, but it is safe.
    const otherModel = textGenerationStatus({ ...pinned, textGenerationModelSelection: { instanceId: "claude-bots", model: "claude-sonnet-5-5" } });
    assert.equal(otherModel.pinned, false);
    assert.equal(otherModel.warning, null);
  });

  it("says nothing without a settings file", () => {
    assert.deepEqual(textGenerationStatus(null), { instanceId: null, model: null, botsInstance: null, pinned: false, projectOverrides: [], warning: null, reason: null });
  });

  it("falls back as T3 does: codex, claudeAgent, then T3's other built-in drivers, the first that runs", () => {
    // No entry: T3 runs its codex and claudeAgent defaults, and no other driver's.
    assert.equal(textGenerationFallback({}), "codex");
    assert.equal(textGenerationFallback(null), "codex");
    assert.equal(textGenerationFallback({ providerInstances: { codex: { driver: "codex", enabled: false } } }), "claudeAgent");
    assert.equal(textGenerationFallback(launcherT3Settings({})), null);
    // T3's other built-ins are off by default and count only when turned on.
    assert.equal(textGenerationFallback(launcherT3Settings({ providerInstances: { cursor: { driver: "cursor" } } })), null);
    assert.equal(textGenerationFallback(launcherT3Settings({ providerInstances: { cursor: { driver: "cursor", enabled: true } } })), "cursor");
    // In a project (every Bot thread), a configured instance of those drivers counts too, after the defaults:
    // a user's own claudeAgent instance is where a title would go; machine-wide it would not.
    const withOwn = launcherT3Settings({ providerInstances: { "claude-bots": { ...botsInstance, enabled: false }, "claude-work": { driver: "claudeAgent", enabled: true }, "fake-x": { driver: "acpRegistry", enabled: true } } });
    assert.equal(textGenerationFallback(withOwn), "claude-work");
    assert.equal(textGenerationFallback(withOwn, { includeConfigured: false }), null);
    assert.match(textGenerationStatus(withOwn).warning, /is disabled, so the server writes chat titles on "claude-work" instead, an instance OpenBots does not harden/);
    // The fake agent (acpRegistry) never takes text generation.
    assert.equal(textGenerationFallback(launcherT3Settings({ providerInstances: { "claude-bots": { ...botsInstance, enabled: false } } }, { dev: { withClaude: false, fakeAgent } })), null);
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-t3settings-"));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("reads T3's settings.json back only as a regular, parseable file (no link, no FIFO)", () => {
    const file = path.join(dir, "settings.json");
    assert.equal(readT3Settings(file), null);
    fs.writeFileSync(file, JSON.stringify(pinned));
    assert.deepEqual(readT3Settings(file), pinned);
    fs.writeFileSync(path.join(dir, "bad.json"), "{");
    assert.equal(readT3Settings(path.join(dir, "bad.json")), null);
    fs.writeFileSync(path.join(dir, "array.json"), "[]");
    assert.equal(readT3Settings(path.join(dir, "array.json")), null);
    fs.symlinkSync(file, path.join(dir, "link.json"));
    assert.equal(readT3Settings(path.join(dir, "link.json")), null);
    const fifo = path.join(dir, "fifo.json");
    execFileSync("mkfifo", [fifo]);
    assert.equal(readT3Settings(fifo), null);
  });
});

describe("bot-web's Set up and a launcher start write the same instance (the pointer gap, review-codex-qa §2)", () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pointers-"));
  after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const home = path.join(scratch, "home");
  const serverHome = path.join(scratch, "server-home");
  fs.mkdirSync(path.join(home, ".aws"), { recursive: true });
  fs.mkdirSync(path.join(home, ".tools"), { recursive: true });
  fs.mkdirSync(serverHome, { recursive: true });
  fs.writeFileSync(path.join(home, ".aws", "config"), "");
  // The host's pointers and provider env, and what the extra environment may never set.
  const env = { PATH: "/usr/bin:/bin", OPEN_BOTS_HOME_POINTERS: "TOOLS_HOME=.tools,LD_PRELOAD=.tools", OPEN_BOTS_PROVIDER_ENV: "WRAPPER_SKIP_SETUP=1,NODE_OPTIONS=--require=/x,HOME=/x" };
  const own = [{ name: "MY_VAR", value: "x" }];

  it("claude-bots: every providerEnvironment name and value, either way round", async () => {
    const { botsProviderEnvironment } = await import("../src/control/sandbox.mjs");
    const kit = await import("../../../packages/t3-adapter/src/botsInstance.ts");
    const list = botsProviderEnvironment({ env, home, serverHome, botTmp: scratch });
    const names = list.map((entry) => entry.name);
    for (const name of ["PATH", "AWS_CONFIG_FILE", "TOOLS_HOME", "WRAPPER_SKIP_SETUP", "TMPDIR", "CLAUDE_CODE_TMPDIR"]) assert.ok(names.includes(name), name);
    for (const name of ["LD_PRELOAD", "NODE_OPTIONS", "HOME"]) assert.ok(!names.includes(name), name);
    const setUp = kit.botsProviderInstanceConfig("/s/claude-bots", kit.botsInstanceEnvironment(own, list));
    assert.deepEqual(setUp.environment, [...own, ...list]);
    // A launcher start leaves Set up's entry exactly as it is…
    const restarted = launcherT3Settings({ providerInstances: { "claude-bots": setUp } }, { botsEnvironment: list, env }).providerInstances["claude-bots"];
    assert.deepEqual(restarted.environment, setUp.environment);
    // …and the adapter takes the launcher's entry as the managed one (no drift, no rewrite).
    const stale = kit.botsProviderInstanceConfig("/s/claude-bots", [...own, { name: "PATH", value: "/old" }]);
    const started = launcherT3Settings({ providerInstances: { "claude-bots": stale } }, { botsEnvironment: list, env }).providerInstances["claude-bots"];
    assert.ok(kit.botsEnvironmentMatches(started.environment, list));
    assert.ok(!kit.botsEnvironmentMatches(stale.environment, list));
  });

  it("codex-bots: every providerEnvironment name and value, either way round", async () => {
    const { codexProviderEnvironment } = await import("../src/control/codexBotsConfig.mjs");
    const kit = await import("../../../packages/t3-adapter/src/codexBots.ts");
    const list = codexProviderEnvironment({ homes: [home], serverHome, codexTmpDir: scratch }, { env });
    const names = list.map((entry) => entry.name);
    for (const name of ["PATH", "AWS_CONFIG_FILE", "TOOLS_HOME", "WRAPPER_SKIP_SETUP", "TMPDIR"]) assert.ok(names.includes(name), name);
    const setUp = kit.codexBotsProviderInstanceConfig("/s/codex-bots", kit.codexBotsInstanceEnvironment(own, list));
    assert.deepEqual(setUp.environment, [...own, ...list]);
    assert.equal(kit.codexBotsInstanceProblem(setUp, "/s/codex-bots", list), null);
    const restarted = launcherT3Settings({ providerInstances: { "codex-bots": setUp } }, { codexEnvironment: list, env }).providerInstances["codex-bots"];
    assert.deepEqual(restarted.environment, setUp.environment);
    // Set up's entry before this fix (the fixed names only): drifted, so readiness says so and Set up repairs it.
    const before = kit.codexBotsProviderInstanceConfig("/s/codex-bots", list.filter((entry) => kit.MANAGED_CODEX_ENVIRONMENT.includes(entry.name)));
    assert.match(kit.codexBotsInstanceProblem(before, "/s/codex-bots", list) ?? "", /managed environment/);
    const started = launcherT3Settings({ providerInstances: { "codex-bots": before } }, { codexEnvironment: list, env }).providerInstances["codex-bots"];
    assert.equal(kit.codexBotsInstanceProblem(started, "/s/codex-bots", list), null);
  });
});

describe("guest sharing stays off (security review of the .3841 bump)", () => {
  const both = { guestSharingEnabled: true, theme: "dark" };

  it("every start writes it off, dev and prod, and claims nothing about links, which the server can't switch off (v0.1.16)", () => {
    for (const dev of [null, { withClaude: false, fakeAgent }]) {
      const next = launcherT3Settings(both, { dev, builtInHomes: homes });
      assert.ok(!("linkedEnvironmentsEnabled" in next));
      assert.equal(next.guestSharingEnabled, false);
      assert.equal(next.theme, "dark");
    }
  });

  it("while it runs, a file that turned it on is written back off, the rest and the mode kept; a readiness line says so", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pinned-"));
    try {
      const file = path.join(dir, "settings.json");
      fs.writeFileSync(file, JSON.stringify(both), { mode: 0o600 });
      const status = pinnedSettingsStatus(JSON.parse(fs.readFileSync(file, "utf8")));
      assert.deepEqual(status.on, ["guestSharingEnabled"]);
      assert.match(status.warning, /guest sharing is on/);
      assert.deepEqual(pinSettingsOff(file), ["guestSharingEnabled", "continueThreadsAfterServerUpdate"]);
      assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { guestSharingEnabled: false, theme: "dark", continueThreadsAfterServerUpdate: false });
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.deepEqual(pinnedSettingsStatus(JSON.parse(fs.readFileSync(file, "utf8"))), { on: [], warning: null });
      // Nothing on: nothing written.
      const before = fs.statSync(file).mtimeMs;
      assert.deepEqual(pinSettingsOff(file), []);
      assert.equal(fs.statSync(file).mtimeMs, before);
      // A link or a missing file is left alone.
      fs.writeFileSync(path.join(dir, "real.json"), JSON.stringify(both));
      fs.symlinkSync(path.join(dir, "real.json"), path.join(dir, "link.json"));
      assert.deepEqual(pinSettingsOff(path.join(dir, "link.json")), []);
      assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "real.json"), "utf8")).guestSharingEnabled, true);
      assert.deepEqual(pinSettingsOff(path.join(dir, "missing.json")), []);
      assert.deepEqual(pinnedSettingsStatus(null), { on: [], warning: null });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("continuing cut-off chats is written back off too, in every project, logged but never told as guest sharing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pin-continue-"));
    try {
      const file = path.join(dir, "settings.json");
      const lines = [];
      const tick = () => pinSettingsTick({ file, controlDir: dir, note: (line) => lines.push(line) });
      for (const settings of [
        { continueThreadsAfterServerUpdate: true, theme: "dark" },
        // Turned on in the server's own page: on is its default, which it leaves out of the file.
        { theme: "dark" },
        { theme: "dark", projectSettingsOverrides: { a: { continueThreadsAfterServerUpdate: true, x: 1 }, b: { x: 2 } } },
      ]) {
        fs.writeFileSync(file, JSON.stringify(settings));
        tick();
        const next = JSON.parse(fs.readFileSync(file, "utf8"));
        assert.equal(next.continueThreadsAfterServerUpdate, false);
        assert.equal(next.theme, "dark");
        assert.deepEqual(next.projectSettingsOverrides, settings.projectSettingsOverrides && { a: { continueThreadsAfterServerUpdate: false, x: 1 }, b: { x: 2 } });
        const before = fs.statSync(file).mtimeMs;
        tick();
        assert.equal(fs.statSync(file).mtimeMs, before);
      }
      assert.equal(lines.length, 3);
      assert.match(lines[0], /^turned continuing cut-off chats \(continueThreadsAfterServerUpdate\) off again/);
      assert.equal(pinnedOffHistory(dir).lastTurnedOffAt, null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a change to the file is answered as it happens, a replaced file too; unwatchable, by looking again and again", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pin-watch-"));
    const file = path.join(dir, "settings.json");
    const said = [];
    const isOff = () => JSON.parse(fs.readFileSync(file, "utf8")).continueThreadsAfterServerUpdate === false;
    const start = (options = {}) => watchSettings({ file, onChange: () => pinSettingsTick({ file, note: () => {} }), note: (line) => said.push(line), ...options });
    const refuse = () => {
      throw Object.assign(new Error("no watches left"), { code: "ENOSPC" });
    };
    fs.writeFileSync(file, "{}");
    let open = start();
    try {
      // As the server writes it: a new file in its place.
      fs.writeFileSync(`${file}.new`, JSON.stringify({ theme: "dark" }));
      fs.renameSync(`${file}.new`, file);
      await until("the setting is off again", isOff);
      assert.deepEqual(said, []);
      open.close();
      open = start({ watch: refuse, everyMs: 20 });
      assert.match(said[0], /could not watch the server's settings \(ENOSPC\)/);
      fs.writeFileSync(file, "{}");
      await until("the setting is off again", isOff);
      assert.doesNotThrow(() => watchSettings({ file: undefined, onChange: refuse, note: refuse }).close());
    } finally {
      open.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the server's own workflows are off at every start, and written back off, logged but never told as guest sharing", () => {
    for (const dev of [null, { withClaude: false, fakeAgent }]) assert.equal(launcherT3Settings({ workflowsEnabled: true }, { dev, builtInHomes: homes }).workflowsEnabled, false);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pin-workflows-"));
    try {
      const file = path.join(dir, "settings.json");
      const lines = [];
      const tick = () => pinSettingsTick({ file, controlDir: dir, note: (line) => lines.push(line) });
      fs.writeFileSync(file, JSON.stringify({ workflowsEnabled: true, continueThreadsAfterServerUpdate: false, theme: "dark" }));
      tick();
      assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { workflowsEnabled: false, continueThreadsAfterServerUpdate: false, theme: "dark" });
      assert.match(lines[0], /^turned the server's workflows \(workflowsEnabled\) off again .* keeps them off$/);
      assert.equal(pinnedOffHistory(dir).lastTurnedOffAt, null);
      // Off is the server's default, which it leaves out of the file: nothing to write.
      fs.writeFileSync(file, JSON.stringify({ continueThreadsAfterServerUpdate: false }));
      tick();
      assert.equal(lines.length, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("each turn-off is recorded: when it last happened, which, and how many in the last hour (QA alpha.12 P2)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pinned-log-"));
    try {
      const now = Date.parse("2026-10-29T12:00:00.000Z");
      assert.deepEqual(pinnedOffHistory(dir, now), { lastTurnedOffAt: null, lastKeys: [], turnedOffLastHour: 0, pinFailingSince: null });
      assert.deepEqual(pinnedOffHistory(null, now), { lastTurnedOffAt: null, lastKeys: [], turnedOffLastHour: 0, pinFailingSince: null });
      recordPinnedOff(dir, ["guestSharingEnabled"], now - 2 * 60 * 60 * 1000);
      recordPinnedOff(dir, ["guestSharingEnabled"], now - 30 * 60 * 1000);
      // An older launcher's record names links too: only what is still kept off is told.
      recordPinnedOff(dir, ["linkedEnvironmentsEnabled", "guestSharingEnabled"], now - 60 * 1000);
      assert.deepEqual(pinnedOffHistory(dir, now), { lastTurnedOffAt: "2026-10-29T11:59:00.000Z", lastKeys: ["guestSharingEnabled"], turnedOffLastHour: 2, pinFailingSince: null });
      assert.equal(fs.statSync(path.join(dir, "pinned-off.json")).mode & 0o777, 0o600);
      // A day later it is forgotten; the next record drops the old ones.
      const later = now + 25 * 60 * 60 * 1000;
      assert.deepEqual(pinnedOffHistory(dir, later), { lastTurnedOffAt: null, lastKeys: [], turnedOffLastHour: 0, pinFailingSince: null });
      recordPinnedOff(dir, ["guestSharingEnabled"], later);
      assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "pinned-off.json"), "utf8")).turnedOff.length, 1);
      // A broken file reads as nothing and is replaced by the next record.
      fs.writeFileSync(path.join(dir, "pinned-off.json"), "{");
      assert.equal(pinnedOffHistory(dir, later).lastTurnedOffAt, null);
      recordPinnedOff(dir, ["guestSharingEnabled"], later);
      assert.equal(pinnedOffHistory(dir, later).turnedOffLastHour, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a pin that throws is said and noted, the setting still on; the next good pin ends it (review S3)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pin-fails-"));
    try {
      const file = path.join(dir, "settings.json");
      fs.writeFileSync(file, JSON.stringify({ guestSharingEnabled: true, continueThreadsAfterServerUpdate: false }));
      const lines = [];
      const t0 = Date.parse("2026-10-29T12:00:00.000Z");
      const broken = () => {
        throw new Error("EACCES: permission denied");
      };
      pinSettingsTick({ file, controlDir: dir, note: (line) => lines.push(line), pin: broken, now: () => t0 });
      pinSettingsTick({ file, controlDir: dir, note: (line) => lines.push(line), pin: broken, now: () => t0 + 60_000 });
      assert.equal(lines.length, 2);
      assert.match(lines[0], /could not turn the server's pinned settings off: EACCES/);
      // Since the first failure in a row; the setting is still on.
      assert.equal(pinnedOffHistory(dir, t0 + 120_000).pinFailingSince, "2026-10-29T12:00:00.000Z");
      assert.deepEqual(pinnedSettingsStatus(JSON.parse(fs.readFileSync(file, "utf8"))).on, ["guestSharingEnabled"]);
      // The real pin works again: turned off, logged, the failure over.
      pinSettingsTick({ file, controlDir: dir, note: (line) => lines.push(line), now: () => t0 + 180_000 });
      assert.match(lines[2], /^turned guest sharing \(guestSharingEnabled\) off again/);
      assert.deepEqual(pinnedOffHistory(dir, t0 + 180_000), { lastTurnedOffAt: "2026-10-29T12:03:00.000Z", lastKeys: ["guestSharingEnabled"], turnedOffLastHour: 1, pinFailingSince: null });
      // A failure, then a tick with nothing on, also ends it.
      pinSettingsTick({ file, controlDir: dir, note: () => {}, pin: broken, now: () => t0 + 240_000 });
      pinSettingsTick({ file, controlDir: dir, note: () => {}, now: () => t0 + 300_000 });
      assert.equal(pinnedOffHistory(dir, t0 + 300_000).pinFailingSince, null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the warning and the log name it, and its risk (QA alpha.12 P3)", () => {
    const { warning } = pinnedSettingsStatus({ guestSharingEnabled: true });
    assert.match(warning, /^The server's guest sharing is on\. OpenBots keeps it off: someone outside could watch your chats\. The launcher turns it off again within a minute/);
    assert.equal(pinnedOffLogLine(["guestSharingEnabled"]), "turned guest sharing (guestSharingEnabled) off again in the server's settings; OpenBots keeps it off");
    assert.deepEqual(pinnedSettingsStatus({ linkedEnvironmentsEnabled: true }), { on: [], warning: null });
  });
});

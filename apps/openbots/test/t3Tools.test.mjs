import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { T3_ALLOWED_TOOLS, T3_ASK_TOOLS, T3_BROWSER_TOOLS, T3_DENIED_TOOLS, T3_GUARDED_TOOLS } from "../src/control/botsPolicy.mjs";
import { managedRules } from "../src/control/botsRules.mjs";
import { buildBotsSettings } from "../src/control/botsSettingsMerge.mjs";
import { T3_CODEX_APPROVED_TOOLS, T3_CODEX_DIRECT_SERVER, T3_CODEX_DISABLED_TOOLS, T3_CODEX_ENABLED_TOOLS } from "../src/control/codexBotsConfig.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { GROUPS } from "../src/control/t3Guard/index.mjs";
import { REPO_ROOT, resolveLayout } from "../src/paths.mjs";
import { t3McpToolNames } from "../../../scripts/lib/t3McpTools.mjs";

const PREFIX = "mcp__t3-code__";
const bare = (rules) => rules.map((rule) => rule.slice(PREFIX.length));

/** B-DESIGN §3 "Still denied after this change": no guard group may open these. */
const STILL_DENIED = [
  /^t3_thread_/,
  /^t3_project_/,
  /^t3_worktree_/,
  /^t3_attachment_/,
  /^preview_/,
  /^t3_preview_/,
  /^device_/,
  /pull_request/,
  /^(create_threads|t3_queue|t3_pending_request|t3_workflow_stop|t3_environment_links|t3_environment_link|t3_environment_unlink|t3_environment_preferences_update|run_scheduled_task_now)$/,
];

const testPaths = () => {
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: "/tmp/openbots-t3tools-test/state" } });
  return controlPaths(layout, { home: "/tmp/openbots-t3tools-test/home", env: {} });
};
const HOOK = Object.freeze({ matcher: "mcp__t3-code__.*", hooks: [{ type: "command", command: "'/usr/bin/node' '/x/t3GuardHook.mjs' 'http://127.0.0.1:4779/v1/t3-guard' '/s/control/t3-guard-token' || exit 2", timeout: 30 }] });

describe("T3's own MCP tools for Bots (RC-07: denied by default)", () => {
  const pinned = t3McpToolNames(path.join(REPO_ROOT, "vendor", "t3code"));

  it("reads the pinned T3's tool list", () => {
    assert.deepEqual(pinned.unresolved, []);
    assert.ok(pinned.names.length >= 65, `${pinned.names.length} tools`);
    for (const name of ["t3_thread_read", "t3_thread_send", "request_secret", "html_render", "preview_open"]) assert.ok(pinned.names.includes(name), name);
  });

  it("classifies every tool the pinned T3 defines exactly once in four lists, and nothing T3 does not define (a T3 bump that adds one fails here)", () => {
    const lists = { denied: bare(T3_DENIED_TOOLS), ask: bare(T3_ASK_TOOLS), allowed: bare(T3_ALLOWED_TOOLS), guarded: bare(T3_GUARDED_TOOLS) };
    const classified = Object.values(lists).flat();
    const unclassified = pinned.names.filter((name) => !classified.includes(name));
    assert.deepEqual(unclassified, [], `new T3 tools to classify for Bots in botsPolicy.mjs (deny unless a Bot needs it): ${unclassified.join(", ")}`);
    const stale = classified.filter((name) => !pinned.names.includes(name));
    assert.deepEqual(stale, [], `tools the pinned T3 no longer defines: ${stale.join(", ")}`);
    const twice = classified.filter((name, index) => classified.indexOf(name) !== index);
    assert.deepEqual(twice, [], `classified twice: ${twice.join(", ")}`);
  });

  it("no server tool changes a setting OpenBots keeps off, whoever may call it (t3Settings.mjs)", () => {
    // Everything that answers an agent's call, in the server's source: a tool that took one of these names it.
    const root = path.join(REPO_ROOT, "vendor", "t3code", "apps", "server", "src", "mcp", "toolkits");
    const files = fs.readdirSync(root, { recursive: true }).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
    assert.ok(files.some((name) => fs.readFileSync(path.join(root, name), "utf8").includes("ServerSettingsPatch.fields.enableProviderUpdateChecks")), "the tool that changes settings is read (else this proves nothing)");
    for (const name of files) assert.doesNotMatch(fs.readFileSync(path.join(root, name), "utf8"), /continueThreadsAfterServerUpdate|workflowsEnabled|guestSharingEnabled|parameters: ServerSettingsPatch/, name);
  });

  it("guards exactly what the guard groups open, each tool in one group, and none of the tools that stay denied", () => {
    const opened = Object.values(GROUPS).flatMap((group) => group.TOOLS);
    assert.deepEqual(bare(T3_GUARDED_TOOLS).sort(), [...new Set(opened)].sort());
    assert.equal(new Set(opened).size, opened.length, "a tool in two groups");
    for (const name of bare(T3_GUARDED_TOOLS)) assert.ok(!STILL_DENIED.some((pattern) => pattern.test(name)), `${name} must stay denied (B-DESIGN §3)`);
    for (const name of pinned.names.filter((tool) => STILL_DENIED.some((pattern) => pattern.test(tool)))) assert.ok(bare(T3_DENIED_TOOLS).includes(name), name);
  });

  it("allows only the environment read, asks for nothing, and denies the secret card and every browser tool until a group opens them (§11e)", () => {
    assert.deepEqual(bare(T3_ALLOWED_TOOLS).sort(), ["t3_environment_read"]);
    const guarded = bare(T3_GUARDED_TOOLS);
    // Its secretRef is only taken by schedule_task, which is denied too (research 18 bug 3).
    for (const name of ["request_secret", "schedule_task"]) assert.ok(bare(T3_DENIED_TOOLS).includes(name) || guarded.includes(name), name);
    assert.deepEqual(bare(T3_ASK_TOOLS), []);
    // Every preview tool the pinned T3 defines, whatever it is called next.
    const browser = pinned.names.filter((name) => /^(preview_|t3_preview_)/.test(name));
    assert.ok(browser.length >= 14, browser.join(", "));
    for (const name of [...browser, ...T3_BROWSER_TOOLS]) assert.ok(bare(T3_DENIED_TOOLS).includes(name), name);
    for (const name of ["t3_thread_read", "t3_thread_search", "t3_thread_list", "t3_project_list", "t3_project_read", "t3_pending_request", "t3_queue", "t3_thread_transfer", "write_pull_request_guides", "link_pull_request", "t3_attachment_discard"]) {
      assert.ok(bare(T3_DENIED_TOOLS).includes(name), name);
    }
    // Linked environments (the user's other machines): denied.
    for (const name of ["t3_environment_link", "t3_environment_links", "t3_environment_unlink"]) assert.ok(bare(T3_DENIED_TOOLS).includes(name), name);
    // T3's server reads the host files these name, past the read denies (security review): denied
    // outright, or opened only through the guard (pages: images pinned to the Bot folder).
    // preview_act carries the old preview_upload as its `upload` action.
    assert.ok(bare(T3_DENIED_TOOLS).includes("preview_act"));
    for (const name of ["html_preview", "html_render", "task_cancel", "t3_background_wait"]) assert.ok((bare(T3_DENIED_TOOLS).includes(name) || guarded.includes(name)) && !bare(T3_ASK_TOOLS).includes(name), name);
  });

  it("writes them into the bots settings: guarded tools denied while the guard is not ready, and no allow or ask rule for any of them ever", () => {
    const rules = managedRules(testPaths());
    for (const rule of [...T3_DENIED_TOOLS, ...T3_GUARDED_TOOLS]) assert.ok(rules.deny.includes(rule), rule);
    for (const rule of T3_ASK_TOOLS) assert.ok(rules.ask.includes(rule) && !rules.deny.includes(rule), rule);
    // No hook to refuse them a linked machine: the allowed ones are denied too.
    for (const rule of T3_ALLOWED_TOOLS) assert.ok(rules.deny.includes(rule) && !rules.ask.includes(rule), rule);
    assert.ok(!rules.allow.some((rule) => rule.startsWith(PREFIX)));
    assert.equal(rules.t3GuardHook, null);
    assert.deepEqual(rules.t3Guard, { ready: false, problem: "not installed" });
    // A hook whose check has not passed: written, its tools still denied.
    const unchecked = managedRules(testPaths(), { t3Guard: { hook: HOOK, ready: false, problem: "not checked yet" } });
    for (const rule of T3_GUARDED_TOOLS) assert.ok(unchecked.deny.includes(rule), rule);
    // The hook is there and fails closed, so the allowed read runs through it.
    for (const rule of T3_ALLOWED_TOOLS) assert.ok(!unchecked.deny.includes(rule) && !unchecked.ask.includes(rule), rule);
    assert.deepEqual(unchecked.t3Guard, { ready: false, problem: "not checked yet" });
    // "Ready" without a hook is not ready.
    assert.equal(managedRules(testPaths(), { t3Guard: { hook: null, ready: true } }).t3Guard.ready, false);
    const ready = managedRules(testPaths(), { t3Guard: { hook: HOOK, ready: true, problem: null } });
    for (const rule of T3_GUARDED_TOOLS) assert.ok(!ready.deny.includes(rule) && !ready.ask.includes(rule) && !ready.allow.includes(rule), rule);
    for (const rule of T3_DENIED_TOOLS) assert.ok(ready.deny.includes(rule), rule);
    assert.ok(!ready.allow.some((rule) => rule.startsWith(PREFIX)));
    assert.deepEqual(ready.t3Guard, { ready: true, problem: null });
  });

  it("keeps the hook script's own folder write-denied whenever the hook is written", () => {
    const script = path.dirname(new URL("../src/control/t3GuardHook.mjs", import.meta.url).pathname);
    const rules = managedRules(testPaths(), { t3Guard: { hook: HOOK, ready: false } });
    assert.ok(rules.deny.includes(`Write(/${script}/**)`) && rules.deny.includes(`Edit(/${script}/**)`));
    assert.ok(rules.sandboxDenyWrite.includes(script));
  });

  it("puts the guard's hook in the settings, keeps anyone else's hooks, and never lets hooks be turned off", () => {
    const rules = managedRules(testPaths(), { t3Guard: { hook: HOOK, ready: true } });
    const theirs = { matcher: "Bash", hooks: [{ type: "command", command: "/usr/local/bin/wrapper-audit" }] };
    const stale = { matcher: "mcp__t3-code__.*", hooks: [{ type: "command", command: "'/old/node' '/old/t3GuardHook.mjs' 'http://127.0.0.1:1/v1/t3-guard' '/t' || exit 2", timeout: 30 }] };
    const existing = { disableAllHooks: true, hooks: { PreToolUse: [theirs, stale], Stop: [{ hooks: [{ type: "command", command: "true" }] }] } };
    const settings = buildBotsSettings(existing, null, rules);
    assert.equal(settings.disableAllHooks, undefined);
    assert.deepEqual(settings.hooks.PreToolUse, [theirs, HOOK]);
    assert.deepEqual(settings.hooks.Stop, existing.hooks.Stop);
    // No hook to write (not installable): ours goes, theirs stays.
    const without = buildBotsSettings(existing, null, managedRules(testPaths()));
    assert.deepEqual(without.hooks.PreToolUse, [theirs]);
    assert.equal(buildBotsSettings({ hooks: { PreToolUse: [stale] } }, null, managedRules(testPaths())).hooks, undefined);
    assert.ok(!(settings.permissions.allow ?? []).some((rule) => rule.startsWith(PREFIX)));
  });

  it("drift: T3 registers its tools for Codex under two server names, both closed in the Codex config", () => {
    const adapters = path.join(REPO_ROOT, "vendor", "t3code", "apps", "server", "src", "orchestration-v2", "Adapters");
    const source = ["CodexAdapter.ts", "CodexAdapterV2.ts"].map((name) => path.join(adapters, name)).filter((file) => fs.existsSync(file)).map((file) => fs.readFileSync(file, "utf8")).join("\n");
    const names = [...source.matchAll(/^const CODEX_T3_(?:DIRECT_)?MCP_SERVER = "([^"]+)";$/gm)].map((match) => match[1]);
    assert.deepEqual(names, ["t3-code", T3_CODEX_DIRECT_SERVER]);
    assert.equal([...source.matchAll(/\[`mcp_servers\.\$\{CODEX_T3_\w+\}`\]: \{/g)].length, 2, "T3 attaches exactly those two");
  });

  it("offers Codex Bots no T3 tool: the guarded ones are off, and so is the environment read (it can name a linked machine)", () => {
    assert.deepEqual(T3_CODEX_APPROVED_TOOLS, []);
    assert.deepEqual(T3_CODEX_ENABLED_TOOLS, []);
    for (const name of [...bare(T3_GUARDED_TOOLS), ...bare(T3_DENIED_TOOLS), ...bare(T3_ALLOWED_TOOLS)]) assert.ok(T3_CODEX_DISABLED_TOOLS.includes(name), name);
  });
});

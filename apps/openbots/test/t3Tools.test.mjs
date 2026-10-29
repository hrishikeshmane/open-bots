import assert from "node:assert/strict";
import * as path from "node:path";
import { describe, it } from "node:test";

import { managedRules, T3_ALLOWED_TOOLS, T3_ASK_TOOLS, T3_BROWSER_TOOLS, T3_DENIED_TOOLS } from "../src/control/botsSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { REPO_ROOT, resolveLayout } from "../src/paths.mjs";
import { t3McpToolNames } from "../../../scripts/lib/t3McpTools.mjs";

const PREFIX = "mcp__t3-code__";
const bare = (rules) => rules.map((rule) => rule.slice(PREFIX.length));

describe("T3's own MCP tools for Bots (RC-07: denied by default)", () => {
  const pinned = t3McpToolNames(path.join(REPO_ROOT, "vendor", "t3code"));

  it("reads the pinned T3's tool list", () => {
    assert.deepEqual(pinned.unresolved, []);
    assert.ok(pinned.names.length >= 65, `${pinned.names.length} tools`);
    for (const name of ["t3_thread_read", "t3_thread_send", "request_secret", "html_render", "preview_open"]) assert.ok(pinned.names.includes(name), name);
  });

  it("classifies every tool the pinned T3 defines exactly once, and nothing T3 does not define (a T3 bump that adds one fails here)", () => {
    const lists = { denied: bare(T3_DENIED_TOOLS), ask: bare(T3_ASK_TOOLS), allowed: bare(T3_ALLOWED_TOOLS) };
    const classified = Object.values(lists).flat();
    const unclassified = pinned.names.filter((name) => !classified.includes(name));
    assert.deepEqual(unclassified, [], `new T3 tools to classify for Bots in botsSettings.mjs (deny unless a Bot needs it): ${unclassified.join(", ")}`);
    const stale = classified.filter((name) => !pinned.names.includes(name));
    assert.deepEqual(stale, [], `tools the pinned T3 no longer defines: ${stale.join(", ")}`);
    const twice = classified.filter((name, index) => classified.indexOf(name) !== index);
    assert.deepEqual(twice, [], `classified twice: ${twice.join(", ")}`);
  });

  it("allows only the environment read, asks for nothing, and denies the secret card and every browser tool (§11e)", () => {
    assert.deepEqual(bare(T3_ALLOWED_TOOLS).sort(), ["t3_environment_read"]);
    // Its secretRef is only taken by schedule_task, which is denied too (research 18 bug 3).
    for (const name of ["request_secret", "schedule_task"]) assert.ok(bare(T3_DENIED_TOOLS).includes(name), name);
    assert.deepEqual(bare(T3_ASK_TOOLS), []);
    // Every preview tool the pinned T3 defines, whatever it is called next.
    const browser = pinned.names.filter((name) => /^(preview_|t3_preview_)/.test(name));
    assert.ok(browser.length >= 14, browser.join(", "));
    for (const name of [...browser, ...T3_BROWSER_TOOLS]) assert.ok(bare(T3_DENIED_TOOLS).includes(name), name);
    for (const name of ["t3_thread_read", "t3_thread_search", "t3_thread_list", "t3_project_list", "t3_project_read", "t3_pending_request", "t3_queue", "t3_thread_transfer", "task_cancel", "write_pull_request_guides", "link_pull_request", "t3_attachment_discard"]) {
      assert.ok(bare(T3_DENIED_TOOLS).includes(name), name);
    }
    // Linked environments (the user's other machines) and the background-work hold: denied too.
    for (const name of ["t3_environment_link", "t3_environment_links", "t3_environment_unlink", "t3_background_wait"]) assert.ok(bare(T3_DENIED_TOOLS).includes(name), name);
    // T3's server reads the host files these name, past the read denies (security review): denied outright.
    // preview_act carries the old preview_upload as its `upload` action.
    for (const name of ["preview_act", "html_preview", "html_render"]) assert.ok(bare(T3_DENIED_TOOLS).includes(name) && !bare(T3_ASK_TOOLS).includes(name), name);
  });

  it("writes them into the bots settings: denies, asks, and no allow rule for any t3-code tool", () => {
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: "/tmp/openbots-t3tools-test/state" } });
    const rules = managedRules(controlPaths(layout, { home: "/tmp/openbots-t3tools-test/home", env: {} }));
    for (const rule of T3_DENIED_TOOLS) assert.ok(rules.deny.includes(rule), rule);
    for (const rule of T3_ASK_TOOLS) assert.ok(rules.ask.includes(rule) && !rules.deny.includes(rule), rule);
    for (const rule of T3_ALLOWED_TOOLS) assert.ok(!rules.deny.includes(rule) && !rules.ask.includes(rule), rule);
    assert.ok(!rules.allow.some((rule) => rule.startsWith(PREFIX)));
  });
});

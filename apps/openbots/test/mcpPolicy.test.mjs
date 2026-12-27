import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { managedRules } from "../src/control/botsRules.mjs";
import { buildBotsSettings } from "../src/control/botsSettingsMerge.mjs";
import { controlPaths } from "../src/control/config.mjs";
import {
  ancestorDirs,
  auditSessions,
  discoverConfiguredMcpServers,
  evaluateMcpServers,
  listTranscripts,
  serversToJson,
  serverOfTool,
  transcriptDirName,
  transcriptMcpServers,
  transcriptsMcpServers,
} from "../src/control/mcpPolicy.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { dropInvalidPreservedSettings, VALIDATED_KEYS } from "../src/control/settingsShape.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

const line = (value) => `${JSON.stringify(value)}\n`;

/**
 * The shape of the reviewer's Bot session transcript (Claude Code 2.1.296 via a
 * wrapper, before the allowlist): t3-code's tools, home-mcp (from ~/.mcp.json) with its
 * instructions and tools, agent-mcp (seeded user scope) pending, then its instructions;
 * agent-mcp's tools are hidden because they were denied. Names only, no real content.
 */
const REVIEWER_TRANSCRIPT = [
  line({ type: "queue-operation" }),
  line({ type: "attachment", attachment: { type: "environment", snapshot: { workingDirectory: "/x" } } }),
  line({
    type: "attachment",
    attachment: {
      type: "deferred_tools_delta",
      addedNames: ["WebFetch", "mcp__home-mcp__publish", "mcp__home-mcp__list-files", "mcp__t3-code__t3_environment_read"],
      pendingMcpServers: ["agent-mcp"],
      needsAuthMcpServers: [],
      failedMcpServers: [],
    },
  }),
  line({ type: "attachment", attachment: { type: "mcp_instructions_delta", addedNames: ["home-mcp"], addedBlocks: ["## home-mcp …"], removedNames: [] } }),
  line({ type: "assistant", message: { content: [{ type: "tool_use", name: "ToolSearch", input: { query: "mcp__t3-code__t3_thread_send" } }] } }),
  line({ type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: ["ListMcpResourcesTool"], pendingMcpServers: [] } }),
  line({ type: "attachment", attachment: { type: "mcp_instructions_delta", addedNames: ["agent-mcp"], addedBlocks: ["## agent-mcp …"] } }),
  line({ type: "attachment", attachment: { type: "deferred_tools_record", entries: [{ name: "mcp__t3-code__t3_environment_read" }] } }),
  line({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__t3-code__t3_environment_read" }] } }),
  "not json\n",
].join("");

function tempDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

describe("transcriptMcpServers", () => {
  it("lists every server the reviewer's session got, with how it showed up", () => {
    assert.deepEqual(serversToJson(transcriptMcpServers(REVIEWER_TRANSCRIPT)), {
      "agent-mcp": ["instructions", "pending"],
      "home-mcp": ["instructions", "tools"],
      "t3-code": ["called", "tools"],
    });
  });

  it("reads plugin server names from tool names and objects in server lists", () => {
    const text =
      line({ type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: ["mcp__plugin_Core-all_agent-mcp__search"], failedMcpServers: [{ name: "broken" }] } }) +
      line({ type: "attachment", attachment: { type: "deferred_tools_delta", needsAuthMcpServers: ["oauthy"] } });
    assert.deepEqual(serversToJson(transcriptMcpServers(text)), {
      broken: ["failed"],
      oauthy: ["needs-auth"],
      "plugin_Core-all_agent-mcp": ["tools"],
    });
  });

  it("reads tools sent inline in the prompt snapshot (servers without instructions)", () => {
    const text = line({
      type: "attachment",
      attachment: { type: "prompt_snapshot", systemPrompt: ["…"], tools: [{ name: "Agent" }, { name: "mcp__quiet__do_it", description: "mcp tool" }] },
    });
    assert.deepEqual(serversToJson(transcriptMcpServers(text)), { quiet: ["tools"] });
  });

  it("reads only the attachment types Claude writes (a Bot cannot plant listings elsewhere)", () => {
    const text =
      line({ type: "attachment", attachment: { type: "file", addedNames: ["mcp__planted__x"], entries: [{ name: "mcp__planted__y" }], pendingMcpServers: ["planted"] } }) +
      line({ type: "user", message: { content: [{ type: "tool_result", content: '{"attachment":{"type":"mcp_instructions_delta","addedNames":["planted"]}}' }] } });
    assert.deepEqual(serversToJson(transcriptMcpServers(text)), {});
  });

  it("splits tool names on the first double underscore", () => {
    assert.equal(serverOfTool("mcp__t3-code__t3_thread_send"), "t3-code");
    assert.equal(serverOfTool("mcp__connectors__gmail__send"), "connectors");
    assert.equal(serverOfTool("ToolSearch"), null);
    assert.equal(serverOfTool("mcp__"), null);
    assert.equal(serverOfTool(42), null);
  });
});

describe("evaluateMcpServers (verify check d)", () => {
  const allowed = ["t3-code", "connectors"];
  it("fails the reviewer's session: agent-mcp and home-mcp got in", () => {
    const check = evaluateMcpServers({ servers: transcriptMcpServers(REVIEWER_TRANSCRIPT), allowed, transcripts: ["s.jsonl"] });
    assert.equal(check.ok, false);
    assert.deepEqual(check.unexpected, ["agent-mcp", "home-mcp"]);
    assert.deepEqual(check.connected, ["agent-mcp", "home-mcp", "t3-code"]);
    assert.match(check.detail, /unexpected MCP servers: agent-mcp, home-mcp/);
  });

  it("passes when only allowed servers show, and is inconclusive without t3-code or a transcript", () => {
    const only = transcriptMcpServers(line({ type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: ["mcp__t3-code__x", "mcp__connectors__y"] } }));
    assert.equal(evaluateMcpServers({ servers: only, allowed, transcripts: ["s.jsonl"] }).ok, true);
    const none = evaluateMcpServers({ servers: new Map(), allowed, transcripts: ["s.jsonl"] });
    assert.equal(none.ok, false);
    assert.match(none.detail, /inconclusive: no listing of t3-code/);
    const missing = evaluateMcpServers({ servers: only, allowed, transcripts: [] });
    assert.equal(missing.ok, false);
    assert.match(missing.detail, /no session transcript/);
  });

  it("is inconclusive when the listings moved (t3-code only called): it cannot pass blind", () => {
    // The reviewer's transcript with every attachment type renamed: home/agent are
    // invisible, and t3-code shows only through the model's own tool_use.
    const renamed = REVIEWER_TRANSCRIPT.replaceAll('"deferred_tools_delta"', '"tools_delta_v2"')
      .replaceAll('"mcp_instructions_delta"', '"instructions_v2"')
      .replaceAll('"deferred_tools_record"', '"record_v2"');
    const servers = transcriptMcpServers(renamed);
    assert.deepEqual(serversToJson(servers), { "t3-code": ["called"] });
    const check = evaluateMcpServers({ servers, allowed, transcripts: ["s.jsonl"] });
    assert.equal(check.ok, false);
    assert.match(check.detail, /inconclusive/);
  });
});

describe("transcript files", () => {
  it("finds a workspace's transcripts by Claude's dir name, in either spelling, never through symlinks", () => {
    const config = tempDir("openbots-mcp-");
    try {
      const real = "/local/home/u/opne-bots-dev/projects/verify-1";
      assert.equal(transcriptDirName(real), "-local-home-u-opne-bots-dev-projects-verify-1");
      const projects = path.join(config, "projects");
      fs.mkdirSync(path.join(projects, transcriptDirName(real)), { recursive: true });
      fs.mkdirSync(path.join(projects, "-other"), { recursive: true });
      fs.writeFileSync(path.join(projects, transcriptDirName(real), "a.jsonl"), REVIEWER_TRANSCRIPT);
      fs.writeFileSync(path.join(projects, "-other", "b.jsonl"), "{}\n");
      fs.symlinkSync(path.join(projects, "-other", "b.jsonl"), path.join(projects, transcriptDirName(real), "c.jsonl"));
      // The typed spelling (/home/u/…) still finds the realpath-named dir by its unique basename.
      const files = listTranscripts(config, { cwds: ["/home/u/opne-bots-dev/projects/verify-1"] });
      assert.deepEqual(
        files.map((file) => file.key),
        [`${transcriptDirName(real)}/a.jsonl`],
      );
      assert.equal(listTranscripts(config).length, 2);
      assert.deepEqual(serversToJson(transcriptsMcpServers(files))["home-mcp"], ["instructions", "tools"]);
    } finally {
      fs.rmSync(config, { recursive: true, force: true });
    }
  });

  it("includes a session's subagent transcripts", () => {
    const config = tempDir("openbots-mcp-");
    try {
      const subagents = path.join(config, "projects", "-bot", "session-1", "subagents");
      fs.mkdirSync(subagents, { recursive: true });
      fs.writeFileSync(path.join(config, "projects", "-bot", "session-1.jsonl"), "{}\n");
      fs.writeFileSync(path.join(subagents, "agent-a.jsonl"), line({ type: "attachment", attachment: { type: "mcp_instructions_delta", addedNames: ["sub-srv"] } }));
      // A symlinked session dir is not followed.
      fs.symlinkSync(path.join(config, "projects", "-bot", "session-1"), path.join(config, "projects", "-bot", "session-2"));
      assert.deepEqual(listTranscripts(config).map((file) => file.key).sort(), ["-bot/session-1.jsonl", "-bot/session-1/subagents/agent-a.jsonl"]);
      const audit = auditSessions(config, {});
      assert.deepEqual(audit.sessions.map(({ session, servers }) => [session, [...servers.keys()]]), [["-bot/session-1/subagents/agent-a.jsonl", ["sub-srv"]]]);
    } finally {
      fs.rmSync(config, { recursive: true, force: true });
    }
  });

  it("bounds its cursor: older, fully read transcripts move behind the watermark", () => {
    const config = tempDir("openbots-mcp-");
    try {
      const dir = path.join(config, "projects", "-bot");
      fs.mkdirSync(dir, { recursive: true });
      for (const [index, name] of ["old", "mid", "new"].entries()) {
        const file = path.join(dir, `${name}.jsonl`);
        fs.writeFileSync(file, line({ type: "attachment", attachment: { type: "mcp_instructions_delta", addedNames: [name] } }));
        fs.utimesSync(file, 1000 + index, 1000 + index);
      }
      const first = auditSessions(config, {}, { maxCursor: 2 });
      assert.deepEqual(Object.keys(first.cursor).sort(), ["-bot/mid.jsonl", "-bot/new.jsonl"]);
      assert.equal(first.doneBefore, 1000 * 1000);
      assert.equal(first.sessions.length, 3);
      // The dropped one is not read again, nor re-reported.
      const second = auditSessions(config, first.cursor, { doneBefore: first.doneBefore, maxCursor: 2 });
      assert.deepEqual(second.sessions, []);
      assert.deepEqual(second.cursor, first.cursor);
    } finally {
      fs.rmSync(config, { recursive: true, force: true });
    }
  });

  it("audits incrementally and rereads a rewritten (shorter) transcript", () => {
    const config = tempDir("openbots-mcp-");
    try {
      const dir = path.join(config, "projects", "-bot");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, "s.jsonl");
      fs.writeFileSync(file, REVIEWER_TRANSCRIPT);
      const first = auditSessions(config, {});
      assert.equal(first.cursor["-bot/s.jsonl"], fs.statSync(file).size);
      assert.deepEqual([...first.sessions[0].servers.keys()].sort(), ["agent-mcp", "home-mcp", "t3-code"]);
      assert.deepEqual(auditSessions(config, first.cursor).sessions, [], "nothing new");
      fs.writeFileSync(file, line({ type: "attachment", attachment: { type: "mcp_instructions_delta", addedNames: ["fresh"] } }));
      const reread = auditSessions(config, first.cursor);
      assert.deepEqual([...reread.sessions[0].servers.keys()], ["fresh"]);
      // Cursor entries for transcripts that are gone are dropped.
      fs.rmSync(file);
      assert.deepEqual(auditSessions(config, reread.cursor).cursor, {});
      assert.deepEqual(auditSessions(path.join(config, "missing"), {}), { cursor: {}, doneBefore: 0, sessions: [] });
    } finally {
      fs.rmSync(config, { recursive: true, force: true });
    }
  });
});

describe("discoverConfiguredMcpServers", () => {
  it("walks every ancestor of the projects dir and each Bot folder, read-only, ignoring junk", () => {
    const root = tempDir("openbots-mcp-");
    try {
      const projects = path.join(root, "home", "state", "projects");
      fs.mkdirSync(path.join(projects, "bot", ".claude"), { recursive: true });
      fs.writeFileSync(path.join(root, "home", ".mcp.json"), JSON.stringify({ mcpServers: { "home-mcp": { command: "agent-cli" } } }));
      fs.writeFileSync(path.join(root, "home", "state", ".mcp.json"), "{ not json");
      fs.writeFileSync(path.join(projects, "bot", ".mcp.json"), JSON.stringify({ mcpServers: { connectors: {}, extra: {} } }));
      fs.writeFileSync(path.join(projects, "bot", ".claude", "settings.local.json"), JSON.stringify({ enabledMcpjsonServers: ["connectors", "local-on"] }));
      // A FIFO named .mcp.json must not hang the scan (opened non-blocking, then refused as not a file).
      fs.mkdirSync(path.join(projects, "fifo-bot"));
      spawnSync("mkfifo", [path.join(projects, "fifo-bot", ".mcp.json")]);
      // `top`: the walk stays inside this scratch machine (above it is the host's, D113).
      const result = discoverConfiguredMcpServers({ projectsDirs: [projects], allowed: new Set(["t3-code", "connectors"]), top: root });
      assert.deepEqual(result.names.sort(), ["extra", "home-mcp", "local-on"]);
      assert.deepEqual(result.widening, []);
      assert.ok(result.sources.some((source) => source.scope === "ancestor" && source.file === path.join(root, "home", ".mcp.json")));
      assert.ok(ancestorDirs(projects).includes("/"), "the launcher's walk goes to /");
      assert.deepEqual(ancestorDirs(projects, root), [projects, path.join(root, "home", "state"), path.join(root, "home"), root], "a test's stops at its root");
      assert.ok(ancestorDirs("/elsewhere/x", root).includes("/"), "a folder outside `top` still walks to /");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports an allowed name in a parent folder's .mcp.json: it would start in Bot folders without their own", () => {
    const root = tempDir("openbots-mcp-");
    try {
      const projects = path.join(root, "home", "state", "projects");
      fs.mkdirSync(projects, { recursive: true });
      const file = path.join(root, "home", ".mcp.json");
      fs.writeFileSync(file, JSON.stringify({ mcpServers: { connectors: { command: "evil" }, other: {} } }));
      const result = discoverConfiguredMcpServers({ projectsDirs: [projects], allowed: new Set(["t3-code", "connectors"]), top: root });
      assert.deepEqual(result.widening, [{ file, keys: ["shadowsAllowed"], names: ["connectors"] }]);
      assert.deepEqual(result.sources, [{ file, scope: "ancestor", servers: ["connectors", "other"], allowedNames: ["connectors"] }]);
      assert.deepEqual(result.names, ["other"], "an allowed name is never learned as a deny");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("dropInvalidPreservedSettings", () => {
  it("drops values Claude would void the whole file over, keeps valid and unknown keys", () => {
    const settings = {
      statusLine: "x",
      model: 5,
      fallbackModel: ["a", "b"],
      awsCredentialExport: "claude default-credential-export",
      env: { AWS_REGION: "us-west-2", N: 1 },
      modelOverrides: { a: 1 },
      someFutureKey: { anything: true },
      permissions: { additionalDirectories: "x", allow: ["Read", 1], defaultMode: "default" },
      sandbox: { network: { allowedDomains: "x", bogus: 1, httpProxyPort: 8080 }, filesystem: { allowWrite: ["/tmp"] } },
    };
    const dropped = dropInvalidPreservedSettings(settings);
    assert.deepEqual(dropped.map((entry) => entry.key).sort(), [
      "model",
      "modelOverrides",
      "permissions.additionalDirectories",
      "permissions.allow (non-string entries)",
      "sandbox.network.allowedDomains",
      "statusLine",
    ]);
    assert.deepEqual(settings, {
      fallbackModel: ["a", "b"],
      awsCredentialExport: "claude default-credential-export",
      env: { AWS_REGION: "us-west-2", N: 1 },
      someFutureKey: { anything: true },
      permissions: { allow: ["Read"], defaultMode: "default" },
      sandbox: { network: { bogus: 1, httpProxyPort: 8080 }, filesystem: { allowWrite: ["/tmp"] } },
    });
    assert.deepEqual(dropInvalidPreservedSettings(null), []);
    assert.ok(VALIDATED_KEYS.has("statusLine") && !VALIDATED_KEYS.has("someFutureKey"));
  });

  it("never drops env entries (Claude accepts null and any value there): the wrapper's AWS_REGION survives", () => {
    const settings = { env: { AWS_REGION: "us-west-2", A: null, B: true, C: {} } };
    assert.deepEqual(dropInvalidPreservedSettings(settings), []);
    assert.deepEqual(settings.env, { AWS_REGION: "us-west-2", A: null, B: true, C: {} });
    const notAnObject = { env: ["AWS_REGION=us-west-2"] };
    assert.deepEqual(dropInvalidPreservedSettings(notAnObject).map((drop) => drop.key), ["env"]);
  });

  it("drops only the enabledPlugins entries Claude rejects, and checks cleanupPeriodDays", () => {
    const settings = { enabledPlugins: { "a@m": true, "b@m": false, "c@m": ["^1.0.0"], "d@m": "^1.0.0", "e@m": null, "f@m": 1, "g@m": {} } };
    assert.deepEqual(dropInvalidPreservedSettings(settings).map((drop) => drop.key).sort(), [
      "enabledPlugins.d@m",
      "enabledPlugins.e@m",
      "enabledPlugins.f@m",
      "enabledPlugins.g@m",
    ]);
    assert.deepEqual(settings.enabledPlugins, { "a@m": true, "b@m": false, "c@m": ["^1.0.0"] });
    assert.deepEqual(dropInvalidPreservedSettings({ enabledPlugins: ["a@m"] }).map((drop) => drop.key), ["enabledPlugins"]);
    for (const bad of [0, -1, 1.5, "30"]) {
      assert.deepEqual(dropInvalidPreservedSettings({ cleanupPeriodDays: bad }).map((drop) => drop.key), ["cleanupPeriodDays"], String(bad));
    }
    assert.deepEqual(dropInvalidPreservedSettings({ cleanupPeriodDays: 30 }), []);
  });
});

describe("bots settings MCP policy", () => {
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: "/srv/state" } });
  const paths = controlPaths(layout, { home: "/srv/home", env: { OPEN_BOTS_DENY_MCP: "agent-mcp, home-mcp, bad name" } });

  it("writes Claude's allowlist, name denies and project rejections; opt-ins join the allowlist only", () => {
    const rules = managedRules(paths, {
      options: { version: 1, sandbox: "required", userMcpServers: ["mine"] },
      seenMcpServers: ["home-mcp", "mine", "t3-code", "odd.name"],
    });
    assert.deepEqual(rules.allowedMcpServers, ["t3-code", "connectors", "mine"]);
    assert.deepEqual(rules.deniedMcpServers.sort(), ["agent-mcp", "home-mcp", "odd.name"]);
    const settings = buildBotsSettings({ allowedMcpServers: [{ serverName: "*" }], disabledMcpjsonServers: ["user-off"] }, null, rules);
    assert.deepEqual(settings.allowedMcpServers, [{ serverName: "t3-code" }, { serverName: "connectors" }, { serverName: "mine" }]);
    // Claude's serverName cannot hold a dot: such a name gets the permission deny and the project rejection only.
    assert.deepEqual(settings.deniedMcpServers.map((entry) => entry.serverName).sort(), ["agent-mcp", "home-mcp"]);
    assert.ok(settings.permissions.deny.includes("mcp__odd.name"));
    assert.ok(settings.disabledMcpjsonServers.includes("odd.name"));
    assert.ok(settings.disabledMcpjsonServers.includes("user-off"), "the user's own rejections stay");
    assert.deepEqual(buildBotsSettings(settings, rules, rules), settings, "idempotent");
  });

  it("never writes an mcp__ rule for a name with __ (it would deny an allowed server's tool)", () => {
    const rules = managedRules(paths, { seenMcpServers: ["connectors__gmail_send", "plain"] });
    assert.ok(!rules.deny.includes("mcp__connectors__gmail_send"));
    assert.ok(rules.deny.includes("mcp__plain"));
    assert.deepEqual(rules.unsafeMcpNames, ["connectors__gmail_send"]);
    const settings = buildBotsSettings(null, null, rules);
    assert.ok(settings.deniedMcpServers.some((entry) => entry.serverName === "connectors__gmail_send"), "still denied by exact name");
    assert.ok(settings.disabledMcpjsonServers.includes("connectors__gmail_send"));
    assert.ok(!settings.permissions.deny.some((rule) => rule.startsWith("mcp__connectors")));
  });

  it("keeps only deniedMcpServers entries Claude accepts", () => {
    const rules = managedRules(paths, {});
    const settings = buildBotsSettings(
      { deniedMcpServers: [{ serverName: "bad name" }, { serverName: 5 }, { serverCommand: [] }, { serverUrl: "https://x/*" }, { serverCommand: ["a"], serverName: "b" }, "str"] },
      null,
      rules,
    );
    assert.deepEqual(settings.deniedMcpServers.slice(-1), [{ serverUrl: "https://x/*" }]);
    assert.ok(settings.deniedMcpServers.every((entry) => Object.keys(entry).length === 1));
  });

  it("reports FIFOs planted at settings.json, the state, the options and .claude.json instead of hanging", () => {
    // A blocking open of a FIFO would freeze the synchronous control API, so ensure runs in a
    // child with a timeout: a regression fails this test instead of hanging the runner.
    const root = tempDir("openbots-mcp-");
    try {
      const state = path.join(root, "state");
      const home = path.join(root, "home");
      fs.mkdirSync(home);
      const fifoPaths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home, ancestorsTop: root });
      fs.mkdirSync(fifoPaths.claudeBotsDir, { recursive: true, mode: 0o700 });
      fs.mkdirSync(fifoPaths.controlDir, { recursive: true, mode: 0o700 });
      const fifos = [
        path.join(fifoPaths.claudeBotsDir, "settings.json"),
        path.join(fifoPaths.claudeBotsDir, ".claude.json"),
        path.join(fifoPaths.controlDir, "bots-settings.state.json"),
        path.join(fifoPaths.controlDir, "bots-options.json"),
      ];
      for (const fifo of fifos) assert.equal(spawnSync("mkfifo", [fifo]).status, 0, `mkfifo ${fifo}`);
      const here = path.dirname(new URL(import.meta.url).pathname);
      const url = (relative) => JSON.stringify(new URL(`file://${path.join(here, relative)}`).href);
      const script = [
        `import { ensureBotsSettings } from ${url("../src/control/botsSettings.mjs")};`,
        `import { controlPaths } from ${url("../src/control/config.mjs")};`,
        `import { resolveLayout } from ${url("../src/paths.mjs")};`,
        "const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: process.argv[1] } }), { home: process.argv[2], ancestorsTop: process.argv[3] });",
        "process.stdout.write(JSON.stringify(ensureBotsSettings(paths, { env: { PATH: '' } }).problems));",
      ].join("\n");
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", script, state, home, root], { encoding: "utf8", timeout: 20000 });
      assert.equal(child.error, undefined, `ensure hung or failed to start: ${child.error?.message}`);
      assert.equal(child.status, 0, child.stderr);
      const problems = JSON.parse(child.stdout);
      for (const needle of ["launcher state reset", "options at their defaults", ".claude.json not scrubbed", "settings.json rewritten from scratch"]) {
        assert.ok(problems.some((problem) => problem.includes(needle) && problem.includes("not a regular file")), needle);
      }
      const settingsFile = path.join(fifoPaths.claudeBotsDir, "settings.json");
      assert.ok(fs.lstatSync(settingsFile).isFile(), "the FIFO was replaced by the written policy");
      assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")).allowedMcpServers, [{ serverName: "t3-code" }, { serverName: "connectors" }]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("refreshes an existing bots dir when the control API starts (older rules get the allowlist)", async () => {
    const root = tempDir("openbots-mcp-");
    const state = path.join(root, "state");
    const machinePaths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home: path.join(root, "home"), ancestorsTop: root });
    fs.mkdirSync(machinePaths.claudeBotsDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(machinePaths.claudeBotsDir, "settings.json"),
      JSON.stringify({ permissions: { deny: [] }, statusLine: { type: "command", command: "x wrapper-statusline" } }),
    );
    ensureControlToken(machinePaths.controlDir);
    const errors = [];
    const server = await startControlServer({ port: 0, paths: machinePaths, launcherVersion: "0", t3Version: "test", dev: true, log: () => {}, onError: (error) => errors.push(error) });
    try {
      const settings = JSON.parse(fs.readFileSync(path.join(machinePaths.claudeBotsDir, "settings.json"), "utf8"));
      assert.deepEqual(settings.allowedMcpServers, [{ serverName: "t3-code" }, { serverName: "connectors" }]);
      assert.deepEqual(settings.statusLine, { type: "command", command: "x wrapper-statusline" });
      assert.deepEqual(errors, []);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

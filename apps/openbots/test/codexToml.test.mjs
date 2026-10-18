import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { joinEntries, parseKeyPath, renderToml, splitToml, tomlKey, tomlString, tomlValue } from "../src/control/codexToml.mjs";

/** The shape a wrapper and Codex write (paths made generic). */
const WRAPPER_STYLE = `model_provider = "amazon-bedrock"
forced_login_method = "api"
check_for_update_on_startup = false
chatgpt_base_url = "http://127.0.0.1:9"
approvals_reviewer = "auto_review"
notify = [
  "say",
  "done",
]

[model_providers.amazon-bedrock.aws]
region = "us-east-2"

[model_providers.amazon-bedrock.aws.credential_export]
command = "/opt/wrapper/codex/bin/codex"
args = ["credential-process"]

[otel]
log_user_prompt = true
exporter = { otlp-http = { endpoint = "http://127.0.0.1:26321/v1/logs", protocol = "binary" } }
environment = "stable"

[projects."/home/u/bots/alpha"]
trust_level = "trusted"

[plugins."visualize@openai-bundled"]
enabled = true

[mcp_servers.agent-mcp]
args = [
    "--include-tools",
    "*",
    "--exclude-tools",
    "[not a header]",
]
command = "agent-mcp"

[shell_environment_policy]
inherit = "all"

[[skills.config]]
path = "/home/u/.agents/skills/x/SKILL.md"
enabled = false
`;

describe("tomlString / tomlKey / tomlValue", () => {
  it("escapes quotes and backslashes and refuses control characters", () => {
    assert.equal(tomlString('a"b\\c'), '"a\\"b\\\\c"');
    assert.throws(() => tomlString("a\nb"), /control character/);
    assert.throws(() => tomlString("a\u007fb"), /control character/);
    assert.throws(() => tomlString("a\u0000b"), /control character/);
  });
  it("quotes keys that are not bare", () => {
    assert.equal(tomlKey("t3-code"), "t3-code");
    assert.equal(tomlKey("/home/u/.ssh"), '"/home/u/.ssh"');
    assert.equal(tomlKey(":workspace_roots"), '":workspace_roots"');
  });
  it("renders strings, booleans, integers and arrays only", () => {
    assert.equal(tomlValue(["a", "b"]), '["a", "b"]');
    assert.equal(tomlValue([]), "[]");
    assert.equal(tomlValue(false), "false");
    assert.equal(tomlValue(5), "5");
    assert.throws(() => tomlValue(1.5), /integer/);
    assert.throws(() => tomlValue(null), /unsupported/);
  });
});

describe("parseKeyPath", () => {
  it("reads bare, basic and literal segments", () => {
    assert.deepEqual(parseKeyPath('projects."/home/u/a.b"'), ["projects", "/home/u/a.b"]);
    assert.deepEqual(parseKeyPath("model_providers.amazon-bedrock.aws"), ["model_providers", "amazon-bedrock", "aws"]);
    assert.deepEqual(parseKeyPath(`plugins.'x@y'`), ["plugins", "x@y"]);
    assert.deepEqual(parseKeyPath('a."b\\"c"'), ["a", 'b"c']);
    assert.equal(parseKeyPath("a..b"), null);
    assert.equal(parseKeyPath('a."open'), null);
  });
});

describe("splitToml", () => {
  it("round-trips a wrapper-style file byte for byte", () => {
    const { entries, problems } = splitToml(WRAPPER_STYLE);
    assert.deepEqual(problems, []);
    assert.equal(joinEntries(entries), WRAPPER_STYLE);
  });
  it("finds top-level keys (multi-line values included) and every table by its path", () => {
    const { entries } = splitToml(WRAPPER_STYLE);
    const keys = entries.filter((e) => e.kind === "key").map((e) => e.path.join("."));
    assert.deepEqual(keys, ["model_provider", "forced_login_method", "check_for_update_on_startup", "chatgpt_base_url", "approvals_reviewer", "notify"]);
    assert.equal(entries.find((e) => e.kind === "key" && e.path[0] === "notify").lines.length, 4);
    const tables = entries.filter((e) => e.kind !== "key" && e.kind !== "trivia").map((e) => `${e.kind}:${e.path.join(".")}`);
    assert.deepEqual(tables, [
      "table:model_providers.amazon-bedrock.aws",
      "table:model_providers.amazon-bedrock.aws.credential_export",
      "table:otel",
      "table:projects./home/u/bots/alpha",
      "table:plugins.visualize@openai-bundled",
      "table:mcp_servers.agent-mcp",
      "table:shell_environment_policy",
      "array:skills.config",
    ]);
  });
  it("never takes a bracket inside a multi-line array or string for a header", () => {
    const text = 'a = [\n  "x",\n]\n[t]\nk = """\n[not.a.header]\n"""\nj = [\n[1, 2],\n]\n[u]\nz = 1\n';
    const { entries, problems } = splitToml(text);
    assert.deepEqual(problems, []);
    assert.deepEqual(
      entries.filter((e) => e.kind === "table").map((e) => e.path.join(".")),
      ["t", "u"],
    );
    assert.equal(joinEntries(entries), text);
  });
  it("reports what it cannot read", () => {
    assert.match(splitToml("a = [\n 1,\n").problems.join(), /not closed/);
    assert.match(splitToml("[a.\nb = 1\n").problems.join(), /malformed|unreadable/);
    assert.match(splitToml("just words\n").problems.join(), /not a key = value/);
  });
});

describe("renderToml", () => {
  it("puts top-level values first, then tables depth first, and arrays of tables", () => {
    const text = renderToml(
      {
        approval_policy: "on-request",
        features: { apps: false },
        permissions: { openbots: { extends: ":workspace", filesystem: { "/home/u/.ssh": "deny", ":workspace_roots": { "AGENTS.md": "read" } } } },
        skills: { include_instructions: false, config: [{ path: "/x/SKILL.md", enabled: false }], bundled: { enabled: false } },
        empty: {},
      },
      { comment: ["Managed"], arrayTables: ["skills.config"] },
    );
    assert.equal(
      text,
      [
        "# Managed",
        'approval_policy = "on-request"',
        "",
        "[features]",
        "apps = false",
        "",
        "[permissions.openbots]",
        'extends = ":workspace"',
        "",
        "[permissions.openbots.filesystem]",
        '"/home/u/.ssh" = "deny"',
        "",
        '[permissions.openbots.filesystem.":workspace_roots"]',
        '"AGENTS.md" = "read"',
        "",
        "[skills]",
        "include_instructions = false",
        "",
        "[[skills.config]]",
        'path = "/x/SKILL.md"',
        "enabled = false",
        "",
        "[skills.bundled]",
        "enabled = false",
        "",
        "[empty]",
        "",
      ].join("\n"),
    );
    // What it renders, the splitter reads back with the same paths.
    const { entries, problems } = splitToml(text);
    assert.deepEqual(problems, []);
    assert.ok(entries.some((e) => e.kind === "array" && e.path.join(".") === "skills.config"));
  });
});

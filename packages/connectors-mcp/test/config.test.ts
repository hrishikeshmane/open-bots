import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathForms, resolveConfig } from "../src/config.ts";
import { formatAllowlist, parseAllowlist, parseBotId } from "../src/scope.ts";
import { scratchDir } from "./scratch.ts";

const layout = () => {
  // Its real path: on macOS the temp dir is under /var, a link to /private/var, and pathForms resolves links.
  const root = realpathSync(scratchDir("connectors-config-"));
  const bot = join(root, "bots", "chief");
  const state = join(root, "state");
  mkdirSync(bot, { recursive: true });
  mkdirSync(state, { recursive: true });
  const key = join(state, "api.key");
  writeFileSync(key, "k".repeat(40), { mode: 0o600 });
  const manifest = join(state, "bundle", "manifest.json");
  return { root, bot, state, key, manifest, audit: join(state, "audit.jsonl") };
};
const serveArgs = (l: ReturnType<typeof layout>) => ["--bot", "chief", "--executor-key-file", l.key, "--audit-file", l.audit, "--rules-manifest", l.manifest];
/** serve is launched from the bundle's mcp.json, which always sets the snapshot. */
const SNAP = { CONNECTORS_RULES_SNAPSHOT: "sha256:test" };

test("allowlist: slug, slug@account, per-app class ceilings; read-only by default; financial only when named", () => {
  assert.deepEqual(parseAllowlist("gmail, slack@acct_1 ,notes"), [
    { slug: "gmail", classes: ["read"] },
    { slug: "slack", account: "acct_1", classes: ["read"] },
    { slug: "notes", classes: ["read"] },
  ]);
  assert.deepEqual(parseAllowlist("gmail:read+write+outbound,stripe:read+financial"), [
    { slug: "gmail", classes: ["read", "write", "outbound"] },
    { slug: "stripe", classes: ["read", "financial"] },
  ]);
  // The reviewer's comma form: bare class names continue the previous entry.
  assert.deepEqual(parseAllowlist("gmail:read,write,outbound,notes"), [
    { slug: "gmail", classes: ["read", "write", "outbound"] },
    { slug: "notes", classes: ["read"] },
  ]);
  assert.deepEqual(parseAllowlist("gmail@acct_9:outbound+read"), [{ slug: "gmail", account: "acct_9", classes: ["read", "outbound"] }]);
  assert.equal(formatAllowlist(parseAllowlist("gmail@a:read+outbound,notes")), "gmail@a:read+outbound,notes:read");
  assert.deepEqual(parseAllowlist(formatAllowlist(parseAllowlist("gmail@a:read+outbound,notes"))), parseAllowlist("gmail@a:read+outbound,notes"));
  assert.deepEqual(parseAllowlist(""), []);
  assert.deepEqual(parseAllowlist(undefined), []);
  assert.throws(() => parseAllowlist("*"), /Wildcards/);
  assert.throws(() => parseAllowlist("gmail:*"), /Wildcards/);
  assert.throws(() => parseAllowlist("gmail:admin"), /Invalid classes/);
  assert.throws(() => parseAllowlist("notes,write"), /explicit class list/);
  assert.throws(() => parseAllowlist("read"), /explicit class list/);
  assert.throws(() => parseAllowlist("Gmail"), /Invalid/);
  assert.throws(() => parseAllowlist("a@b@c"), /Invalid/);
  assert.throws(() => parseAllowlist("gmail,gmail:read+write"), /twice/);
  assert.throws(() => parseBotId("../etc"), /Bot id/);
});

test("env configures the adapter; argv wins over env", () => {
  const l = layout();
  const config = resolveConfig(
    ["serve", "--apps", "notes"],
    {
      CONNECTORS_BOT_ID: "chief",
      CONNECTORS_APPS: "gmail",
      CONNECTORS_EXECUTOR_KEY_FILE: l.key,
      CONNECTORS_AUDIT_FILE: l.audit,
      CONNECTORS_RULES_MANIFEST: l.manifest,
      CONNECTORS_MODE: "unattended",
      CONNECTORS_PROPOSALS_FILE: join(l.state, "p.jsonl"),
      CONNECTORS_CLAUDE_SETTINGS: `${join(l.state, "u1.json")}:${join(l.state, "u2.json")}`,
      ...SNAP,
    },
    l.bot,
  );
  assert.equal(config.botId, "chief");
  assert.deepEqual(config.apps, [{ slug: "notes", classes: ["read"] }]);
  assert.equal(config.mode, "unattended");
  assert.equal(config.executorUrl, "http://127.0.0.1:4312");
  assert.equal(config.botDir, l.bot);
  assert.equal(config.executorDataDir, join(homedir(), ".executor"), "Executor's data dir is protected by default");
  assert.deepEqual(config.claudeSettings, [join(l.state, "u1.json"), join(l.state, "u2.json")]);
  assert.equal(config.withUnattended, false);
});

test("the Executor key is never accepted as a value", () => {
  const l = layout();
  for (const arg of ["--executor-key", "--executor-key=abc", "--key", "--api-key=abc", "--token=abc"]) {
    assert.throws(
      () => resolveConfig([arg, ...serveArgs(l)], SNAP, l.bot),
      (error: Error) => /file path/.test(error.message) && !error.message.includes("abc"),
      arg,
    );
  }
  assert.throws(
    () => resolveConfig(["serve", "SUPERSECRETKEY", ...serveArgs(l)], SNAP, l.bot),
    (error: Error) => !error.message.includes("SUPERSECRETKEY"),
  );
});

test("key, audit, manifest, bundle, proposals, overrides and HMAC key must be outside the Bot folder (symlinks resolved)", () => {
  const l = layout();
  const inside = join(l.bot, "api.key");
  writeFileSync(inside, "k".repeat(40));
  const with_ = (flag: string, value: string) => {
    const args = serveArgs(l);
    const index = args.indexOf(flag);
    if (index === -1) return [...args, flag, value];
    args[index + 1] = value;
    return args;
  };
  assert.throws(() => resolveConfig(with_("--executor-key-file", inside), SNAP, l.bot), /Executor key file must be outside/);
  assert.throws(() => resolveConfig(with_("--audit-file", join(l.bot, "a.jsonl")), SNAP, l.bot), /audit file must be outside/);
  assert.throws(() => resolveConfig(with_("--rules-manifest", join(l.bot, "manifest.json")), SNAP, l.bot), /rules manifest must be outside/);
  assert.throws(() => resolveConfig(with_("--proposals-file", "./p.jsonl"), SNAP, l.bot), /proposals file must be outside/);
  assert.throws(() => resolveConfig(with_("--overrides", join(l.bot, "o.json")), SNAP, l.bot), /overrides file must be outside/);
  assert.throws(() => resolveConfig(with_("--audit-hmac-key-file", join(l.bot, "h.key")), SNAP, l.bot), /HMAC key file must be outside/);
  assert.throws(
    () => resolveConfig(["rules", "--bot", "chief", "--executor-key-file", l.key, "--audit-file", l.audit, "--out", join(l.bot, "bundle")], {}, l.bot),
    /bundle directory must be outside/,
  );
  // A symlink from outside into the Bot folder is caught.
  const link = join(l.state, "link.key");
  symlinkSync(inside, link);
  assert.throws(() => resolveConfig(with_("--executor-key-file", link), SNAP, l.bot), /outside/);
  // The Bot folder given as a symlink is resolved too.
  const botLink = join(l.root, "bot-link");
  symlinkSync(l.bot, botLink);
  assert.throws(() => resolveConfig([...with_("--executor-key-file", inside), "--bot-dir", botLink], SNAP, l.root), /outside/);
});

test("serve requires a key file, an audit file and a rules manifest; rules requires --out; --codex is refused", () => {
  const l = layout();
  const base = ["--bot", "chief"];
  assert.throws(() => resolveConfig([...base, "--audit-file", l.audit, "--rules-manifest", l.manifest], SNAP, l.bot), /key file is required/);
  assert.throws(() => resolveConfig([...base, "--executor-key-file", l.key, "--rules-manifest", l.manifest], SNAP, l.bot), /audit file is required/);
  assert.throws(() => resolveConfig([...base, "--executor-key-file", l.key, "--audit-file", l.audit], SNAP, l.bot), /rules manifest is required/);
  // Review round 2: the snapshot is required, and unattended serve needs a proposals file.
  assert.throws(() => resolveConfig(serveArgs(l), {}, l.bot), /CONNECTORS_RULES_SNAPSHOT is required/);
  assert.throws(() => resolveConfig([...serveArgs(l), "--mode", "unattended"], SNAP, l.bot), /needs a proposals file/);
  assert.equal(resolveConfig([...serveArgs(l), "--mode", "unattended", "--proposals-file", join(l.state, "p.jsonl")], SNAP, l.bot).mode, "unattended");
  assert.throws(() => resolveConfig(["rules", ...base, "--executor-key-file", l.key, "--audit-file", l.audit], {}, l.bot), /--out/);
  const rules = resolveConfig(["rules", ...base, "--executor-key-file", l.key, "--audit-file", l.audit, "--out", join(l.state, "bundle")], {}, l.bot);
  assert.equal(rules.outDir, join(l.state, "bundle"));
  assert.throws(
    () => resolveConfig(["rules", "--codex", ...base, "--executor-key-file", l.key, "--audit-file", l.audit, "--out", join(l.state, "bundle")], {}, l.bot),
    /Codex connectors are disabled in v1/,
  );
  assert.throws(() => resolveConfig([...serveArgs(l), "--mode", "yolo"], SNAP, l.bot), /Mode/);
  const withUnattended = resolveConfig(["rules", ...base, "--executor-key-file", l.key, "--audit-file", l.audit, "--out", join(l.state, "b2"), "--with-unattended"], {}, l.bot);
  assert.equal(withUnattended.withUnattended, true);
});

test("pathForms: a path as typed and resolved through a symlinked parent (review round 2)", () => {
  const l = layout();
  const realHome = join(l.root, "local", "home", "u");
  mkdirSync(join(realHome, ".executor"), { recursive: true });
  const linkHome = join(l.root, "home-u");
  symlinkSync(realHome, linkHome);
  assert.deepEqual(pathForms(join(linkHome, ".executor")), [join(linkHome, ".executor"), join(realHome, ".executor")]);
  // A not-yet-existing file under the symlink still resolves through its existing parent.
  assert.deepEqual(pathForms(join(linkHome, "audit", "a.jsonl")), [join(linkHome, "audit", "a.jsonl"), join(realHome, "audit", "a.jsonl")]);
  assert.deepEqual(pathForms(join(realHome, ".executor")), [join(realHome, ".executor")]);
});

// A `claude` for QA scripts that is the REAL Claude Code for everything a Bot does (turns, the
// approval cards, the sandbox, `auth status`, `--version`), pointed at a loopback stub model
// (claude-stub-model.mjs), and the stand-in (claude-stand-in.cjs) for `auth login` only, so the app's
// Connect Claude can sign in again with a made-up code and never a real account. Written into a
// scratch folder at run time (it names this run's Claude Code and stub), never installed anywhere real.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const STAND_IN = path.join(path.dirname(fileURLToPath(import.meta.url)), "claude-stand-in.cjs");

/**
 * Claude Code's variables that would send it anywhere but the stub, or sign it in some other way:
 * each is cleared before Claude Code runs.
 */
export const ROUTING_VARIABLES = Object.freeze(["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_BEDROCK_BASE_URL", "ANTHROPIC_VERTEX_BASE_URL", "ANTHROPIC_FOUNDRY_BASE_URL", "AWS_PROFILE", "AWS_BEARER_TOKEN_BEDROCK", "ANTHROPIC_CUSTOM_HEADERS"]);

/** What Claude Code runs with: the stub as its API, no cloud provider, no retries, nothing else of its own. */
export function stubEnvironment(stubUrl) {
  return {
    ANTHROPIC_BASE_URL: stubUrl,
    CLAUDE_CODE_USE_BEDROCK: "0",
    CLAUDE_CODE_USE_VERTEX: "0",
    CLAUDE_CODE_USE_FOUNDRY: "0",
    CLAUDE_CODE_MAX_RETRIES: "0",
    DISABLE_TELEMETRY: "1",
    DISABLE_AUTOUPDATER: "1",
    DISABLE_ERROR_REPORTING: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
}

const quote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

/**
 * Writes `<dir>/claude`: `auth login` goes to the stand-in, everything else execs
 * `native` (a native Claude Code binary) with stubEnvironment(stubUrl) and ROUTING_VARIABLES
 * cleared. `node`: the Node that runs the stand-in. Returns the file's path.
 */
export function writeStubClaude({ dir, native, stubUrl, node = process.execPath }) {
  if (!path.isAbsolute(native) || !fs.statSync(native).isFile()) throw new Error(`no Claude Code binary at ${native}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, "claude");
  const exports = Object.entries(stubEnvironment(stubUrl)).map(([name, value]) => `export ${name}=${quote(value)}`);
  const script = [
    "#!/bin/sh",
    "# A QA run's claude (scripts/qa/fixtures/claude-stub-cli.mjs): Claude Code itself against a stub model; the stand-in signs in.",
    `if [ "$1" = auth ] && [ "$2" = login ]; then exec ${quote(node)} ${quote(STAND_IN)} "$@"; fi`,
    `unset ${ROUTING_VARIABLES.join(" ")}`,
    ...exports,
    `exec ${quote(native)} "$@"`,
    "",
  ].join("\n");
  fs.writeFileSync(file, script, { mode: 0o700 });
  return file;
}

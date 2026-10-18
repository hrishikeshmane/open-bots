import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { cleanEnv, isScrubbedEnvKey } from "../src/env.mjs";

describe("cleanEnv", () => {
  const source = {
    PATH: "/usr/bin",
    HOME: "/home/u",
    NODE_PATH: "/home/u/.t3/runtime/versions/x/node_modules",
    NODE_OPTIONS: "--require evil",
    LD_PRELOAD: "/home/u/.local/lib/memfd_shim.so",
    T3CODE_HOME: "/home/u/.t3",
    T3CODE_PORT: "3773",
    VITE_HTTP_URL: "http://127.0.0.1:3773",
    CLAUDECODE: "1",
    CLAUDE_PID: "1",
    CLAUDE_CODE_SESSION_ID: "s",
    CLAUDE_CODE_MESSAGING_SOCKET: "/run/user/1/cc.sock",
    CLAUDE_CODE_MESSAGING_TOKEN: "secret",
    AI_AGENT: "claude-code",
    ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-5-5",
    AWS_REGION: "us-west-2",
    CLAUDE_CODE_USE_BEDROCK: "1",
  };

  it("drops live-T3 and Claude session plumbing, keeps model routing", () => {
    const env = cleanEnv({}, source);
    for (const key of ["NODE_PATH", "NODE_OPTIONS", "LD_PRELOAD", "T3CODE_HOME", "T3CODE_PORT", "VITE_HTTP_URL", "CLAUDECODE", "CLAUDE_PID", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_MESSAGING_SOCKET", "CLAUDE_CODE_MESSAGING_TOKEN", "AI_AGENT"]) {
      assert.equal(env[key], undefined, key);
    }
    for (const key of ["PATH", "HOME", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "AWS_REGION", "CLAUDE_CODE_USE_BEDROCK"]) {
      assert.equal(env[key], source[key], key);
    }
  });

  it("lets explicit extras through, including scrubbed names", () => {
    const env = cleanEnv({ T3CODE_TELEMETRY_ENABLED: "false", NODE_PATH: "/ours" }, source);
    assert.equal(env.T3CODE_TELEMETRY_ENABLED, "false");
    assert.equal(env.NODE_PATH, "/ours");
  });

  it("matches whole names only", () => {
    assert.equal(isScrubbedEnvKey("NODE_PATHS"), false);
    assert.equal(isScrubbedEnvKey("MY_T3CODE_X"), false);
    assert.equal(isScrubbedEnvKey("T3CODE_ANYTHING"), true);
  });
});

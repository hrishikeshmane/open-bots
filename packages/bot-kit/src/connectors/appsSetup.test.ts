import { describe, expect, it } from "vite-plus/test";

import type { CatalogApp, ConnectorsOverview, ExecutorStatus } from "../control/index.ts";
import { addAppErrorText, appsHostProblem, appsPower, appsSetupSteps, canTurnOn, customAppUrlProblem, MCP_PRESETS } from "./appsSetup.ts";

const status = (patch: Partial<ExecutorStatus> = {}): ExecutorStatus => ({
  configured: true,
  mode: "managed",
  url: "http://127.0.0.1:4312",
  version: "2.0.0-beta.18",
  reachable: true,
  error: null,
  keyFile: null,
  dataDir: null,
  protection: null,
  sidecar: null,
  findings: [],
  problems: [],
  ...patch,
});
const app = (state: CatalogApp["state"]): CatalogApp => ({ id: "app_1", slug: "gmail", name: "Gmail", state, requirements: [], accounts: [], tools: [], filtered: [], classes: { read: 0, write: 0, outbound: 0, destructive: 0, financial: 0 } });
const overview = (apps: number): ConnectorsOverview => ({
  bots: [{ botId: "scout", allowlist: apps ? { version: 1, apps: [{ slug: "gmail", classes: ["read"] }] } : null, installed: apps > 0, snapshot: null, installedAt: null, problem: null }],
});

describe("Turn on apps: where Executor is", () => {
  it("reads off, starting, down, failed and on from the status", () => {
    expect(appsPower(null)).toBe("off");
    expect(appsPower(status({ configured: false, mode: null, reachable: false }))).toBe("off");
    expect(appsPower(status({ configured: false, mode: null, reachable: false, turnOn: { state: "starting", error: null, at: null } }))).toBe("starting");
    expect(appsPower(status({ reachable: false }))).toBe("down");
    expect(appsPower(status({ configured: false, mode: null, reachable: false, turnOn: { state: "failed", error: "npx failed", at: null } }))).toBe("failed");
    expect(appsPower(status())).toBe("on");
  });

  it("offers Turn on only where the launcher can do it: not set up, or its own Executor down", () => {
    expect(canTurnOn(status({ configured: false, mode: null, reachable: false }))).toBe(true);
    expect(canTurnOn(status({ reachable: false }))).toBe(true);
    expect(canTurnOn(status({ mode: "external", reachable: false }))).toBe(false);
    expect(canTurnOn(status())).toBe(false);
    expect(canTurnOn(status({ configured: false, mode: null, reachable: false, turnOn: { state: "starting", error: null, at: null } }))).toBe(false);
  });

  it("never offers Turn on where this computer can't run Executor, and says why (QA v0.4 bug 4)", () => {
    const hostProblem = "Connected apps need a newer system (glibc 2.35+); this machine has glibc 2.26";
    expect(canTurnOn(status({ configured: false, mode: null, reachable: false, hostProblem }))).toBe(false);
    expect(appsHostProblem(status({ configured: false, mode: null, reachable: false, hostProblem }))).toBe(hostProblem);
    expect(canTurnOn(status({ reachable: false, hostProblem }))).toBe(false);
    expect(appsHostProblem(status({ mode: "external", hostProblem }))).toBeNull();
    expect(appsHostProblem(status({ hostProblem: null }))).toBeNull();
  });
});

describe("the three steps", () => {
  it("each is done from facts, and the first not done is current", () => {
    expect(appsSetupSteps({ status: null, apps: null, overview: null }).current).toBe("turn-on");
    expect(appsSetupSteps({ status: status(), apps: [app("not_connected")], overview: overview(0) }).current).toBe("connect");
    expect(appsSetupSteps({ status: status(), apps: [app("connected")], overview: overview(0) }).current).toBe("grant");
    const done = appsSetupSteps({ status: status(), apps: [app("connected")], overview: overview(1) });
    expect(done.current).toBe(null);
    expect(done.steps.map((step) => step.title)).toEqual(["Turn on apps", "Connect an account", "Give a Bot access"]);
  });

  it("an account counts only while Executor answers", () => {
    expect(appsSetupSteps({ status: status({ reachable: false }), apps: [app("connected")], overview: null }).steps[1]?.done).toBe(false);
  });
});

describe("a custom app's URL as typed", () => {
  it("takes https anywhere and http on this computer", () => {
    expect(customAppUrlProblem("https://mcp.example.com/mcp")).toBe(null);
    expect(customAppUrlProblem(" http://127.0.0.1:4978/mcp ")).toBe(null);
    expect(customAppUrlProblem("http://localhost:8080/mcp")).toBe(null);
  });

  it("says what's wrong otherwise", () => {
    expect(customAppUrlProblem("")).toMatch(/Paste/);
    expect(customAppUrlProblem("http://example.com/mcp")).toMatch(/https/);
    expect(customAppUrlProblem("file:///etc/passwd")).toMatch(/https/);
    expect(customAppUrlProblem("https://u:p@example.com/")).toMatch(/password/);
    expect(customAppUrlProblem("https://example.com/?k=1")).toMatch(/query/);
    expect(customAppUrlProblem("https://example.com/{x}")).toMatch(/placeholders/);
    expect(customAppUrlProblem("https://exa\u200bmple.com/")).toMatch(/hidden/);
    expect(customAppUrlProblem("mcp.example.com")).toMatch(/isn't a URL/);
    expect(customAppUrlProblem("https://127.0.0.1:8443/mcp")).toMatch(/http:\/\/127\.0\.0\.1/);
    expect(customAppUrlProblem(`https://example.com/${"a".repeat(2100)}`)).toMatch(/too long/);
  });
});

describe("the launcher's refusals in words", () => {
  it("by code, else its own message", () => {
    expect(addAppErrorText({ code: "name_taken", error: "x" })).toMatch(/another name/);
    expect(addAppErrorText({ code: "launcher_port", error: "x" })).toMatch(/OpenBots, Executor/);
    expect(addAppErrorText({ code: "slug_granted", error: "a Bot's saved grant already names it" })).toBe("a Bot's saved grant already names it");
    expect(addAppErrorText({ error: "Could not reach this MCP server." })).toBe("Could not reach this MCP server.");
  });
});

describe("one-tap presets", () => {
  it("are vendor-run https MCP servers that pass the custom app check, each with its source", () => {
    expect(MCP_PRESETS.map((preset) => preset.id)).toEqual(["notion", "linear", "atlassian"]);
    for (const preset of MCP_PRESETS) {
      expect(customAppUrlProblem(preset.url)).toBe(null);
      expect(preset.url.startsWith("https://")).toBe(true);
      expect(new URL(preset.source).protocol).toBe("https:");
    }
  });
});

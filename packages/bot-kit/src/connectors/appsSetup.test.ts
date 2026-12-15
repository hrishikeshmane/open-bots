import { describe, expect, it } from "vite-plus/test";

import type { ExecutorStatus } from "../control/index.ts";
import { addAppErrorText, appsElsewhere, connectAppsRowLine, appsHostProblem, appsOffLine, appsPortProblem, appsPower, appsSetupLine, canTurnOn, MCP_PRESETS, noAppsYetLine, remoteHostProblem, searchEmptyLine } from "./appsSetup.ts";
import { customAppUrlProblem } from "./customApi.ts";

const status = (patch: Partial<ExecutorStatus> = {}): ExecutorStatus => ({
  configured: true,
  mode: "managed",
  url: "http://127.0.0.1:4312",
  version: "2.0.0-beta.37",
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

describe("setting apps up: where Executor is", () => {
  it("reads off, starting, down, failed and on from the status", () => {
    expect(appsPower(null)).toBe("off");
    expect(appsPower(status({ configured: false, mode: null, reachable: false }))).toBe("off");
    expect(appsPower(status({ configured: false, mode: null, reachable: false, turnOn: { state: "starting", error: null, at: null } }))).toBe("starting");
    expect(appsPower(status({ reachable: false }))).toBe("down");
    expect(appsPower(status({ configured: false, mode: null, reachable: false, turnOn: { state: "failed", error: "npx failed", at: null } }))).toBe("failed");
    expect(appsPower(status())).toBe("on");
  });

  it("sets up only where the launcher can do it: not set up, or its own Executor down", () => {
    expect(canTurnOn(status({ configured: false, mode: null, reachable: false }))).toBe(true);
    expect(canTurnOn(status({ reachable: false }))).toBe(true);
    expect(canTurnOn(status({ mode: "external", reachable: false }))).toBe(false);
    expect(canTurnOn(status())).toBe(false);
    expect(canTurnOn(status({ configured: false, mode: null, reachable: false, turnOn: { state: "starting", error: null, at: null } }))).toBe(false);
  });

  it("never sets up where this computer can't run Executor, and keeps why (QA v0.4 bug 4)", () => {
    const hostProblem = "Connected apps need a newer system (glibc 2.35+); this machine has glibc 2.26";
    expect(canTurnOn(status({ configured: false, mode: null, reachable: false, hostProblem }))).toBe(false);
    expect(appsHostProblem(status({ configured: false, mode: null, reachable: false, hostProblem }))).toBe(hostProblem);
    expect(canTurnOn(status({ reachable: false, hostProblem }))).toBe(false);
    expect(appsHostProblem(status({ mode: "external", hostProblem }))).toBeNull();
    expect(appsHostProblem(status({ hostProblem: null }))).toBeNull();
  });
});

describe("one tap: setting up, and apps on another computer", () => {
  const off = (patch: Partial<ExecutorStatus> = {}) => status({ configured: false, mode: null, reachable: false, ...patch });

  it("says how far getting apps ready is, in one quiet line, never a command", () => {
    expect(appsSetupLine(off())).toBeNull();
    expect(appsSetupLine(off({ turnOn: { state: "starting", error: null, at: null, progress: 0 } }))).toBe("Getting apps ready…");
    expect(appsSetupLine(off({ turnOn: { state: "starting", error: null, at: null, progress: 40 } }))).toBe("Getting apps ready… 40%");
    expect(appsSetupLine(off({ turnOn: { state: "starting", error: null, at: null, progress: 100 } }))).toBe("Getting apps ready… 99%");
    expect(appsSetupLine(status())).toBeNull();
  });

  it("says apps are off only when the owner turned them off", () => {
    expect(appsOffLine(off({ off: true }))).toBe("Apps are off.");
    expect(appsOffLine(off())).toBeNull();
    expect(appsOffLine(off({ off: false }))).toBeNull();
    expect(appsOffLine(off({ off: true, turnOn: { state: "starting", error: null, at: null, progress: 10 } }))).toBeNull();
    expect(appsOffLine(status())).toBeNull();
    expect(appsOffLine(null)).toBeNull();
  });

  it("the Bot's Apps row says a computer can't run apps instead of the not-set-up line (QA alpha.13); that line never repeats the row's title (qa-4 e-09)", () => {
    const hostProblem = "Connected apps need a newer system (glibc 2.35+); this machine has glibc 2.26";
    expect(connectAppsRowLine(off({ hostProblem }))).toBe(appsElsewhere(off({ hostProblem }))!.line);
    expect(connectAppsRowLine(off({ turnOn: { state: "failed", error: "sha256 mismatch", at: null, reason: "install" } }))).toMatch(/download yet/);
    expect(connectAppsRowLine(off())).toBe("None set up on this computer yet.");
    expect(connectAppsRowLine(off())).not.toMatch(/connect apps/i);
    expect(connectAppsRowLine(status())).toBeNull();
    expect(connectAppsRowLine(null)).toBeNull();
  });

  it("a computer that can't run apps, or a setup whose download failed, needs another computer", () => {
    const hostProblem = "Connected apps need a newer system (glibc 2.35+); this machine has glibc 2.26";
    expect(appsElsewhere(off({ hostProblem }))).toMatchObject({ kind: "host", retry: false, detail: hostProblem });
    expect(appsElsewhere(off({ hostProblem }))?.line).not.toMatch(/Executor|openbots|glibc/);
    expect(appsElsewhere(off({ turnOn: { state: "failed", error: "sha256 mismatch", at: null, reason: "install" } }))).toMatchObject({ kind: "install", retry: true });
    // A setup that failed for another reason, an external Executor, or apps on: the grid alone.
    expect(appsElsewhere(off({ turnOn: { state: "failed", error: "port taken", at: null, reason: "start" } }))).toBeNull();
    expect(appsElsewhere(status({ mode: "external", reachable: false, hostProblem }))).toBeNull();
    expect(appsElsewhere(status({ hostProblem }))).toBeNull();
    expect(appsElsewhere(off({ hostProblem, turnOn: { state: "starting", error: null, at: null } }))).toBeNull();
  });

  it("apps another program's port kept from starting: one line, the launcher's sentence as its detail, never another computer", () => {
    const port = off({ configured: true, mode: "managed", turnOn: { state: "failed", error: "port 4312 on this computer is in use by another program (pid 4242, python3)", at: null, reason: "port" } });
    expect(appsPortProblem(port)).toEqual({ line: "Apps can't start: another program on this computer is using their port.", detail: "port 4312 on this computer is in use by another program (pid 4242, python3)" });
    expect(appsElsewhere(port)).toBeNull();
    expect(appsPortProblem(off({ turnOn: { state: "failed", error: "exited 1", at: null, reason: "start" } }))).toBeNull();
    expect(appsPortProblem(off({ turnOn: { state: "starting", error: null, at: null, reason: "port" } }))).toBeNull();
    expect(appsPortProblem(status({ turnOn: { state: "failed", error: "x", at: null, reason: "port" } }))).toBeNull();
    expect(appsPortProblem(null)).toBeNull();
  });

  it("checks user@host as typed", () => {
    expect(remoteHostProblem("me@desktop.local")).toBeNull();
    expect(remoteHostProblem("build-box")).toBeNull();
    expect(remoteHostProblem("")).toMatch(/user@host/);
    expect(remoteHostProblem("-oProxyCommand=sh")).toMatch(/user@host/);
    expect(remoteHostProblem("me@host; rm -rf /")).toMatch(/user@host/);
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
  it("by code; the runtime's own words never (apps-v2 §4)", () => {
    expect(addAppErrorText({ code: "name_taken", error: "x" })).toMatch(/another name/);
    expect(addAppErrorText({ code: "launcher_port", error: "x" })).toMatch(/belongs to OpenBots/);
    expect(addAppErrorText({ code: "slug_granted", error: "a Bot's saved grant already names it" })).toBe("A Bot's apps already use that name. Choose another.");
    expect(addAppErrorText({ code: "url_unreachable", error: "Executor: CatalogImportFailed: …" })).toBe("Couldn't reach that address.");
    expect(addAppErrorText({ code: "import_failed", error: "Executor: CatalogImportFailed: …" })).toBe("Something went wrong.");
    expect(addAppErrorText({ code: "app_held", error: "Another app was added under \"slack\"…" })).toMatch(/Another app/);
  });

  it("says each refusal of an API's address or spec in one plain line, never the runtime's words", () => {
    const lines: ReadonlyArray<readonly [string, string | undefined, string]> = [
      ["private_address", "loopback", "An address on this computer isn't allowed here."],
      ["private_address", "private", "An address on your private network isn't allowed here."],
      ["private_address", undefined, "An address on this computer or your private network isn't allowed here."],
      ["dns_failed", undefined, "Couldn't find that address. Check its spelling."],
      ["spec_unreachable", undefined, "Couldn't download the spec from that address."],
      ["spec_too_large", undefined, "That spec is too large to add."],
      ["spec_not_json", undefined, "That spec isn't JSON. Use the spec's JSON address."],
      ["spec_unsupported", undefined, "That isn't an OpenAPI 3 spec."],
      ["no_operations", undefined, "That spec has no operations a Bot could use."],
      ["no_tools", undefined, "That address has no tools a Bot could use."],
      ["kind_unsupported", undefined, "OpenBots can't add this kind of API yet."],
      ["build_failed", undefined, "OpenBots couldn't add it. Try again."],
      ["apps_down", undefined, "Apps aren't running. Try again in a moment."],
    ];
    for (const [code, reason, line] of lines) expect(addAppErrorText({ code, error: "Executor: ImportFailed: 10.0.0.4 refused", ...(reason ? { reason } : {}) })).toBe(line);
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

describe("noAppsYetLine", () => {
  it("names the Bot's own suggested apps, three at most, else says it plainly", () => {
    expect(noAppsYetLine(["Gmail", "Google Calendar", "Slack"])).toBe("Give it Gmail, Google Calendar, Slack");
    expect(noAppsYetLine(["Gmail", "Google Calendar", "Slack", "Notion"])).toBe("Give it Gmail, Google Calendar, Slack…");
    expect(noAppsYetLine([])).toBe("Give it the apps it needs");
  });
});

describe("searchEmptyLine", () => {
  const status = (fields: Partial<ExecutorStatus>) => ({ configured: false, reachable: false, ...fields }) as ExecutorStatus;
  it("with apps answering, the way on is the app's address", () => {
    expect(searchEmptyLine(" gmail ", status({ configured: true, reachable: true }))).toBe("No app called “gmail”. Add it from its URL.");
  });
  it("before apps are ready, says so: the app may be in the catalog (QA Q-12)", () => {
    expect(searchEmptyLine("gmail", status({}))).toMatch(/^Apps are getting ready/);
    expect(searchEmptyLine("gmail", status({ turnOn: { state: "starting", progress: 40, error: null, at: null } as never }))).toMatch(/^Apps are getting ready/);
    expect(searchEmptyLine("gmail", status({ configured: true, reachable: false }))).toMatch(/^Apps are getting ready/);
    expect(searchEmptyLine("gmail", null)).toMatch(/^Apps are getting ready/);
  });
  it("turned off, or a computer that can't run them, says that", () => {
    expect(searchEmptyLine("gmail", status({ off: true }))).toBe("Apps are off. Turn them on to find more.");
    expect(searchEmptyLine("gmail", status({ hostProblem: "glibc too old" }))).toBe("Apps can't run on this computer yet.");
  });
});

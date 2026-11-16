import { describe, expect, it } from "vite-plus/test";

import { OPENBOT_START_LINES, openBotStartBlock, type OpenBotStartInput } from "./openBotStart.ts";
import { readinessReport, type ReadinessInput } from "./index.ts";
import { SETUP_STEP_LINES } from "./wizard.ts";

const signedIn = { configured: true, enabled: true, authenticated: true, authStatus: "authenticated", installed: true };
const fresh = (overrides: Partial<OpenBotStartInput> = {}): OpenBotStartInput => ({ phone: false, directoryReady: true, botCount: 0, hasModel: true, providersLoaded: true, bots: signedIn, ...overrides });
const line = (input: OpenBotStartInput) => {
  const block = openBotStartBlock(input);
  return block === null ? null : OPENBOT_START_LINES[block];
};

describe("openBotStartBlock", () => {
  it("starts on a fresh install with a model to start on", () => {
    expect(openBotStartBlock(fresh())).toBeNull();
  });

  it("says why when the owner can do something about it", () => {
    const noModel = { hasModel: false };
    expect(line(fresh({ ...noModel, bots: { ...signedIn, authenticated: false, authStatus: "unauthenticated" } }))).toBe("Sign your Bots in to Claude first.");
    // An unverified login: signing in is the fix too, as the setup wizard says.
    expect(openBotStartBlock(fresh({ ...noModel, bots: { ...signedIn, authenticated: false, authStatus: "unknown" } }))).toBe("sign-in");
    expect(openBotStartBlock(fresh({ ...noModel, bots: { ...signedIn, configured: false, authenticated: false } }))).toBe("set-up");
    expect(openBotStartBlock(fresh({ ...noModel, bots: { ...signedIn, authenticated: false, authStatus: "unauthenticated", installed: false } }))).toBe("install");
    expect(line(fresh({ ...noModel }))).not.toBeNull();
  });

  it("says nothing while something is still loading, on a phone, or once there is a Bot", () => {
    expect(line(fresh({ directoryReady: false }))).toBeNull();
    expect(line(fresh({ hasModel: false, providersLoaded: false }))).toBeNull();
    expect(line(fresh({ hasModel: false, bots: { ...signedIn, authenticated: false, authStatus: null } }))).toBeNull();
    expect(line(fresh({ phone: true }))).toBeNull();
    expect(line(fresh({ botCount: 1 }))).toBeNull();
    // Each of them still keeps the button from making one.
    for (const input of [fresh({ directoryReady: false }), fresh({ phone: true }), fresh({ botCount: 1 })]) expect(openBotStartBlock(input)).not.toBeNull();
  });
});

describe("the Bots' sign-in, in words", () => {
  const loggedOut: ReadinessInput = {
    connection: { state: "connected", label: "Connected", detail: null, rawDetail: null, retryAt: null },
    serverLabel: null,
    serverVersion: null,
    versionSkew: null,
    providers: [],
    bots: { instanceId: "claude-bots", configured: true, enabled: true, authenticated: false, authStatus: "unauthenticated", status: "ready", message: null, homePath: null },
    control: { state: "missing" },
    botCount: 0,
    cli: "openbots",
    pairCommand: "openbots pair",
  };
  const hint = readinessReport(loggedOut).checks.find((check) => check.id === "bots-login")?.hint ?? "";

  it("every line says the Bots use the owner's own Claude Code sign-in, never a login of their own", () => {
    const lines = [SETUP_STEP_LINES["sign-in"] ?? "", hint];
    for (const text of lines) {
      expect(text).toMatch(/your own Claude Code/);
      expect(text).not.toMatch(/of their own|never yours|their own login/i);
    }
    expect(SETUP_STEP_LINES["sign-in"]).toMatch(/sign-in and provider, never its hooks, tools or other settings/);
  });
});

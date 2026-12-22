/**
 * Set up reads the launcher's report again once T3 has the instance (fresh-install QA FI-09): the
 * ensure's own answer predates the registration, so readiness showed "T3's text generation
 * instance is not set up yet" until Re-check. A read already in flight is not enough either: it
 * may have left before the registration.
 */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const log: Array<string> = [];
/** The ensures' `instanceWaits`: the launcher holds the instance's update until its replies are done. */
let waits = false;
/** Whether the adapter wrote the instance. */
let changed = true;
let release: (() => void) | null = null;
const control = {
  // A topic read now (launcherEvents `refreshTopic`): the same GETs.
  read: (path: string) => (path === "/v1/health" ? control.health() : control.botsProvider()),
  health: vi.fn(async () => {
    log.push("health");
    return { ok: true as const, value: { launcher: "test", t3Version: "t", t3StartedAt: null } };
  }),
  botsProvider: vi.fn(async () => {
    log.push("bots-provider");
    if (release === null) await new Promise<void>((resolve) => (release = resolve));
    return { ok: true as const, value: { configDir: "/s/claude-bots" } };
  }),
  ensureBotsProvider: vi.fn(async () => {
    log.push("ensure");
    return { ok: true as const, value: { configDir: "/s/claude-bots", providerEnvironment: [], instanceWaits: waits } };
  }),
  // GET /v1/codex-bots: the first read is held (a mount read in flight), and predates the stamp.
  codexBots: vi.fn(async () => {
    codexReads += 1;
    const read = codexReads;
    log.push(`codex-bots ${read}`);
    if (read === 1) await new Promise<void>((resolve) => (codexRelease = resolve));
    return { ok: true as const, value: { configPresent: true, sandbox: codexSandbox(), verified: { state: read === 1 ? "unverified" : "verified", reason: null, stamp: null } } };
  }),
  // POST /v1/codex-bots/ensure: with retrySandbox the launcher runs Codex's sandbox trial again.
  ensureCodexBots: vi.fn(async (options: { readonly retrySandbox?: boolean } = {}) => {
    log.push(`codex-ensure ${options.retrySandbox === true ? "retry" : "plain"}`);
    sandboxUp = true;
    return { ok: true as const, value: { configPresent: true, codexHome: "/s/codex-bots", providerEnvironment: [], instanceWaits: waits, sandbox: codexSandbox() } };
  }),
};
let sandboxUp = true;
const codexSandbox = () => (sandboxUp ? { available: true, problem: null } : { available: false, problem: "bwrap: Can't bind mount / on /" });
let codexReads = 0;
let codexRelease: (() => void) | null = null;

vi.mock("../../connection/control", () => ({
  readLauncherControl: () => ({ environmentId: "env", url: "http://127.0.0.1:4802", token: "t" }),
  launcherControlClient: () => control,
  migrateLegacyLauncherControl: () => {},
  upgradeLauncherToken: async () => {},
  useLauncherControl: () => null,
}));
vi.mock("../../connection/client", () => ({ t3: { bots: { ensureProviderInstance: "register", ensureCodexProviderInstance: "register-codex" }, servers: { refreshProviders: "refresh-providers" } } }));
vi.mock("../../connection/hooks", () => ({ useActiveEnvironment: () => null, useSavedEnvironments: () => ({ isReady: false, environments: [] }) }));
vi.mock("../../lib/commands", () => ({
  runCommand: vi.fn(async (command: string, input: { readonly waits?: boolean }) => {
    log.push(command);
    if (command.startsWith("register")) expect(input.waits).toBe(waits);
    return { ok: true, value: command.startsWith("register") ? { changed } : undefined };
  }),
}));

const { recheck, refreshLauncher, setUpBots } = await import("./launcher");
const { codexBotsProbe, refreshCodexBots, setUpCodexBots } = await import("../../lib/codexBots");

describe("Set up (claude-bots)", () => {
  beforeEach(() => {
    log.length = 0;
    release = null;
  });

  it("reads the launcher's report again after T3 registered and probed the instance", async () => {
    // An earlier read is still in flight (the 30 s timer, a focus) when Set up runs.
    const earlier = refreshLauncher();
    await vi.waitFor(() => expect(log).toContain("bots-provider"));
    const setUp = setUpBots("env" as never);
    await vi.waitFor(() => expect(log).toContain("refresh-providers"));
    // Set up waits for a read that starts after the registration, not the earlier one.
    let done = false;
    void setUp.then(() => (done = true));
    release!();
    await earlier;
    expect(await setUp).toEqual({ ok: true });
    expect(done).toBe(true);
    const registered = log.indexOf("register");
    expect(log.slice(0, registered + 2)).toEqual(["health", "bots-provider", "ensure", "register", "refresh-providers"]);
    // The read after it: health, then the bots provider report.
    expect(log.slice(registered + 2)).toEqual(["health", "bots-provider"]);
  });
});

describe("Set up while the launcher holds the instance's update for a reply", () => {
  beforeEach(() => {
    log.length = 0;
    release = () => {};
    waits = true;
    changed = false;
    return () => {
      waits = false;
      changed = true;
    };
  });

  it("claude-bots: tells the adapter, and leaves the probe with the write", async () => {
    expect(await setUpBots("env" as never)).toEqual({ ok: true });
    expect(log).toContain("register");
    expect(log).not.toContain("refresh-providers");
    // Something else about it was wrong, so it was written after all: probed as ever.
    changed = true;
    await setUpBots("env" as never);
    expect(log).toContain("refresh-providers");
  });

  it("codex-bots: the same, and says why its row stays as it is", async () => {
    expect(await setUpCodexBots("env" as never)).toEqual({ ok: false, error: expect.stringContaining("once it's done") });
    expect(log).not.toContain("refresh-providers");
    changed = true;
    expect(await setUpCodexBots("env" as never)).toEqual({ ok: true });
    expect(log).toContain("refresh-providers");
  });
});

describe("Re-check (fresh-install NEW-2)", () => {
  it("reads codex-bots' report again, even while an earlier read is in flight, so a new stamp shows without a reload", async () => {
    log.length = 0;
    release = null;
    // The page's mount read left before `npm run verify:codex-bots-offline` stamped the binary.
    const mount = refreshCodexBots();
    await vi.waitFor(() => expect(codexReads).toBe(1));
    const rechecked = recheck("env" as never);
    codexRelease!();
    await vi.waitFor(() => expect(release).not.toBeNull());
    release!();
    expect(await rechecked).toEqual({ ok: true });
    await mount;
    // A second read, started after the first: the stamp the launcher reads on every GET.
    expect(codexReads).toBe(2);
    expect(log).toContain("refresh-providers");
    expect(codexBotsProbe()).toMatchObject({ state: "ok", info: { verified: { state: "verified" } } });
  });
});

describe("Re-check with a failed Codex sandbox trial (QA round 3 RC3-04)", () => {
  it("asks the launcher to run the trial again before reading the report, and only then", async () => {
    log.length = 0;
    release = () => {};
    sandboxUp = false;
    await refreshCodexBots();
    expect(codexBotsProbe()).toMatchObject({ state: "ok", info: { sandbox: { available: false } } });
    expect(await recheck("env" as never)).toEqual({ ok: true });
    expect(log.filter((entry) => entry.startsWith("codex"))).toEqual([expect.stringMatching(/^codex-bots /), "codex-ensure retry", expect.stringMatching(/^codex-bots /)]);
    expect(codexBotsProbe()).toMatchObject({ state: "ok", info: { sandbox: { available: true } } });
    // With the sandbox fine, Re-check only reads.
    log.length = 0;
    await recheck("env" as never);
    expect(log.filter((entry) => entry.startsWith("codex"))).toEqual([expect.stringMatching(/^codex-bots /)]);
  });
});

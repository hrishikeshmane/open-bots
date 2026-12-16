// Claude Code and Codex, picked up while OpenBots runs (no setup again, no restart): every
// PICKUP_EVERY_MS the launcher looks for both CLIs the way the Bots' PATH does (sandbox.mjs
// cliSearchPath: PATH, then the installers' dirs). T3 refreshes a provider's status itself, but it
// runs the CLI from the instance's own PATH, which the launcher built before the install.
//
// On each look: what changed in the two binaries (a new install, an update, a move), then
//   1. the Bots' settings (claude-bots) or config.toml (codex-bots) ensured first, so their write
//      denies name the new dir before any session runs from it;
//   2. each Bots instance whose managed environment T3 doesn't hold yet upserted with it, and one
//      that doesn't exist yet registered once its CLI is found (Codex Bots appear with no Set up);
//   3. the instances whose CLI changed probed again.
// T3 is only written through its own RPC (`sync`, a short session the supervisor mints and revokes).
import * as crypto from "node:crypto";
import * as fs from "node:fs";

import { importKit } from "../kit.mjs";
import { loadScriptClient } from "../limits/kit.mjs";
import { mintWithT3CliAsync, revokeWithT3CliAsync } from "../limits/t3.mjs";
import { readT3Settings } from "../t3Settings.mjs";
import { codexProviderEnvironment } from "./codexBotsConfig.mjs";
import { botsLauncherPlan, cliInstallDirs, cliSearchPath, findOnPath, sandboxToolsBin } from "./sandbox.mjs";
import { isProviderEnvName, readOwnerProviderNames, withoutStaleProviderEnvironment, writeOwnerProviderNames } from "./sandboxProviderEnv.mjs";

export const PICKUP_EVERY_MS = 30_000;
/** The short session a pickup writes T3's settings with (setup.mjs SETUP_SCOPES). */
export const PICKUP_SESSION = Object.freeze({ label: "openbots-providers", ttl: "10m", scopes: Object.freeze(["orchestration:read", "orchestration:operate", "providers:manage"]) });

/** Each CLI and the Bots instance that runs on it. */
export const PICKUP_CLIS = Object.freeze([
  Object.freeze({ command: "claude", instanceId: "claude-bots" }),
  Object.freeze({ command: "codex", instanceId: "codex-bots" }),
]);

/** A CLI as found (path, the file it resolves to, its size and mtime), or null: its change is an install, update or move. */
export function cliSignature(command, { pathValue = process.env.PATH ?? "", home, installDirs = cliInstallDirs() } = {}) {
  const file = findOnPath(command, cliSearchPath(pathValue, home, installDirs));
  if (file === null) return null;
  try {
    const real = fs.realpathSync(file);
    const stat = fs.statSync(real);
    return `${file}\0${real}\0${stat.size}\0${stat.mtimeMs}`;
  } catch {
    return null;
  }
}

/**
 * The upserts a look makes (pure), in order: `[{ instanceId, instance, created }]`. `found`: which
 * CLIs are there; `managed`: each instance's launcher-managed environment now; `enabled`: whether a
 * new entry is on (off: a dev launcher without --with-claude/--with-codex). An existing entry is
 * rewritten only when its managed environment differs, and keeps its on/off. T3 keeps a sensitive
 * value in its own secret store and leaves it empty in settings.json: `sent` (name -> digest of
 * the value this launcher last wrote) says such an entry still holds the value wanted.
 */
export function pickupUpserts({ instances, found, managed, homes, enabled, kits, sent = new Map(), written = new Set() }) {
  const { bots, codex } = kits;
  const plans = [
    {
      cli: "claude",
      instanceId: bots.BOTS_PROVIDER_INSTANCE_ID,
      matches: bots.botsEnvironmentMatches,
      environment: bots.botsInstanceEnvironment,
      config: bots.botsProviderInstanceConfig,
      // A provider variable the owner's Claude Code settings dropped goes from the Bots too.
      prune: (current, wanted) => withoutStaleProviderEnvironment(current, wanted.filter((entry) => isProviderEnvName(entry.name)), written),
    },
    {
      cli: "codex",
      instanceId: codex.CODEX_BOTS_INSTANCE_ID,
      matches: (current, wanted) => bots.launcherEnvironmentMatches(codex.MANAGED_CODEX_ENVIRONMENT, current, wanted),
      environment: codex.codexBotsInstanceEnvironment,
      config: codex.codexBotsProviderInstanceConfig,
    },
  ];
  const out = [];
  for (const plan of plans) {
    const existing = instances?.[plan.instanceId];
    const listed = Array.isArray(existing?.environment) ? existing.environment : [];
    const current = plan.prune ? plan.prune(listed, managed[plan.cli]) : listed;
    if (existing === undefined || existing === null) {
      if (found[plan.cli]) out.push({ instanceId: plan.instanceId, created: true, instance: plan.config(homes[plan.cli], plan.environment([], managed[plan.cli]), enabled[plan.cli]) });
      continue;
    }
    if (current.length === listed.length && plan.matches(asStored(current, managed[plan.cli], sent), managed[plan.cli])) continue;
    out.push({ instanceId: plan.instanceId, created: false, instance: plan.config(homes[plan.cli], plan.environment(current, managed[plan.cli]), existing.enabled !== false) });
  }
  return out;
}

/** A digest of a sensitive value, to know it again without keeping it. */
export const secretDigest = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");

/** `current` with each sensitive entry T3 stored apart (empty here) read as the wanted value when this launcher last wrote that value. */
function asStored(current, wanted, sent) {
  return current.map((entry) => {
    if (entry?.sensitive !== true || entry.value) return entry;
    const want = wanted.find((each) => each.name === entry.name);
    return want !== undefined && sent.get(entry.name) === secretDigest(want.value) ? { ...entry, value: want.value } : entry;
  });
}

/**
 * The look on a timer. `ensureBots()` / `ensureCodex()`: the control API's ensures (settings and
 * denies first); `sync({ upserts, refresh })`: T3's RPC (createProviderSync). A failed sync is
 * tried again on the next look.
 */
export function createProviderPickup({ paths, ensureBots, ensureCodex, sync, env = process.env, everyMs = PICKUP_EVERY_MS, log = () => {}, kits = null, installDirs: fixedDirs = null }) {
  const home = paths.homes?.[0];
  let last = null;
  const sent = new Map();
  let running = null;
  let timer = null;
  const loadKits = async () => kits ?? { bots: await importKit("t3-adapter/botsInstance"), codex: await importKit("t3-adapter/codexBots") };
  const look = async () => {
    // Read per look: OpenBots' own Claude Code folder joins once the state root is known.
    const installDirs = fixedDirs ?? cliInstallDirs();
    const now = Object.fromEntries(PICKUP_CLIS.map(({ command }) => [command, cliSignature(command, { pathValue: env.PATH, home, installDirs })]));
    const changed = Object.fromEntries(PICKUP_CLIS.map(({ command }) => [command, last === null || now[command] !== last[command]]));
    const found = { claude: now.claude !== null, codex: now.codex !== null };
    // Unreadable (T3 mid-write, or not started yet): look again next time rather than take it for empty.
    const settings = readT3Settings(paths.t3SettingsFile);
    if (settings === null) return null;
    const instances = settings.providerInstances ?? {};
    // Settings and denies before T3 runs anything from a new place: claude-bots' on a change (or before it is registered), codex-bots' config before it is.
    if (found.claude && (changed.claude || !instances["claude-bots"])) await ensureBots();
    if (found.codex && (changed.codex || !instances["codex-bots"])) await ensureCodex();
    const plan = botsLauncherPlan({ env, toolsBin: sandboxToolsBin(paths), home, serverHome: paths.serverHome, botTmp: paths.botTmpDir, xcrunDir: paths.xcrunDir, installDirs });
    const managed = {
      claude: plan.environment,
      codex: codexProviderEnvironment(paths, { env, installDirs }),
    };
    const upserts = pickupUpserts({
      instances,
      found,
      managed,
      homes: { claude: paths.claudeBotsDir, codex: paths.codexBotsDir },
      enabled: { claude: paths.devWithClaude !== false, codex: paths.devWithCodex !== false },
      kits: await loadKits(),
      sent,
      // The owner's settings unreadable just now: nothing of theirs is taken from the instance on this look.
      written: plan.owner === null ? new Set() : readOwnerProviderNames(paths.controlDir),
    });
    const upserted = new Set(upserts.map((upsert) => upsert.instanceId));
    const refresh = PICKUP_CLIS.filter(({ command, instanceId }) => upserted.has(instanceId) || (changed[command] && last !== null && instances[instanceId])).map(({ instanceId }) => instanceId);
    if (upserts.length > 0 || refresh.length > 0) {
      await sync({ upserts, refresh });
      for (const entry of managed.claude) if (entry.sensitive === true) sent.set(entry.name, secretDigest(entry.value));
      for (const upsert of upserts) log(`providers: ${upsert.created ? "registered" : "updated"} ${upsert.instanceId}`);
    }
    if (plan.owner !== null) writeOwnerProviderNames(paths.controlDir, plan.owner);
    last = now;
    return { upserts, refresh };
  };
  return {
    /** One look now (one at a time: a look while one runs waits for it). */
    tick() {
      running ??= look()
        .catch((error) => {
          log(`providers: ${error?.message ?? error}`);
          return null;
        })
        .finally(() => {
          running = null;
        });
      return running;
    },
    start() {
      if (everyMs <= 0 || timer !== null) return;
      timer = setInterval(() => void this.tick(), everyMs);
      timer.unref?.();
      setTimeout(() => void this.tick(), Math.min(everyMs, 5_000)).unref?.();
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
  };
}

/**
 * The supervisor's `sync`: a short session with PICKUP_SESSION's scopes from the pinned server's
 * CLI (only while this install's server holds the port: serverGuard.mjs), the upserts, then the
 * probes, then the session revoked.
 */
export function createProviderSync({ url, t3, guard }) {
  // Off the launcher's thread: each run of the server's CLI took about 0.9 s (a soak's profile).
  const mint = mintWithT3CliAsync(t3, PICKUP_SESSION);
  const revoke = revokeWithT3CliAsync(t3);
  return async ({ upserts, refresh }) => {
    const verdict = guard.check();
    if (!verdict.ok) throw new Error(`not now: ${verdict.reason}`);
    const session = await mint();
    try {
      const { withT3Script } = await loadScriptClient();
      const options = { url, token: session.token };
      for (const { instanceId, instance } of upserts) await withT3Script(options, (client) => client.upsertProviderInstance(instanceId, instance));
      for (const instanceId of refresh) await withT3Script(options, (client) => client.refreshProvider(instanceId)).catch(() => {});
    } finally {
      try {
        await revoke(session.sessionId);
      } catch {
        // it lapses in 10 minutes anyway
      }
    }
  };
}

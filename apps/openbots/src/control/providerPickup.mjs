// Claude Code and Codex, picked up while OpenBots runs (no setup again, no restart): every
// PICKUP_EVERY_MS the launcher looks for both CLIs the way the Bots' PATH does (sandbox.mjs
// cliSearchPath: PATH, then the installers' dirs). T3 refreshes a provider's status itself, but it
// runs the CLI from the instance's own PATH, which the launcher built before the install.
//
// On each look: what changed in the two binaries (a new install, an update, a move), then
//   1. the Bots' settings (claude-bots) or config.toml (codex-bots) ensured first, so their write
//      denies name the new dir before any session runs from it;
//   2. each Bots instance whose managed environment T3 doesn't hold yet upserted with it, and one
//      that doesn't exist yet registered once its CLI is found (Codex Bots appear with no Set up),
//      unless the server's settings, read again after the ensure, have it by then (setup or a
//      script registered it while this look waited) or can't be read;
//   3. the instances whose CLI changed probed again;
//   4. the Bots' settings again when the bwrap Claude Code would run their commands in became one
//      OpenBots takes, or stopped being one (a package update, the sandbox step with sudo or its
//      undo): they deny the shell meanwhile (botsRules.mjs). Denied before 2; opened only once the
//      server's own settings have the PATH it is right for (refusedOnServerPath);
//   5. the same for Codex, all before 2: codex-bots ensured when the bwrap Codex would run becomes
//      one OpenBots refuses or stops being one (codexBotsConfig.mjs, "the stop"). The stop changes the
//      instance's PATH, so 2 then ends the Codex that is running, or lets one start again.
//   6. codex-bots ensured when the person signs in to their own Codex, or out of it.
// Shutting the shell and putting the stop in don't wait for the server's settings: while they can't
// be read, the PATH built now is enough to refuse on.
// T3 is only written through its own RPC (`sync`, a short session the supervisor mints and revokes).
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { importKit } from "../kit.mjs";
import { loadScriptClient } from "../limits/kit.mjs";
import { mintWithT3CliAsync, revokeWithT3CliAsync } from "../limits/t3.mjs";
import { checkedConnection } from "../serverGuard.mjs";
import { readT3Settings } from "../t3Settings.mjs";
import { codexProviderEnvironment, codexRefusedNow, codexStopDir, codexStopped } from "./codexBotsConfig.mjs";
import { codexSignInMark } from "./codexSignIn.mjs";
import { botsLauncherPlan, botsPath, cliInstallDirs, cliSearchPath, findOnPath, refusedClaudeBwrap, refusedOnServerPath, sandboxToolsBin } from "./sandbox.mjs";
import { BOTS_SETTINGS_ID_ENV, botsSettingsId, botsSettingsState, botsSettingsTouched, endBotSessions } from "./botsGate.mjs";
import { readOptions, readState } from "./botsSettingsState.mjs";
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
 * rewritten only when its managed environment or its launch args differ, and keeps its on/off. T3 keeps a sensitive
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
    const argsHeld = (existing.config?.launchArgs ?? "") === plan.config(homes[plan.cli], [], true).config.launchArgs;
    if (argsHeld && current.length === listed.length && plan.matches(asStored(current, managed[plan.cli], sent), managed[plan.cli])) continue;
    out.push({ instanceId: plan.instanceId, created: false, instance: plan.config(homes[plan.cli], plan.environment(current, managed[plan.cli]), existing.enabled !== false) });
  }
  return out;
}

/**
 * How long an update that takes nothing away waits for an instance's replies to finish. The server
 * ends every turn of an instance it rewrites ("The provider event stream closed unexpectedly"), so
 * the pickup holds such an update while one of that instance's chats has a turn or background work
 * under way and writes it at the first look after they are quiet. A reply that runs longer than
 * this (a stuck one) no longer holds it: ten minutes is longer than a Bot's long tool loops, and far
 * under the server's own 30 idle minutes after which a held change would reach nobody sooner anyway.
 */
export const PICKUP_HOLD_MAX_MS = 10 * 60_000;

/**
 * How long a new id of the Bots' settings (botsGate.mjs) waits for a reply. The rewrite ends the sessions
 * from before it, and they need no hurry: the gate already stops each further prompt and tool call of
 * theirs, for its state has the new id. So a reply that is only being written may finish. Short, since
 * every other open chat stays stopped meanwhile; looked at again every PICKUP_ID_LOOK_MS.
 */
export const PICKUP_ID_HOLD_MAX_MS = 60_000;
const PICKUP_ID_LOOK_MS = 2_000;

/**
 * Whether `wanted` only adds to `current` (instance environments), in the two ways that change
 * nothing a turn already relies on: every entry of `current` is there with its value, an added
 * name is a provider variable (`isProviderEnvName`, as `prune` reads them) that the owner's own
 * Claude Code settings carry on this look (`ownerNames`: never one the launcher adds itself, such
 * as a guard like `CLAUDE_CODE_USE_BEDROCK=0`, though it has a provider's name), and
 * PATH may only gain folders at its END (the old value an exact prefix of the new: the server
 * resolves the Bots' `claude`, binaryPath unset, on this PATH, so a folder put in front could run
 * another one). Only such an update may wait for a reply. Anything else is written at once,
 * whatever it cuts off: a variable removed, a value changed (a rotated or revoked token), a
 * launcher-managed name added (a new guard), a PATH change that is not an append.
 */
export function onlyAdds(current, wanted, ownerNames = new Set()) {
  const byName = new Map(current.map((entry) => [entry?.name, entry]));
  const kept = new Set(wanted.map((entry) => entry?.name));
  if (!current.every((entry) => kept.has(entry?.name))) return false;
  return wanted.every((entry) => {
    const before = byName.get(entry?.name);
    if (before === undefined) return isProviderEnvName(entry.name) && ownerNames.has(entry.name);
    if ((entry.value ?? "") === (before.value ?? "")) return true;
    if (entry.name !== "PATH") return false;
    const old = String(before.value ?? "");
    return old !== "" && String(entry.value ?? "").startsWith(`${old}:`);
  });
}

/**
 * Whether the server's live view shows a turn or background work on `instanceId` (the rules
 * answerer's shell: each chat's `providerInstanceId`, `activeRunId` and background task count, the
 * same two facts sessionRestarts.mjs waits on); null while the launcher isn't connected (unknown:
 * nothing is held on it).
 */
export function instanceBusy(view, instanceId) {
  if (view === null || view === undefined || !(view.threads instanceof Map)) return null;
  for (const thread of view.threads.values()) {
    if (thread?.providerInstanceId !== instanceId) continue;
    if ((typeof thread.activeRunId === "string" && thread.activeRunId !== "") || (thread.backgroundTasks ?? 0) > 0) return true;
  }
  return false;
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
 * denies first); `folders`: each Bot folder's own rules (botFolderWatch.mjs); `sync({ upserts, refresh })`: T3's RPC (createProviderSync). A failed sync is
 * tried again on the next look.
 */
export function createProviderPickup({ paths, ensureBots, ensureCodex, sync, env = process.env, everyMs = PICKUP_EVERY_MS, log = () => {}, kits = null, installDirs: fixedDirs = null, busy = () => null, now = Date.now, holdMaxMs = PICKUP_HOLD_MAX_MS, idHoldMaxMs = PICKUP_ID_HOLD_MAX_MS, idLookMs = PICKUP_ID_LOOK_MS, platform = process.platform, refusedBwrap = null, refusedCodexBwrap = null, folders = null }) {
  const home = paths.homes?.[0];
  let last = null;
  /**
   * Whether the Bots' shell must be shut (`must`: Claude Code would run a refused bwrap, on the PATH
   * as built now or as the server holds it) and whether the settings as last written, by whoever
   * wrote them, shut it (`is`). Compared with the file's own record on every look, never with this
   * look's memory: an ensure in between (a new Bot's) may have written either. Every Bot locked down
   * (nothing runs anyway), or the sandbox not required: nothing to do.
   */
  const shell = (settings) => {
    const state = readState(paths.controlDir).managed;
    if (platform !== "linux" || state?.lockdown === true || readOptions(paths.controlDir).sandbox !== "required") return { must: false, is: false };
    const toolsBin = sandboxToolsBin(paths);
    const { versionOf, pins } = paths.sandboxTrials ?? {};
    const refused = refusedBwrap ? refusedBwrap() : (refusedClaudeBwrap(botsPath({ env, toolsBin, home, installDirs: fixedDirs ?? cliInstallDirs() }), { versionOf, pins }) ?? refusedOnServerPath(settings, { toolsBin, versionOf, pins }));
    return { must: refused !== null, is: state?.shellDenied === true };
  };
  /** The same for Codex: whether its stop must stand, and whether it does. */
  const stop = (settings) => {
    if (platform !== "linux") return { must: false, is: false };
    const refused = refusedCodexBwrap ? refusedCodexBwrap() : codexRefusedNow(paths, { env, platform, settings, installDirs: fixedDirs ?? cliInstallDirs() });
    return { must: refused !== null, is: codexStopped(paths) };
  };
  const sent = new Map();
  /** Instance id -> when its update was first held for a reply (epoch ms). */
  const heldSince = new Map();
  /** When a new id of the Bots' settings was first held for a reply, or null. */
  let idHeldSince = null;
  let again = null;
  let running = null;
  let timer = null;
  let first = null;
  /** What the instances should hold now, from `settings` (the server's): `{ plan, managed, upserts }`. */
  const planFrom = async (settings, { found, installDirs }) => {
    const plan = botsLauncherPlan({ env, toolsBin: sandboxToolsBin(paths), home, serverHome: paths.serverHome, botTmp: paths.botTmpDir, installDirs, platform, settingsId: botsSettingsId(paths) });
    const managed = {
      claude: plan.environment,
      codex: codexProviderEnvironment(paths, { env, installDirs }),
    };
    const upserts = pickupUpserts({
      instances: settings.providerInstances ?? {},
      found,
      managed,
      homes: { claude: paths.claudeBotsDir, codex: paths.codexBotsDir },
      enabled: { claude: paths.devWithClaude !== false, codex: paths.devWithCodex !== false },
      kits: await loadKits(),
      sent,
      // The owner's settings unreadable just now: nothing of theirs is taken from the instance on this look.
      written: plan.owner === null ? new Set() : readOwnerProviderNames(paths.controlDir),
    });
    return { plan, managed, upserts };
  };
  const idOf = (environment) => (Array.isArray(environment) ? environment : []).find((entry) => entry?.name === BOTS_SETTINGS_ID_ENV)?.value ?? null;
  /** Whether `upsert` brings the server another id of the Bots' settings than the one it has. */
  const newId = (upsert, instances) => {
    const [had, wanted] = [idOf(instances[upsert.instanceId]?.environment), idOf(upsert.instance.environment)];
    return had !== null && wanted !== null && had !== wanted;
  };
  /**
   * Whether `upsert` waits for its instance's replies: it only adds (or brings a new id of the Bots'
   * settings), one runs, and it hasn't waited PICKUP_HOLD_MAX_MS yet (a new id: PICKUP_ID_HOLD_MAX_MS).
   */
  const waitsForReplies = (upsert, { instances, plan, managed }) => {
    if (upsert.created) return false;
    // Launch args that aren't ours (no gate, no pins) are put right at once, whatever it ends.
    if ((instances[upsert.instanceId]?.config?.launchArgs ?? "") !== upsert.instance.config.launchArgs) return false;
    const listed = instances[upsert.instanceId]?.environment;
    const cli = PICKUP_CLIS.find((entry) => entry.instanceId === upsert.instanceId)?.command;
    const current = Array.isArray(listed) ? asStored(listed, managed[cli] ?? [], sent) : [];
    // Out of Codex's stop the PATH grows at its end too, but no reply can be running on the stop's
    // folder alone (its `codex` refuses): a turn seen there is one that is failing, and keeps nobody waiting.
    if (cli === "codex" && current.find((entry) => entry?.name === "PATH")?.value === codexStopDir(paths)) return false;
    const since = heldSince.get(upsert.instanceId) ?? null;
    // Only claude-bots carries the owner's variables (codex-bots: none may be added while it waits).
    const ownerNames = new Set(cli === "claude" ? (plan.owner ?? []) : []);
    const id = newId(upsert, instances);
    if (id && idHeldSince !== null && now() - idHeldSince >= idHoldMaxMs) return false;
    const wanted = (upsert.instance.environment ?? []).map((entry) => (id && entry.name === BOTS_SETTINGS_ID_ENV ? { ...entry, value: idOf(current) } : entry));
    return onlyAdds(current, wanted, ownerNames) && busy(upsert.instanceId) === true && (since === null || now() - since < holdMaxMs);
  };
  const loadKits = async () => kits ?? { bots: await importKit("t3-adapter/botsInstance"), codex: await importKit("t3-adapter/codexBots") };
  const look = async () => {
    // Read per look: OpenBots' own Claude Code folder joins once the state root is known.
    const installDirs = fixedDirs ?? cliInstallDirs();
    const signatures = Object.fromEntries(PICKUP_CLIS.map(({ command }) => [command, cliSignature(command, { pathValue: env.PATH, home, installDirs })]));
    const changed = Object.fromEntries(PICKUP_CLIS.map(({ command }) => [command, last === null || signatures[command] !== last[command]]));
    // The person signed in to their own Codex, or out: the Bots' link to it follows (codexSignIn.mjs), and the server sees that by itself.
    signatures.signIn = codexSignInMark(paths);
    const signInChanged = last !== null && signatures.signIn !== last.signIn;
    const found = { claude: signatures.claude !== null, codex: signatures.codex !== null };
    // Unreadable (T3 mid-write, or not started yet): look again next time rather than take it for empty.
    const settings = readT3Settings(paths.t3SettingsFile);
    // Settings and denies before T3 runs anything from a new place: claude-bots' on a change (or before it is registered), codex-bots' config before it is.
    const before = shell(settings);
    const shut = before.must && !before.is;
    const codexBefore = stop(settings);
    const halt = codexBefore.must && !codexBefore.is;
    const release = codexBefore.is && !codexBefore.must;
    if (settings === null) {
      if (found.claude && shut) await ensureBots();
      if (found.codex && halt) await ensureCodex();
      return null;
    }
    const instances = settings.providerInstances ?? {};
    // The Bots are registered and their settings are gone (or their folder was put back by hand, or an edit
    // took away what makes a Bot ask): written again
    // now, and the new id below ends the sessions that ran without them (botsGate.mjs). A file that is there
    // but holds no Bot is a person's to look at: every turn stays stopped, and Set up writes it.
    const settingsNow = instances["claude-bots"] != null ? botsSettingsState(paths) : null;
    const lost = settingsNow === "missing" || settingsNow === "moved";
    if (lost) log(`providers: the Bots' settings were ${settingsNow === "missing" ? "gone" : "moved or changed"}: written again`);
    // Each Bot folder's own rules (botFolderWatch.mjs), first: the one ensure it asks for writes the Bots' settings
    // too, so nothing below writes them a second time on this look, and what it ends goes by one new id. When it
    // fails, the rest goes on.
    let ensured = false;
    const ensure = async () => {
      await ensureBots();
      ensured = true;
    };
    if (settingsNow !== null) await folders?.look({ ensure, endChats: () => endBotSessions(paths) }).catch((error) => log(`Bot folders: ${error?.message ?? error}`));
    if (lost && !ensured) await ensure();
    // A person's edit that holds: taken into the settings' version (botsGate.mjs), so that a chat which didn't
    // see it is known by its marks. A wrapper that lays the file out again at each start changes no version.
    else if (settingsNow === "ok" && botsSettingsTouched(paths)) await ensure();
    const codexLost = instances["codex-bots"] != null && !fs.existsSync(path.join(paths.codexBotsDir, "config.toml"));
    if (codexLost) {
      log("providers: the Codex Bots' config was gone: written again");
      await ensureCodex();
    }
    if (found.claude && !ensured && (changed.claude || !instances["claude-bots"] || shut)) await ensureBots();
    if (found.codex && !codexLost && (changed.codex || signInChanged || !instances["codex-bots"] || halt || release)) await ensureCodex();
    const { plan, managed, upserts } = await planFrom(settings, { found, installDirs });
    // An update that only adds waits while the instance's replies run (it would end them); each look
    // plans it again from what is wanted then, so the newest is written, once, when they are quiet.
    const due = [];
    const held = [];
    let idHeld = false;
    for (const upsert of upserts) {
      const since = heldSince.get(upsert.instanceId) ?? null;
      if (waitsForReplies(upsert, { instances, plan, managed })) {
        if (since === null) {
          heldSince.set(upsert.instanceId, now());
          log(`providers: holding the update of ${upsert.instanceId} until its replies finish`);
        }
        held.push(upsert.instanceId);
        idHeld ||= newId(upsert, instances);
        continue;
      }
      if (since !== null) log(`providers: writing the held update of ${upsert.instanceId}${now() - since >= holdMaxMs ? ` (a reply ran past ${Math.round(holdMaxMs / 60_000)} minutes)` : ""}`);
      heldSince.delete(upsert.instanceId);
      due.push(upsert);
    }
    idHeldSince = idHeld ? (idHeldSince ?? now()) : null;
    clearTimeout(again);
    if (idHeld && timer !== null) {
      again = setTimeout(() => void pickup.tick(), idLookMs);
      again.unref?.();
    }
    for (const instanceId of [...heldSince.keys()]) if (!upserts.some((upsert) => upsert.instanceId === instanceId)) heldSince.delete(instanceId);
    // A registration was planned from the read at the top, before this look's awaits (the Bots'
    // ensure can wait on the settings lock for seconds). Read again: an instance there now (setup
    // registered it meanwhile), or settings unreadable now, is not written over; the next look
    // plans from what is there. A write over it would replace a config a reply may be running on.
    if (due.some((upsert) => upsert.created)) {
      const fresh = readT3Settings(paths.t3SettingsFile);
      for (let index = due.length - 1; index >= 0; index -= 1) {
        const { created, instanceId } = due[index];
        if (created && (fresh === null || (fresh.providerInstances ?? {})[instanceId] != null)) due.splice(index, 1);
      }
    }
    const upserted = new Set(due.map((upsert) => upsert.instanceId));
    const refresh = PICKUP_CLIS.filter(({ command, instanceId }) => upserted.has(instanceId) || (changed[command] && last !== null && instances[instanceId] && !held.includes(instanceId))).map(({ instanceId }) => instanceId);
    if (due.length > 0 || refresh.length > 0) {
      await sync({ upserts: due, refresh });
      // Also while claude-bots' update is held: a held update only adds names, so a digest of a value
      // not written yet names an entry the server doesn't have, and never reads as written.
      for (const entry of managed.claude) if (entry.sensitive === true) sent.set(entry.name, secretDigest(entry.value));
      for (const upsert of due) log(`providers: ${upsert.created ? "registered" : "updated"} ${upsert.instanceId}`);
    }
    if (plan.owner !== null) writeOwnerProviderNames(paths.controlDir, plan.owner);
    // The server's settings as they are now: the shell comes back only when both PATHs are right for it.
    const left = shell(readT3Settings(paths.t3SettingsFile) ?? settings);
    if (found.claude && !left.must && left.is) await ensureBots();
    last = signatures;
    return held.length > 0 ? { upserts: due, refresh, held } : { upserts: due, refresh };
  };
  const pickup = {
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
    /**
     * Whether a look now would hold `instanceId`'s update for its replies: then the looks write it,
     * and the instance's other writers (Set up in the web app, `openbots setup`) leave it to them.
     * Never for codex-bots while Codex must be stopped.
     * Asking writes and holds nothing. False when no look will come, or what is there can't be read.
     */
    async waits(instanceId) {
      if (timer === null) return false;
      try {
        const settings = readT3Settings(paths.t3SettingsFile);
        if (settings === null) return false;
        // Codex must be stopped and isn't yet: the look that stops it writes at once. (The Bots' shell is
        // shut in their settings file, by the look or the ensure itself, never through the instance.)
        if (instanceId === "codex-bots" && stop(settings).must) return false;
        const planned = await planFrom(settings, { found: { claude: false, codex: false }, installDirs: fixedDirs ?? cliInstallDirs() });
        const upsert = planned.upserts.find((each) => each.instanceId === instanceId);
        return upsert !== undefined && waitsForReplies(upsert, { instances: settings.providerInstances ?? {}, ...planned });
      } catch (error) {
        log(`providers: ${error?.message ?? error}`);
        return false;
      }
    },
    start() {
      if (everyMs <= 0 || timer !== null) return;
      timer = setInterval(() => void this.tick(), everyMs);
      timer.unref?.();
      void folders?.start();
      first = setTimeout(() => void this.tick(), Math.min(everyMs, 5_000));
      first.unref?.();
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      clearTimeout(first);
      clearTimeout(again);
      timer = null;
      folders?.stop();
    },
  };
  return pickup;
}

/**
 * The supervisor's `sync`: a short session with PICKUP_SESSION's scopes from the pinned server's
 * CLI (only while this install's server holds the port: serverGuard.mjs), the upserts, then the
 * probes, then the session revoked (`revoker`, limits/sessionRevoker.mjs: until it is).
 */
export function createProviderSync({ url, t3, guard, revoker = null }) {
  // Off the launcher's thread: each run of the server's CLI took about 0.9 s (a soak's profile).
  const mint = mintWithT3CliAsync(t3, PICKUP_SESSION);
  const revoke = revoker === null ? revokeWithT3CliAsync(t3) : (id) => revoker.add(id);
  return async ({ upserts, refresh }) => {
    const verdict = guard.check();
    if (!verdict.ok) throw new Error(`not now: ${verdict.reason}`);
    const session = await mint();
    try {
      const { withT3Script } = await loadScriptClient();
      const options = { url, token: session.token, connection: checkedConnection(guard) };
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

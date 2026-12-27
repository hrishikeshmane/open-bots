// What the launcher writes into its own T3's `userdata/settings.json` before T3 starts, and what the
// control API reports back from it. Pure helpers plus one guarded read (the write lives in
// bin/openbots.mjs). FOUNDATION.md §11d.
import * as fs from "node:fs";
import * as path from "node:path";

import { extraEnvironmentNames, isProviderEnvName, MANAGED_BOTS_ENVIRONMENT } from "./control/sandbox.mjs";

/**
 * codex-bots' managed environment names (codexBotsConfig.mjs CODEX_MANAGED_ENV_NAMES; a test checks
 * they match). Listed here, not imported: codexBotsConfig.mjs imports botsSettings.mjs, which
 * imports this file.
 */
export const CODEX_ENVIRONMENT_NAMES = Object.freeze(["PATH", "AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE", "TMPDIR"]);

//
// T3 runs a default instance of each built-in driver whose slot settings do not name
// (ProviderInstanceRegistryHydration.ts deriveProviderInstanceConfigMap), and `codex` and
// `claudeAgent` start enabled (contracts settings.ts DEFAULT_ENABLED_DEFAULT_INSTANCES). They have
// no config dir of their own: T3's status probe, skill scan and usage reader run them on the
// user's own ~/.codex and ~/.claude, and the CLIs write there. OpenBots' T3 never runs them (Bots
// run only on the hardened instances: claude-bots, codex-bots, and the fake agent in dev), so the
// launcher writes both off at every start, dev and prod, each pointed at an empty home of its own
// under the T3 home (defence in depth: T3 still builds a disabled instance and its usage reader
// reads a disabled one's home, UsageService.ts usageInstances; a re-enabled one probes there).

/** T3's built-in default instances that run on the user's own homes (instance id = driver). */
export const BUILT_IN_INSTANCES = Object.freeze(["codex", "claudeAgent"]);

const BUILT_IN_LABELS = Object.freeze({ codex: { name: "Codex", home: "~/.codex" }, claudeAgent: { name: "Claude", home: "~/.claude" } });

/** The empty homes the (off) built-in instances point at (`homePath`: CODEX_HOME, CLAUDE_CONFIG_DIR), under `dir` (controlPaths `builtInHomesDir`). */
export function builtInInstanceHomes(dir) {
  return Object.freeze(Object.fromEntries(BUILT_IN_INSTANCES.map((id) => [id, path.join(dir, id)])));
}

/** A built-in instance as the launcher writes it: off, on its own empty home (when given), nothing else (no shadow home, no managed setup). */
function builtInInstanceEntry(instanceId, home) {
  return { driver: instanceId, enabled: false, ...(typeof home === "string" && home !== "" ? { config: { homePath: home } } : {}) };
}

/**
 * An instance `environment` (T3's `[{ name, value, sensitive? }]`) with the launcher's managed
 * entries in place of every managed name (sandbox.mjs MANAGED_BOTS_ENVIRONMENT, the adapter's
 * botsInstanceEnvironment, which also takes every name the launcher's list sends) and every name
 * of the host's `$OPEN_BOTS_HOME_POINTERS` and `$OPEN_BOTS_PROVIDER_ENV` (`env`): the user's own
 * variables and secrets stay as they are.
 */
export function withManagedEnvironment(current, managed, names = MANAGED_BOTS_ENVIRONMENT, env = process.env, { providerNames = null } = {}) {
  const all = new Set([...names, ...extraEnvironmentNames(env)]);
  // The bots instance: the owner's Claude Code provider variables are the launcher's too (sandbox.mjs
  // ownerProviderEnvironment): those it brings now, and those it wrote before (`providerNames`:
  // readOwnerProviderNames), so one the owner's settings dropped goes from the instance as well.
  // Never another provider-named variable: one the owner set on the instance themselves stays.
  const provider = providerNames === null ? new Set() : new Set([...providerNames, ...managed.filter((entry) => isRecord(entry) && isProviderEnvName(entry.name)).map((entry) => entry.name)]);
  const isManaged = (name) => all.has(name) || provider.has(name);
  const own = (Array.isArray(current) ? current : []).filter((entry) => isRecord(entry) && !isManaged(entry.name));
  return [...own, ...managed.filter((entry) => isRecord(entry) && isManaged(entry.name)).map((entry) => ({ name: entry.name, value: entry.value, ...(entry.sensitive === true ? { sensitive: true } : {}) }))];
}

/**
 * `projectSettingsOverrides` with every project's `providerInstances.<built-in>.enabled: true` set
 * to false: a project that turns an instance on makes T3 build and probe it even while the machine
 * has it off (deriveProviderInstanceConfigMap). Returns the input when nothing changes.
 */
function builtInsOffInProjects(overrides) {
  if (!isRecord(overrides)) return overrides;
  let changed = false;
  const next = {};
  for (const [projectId, entry] of Object.entries(overrides)) {
    const instances = isRecord(entry) && isRecord(entry.providerInstances) ? entry.providerInstances : null;
    const on = instances === null ? [] : BUILT_IN_INSTANCES.filter((id) => isRecord(instances[id]) && instances[id].enabled === true);
    if (on.length === 0) {
      next[projectId] = entry;
      continue;
    }
    changed = true;
    next[projectId] = { ...entry, providerInstances: { ...instances, ...Object.fromEntries(on.map((id) => [id, { ...instances[id], enabled: false }])) } };
  }
  return changed ? next : overrides;
}

/** `continueThreadsAfterServerUpdate` off in every project override that turned it on (same object when none did). */
function continueOffInProjects(overrides) {
  if (!isRecord(overrides)) return overrides;
  const on = Object.entries(overrides).filter(([, entry]) => isRecord(entry) && entry.continueThreadsAfterServerUpdate === true);
  if (on.length === 0) return overrides;
  return { ...overrides, ...Object.fromEntries(on.map(([projectId, entry]) => [projectId, { ...entry, continueThreadsAfterServerUpdate: false }])) };
}

//
// T3 runs thread titles, title regeneration, worktree branch names, commit messages, PR text and
// review guides on `textGenerationModelSelection` (contracts settings.ts: default the `codex`
// instance, i.e. the user's own ~/.codex with its MCP servers and approval policy). A Bot thread's
// title regeneration sends the thread's messages there. OpenBots pins it to the hardened bots
// instance on every start; `sourceControlWriterModelSelection` and `reviewGuideModelSelection`
// (both default null: they fall back to it) only apply to git checkouts, which Bot folders never are.

/**
 * The T3 instances OpenBots hardens for Bots: a text-generation selection on one of them is not a
 * finding. The launcher pins claude-bots; codex-bots would also do (T3's CodexTextGeneration runs
 * `codex exec -s read-only` with the instance's CODEX_HOME and launch args, docs/hld/codex-bots.md).
 */
export const BOTS_TEXT_INSTANCES = Object.freeze(["claude-bots", "codex-bots"]);

/**
 * Text generation for OpenBots' T3: the bots instance on its lightest current model, Claude Haiku
 * 5.5 (the newest Haiku in T3's model manifest). Claude runs it as `claude -p --tools ""
 * --strict-mcp-config --disable-slash-commands --permission-mode dontAsk` (T3
 * ClaudeTextGeneration.ts) under the bots CLAUDE_CONFIG_DIR: no tools, no MCP server. Not Haiku
 * 4.5, T3's own default: a wrapper that routes Claude through Bedrock can map it to an inference
 * profile an account does not have, a 400 `model_not_found` (fresh-install QA FI-02), and every
 * title would fail there.
 */
export const BOTS_TEXT_GENERATION = Object.freeze({ instanceId: "claude-bots", model: "claude-haiku-5-5" });

/** A model's [major, minor] from its id ("claude-haiku-5-5" → [5, 5]; a date suffix is no version). */
function modelVersion(slug) {
  const match = /(?:haiku|sonnet|opus|fable)[-_](\d{1,2})(?!\d)(?:[-_.](\d{1,2})(?!\d))?/i.exec(slug);
  return match ? [Number(match[1]), Number(match[2] ?? 0)] : [0, 0];
}

/**
 * The model T3's text generation runs on, given the models that resolve for the bots instance on
 * this host (botsSettings `botsModelsInfo`; null or unrestricted: every model does): the host's
 * own default Haiku (`hostHaiku`: ANTHROPIC_DEFAULT_HAIKU_MODEL, which the host's own Claude
 * already uses) when it resolves; else the cheapest family that does, newest first (a Haiku, then
 * a Sonnet, then anything else; so Haiku 5.5 before Haiku 4.5), the plain id before its
 * 1M-context variant (a model outside the list would silently run Claude's default, Opus:
 * verify:bots-offline (o)). Unrestricted: `hostHaiku`, else Haiku 5.5.
 */
export function botsTextGenerationModel(models) {
  const hostHaiku = isRecord(models) && typeof models.hostHaiku === "string" && models.hostHaiku !== "" ? models.hostHaiku : null;
  if (!isRecord(models) || models.restricted !== true || !Array.isArray(models.available) || models.available.length === 0) return hostHaiku ?? BOTS_TEXT_GENERATION.model;
  const available = models.available.filter((slug) => typeof slug === "string" && slug !== "");
  if (hostHaiku !== null && available.includes(hostHaiku)) return hostHaiku;
  const tier = (slug) => (/haiku/i.test(slug) ? 0 : /sonnet/i.test(slug) ? 1 : 2);
  const newer = (a, b) => {
    const [x, y] = [modelVersion(a), modelVersion(b)];
    return y[0] - x[0] || y[1] - x[1];
  };
  const ranked = available.toSorted(
    (a, b) => tier(a) - tier(b) || newer(a, b) || Number(/\[1m\]$/i.test(a)) - Number(/\[1m\]$/i.test(b)) || a.localeCompare(b, "en", { numeric: true }),
  );
  return ranked[0] ?? BOTS_TEXT_GENERATION.model;
}

/** claude-bots' idle compaction (T3 instance `idleCompaction`; the adapter's botsInstance.ts writes the same on Set up). */
export const BOTS_IDLE_COMPACTION = "beforeCacheExpires";

/** The fake agent's instance and model: the dev server's default for new threads. */
export const FAKE_MODEL_SELECTION = Object.freeze({ instanceId: "fake", model: "default" });

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** At most this much of T3's settings.json is read back (it holds provider instances and overrides). */
const MAX_T3_SETTINGS_BYTES = 4 * 1024 * 1024;

/**
 * A settings.json (T3's, or the bots dir's), parsed: `null` when it is missing, not a regular file (never follows a link,
 * never blocks on a FIFO), too large or not JSON.
 */
export function readT3Settings(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_T3_SETTINGS_BYTES) return null;
    const value = JSON.parse(fs.readFileSync(fd, "utf8"));
    return isRecord(value) ? value : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * `settings` (T3's settings.json, parsed; anything else counts as empty) with the launcher's keys
 * applied. Always, dev and prod: T3's built-in `codex` and `claudeAgent` instances off, each on its
 * own empty home (`builtInHomes`, from `builtInInstanceHomes`; without it, off with no config), and
 * off in every project override that turned one on; `textGenerationModelSelection` = the bots
 * instance on `botsTextGenerationModel(models)` (`models`: what resolves on this host). Dev
 * (`dev.fakeAgent`: the fake agent's `{ commandPath, commandArgs }`): the fake instance on, an
 * existing `claude-bots` on only with `withClaude`, an existing `codex-bots` only with `withCodex`,
 * and new threads on the fake agent. `keepAwake` (keepAwake.mjs `keepAwakeWorks`: a boolean)
 * sets `keepAwakeWhileAgentsWork`; `null` leaves it. `launchArgs` (`{ claude, codex }`): the two Bots instances' own. Other
 * instances and keys stay as they are. Returns a new object.
 */
export function launcherT3Settings(settings, { dev = null, models = null, builtInHomes = null, botsEnvironment = null, ownerProviderNames = null, codexEnvironment = null, launchArgs = null, keepAwake = null, env = process.env } = {}) {
  const next = isRecord(settings) ? { ...settings } : {};
  const instances = isRecord(next.providerInstances) ? { ...next.providerInstances } : {};
  // Never on the user's own ~/.codex or ~/.claude, whatever the file or T3's UI said; `--with-claude` does not change it.
  for (const id of BUILT_IN_INSTANCES) instances[id] = builtInInstanceEntry(id, isRecord(builtInHomes) ? builtInHomes[id] : undefined);
  // The bots instance's managed environment as of this start (its PATH, and with the dedicated
  // $HOME the pointers to the user's AWS profiles and tools: sandbox.mjs botsProviderEnvironment),
  // so it never runs a start behind what the launcher's T3 needs. bot-web's Set up writes the same
  // names and values: the adapter registers every name of this list (botsInstance.ts
  // managedEnvironmentNames), so a start leaves Set up's entry as it is (test/t3Settings.test.mjs).
  if (Array.isArray(botsEnvironment) && isRecord(instances["claude-bots"])) {
    instances["claude-bots"] = { ...instances["claude-bots"], environment: withManagedEnvironment(instances["claude-bots"].environment, botsEnvironment, MANAGED_BOTS_ENVIRONMENT, env, { providerNames: ownerProviderNames }) };
  }
  // Long home chats compact themselves while idle, just before Claude's prompt cache expires (T3's
  // IdleCompactionService, over 200,000 tokens), so the owner's next message doesn't pay a full
  // uncached read. Only while the instance says "default" or nothing: a mode set in its settings stays.
  const bots = instances["claude-bots"];
  if (isRecord(bots) && (!isRecord(bots.config) || bots.config.idleCompaction === undefined || bots.config.idleCompaction === "default")) {
    instances["claude-bots"] = { ...bots, config: { ...(isRecord(bots.config) ? bots.config : {}), idleCompaction: BOTS_IDLE_COMPACTION } };
  }
  // codex-bots the same (codexBotsConfig.mjs codexProviderEnvironment: its PATH, the home pointers
  // and the host's extra environment).
  if (Array.isArray(codexEnvironment) && isRecord(instances["codex-bots"])) {
    instances["codex-bots"] = { ...instances["codex-bots"], environment: withManagedEnvironment(instances["codex-bots"].environment, codexEnvironment, CODEX_ENVIRONMENT_NAMES, env) };
  }
  // Both Bots instances' launch args, exactly: the Claude Bots' gate (botsGate.mjs) and the Codex Bots' pins.
  // An install from before gets them at its next start, before any session of it runs.
  for (const [id, args] of [["claude-bots", launchArgs?.claude], ["codex-bots", launchArgs?.codex]]) {
    if (typeof args === "string" && isRecord(instances[id])) instances[id] = { ...instances[id], config: { ...(isRecord(instances[id].config) ? instances[id].config : {}), launchArgs: args } };
  }
  if (dev !== null) {
    instances.fake = {
      driver: "acpRegistry",
      displayName: "Fake agent (no model)",
      enabled: true,
      environment: [{ name: "OPEN_BOTS_FAKE_CHUNK_DELAY_MS", value: "35", sensitive: false }],
      config: { source: "local", commandPath: dev.fakeAgent.commandPath, commandArgs: [...dev.fakeAgent.commandArgs] },
    };
    // The bots instance is real Claude: a QA run on the fake agent must not reach it unless asked
    // (`--with-claude`). Only toggled when bot-web has set it up; its config stays.
    if (isRecord(instances["claude-bots"])) instances["claude-bots"] = { ...instances["claude-bots"], enabled: dev.withClaude === true };
    // Codex Bots are real Codex (`--with-codex`). The built-in codex stays off either way (above).
    if (isRecord(instances["codex-bots"])) instances["codex-bots"] = { ...instances["codex-bots"], enabled: dev.withCodex === true };
    next.defaultModelSelection = { ...FAKE_MODEL_SELECTION };
  }
  next.providerInstances = instances;
  // A run stopped by the plan's usage limit continues by itself once the limit resets (T3's
  // UsageLimitRecoveryWorker: "Continue where you left off."), so a routine or a handoff doesn't
  // just stop. On unless the settings file says otherwise.
  if (typeof next.autoResumeLimitedThreads !== "boolean") next.autoResumeLimitedThreads = true;
  // No turn the owner didn't ask for after a restart (qa-fresh Q-05). On, T3 answers a reply a
  // restart cut with a new run on its own "Continue where you left off" prompt (RestartContinuation.ts):
  // a paid turn nobody sent, on a model that can't know which words of the cut reply reached the
  // screen, which once said a reply "was delivered in full" when it wasn't. Off, the cut reply keeps
  // its words and its Try again (bot-kit chat/feed.ts). Always: no OpenBots screen shows the setting.
  next.continueThreadsAfterServerUpdate = false;
  // Keep the computer awake while Bots work only where the server's sleep inhibitor can work
  // (keepAwake.mjs `keepAwakeWorks`, asked at each start): where logind refuses it, the server
  // tried and warned on every turn. `null` (macOS, WSL, not asked): as the file says. No
  // OpenBots screen shows the setting, so the launcher's answer is the one that counts.
  if (typeof keepAwake === "boolean") next.keepAwakeWhileAgentsWork = keepAwake;
  const projectOverrides = continueOffInProjects(builtInsOffInProjects(next.projectSettingsOverrides));
  if (projectOverrides !== next.projectSettingsOverrides) next.projectSettingsOverrides = projectOverrides;
  // A dev launcher without `--with-claude` keeps real Claude off, but T3 runs a requested title on
  // the selected instance without checking that it is on (TextGeneration.ts resolveInstance), so
  // titles go to the fake instance there (real-Claude QA RC2-04): T3 accepts it (an acpRegistry
  // instance), finds no text generation on it ("ACP Registry instances do not provide application
  // text generation"), has no on instance to fall back to (the built-ins are off) and writes no
  // title. No model call; a thread keeps T3's default title.
  next.textGenerationModelSelection =
    dev !== null && dev.withClaude !== true ? { ...FAKE_MODEL_SELECTION } : { instanceId: BOTS_TEXT_GENERATION.instanceId, model: botsTextGenerationModel(models) };
  // No agent drives T3's preview browser in OpenBots' T3 (FOUNDATION.md §11e): T3 then mints every
  // session's MCP credential without the "preview" capability and refuses the preview tools itself,
  // whatever the provider's own rules say (ProviderSessionManager.ts:363-398, :491-496). The user's
  // own browser panel is unaffected. Bots also deny the tools by name (botsSettings T3_BROWSER_TOOLS).
  next.enableAgentBrowserAccess = false;
  // No provider update checks (QA v0.6 P1): on, every server start and every provider refresh
  // fetches T3's model manifest from raw.githubusercontent.com and each provider CLI's latest
  // version from registry.npmjs.org (ModelManifest.ts, provider-core maintenanceResolver.ts).
  // OpenBots pins its provider CLIs' behaviour, and docs/guide/safety.md names all that a start sends by itself.
  next.enableProviderUpdateChecks = false;
  // No suggested next message (on by default from v0.1.16): Claude Code makes one with a second model
  // call after a turn, which the owner pays for and no OpenBots screen shows.
  next.promptSuggestionsEnabled = false;
  // T3's guest sharing (a beta since .3841): off, always (security review of the bump): guest links
  // let someone outside watch and steer a chat. Links to other machines had a switch here too; from
  // v0.1.16 the server has none, so whatever signs in that way is signed out again (signIns.mjs).
  // A Bot can't use a link either way (t3Guard/api.mjs).
  for (const key of [...PINNED_OFF_SETTINGS, WORKFLOWS_SETTING]) next[key] = false;
  return next;
}

/** T3 settings the launcher keeps off (start, and `pinSettingsOff` while it runs). */
export const PINNED_OFF_SETTINGS = Object.freeze(["guestSharingEnabled"]);

/**
 * Also kept off while it runs, without a word on screen: from v0.1.18 the resume that continues a
 * Codex chat names a plain read-only sandbox, which replaces the Bots' permission profile and its
 * read denies for as long as the chat stays loaded (verify:codex-bots-offline p3-restart). The
 * server also continues a chat when only its provider's process died, so off at the start is not enough.
 * On is the server's default, and the server leaves a default out of the file: missing counts as on.
 */
const CONTINUE_SETTING = "continueThreadsAfterServerUpdate";
/** The server's own workflows (a beta, off by default): off too, without a word. A run of one starts agents by itself, no OpenBots screen shows it, and putting back a copy of the chats doesn't close it. */
const WORKFLOWS_SETTING = "workflowsEnabled";

// What each one is called, and whether that name is plural (so the sentences agree in number).
const PINNED_LABELS = Object.freeze({
  guestSharingEnabled: { label: "guest sharing", plural: false, risk: "someone outside could watch your chats" },
  [WORKFLOWS_SETTING]: { label: "the server's workflows", plural: true, risk: "one could start agents by itself" },
  [CONTINUE_SETTING]: { label: "continuing cut-off chats", plural: false, risk: "a Codex Bot could read files it is denied" },
});

/** "it"/"them" and "is"/"are" for these keys: plural when more than one, or one with a plural name. */
const pinnedNumber = (keys) => (keys.length > 1 || PINNED_LABELS[keys[0]]?.plural === true ? { it: "them", is: "are" } : { it: "it", is: "is" });

/** Which pinned-off settings a settings.json turns on (`null`: no file), with `warning` naming them. */
export function pinnedSettingsStatus(settings) {
  const on = isRecord(settings) ? PINNED_OFF_SETTINGS.filter((key) => settings[key] === true) : [];
  if (on.length === 0) return { on, warning: null };
  const { it, is } = pinnedNumber(on);
  const warning = `The server's ${on.map((key) => PINNED_LABELS[key].label).join(" and ")} ${is} on. OpenBots keeps ${it} off: ${on.map((key) => PINNED_LABELS[key].risk).join(" and ")}. The launcher turns ${it} off again within a minute; restart it if this stays.`;
  return { on, warning };
}

/** The supervisor's log line after `pinSettingsOff` turned `keys` off: names exactly those. */
export function pinnedOffLogLine(keys) {
  const named = keys.map((key) => `${PINNED_LABELS[key]?.label ?? key} (${key})`).join(" and ");
  return `turned ${named} off again in the server's settings; OpenBots keeps ${keys.length === 2 ? "both" : pinnedNumber(keys).it} off`;
}

/**
 * While the launcher runs: when T3's settings.json turns a pinned setting on (T3's own settings
 * page can), write the file back with it off (T3 watches the file and reloads). Everything else in
 * the file stays as T3 wrote it; the rewrite is atomic and keeps the file's mode; a link, a FIFO or a
 * file that doesn't parse is left alone. Returns the keys it turned off.
 */
export function pinSettingsOff(file) {
  const settings = readT3Settings(file);
  const { on } = pinnedSettingsStatus(settings);
  const continues = isRecord(settings) && (settings[CONTINUE_SETTING] !== false || continueOffInProjects(settings.projectSettingsOverrides) !== settings.projectSettingsOverrides);
  if (isRecord(settings) && settings[WORKFLOWS_SETTING] === true) on.push(WORKFLOWS_SETTING);
  if (on.length === 0 && !continues) return [];
  const next = { ...settings };
  for (const key of on) next[key] = false;
  if (continues) {
    next[CONTINUE_SETTING] = false;
    const overrides = continueOffInProjects(settings.projectSettingsOverrides);
    if (overrides !== undefined) next.projectSettingsOverrides = overrides;
  }
  const mode = fs.statSync(file).mode & 0o777;
  const temp = path.join(path.dirname(file), `.settings.json.openbots-${process.pid}.tmp`);
  fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { mode });
  fs.renameSync(temp, file);
  return continues ? [...on, CONTINUE_SETTING] : on;
}

/** `<control>/pinned-off.json`: when the supervisor turned a pinned setting back off (QA alpha.12 P2). */
export const PINNED_OFF_LOG = "pinned-off.json";
const PINNED_OFF_KEEP_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const validEntry = (entry) => isRecord(entry) && typeof entry.at === "string" && Number.isFinite(Date.parse(entry.at)) && Array.isArray(entry.keys);
/** The log: `turnedOff` (each turn-off) and `pinFailing` (`{ since, at, error }` while the pin keeps failing). */
const readPinnedOffFile = (controlDir) => {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(controlDir, PINNED_OFF_LOG), "utf8"));
    const failing = isRecord(parsed?.pinFailing) && typeof parsed.pinFailing.since === "string" && Number.isFinite(Date.parse(parsed.pinFailing.since)) ? parsed.pinFailing : null;
    return { turnedOff: Array.isArray(parsed?.turnedOff) ? parsed.turnedOff.filter(validEntry) : [], pinFailing: failing };
  } catch {
    return { turnedOff: [], pinFailing: null };
  }
};
const writePinnedOffFile = (controlDir, log) => {
  fs.mkdirSync(controlDir, { recursive: true, mode: 0o700 });
  const temp = path.join(controlDir, `.${PINNED_OFF_LOG}.${process.pid}.tmp`);
  fs.writeFileSync(temp, `${JSON.stringify(log.pinFailing === null ? { turnedOff: log.turnedOff } : log, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, path.join(controlDir, PINNED_OFF_LOG));
};

/** Notes that `pinSettingsOff` just turned `keys` off: kept a day, at most 50, written atomically (0600); a failing pin is over. */
export function recordPinnedOff(controlDir, keys, now = Date.now()) {
  const kept = readPinnedOffFile(controlDir).turnedOff.filter((entry) => now - Date.parse(entry.at) < PINNED_OFF_KEEP_MS);
  writePinnedOffFile(controlDir, { turnedOff: [...kept, { at: new Date(now).toISOString(), keys: [...keys] }].slice(-50), pinFailing: null });
}

/** Notes that the pin failed (the setting may still be on): `since` the first failure in a row (review S3). */
export function recordPinFailure(controlDir, error, now = Date.now()) {
  const log = readPinnedOffFile(controlDir);
  const at = new Date(now).toISOString();
  writePinnedOffFile(controlDir, { turnedOff: log.turnedOff, pinFailing: { since: log.pinFailing?.since ?? at, at, error: String(error).slice(0, 300) } });
}

/** The pin worked (nothing was on, or it turned it off): a failing pin is over. */
export function clearPinFailure(controlDir) {
  const log = readPinnedOffFile(controlDir);
  if (log.pinFailing !== null) writePinnedOffFile(controlDir, { turnedOff: log.turnedOff, pinFailing: null });
}

/**
 * One check of the supervisor's pin (before each server start, when the file changes, every minute): turn the pinned settings back off, log it and
 * note it for readiness; when the pin throws, say so and note it (`pinFailing`: readiness says
 * restart OpenBots, Home after about 2 minutes).
 */
export function pinSettingsTick({ file, controlDir = null, note, pin = pinSettingsOff, now = Date.now }) {
  if (!file) return;
  try {
    const off = pin(file);
    if (off.length > 0) note(pinnedOffLogLine(off));
    if (!controlDir) return;
    // Readiness tells only of what someone outside could use (guest sharing).
    const told = off.filter((key) => PINNED_OFF_SETTINGS.includes(key));
    if (told.length > 0) recordPinnedOff(controlDir, told, now());
    else clearPinFailure(controlDir);
  } catch (error) {
    note(`could not turn the server's pinned settings off: ${error?.message ?? error}`);
    if (!controlDir) return;
    try {
      recordPinFailure(controlDir, error?.message ?? error, now());
    } catch (recordError) {
      note(`could not note that: ${recordError?.message ?? recordError}`);
    }
  }
}

/**
 * Calls `onChange` each time `file` is written or replaced (its folder is watched: the server puts
 * a new file in its place). Where the folder can't be watched, `note` says so and `onChange` is
 * called every `everyMs` instead. Returns `{ close }`.
 */
export function watchSettings({ file, onChange, note, watch = fs.watch, everyMs = 1000 }) {
  if (!file) return { close: () => {} };
  let watcher = null;
  let timer = null;
  const failed = (error) => {
    watcher?.close();
    watcher = null;
    note(`could not watch the server's settings (${error?.code ?? error?.message ?? error}); checked every ${everyMs / 1000} s instead`);
    timer ??= setInterval(onChange, everyMs);
    timer.unref();
  };
  try {
    watcher = watch(path.dirname(file), { persistent: false }, (_event, name) => {
      if (name === null || name === path.basename(file)) onChange();
    });
    watcher.on("error", failed);
  } catch (error) {
    failed(error);
  }
  return {
    close: () => {
      watcher?.close();
      clearInterval(timer);
    },
  };
}

/**
 * The last day of `recordPinnedOff`: when it last turned one back off (`null`: not in the last day),
 * which, and how many times in the last hour (readiness: Home says so from 3); `pinFailingSince`
 * while the pin keeps failing.
 */
export function pinnedOffHistory(controlDir, now = Date.now()) {
  const log = controlDir ? readPinnedOffFile(controlDir) : { turnedOff: [], pinFailing: null };
  const recent = log.turnedOff.filter((entry) => now - Date.parse(entry.at) < PINNED_OFF_KEEP_MS && Date.parse(entry.at) <= now + 60_000);
  const last = recent.at(-1) ?? null;
  return {
    lastTurnedOffAt: last?.at ?? null,
    lastKeys: last === null ? [] : last.keys.filter((key) => PINNED_OFF_SETTINGS.includes(key)),
    turnedOffLastHour: recent.filter((entry) => now - Date.parse(entry.at) < HOUR_MS).length,
    pinFailingSince: log.pinFailing?.since ?? null,
  };
}

/**
 * Whether T3 lets agents drive its preview browser, from its settings.json (`null`: no file): the
 * server value (T3's default is on) and the projects whose own override turns it back on (the
 * current `projectSettingsOverrides` and the older `projectAgentBrowserAccessOverrides`), with
 * `warning` when either lets an agent in.
 */
export function agentBrowserStatus(settings) {
  if (!isRecord(settings)) return { t3Enabled: null, projectOverrides: [], warning: null };
  const t3Enabled = settings.enableAgentBrowserAccess !== false;
  const overrides = new Set();
  for (const [projectId, entry] of Object.entries(isRecord(settings.projectSettingsOverrides) ? settings.projectSettingsOverrides : {})) {
    if (isRecord(entry) && entry.enableAgentBrowserAccess === true) overrides.add(projectId);
  }
  for (const [projectId, value] of Object.entries(isRecord(settings.projectAgentBrowserAccessOverrides) ? settings.projectAgentBrowserAccessOverrides : {})) {
    if (value === true) overrides.add(projectId);
  }
  const projectOverrides = [...overrides].sort();
  const warning = t3Enabled
    ? "The server lets agents drive its preview browser (enableAgentBrowserAccess). Bots deny the browser tools themselves, but restart the launcher so the server refuses them too."
    : projectOverrides.length > 0
      ? `${projectOverrides.length} project${projectOverrides.length === 1 ? "" : "s"} turn the server's agent browser access back on; Bots still deny the browser tools themselves.`
      : null;
  return { t3Enabled, projectOverrides, warning };
}

/** Whether T3 runs `instanceId` machine-wide, as contracts `resolveProjectProviderInstanceEnabled` reads settings without a project. */
function instanceEnabled(instances, instanceId) {
  const entry = Object.hasOwn(instances, instanceId) && isRecord(instances[instanceId]) ? instances[instanceId] : null;
  // No entry: T3 runs the default instance of codex and claudeAgent, and of no other driver.
  if (entry === null) return BUILT_IN_INSTANCES.includes(instanceId);
  const configEnabled = isRecord(entry.config) && typeof entry.config.enabled === "boolean" ? entry.config.enabled : undefined;
  if (entry.enabled === false || configEnabled === false) return false;
  if (typeof entry.enabled === "boolean") return entry.enabled;
  if (configEnabled !== undefined) return configEnabled;
  // The driver's default: codex, claudeAgent and unknown drivers on; T3's other built-ins off.
  return !["cursor", "grok", "muse", "pi", "opencode", "antigravity"].includes(entry.driver);
}

/**
 * T3's built-in `codex` and `claudeAgent` instances, from its settings.json (`null`: no file):
 * whether each runs (`enabled`; no entry counts as on, as T3 runs it), has an entry
 * (`configured`), and is pointed at the launcher's empty home for it (`isolated`; `homes` from
 * `builtInInstanceHomes`, else any `homePath`); the projects whose override turns one back on;
 * `warning` when one runs (T3 probes it with the user's own ~/.codex or ~/.claude unless it is
 * isolated), a project turns one on, or an off one still points at the user's home (T3 reads its
 * usage history there).
 */
export function builtInInstancesStatus(settings, { homes = null } = {}) {
  if (!isRecord(settings)) return { instances: [], projectOverrides: [], warning: null };
  const configured = isRecord(settings.providerInstances) ? settings.providerInstances : {};
  const instances = BUILT_IN_INSTANCES.map((instanceId) => {
    const entry = Object.hasOwn(configured, instanceId) && isRecord(configured[instanceId]) ? configured[instanceId] : null;
    const homePath = entry !== null && isRecord(entry.config) && typeof entry.config.homePath === "string" ? entry.config.homePath.trim() : "";
    const expected = isRecord(homes) && typeof homes[instanceId] === "string" ? homes[instanceId] : null;
    const isolated = homePath !== "" && (expected === null || path.resolve(homePath) === path.resolve(expected));
    return { instanceId, enabled: instanceEnabled(configured, instanceId), configured: entry !== null, isolated };
  });
  const projectOverrides = Object.entries(isRecord(settings.projectSettingsOverrides) ? settings.projectSettingsOverrides : {})
    .flatMap(([projectId, entry]) => {
      const overrides = isRecord(entry) && isRecord(entry.providerInstances) ? entry.providerInstances : {};
      return BUILT_IN_INSTANCES.filter((id) => isRecord(overrides[id]) && overrides[id].enabled === true).map((instanceId) => ({ projectId, instanceId }));
    })
    .sort((a, b) => a.projectId.localeCompare(b.projectId) || a.instanceId.localeCompare(b.instanceId));
  const names = (ids) => ids.map((id) => BUILT_IN_LABELS[id].name).join(" and ");
  const homesOf = (ids) => ids.map((id) => BUILT_IN_LABELS[id].home).join(" and ");
  const on = instances.filter((entry) => entry.enabled);
  const exposed = on.filter((entry) => !entry.isolated).map((entry) => entry.instanceId);
  const overridden = [...new Set(projectOverrides.map((entry) => entry.instanceId))];
  const unisolated = instances.filter((entry) => !entry.enabled && !entry.isolated).map((entry) => entry.instanceId);
  const sentences = [];
  if (exposed.length > 0) sentences.push(`The server's built-in ${names(exposed)} ${exposed.length === 1 ? "instance is" : "instances are"} on: the server checks ${exposed.length === 1 ? "it" : "them"} with your own ${homesOf(exposed)} and the CLI may write there.`);
  const isolatedOn = on.filter((entry) => entry.isolated).map((entry) => entry.instanceId);
  if (isolatedOn.length > 0) sentences.push(`The server's built-in ${names(isolatedOn)} ${isolatedOn.length === 1 ? "instance is" : "instances are"} on (in the empty home the launcher gave ${isolatedOn.length === 1 ? "it" : "them"}, not your own).`);
  if (projectOverrides.length > 0) sentences.push(`${projectOverrides.length} project override${projectOverrides.length === 1 ? " turns" : "s turn"} the server's built-in ${names(overridden)} back on.`);
  if (unisolated.length > 0) sentences.push(`The server's built-in ${names(unisolated)} ${unisolated.length === 1 ? "is" : "are"} off but still ${unisolated.length === 1 ? "points" : "point"} at your own ${homesOf(unisolated)} (the server reads usage history there).`);
  const warning = sentences.length === 0 ? null : `${sentences.join(" ")} Bots never use them. Restart the launcher: it turns them off again on their own empty homes.`;
  return { instances, projectOverrides, warning };
}

const TEXT_GENERATION_FALLBACK_DRIVERS = Object.freeze(["codex", "claudeAgent", "cursor", "grok", "muse", "pi", "opencode", "antigravity"]);

/**
 * The instance T3's text generation falls back to when its selection is off, or null when none
 * runs: the default instance of codex, claudeAgent, then T3's other built-in drivers, the first
 * that runs, and then (in a project, where every Bot thread is: `includeConfigured`) any
 * configured instance of those drivers (shared serverSettings.ts fallbackTextGenerationModelSelection,
 * projectSettings.ts resolveProjectSettings).
 */
export function textGenerationFallback(settings, { includeConfigured = true } = {}) {
  const instances = isRecord(settings) && isRecord(settings.providerInstances) ? settings.providerInstances : {};
  const configured = includeConfigured ? Object.entries(instances).flatMap(([id, entry]) => (isRecord(entry) && TEXT_GENERATION_FALLBACK_DRIVERS.includes(entry.driver) ? [id] : [])) : [];
  return [...TEXT_GENERATION_FALLBACK_DRIVERS, ...configured].find((id) => instanceEnabled(instances, id)) ?? null;
}

const selectionOf = (value) =>
  isRecord(value) && typeof value.instanceId === "string" && value.instanceId !== "" ? { instanceId: value.instanceId, model: typeof value.model === "string" ? value.model : null } : null;

/**
 * Where T3's text generation runs, from its settings.json (`null`: no file, or unreadable): the
 * selection (`null`: T3's default, the `codex` instance), whether it is a bots instance, project
 * overrides that move it elsewhere, and `warning` when Bot text could reach an instance OpenBots
 * does not harden. T3 falls back from a disabled bots instance to the first enabled default
 * instance (codex, then claudeAgent: serverSettings.ts resolveTextGenerationProvider), and with
 * none on (the launcher keeps them off) keeps the disabled one, whose CLI it still runs on request:
 * TextGeneration.ts resolves an instance without checking that it is on. So a missing or disabled
 * bots instance warns; so does a model that does not resolve on this host (`models`, botsSettings
 * `botsModelsInfo`): Claude would run its default, Opus, for every title.
 */
export function textGenerationStatus(settings, { models = null } = {}) {
  const value = isRecord(settings) ? settings : {};
  const selection = selectionOf(value.textGenerationModelSelection);
  const instanceId = selection?.instanceId ?? "codex";
  const bots = BOTS_TEXT_INSTANCES.includes(instanceId);
  const instances = isRecord(value.providerInstances) ? value.providerInstances : {};
  const instance = isRecord(instances[instanceId]) ? instances[instanceId] : null;
  const missing = bots && instance === null;
  const disabled = bots && instance !== null && instance.enabled === false;
  const projectOverrides = Object.entries(isRecord(value.projectSettingsOverrides) ? value.projectSettingsOverrides : {}).flatMap(([projectId, entry]) => {
    const override = isRecord(entry) ? selectionOf(entry.textGenerationModelSelection) : null;
    return override !== null && !BOTS_TEXT_INSTANCES.includes(override.instanceId) ? [{ projectId, instanceId: override.instanceId }] : [];
  });
  const expected = botsTextGenerationModel(models);
  const pinned = selection !== null && selection.instanceId === BOTS_TEXT_GENERATION.instanceId && selection.model === expected;
  const unresolved =
    bots && isRecord(models) && models.restricted === true && Array.isArray(models.available) && models.available.length > 0 && !models.available.includes(selection?.model ?? "");
  const fallback = textGenerationFallback(value);
  const fallsBackTo =
    fallback === null
      ? null
      : `the server writes chat titles on "${fallback}" instead${
          BUILT_IN_INSTANCES.includes(fallback)
            ? `, the server's built-in instance on your own ${BUILT_IN_LABELS[fallback].home}`
            : BOTS_TEXT_INSTANCES.includes(fallback)
              ? ", another bots instance"
              : ", an instance OpenBots does not harden"
        }`;
  // The dev launcher's fake agent without --with-claude (launcherT3Settings): titles go nowhere, no model runs.
  const fakeEntry = isRecord(instances[FAKE_MODEL_SELECTION.instanceId]) ? instances[FAKE_MODEL_SELECTION.instanceId] : null;
  const fake = instanceId === FAKE_MODEL_SELECTION.instanceId && fakeEntry !== null && fakeEntry.driver === "acpRegistry";
  let warning = null;
  // What the warning is about, so readiness can title it ("may run outside" only when it may).
  let reason = null;
  if (settings === null) warning = null;
  else if (!bots) reason = "unhardened";
  else if (missing) reason = fallsBackTo === null ? "missing" : "falls-back";
  else if (disabled) reason = fallsBackTo === null ? "disabled" : "falls-back";
  else if (unresolved) reason = "unresolved";
  else if (projectOverrides.length > 0) reason = "project-overrides";
  if (settings === null) warning = null;
  else if (!bots && !fake) warning = `The server writes chat titles on "${instanceId}", an instance OpenBots does not harden: a Bot chat's title regeneration would send its messages there. Restart the launcher (it sets ${BOTS_TEXT_GENERATION.instanceId}).`;
  else if (missing)
    warning =
      fallsBackTo === null
        ? `The server's text generation instance "${instanceId}" is not set up yet, and the server has no other instance to fall back to: chat titles and git texts fail until it is.`
        : `The server's text generation instance "${instanceId}" is not set up yet, so ${fallsBackTo} until it is.`;
  else if (disabled)
    warning =
      fallsBackTo === null
        ? `The server's text generation instance "${instanceId}" is disabled, and the server has no other instance to fall back to, so it still runs a requested title there (the server does not check that the instance is on).`
        : `The server's text generation instance "${instanceId}" is disabled, so ${fallsBackTo}.`;
  else if (unresolved) warning = `The server writes chat titles with ${selection?.model ?? "its default model"}, which does not resolve on this host: Claude would run its own default (Opus) for every title. Restart the launcher (it picks ${expected}).`;
  else if (projectOverrides.length > 0) warning = `${projectOverrides.length} project${projectOverrides.length === 1 ? "" : "s"} move the server's text generation to an instance OpenBots does not harden (${[...new Set(projectOverrides.map((entry) => entry.instanceId))].join(", ")}).`;
  return {
    instanceId: settings === null ? null : instanceId,
    model: selection?.model ?? null,
    botsInstance: settings === null ? null : bots,
    pinned,
    projectOverrides,
    warning,
    reason: warning === null ? null : reason,
  };
}

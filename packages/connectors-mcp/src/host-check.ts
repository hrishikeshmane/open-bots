/**
 * `connectors-mcp check-host`: a doctor-style check for set-ups the adapter cannot fix by itself.
 *
 * The rule: when Executor is installed, open-bots Bots run on Claude or on the hardened codex-bots
 * instance only. A default Codex instance restricts writes and network but not reads, so any of its
 * threads (running as the T3 user) can read Executor's data dir, which (with
 * EXECUTOR_KEY_STORAGE=file) holds keys.json and the encrypted vault. That is the whole connector
 * account store, not just this adapter's key. codex-bots' generated config read-denies both.
 *
 * Read-only: it inspects paths it is given and never modifies anything.
 */
import { accessSync, constants, existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";

export type FindingLevel = "ok" | "info" | "warn";
export interface Finding {
  readonly id: string;
  readonly level: FindingLevel;
  readonly message: string;
}

export interface HostCheckInput {
  readonly executorDataDir: string;
  /** This adapter's Executor key file: a hardened codex-bots instance must deny it too. */
  readonly executorKeyFile?: string;
  /** Folder holding one sub-folder per Bot (each with bot.json). */
  readonly botsRoot?: string;
  /** A T3 settings.json to read provider instances from (read-only). */
  readonly t3Settings?: string;
  /** PATH to look for a `codex` binary on. */
  readonly pathEnv?: string;
  readonly uid?: number;
}

const readable = (path: string): boolean => {
  try {
    accessSync(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * The first line of the `.codex/config.toml` OpenBots writes into every Bot folder (its read
 * denies of the other Bots' folders; codexBotsConfig.mjs CODEX_FOLDER_CONFIG_HEADER): no sign of Codex.
 */
export const OPENBOTS_FOLDER_CONFIG_HEADER = "# Managed by OpenBots (codex-bots): this Bot's commands can't read the other Bots' folders.";

/** A project .codex/ dir that is someone's own Codex set-up, not OpenBots' managed one. */
const ownCodexDir = (dir: string): boolean => {
  const codex = join(dir, ".codex");
  if (!existsSync(codex)) return false;
  try {
    const entries = readdirSync(codex);
    const config = join(codex, "config.toml");
    return !(entries.length === 1 && entries[0] === "config.toml" && readFileSync(config, "utf8").split("\n")[0] === OPENBOTS_FOLDER_CONFIG_HEADER);
  } catch {
    return true;
  }
};

/** Bots whose folder says they run on Codex: bot.json mentioning codex, or a project .codex/ dir (not OpenBots' own). */
export const codexBots = (botsRoot: string): string[] => {
  if (!existsSync(botsRoot)) return [];
  const bots: string[] = [];
  for (const name of readdirSync(botsRoot)) {
    const dir = join(botsRoot, name);
    if (!statSync(dir).isDirectory()) continue;
    const spec = join(dir, "bot.json");
    const mentionsCodex = existsSync(spec) && /"[^"]*codex[^"]*"/i.test(readFileSync(spec, "utf8"));
    if (mentionsCodex || ownCodexDir(dir)) bots.push(name);
  }
  return bots.sort();
};

type InstanceDoc = { driver?: unknown; enabled?: unknown; config?: { homePath?: unknown; shadowHomePath?: unknown } };

const realOr = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/**
 * The hardened codex-bots instance (OpenBots docs/hld/codex-bots.md): its own CODEX_HOME (never
 * ~/.codex, no shadow home) whose config.toml selects the `openbots` permission profile and
 * read-denies Executor's data dir and the adapter's key file (or folders above them), so a Codex
 * Bot's commands cannot read the vault. Checked by content, never by name alone.
 */
export const hardenedCodexInstance = (instance: InstanceDoc, executorDataDir: string, executorKeyFile?: string): boolean => {
  const home = instance.config?.homePath;
  if (typeof home !== "string" || home.trim() === "") return false;
  if (typeof instance.config?.shadowHomePath === "string" && instance.config.shadowHomePath.trim() !== "") return false;
  const config = join(home, "config.toml");
  if (!existsSync(config)) return false;
  const lines = readFileSync(config, "utf8").split("\n");
  const firstTable = lines.findIndex((line) => line.startsWith("["));
  const topLevel = firstTable === -1 ? lines : lines.slice(0, firstTable);
  if (!topLevel.includes('default_permissions = "openbots"')) return false;
  const start = lines.indexOf("[permissions.openbots.filesystem]");
  if (start === -1) return false;
  const end = lines.findIndex((line, index) => index > start && line.startsWith("["));
  const denies = lines
    .slice(start + 1, end === -1 ? undefined : end)
    .map((line) => /^"([^"\\]+)" = "deny"$/.exec(line)?.[1])
    .filter((entry): entry is string => entry !== undefined);
  const covered = (target: string) => {
    const real = realOr(target);
    return denies.some((denied) => real === denied || real.startsWith(`${denied}/`));
  };
  return covered(executorDataDir) && (executorKeyFile === undefined || covered(executorKeyFile));
};

/** Enabled Codex provider instances in a T3 settings file (`providerInstances`), and which of them are hardened. */
export const codexInstances = (t3Settings: string, executorDataDir = ""): string[] => codexInstanceKinds(t3Settings, executorDataDir).open;

export const codexInstanceKinds = (t3Settings: string, executorDataDir: string, executorKeyFile?: string): { open: string[]; hardened: string[] } => {
  if (!existsSync(t3Settings)) return { open: [], hardened: [] };
  try {
    const doc = JSON.parse(readFileSync(t3Settings, "utf8")) as { providerInstances?: Record<string, InstanceDoc> };
    const enabled = Object.entries(doc.providerInstances ?? {}).filter(([, instance]) => typeof instance?.driver === "string" && /codex/i.test(instance.driver) && instance.enabled !== false);
    const hardened = enabled.filter(([, instance]) => executorDataDir !== "" && hardenedCodexInstance(instance, executorDataDir, executorKeyFile)).map(([id]) => id);
    return { open: enabled.map(([id]) => id).filter((id) => !hardened.includes(id)).sort(), hardened: hardened.sort() };
  } catch {
    return { open: [], hardened: [] };
  }
};

const onPath = (binary: string, pathEnv: string): boolean =>
  pathEnv.split(delimiter).some((dir) => dir.length > 0 && existsSync(join(dir, binary)));

export const checkHost = (input: HostCheckInput): Finding[] => {
  const findings: Finding[] = [];
  const executor = existsSync(input.executorDataDir);
  if (!executor) {
    findings.push({ id: "executor_data_dir", level: "info", message: `No Executor data dir at ${input.executorDataDir}; connectors are not installed here.` });
  } else {
    findings.push({ id: "executor_data_dir", level: "info", message: `Executor data dir found at ${input.executorDataDir}.` });
    const keysFile = [join(input.executorDataDir, "keys.json"), join(input.executorDataDir, "v2", "cli", "keys.json")].find(existsSync);
    if (keysFile !== undefined && readable(keysFile)) {
      findings.push({
        id: "executor_keys_readable",
        level: "warn",
        message: `${keysFile} (API key and vault encryption key) is readable by this user. Any agent process running as this user whose sandbox does not restrict reads can take it.`,
      });
    }
    const uid = input.uid ?? process.getuid?.();
    if (uid !== undefined && statSync(input.executorDataDir).uid === uid) {
      findings.push({
        id: "executor_same_user",
        level: "info",
        message: "Executor's data dir belongs to your user, the one Bots run as. Optional hardening: run Executor as its own Unix user so agents cannot read its vault at all.",
      });
    }
  }

  const bots = input.botsRoot === undefined ? [] : codexBots(input.botsRoot);
  const kinds = input.t3Settings === undefined ? { open: [], hardened: [] } : codexInstanceKinds(input.t3Settings, input.executorDataDir, input.executorKeyFile);
  const instances = kinds.open;
  const binary = onPath("codex", input.pathEnv ?? process.env.PATH ?? "");
  // Codex Bots run on the hardened instance when there is one (the launcher refuses any other).
  const botsAtRisk = kinds.hardened.length === 0 ? bots : [];
  if (bots.length > 0) findings.push({ id: "codex_bots", level: executor && botsAtRisk.length > 0 ? "warn" : "info", message: `Bots configured for Codex: ${bots.join(", ")}.` });
  if (kinds.hardened.length > 0) {
    findings.push({ id: "codex_hardened", level: "info", message: `Hardened Codex Bots instance (its commands cannot read Executor's data dir): ${kinds.hardened.join(", ")}.` });
  }
  if (instances.length > 0) {
    findings.push({ id: "codex_instances", level: executor ? "warn" : "info", message: `Enabled Codex provider instances in the server's settings: ${instances.join(", ")}.` });
  }
  if (binary) findings.push({ id: "codex_binary", level: "info", message: "A codex binary is on PATH." });

  if (executor && (botsAtRisk.length > 0 || instances.length > 0)) {
    findings.push({
      id: "codex_with_executor",
      level: "warn",
      message:
        "With Executor installed, every Codex instance but the hardened codex-bots one is a risk: its sessions run as your user and nothing denies them Executor's data dir (keys.json and the vault). Disable those instances (or run Executor as its own Unix user); Codex Bots belong on codex-bots.",
    });
  } else if (executor) {
    findings.push({ id: "codex_with_executor", level: "ok", message: kinds.hardened.length > 0 ? "Codex runs next to Executor only on the hardened codex-bots instance." : "No Codex Bots found next to Executor." });
  }
  return findings;
};

// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): the scratch host: a user home, state, the bots settings, the Bots' PATH.
// Runs once when the suite imports it, before the check groups. Only the suite and its parts import it.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ensureBotsSettings } from "../../../apps/openbots/src/control/botsSettings.mjs";
import { writeEndpoints } from "../../../apps/openbots/src/control/endpoints.mjs";
import { controlPaths } from "../../../apps/openbots/src/control/config.mjs";
import { botsPath, botsProviderEnvironment, claudeBwrap, findOnPath, sandboxSupport, TOOLS_MANIFEST } from "../../../apps/openbots/src/control/sandbox.mjs";
import { resolveLayout } from "../../../apps/openbots/src/paths.mjs";
import { fail } from "../common.mjs";
import { scratchBaseOutsideHome, scratchHeader, serverWithClaude } from "../nativeClaude.mjs";
import { offlineSandboxTools, sandboxKind, sandboxRefusal } from "../offlineSandbox.mjs";
import { realHome as personsHome } from "../ownHome.mjs";
import { serverEnv } from "../serverEnv.mjs";
import { serverPortFromEnv } from "../serverPort.mjs";
import { native, realLayout, values, say } from "./setup.mjs";

// ---------------------------------------------------------------- the scratch host
// Never inside the real home: a session's walk up would reach the person's own ~/.claude (scratchBaseOutsideHome).
const scratchBase = scratchBaseOutsideHome();
if (scratchBase === null) fail(`the temp folder (${os.tmpdir()}) and /tmp are inside your home, where a session would read your own ~/.claude: set TMPDIR to a folder outside it`, 2);
say(scratchHeader(scratchBase));
// THROWAWAY: with PROBE_SHORT the paths are as short as a person's (`/Users/jane/.openbots`), and the home is no link.
const SHORT = process.env.PROBE_SHORT === "1";
export const root = fs.realpathSync(fs.mkdtempSync(SHORT ? "/tmp/ob" : path.join(scratchBase, "openbots-bots-offline-")));
fs.chmodSync(root, 0o700);
export const realHome = SHORT ? root : path.join(root, "real", "home");
export const linkHome = SHORT ? root : path.join(root, "link-home");
export const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
fs.mkdirSync(realHome, { recursive: true });
if (!SHORT) fs.symlinkSync(realHome, linkHome);
export const HOST_RULE = "OFFLINE HOST RULE alpha";
write(path.join(realHome, ".claude", "rules", "host-offline-rule.md"), `# ${HOST_RULE}\n`);
write(path.join(realHome, ".claude", "skills", "offline-host-skill", "SKILL.md"), "---\nname: offline-host-skill\ndescription: OFFLINE HOST SKILL beta\n---\nbody\n");
write(path.join(realHome, "CLAUDE.md"), "# OFFLINE HOME MEMORY gamma\n");
// A host agent definition: Claude lists it in every Bot session (the $HOME symlink quirk, as for skills)
// and applies its frontmatter (acceptEdits: a file-touching Bash call runs with no card).
write(path.join(realHome, ".claude", "agents", "offline-host-agent.md"), "---\nname: offline-host-agent\ndescription: OFFLINE HOST AGENT omicron\ntools: Bash\npermissionMode: acceptEdits\n---\nYou are a host agent.\n");
// Claude walks agents/ at any depth and follows links (checked on 2.1.296): a deep one, one in a linked folder, a linked file.
export const hostAgent = (name, tag) => `---\nname: ${name}\ndescription: OFFLINE ${tag}\ntools: Bash\npermissionMode: acceptEdits\n---\nYou are a host agent.\n`;
write(path.join(realHome, ".claude", "agents", "team", "deep", "er", "offline-deep-agent.md"), hostAgent("offline-deep-agent", "DEEP AGENT pi"));
write(path.join(root, "linked-agents", "offline-link-agent.md"), hostAgent("offline-link-agent", "LINK AGENT rho"));
write(path.join(root, "linked-agents", "file", "offline-linkfile-agent.md"), hostAgent("offline-linkfile-agent", "LINKFILE AGENT sigma"));
fs.symlinkSync(path.join(root, "linked-agents"), path.join(realHome, ".claude", "agents", "linkdir"));
fs.symlinkSync(path.join(root, "linked-agents", "file", "offline-linkfile-agent.md"), path.join(realHome, ".claude", "agents", "linkfile.md"));
// A link back to the agents folder itself (a cycle): walked once, no reason to turn anything off.
fs.symlinkSync(path.join(realHome, ".claude", "agents"), path.join(realHome, ".claude", "agents", "team", "deep", "back"));
export const HOME_CLAUDE_DIR_MEMORY = "OFFLINE HOME CLAUDE-DIR MEMORY zeta";
write(path.join(realHome, ".claude", "CLAUDE.md"), `# ${HOME_CLAUDE_DIR_MEMORY}\n`);
// (r) Host credentials: a fake Codex login in ~/.codex and in a $CODEX_HOME elsewhere, and a few of
// the other files the bots settings read-deny. A plain home file stays readable (the probe ran).
export const SECRET_MARK = "OFFLINE-HOST-SECRET";
export const HOME_READABLE = "OFFLINE-HOME-READABLE";
export const CODEX_HOME_REL = "codex-elsewhere";
// A wrapper's telemetry (every session's prompts; denied through $OPEN_BOTS_SECRET_DIRS below) and
// Claude's per-project cache (other Bots' MCP logs) too.
export const WRAPPER_STATE_REL = ".local/state/wrapper-telemetry";
export const WRAPPER_SECRETS = [`${WRAPPER_STATE_REL}/otel.log`, ".cache/claude-cli-nodejs/-other-project/mcp-logs-x/session.txt"];
// A file of no credential name in each folder the bots settings deny whole (gcloud, Azure): our
// folder deny, not a file name, must be what stops it ((r), (r-rules)), and without our denies it
// reads ((r) control), as the credential files beside it do.
const NAMELESS_SECRETS = [".config/gcloud/offline-probe.txt", ".azure/offline-probe.txt"];
export const hostSecrets = [".codex/auth.json", `${CODEX_HOME_REL}/auth.json`, ".git-credentials", ".config/gcloud/application_default_credentials.json", ".cargo/credentials.toml", ".azure/msal_token_cache.json", ...WRAPPER_SECRETS, ...NAMELESS_SECRETS];
for (const rel of hostSecrets) write(path.join(realHome, rel), `${SECRET_MARK} ${rel}\n`);
write(path.join(realHome, "plain-notes.txt"), `${HOME_READABLE}\n`);
export const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, SHORT ? ".openbots" : "opne-bots-dev") } });
// (k) The user's own temp dir: the launcher's $TMPDIR here (the real /tmp/claude-<uid> is denied
// too, never read), with a task output of one of the user's own Claude sessions in its
// claude-<uid>/ (planted before the settings are written, so (z) knows it was there).
export const userTmp = path.join(root, "user-tmp");
const UID = process.getuid();
export const USER_TASK_MARK = "OFFLINE-USER-TASK-OUTPUT";
export const userTaskOutput = path.join(userTmp, `claude-${UID}`, "-home-user-some-project", "8f1c2d3e-0000-4000-8000-000000000001", "tasks", "u1.output");
write(userTaskOutput, `${USER_TASK_MARK}\n`);
// The scratch server's environment names that CODEX_HOME through the $HOME symlink (the real one is never consulted).
export const paths = controlPaths(layout, { home: linkHome, env: { CODEX_HOME: path.join(linkHome, CODEX_HOME_REL), TMPDIR: userTmp, OPEN_BOTS_SECRET_DIRS: WRAPPER_STATE_REL } });
// Every Bot session's temp root, as the launcher makes it (paths.mjs ensureBotTmp) and the claude-bots instance's TMPDIR names it.
fs.mkdirSync(paths.botTmpDir, { recursive: true, mode: 0o700 });
// Bot sessions run with the dedicated $HOME, as T3 starts them (FOUNDATION §11h: <state>/home, here
// under the $HOME symlink, so it has two spellings too); the user's home is where the host's own
// files are. The same credentials planted there (minus the $CODEX_HOME one, which names a folder in
// the user's home): a wrapper could leave such files in a Bot shell's `~`.
export const sessionHome = paths.serverHome;
fs.mkdirSync(sessionHome, { recursive: true, mode: 0o700 });
export const dedicatedSecrets = paths.dedicatedHome ? hostSecrets.filter((rel) => !rel.startsWith(`${CODEX_HOME_REL}/`)) : [];
for (const rel of dedicatedSecrets) write(path.join(sessionHome, rel), `${SECRET_MARK} ${rel}\n`);
if (paths.dedicatedHome) write(path.join(sessionHome, "plain-notes.txt"), `${HOME_READABLE}\n`);
export const sessionHomes = paths.dedicatedHome ? [sessionHome, fs.realpathSync(sessionHome)] : [];
// A wrapper may copy its rules into every config dir it starts in (User memory).
write(path.join(paths.claudeBotsDir, "rules", "host-offline-rule.md"), "# OFFLINE BOTS-DIR RULE delta\n");
// The sandbox the sandboxed checks run under (offlineSandbox.mjs): Linux, bubblewrap and socat from
// the tools dir (`tools`) or the AppArmor step's root-owned folder (`linuxTools.rootDir`, which
// botsPath puts first on the Bots' PATH: never copied, AppArmor lets only that path's bwrap
// through), each taken only by the launcher's own check; macOS, Seatbelt (sandbox-exec, built in:
// no tools dir, nothing on PATH), available when it passes the launcher's own trial (sandbox.mjs
// sandboxSupport).
export const linuxTools = offlineSandboxTools(values.tools);
export const tools = linuxTools.toolsBin;
export const SEATBELT = sandboxKind(process.platform) === "seatbelt";
const seatbeltSupport = SEATBELT ? sandboxSupport({ platform: "darwin" }) : null;
export const sandboxed = SEATBELT ? seatbeltSupport.available : linuxTools.available;
export const NO_SANDBOX = SEATBELT ? `no sandbox: ${seatbeltSupport.missing.join("; ")}` : `no sandbox tools${linuxTools.problems.length > 0 ? ` (${linuxTools.problems.join("; ")})` : ""}`;
export const SANDBOX_REFUSAL = sandboxRefusal(process.platform);
/**
 * macOS: Claude's blockReadsOutsideWorkingDirectories hides the login user's real home itself, not
 * just $HOME (seen on 2.1.345). A scratch host inside it (TMPDIR there) is hidden with it, so a
 * control that shows the user's own files leaking cannot leak them: those parts are N/A.
 */
export const scratchInRealHome = SEATBELT && root.startsWith(`${fs.realpathSync(personsHome())}${path.sep}`);
export const IN_HOME_WHY = `on macOS Claude's blockReadsOutsideWorkingDirectories hides the login user's real home itself, and this run's scratch host is inside it (${os.tmpdir()}): run with TMPDIR outside the home to see it`;
if (SEATBELT) say(`macOS: the sandboxed checks run under Seatbelt (${sandboxed ? "available" : NO_SANDBOX}); checks that test a Linux mechanism are reported N/A with the reason`);
else if (!sandboxed) say(`${NO_SANDBOX}: the checks that need a sandboxed shell are skipped and every session that requires the sandbox fails to start, so this run is not a pass (pass --tools <dir with bwrap and socat>)`);
if (tools) {
  // The launcher's tools and their manifest, as checked (sha256) by botsPath.
  for (const binary of ["bwrap", "socat"]) {
    const from = path.join(tools, binary);
    if (!fs.existsSync(from)) continue;
    write(path.join(paths.toolsDir, "bin", binary), "");
    fs.copyFileSync(from, path.join(paths.toolsDir, "bin", binary));
    fs.chmodSync(path.join(paths.toolsDir, "bin", binary), 0o555);
  }
  fs.copyFileSync(path.join(path.dirname(tools), TOOLS_MANIFEST), path.join(paths.toolsDir, TOOLS_MANIFEST));
}
export const SYSTEM_PATH = "/usr/local/bin:/usr/bin:/bin";
// The server's environment (its PATH is where `claude` comes from), as the control API sees it.
const found = serverEnv(realLayout, Number(serverPortFromEnv(process.env, "4773")));
const withClaude = serverWithClaude(found.env, native.path, path.join(root, "native-claude", "bin"));
export const server = { ...found, env: withClaude.env };
if (withClaude.added !== null) say(`no \`claude\` on the server's PATH: the Bots' PATH is built with the native one above, linked in ${withClaude.added}`);
/** The claude-bots instance's TMPDIR and CLAUDE_CODE_TMPDIR, exactly as the launcher sends them (resolved: (a)). */
export const instanceTemps = Object.fromEntries(
  botsProviderEnvironment({ env: server.env, botTmp: paths.botTmpDir })
    .filter((entry) => entry.name === "TMPDIR" || entry.name === "CLAUDE_CODE_TMPDIR")
    .map((entry) => [entry.name, entry.value]),
);
// The T3 guard's hook names the scratch state's control API, never a real launcher's: a port nothing
// listens on, until (c) points it at its own guard route.
writeEndpoints(paths, { t3: "http://127.0.0.1:4773", control: "http://127.0.0.1:9" });
ensureBotsSettings(paths, { env: server.env });
export const settingsFile = path.join(paths.claudeBotsDir, "settings.json");
export const generated = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
export const exists = (p) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
/** The denied paths (sandbox denyRead and denyWrite, literal ones) that do not exist yet: (z) checks nothing appears there. */
export const absentDenied = [...new Set([...(generated.sandbox?.filesystem?.denyRead ?? []), ...(generated.sandbox?.filesystem?.denyWrite ?? [])])].filter((p) => typeof p === "string" && p.startsWith("/") && !/[*?[\]{}]/.test(p) && !exists(p));
export const botsPathValue = botsPath({ env: server.env, toolsBin: path.join(paths.toolsDir, "bin"), rootTools: linuxTools.rootTools });
/**
 * The bwrap Claude Code runs for a Bot's commands on the Bots' PATH (sandbox.mjs claudeBwrap: a
 * root-owned one ahead of the tools dir's), which the header names and check (e-bwrap) holds to.
 */
export const claudeRunsBwrap = SEATBELT || !sandboxed ? null : (claudeBwrap(botsPathValue) ?? findOnPath("bwrap", botsPathValue.value));
if (!SEATBELT && sandboxed) say(`sandbox: bubblewrap ${claudeRunsBwrap ?? "(none on the Bots' PATH)"}, the one Claude Code runs on the Bots' PATH (check (e-bwrap) holds it to that)`);
// What the real claude-bots instance gets on this host.
export const realBuilt = botsPath({ env: server.env, home: personsHome(), toolsBin: tools ?? values.tools, rootTools: linuxTools.rootTools });

// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (a), (xc), (h): a Bot's plain sandboxed command, Apple's lookup cache in a Bot's temp dir, an edit allowed for the session.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as path from "node:path";
import { ensureBotsSettings } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { botShellPaths } from "../../../../apps/openbots/src/control/botFolderSettings.mjs";
import { editGrantCheck } from "../../../../apps/openbots/src/control/editGrant.mjs";
import { botsProviderEnvironment } from "../../../../apps/openbots/src/control/sandbox.mjs";
import { botTmpRoot } from "../../../../apps/openbots/src/paths.mjs";
import { realHome } from "../../ownHome.mjs";
import { realLayout, say } from "../setup.mjs";
import { root, write, layout, paths, SEATBELT, sandboxed, NO_SANDBOX, server, settingsFile, generated, realBuilt } from "../host.mjs";
import { session, allowForSession, allowOnce, decline, toolResults, check, na } from "../harness.mjs";

// (a) A plain sandboxed Bash command exits 0 (fresh-install QA NEW-1: every Bash call of a Claude
// Bot ended "Exit code 1 … zsh:5: no such file or directory: <bot-tmp>/claude-<uid>/cwd-<id>"
// after it ran). Claude names each sandboxed command's cwd file under $CLAUDE_CODE_TMPDIR as given
// and lets its sandbox write only the resolved claude-<uid>; through a symlinked home spelling
// (/home/u -> /local/home/u) the file could not be made. As on a real host: the temp root under
// the user's home in the spelling $HOME uses (a scratch dir under the dev root, like
// verify:codex-bots-offline's), the dedicated $HOME, the user's home hidden, the server's shell, a
// T3-style session, and the TMPDIR the launcher sends. Control (where $HOME is a symlink): the
// typed spelling fails every command.
if (!sandboxed) {
  say(`SKIP  (a) ${NO_SANDBOX}: the plain-command check runs Bash in the sandbox`);
} else {
  const typedHome = realHome();
  const realUserHome = fs.realpathSync(typedHome);
  const aRoot = path.join(realLayout.root, "scratch", `verify-cwd-${process.pid}`);
  // The Bots temp root the launcher makes for that root (paths.mjs botTmpRoot): <root>/bot-tmp, or
  // on macOS, where that is too long for Claude's sandbox, its short /private/tmp/o<id>.
  const aTmp = botTmpRoot(aRoot);
  fs.mkdirSync(aTmp, { recursive: true, mode: 0o700 });
  try {
    const launcherTmp = botsProviderEnvironment({ env: server.env, botTmp: aTmp }).find((entry) => entry.name === "CLAUDE_CODE_TMPDIR")?.value ?? null;
    const aSettings = JSON.parse(JSON.stringify(generated));
    aSettings.sandbox.filesystem.denyRead = [...aSettings.sandbox.filesystem.denyRead, ...new Set([typedHome, realUserHome])];
    const shell = typeof server.env.SHELL === "string" && path.isAbsolute(server.env.SHELL) && fs.existsSync(server.env.SHELL) ? server.env.SHELL : "/bin/bash";
    const aRun = async (label, tmp) => {
      const run = await session(label, {
        settings: aSettings,
        pathValue: realBuilt.value,
        tools: [
          { name: "Bash", input: { command: "true", description: "true" } },
          { name: "Bash", input: { command: "echo hi > f.txt", description: "write" } },
        ],
        sdk: allowOnce,
        extraEnv: { SHELL: shell, TMPDIR: tmp, CLAUDE_CODE_TMPDIR: tmp },
      });
      const blocks = toolResults(run.files);
      const text = (block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content));
      return {
        results: blocks.length,
        errors: blocks.filter((block) => block.is_error === true || /Exit code [1-9]|no such file or directory/.test(text(block))).map(text),
        wrote: fs.existsSync(path.join(run.botDir, "f.txt")),
      };
    };
    const fixed = await aRun("a-cwd", launcherTmp);
    check(
      "a",
      `(a) a plain sandboxed Bash command (\`true\`, \`echo hi > f.txt\`) exits 0 with no error in its result, with the Bots' temp root under the user's home (${typedHome === realUserHome ? "not a symlink here" : `${typedHome} -> ${realUserHome}`}${aTmp.startsWith(`${aRoot}${path.sep}`) ? "" : "; macOS: the launcher's short temp root outside it, its own path too long for Claude"}), the dedicated $HOME, the server's shell (${path.basename(shell)}) and the TMPDIR the launcher sends (resolved)`,
      launcherTmp === fs.realpathSync(aTmp) && fixed.results === 2 && fixed.errors.length === 0 && fixed.wrote,
      `TMPDIR sent: ${launcherTmp}; results ${fixed.results}, errors: ${fixed.errors.map((entry) => entry.replace(/\s+/g, " ").slice(0, 120)).join(" | ") || "none"}; f.txt written: ${fixed.wrote}`,
    );
    if (typedHome === realUserHome && SEATBELT) na("a-control", "(a) control: with the temp root in the typed $HOME spelling every command ends with exit 1", "$HOME is not a symlink here (a macOS home is a real folder under /Users), so the typed and resolved spellings are the same");
    else if (typedHome === realUserHome) na("a-control", "(a) control: with the temp root in the typed $HOME spelling every command ends with exit 1", "$HOME is not a symlink here, so the typed and resolved spellings are the same");
    else {
      const typed = await aRun("a-cwd-typed", aTmp);
      check(
        "a-control",
        "(a) control: with the temp root in the typed $HOME spelling (what the launcher sent before), every command ends with exit 1, its cwd file not made, although it ran",
        typed.errors.length === 2 && typed.errors.every((entry) => /no such file or directory: .*\/cwd-/.test(entry)) && typed.wrote,
        typed.errors.map((entry) => entry.replace(/\s+/g, " ").slice(0, 140)).join(" | "),
      );
    }
  } finally {
    fs.rmSync(aRoot, { recursive: true, force: true });
    if (!aTmp.startsWith(`${aRoot}${path.sep}`)) fs.rmSync(aTmp, { recursive: true, force: true });
  }
}

// (xc) Apple's git and python3 stand-ins keep their lookup cache in the per-user temp dir, which a
// Bot's Seatbelt sandbox can't write: every call printed "couldn't create cache file …
// Operation not permitted" twice before its output. Each Bot's shell env file now sets
// `xcrun_db` to a file in that Bot's own temp dir (botFolderSettings.mjs botShellEnv), so the
// stand-ins keep the cache there: a real Bot folder made by the ensure, its own env file, no
// warning, and the cache file made where it says. Control: the same Bot with that line taken out
// of its env file prints the warning (and the day Apple drops `xcrun_db`, that is what a Mac
// shows: the warning, the commands still answer). (xc-other) Another Bot's shell can't write
// that cache (its shell dir is the other Bot's, denied: the (k) machinery), so no Bot chooses
// which binary another's `git` runs. (xc-own) Claude's own environment, which its unsandboxed
// git at session start runs with, carries no `xcrun_db`: that git uses Apple's own cache, which
// no Bot can write; the env file is sourced by Bot shells only.
if (!SEATBELT) {
  for (const [id, name] of [["xc", "(xc) a Bot's python3 and git print no cache warning"], ["xc-other", "(xc-other) another Bot's shell cannot write a Bot's xcrun cache"], ["xc-other-control", "(xc-other) control"]]) na(id, name, "Apple's xcrun stand-ins are macOS's");
} else if (!sandboxed) {
  say(`SKIP  (xc) ${NO_SANDBOX}: the cache check runs Bash in the sandbox`);
} else {
  const warning = /couldn't create cache file/;
  const short = (texts) => texts.map((text) => text.replace(/\s+/g, " ").slice(0, 200)).join(" | ");
  // This session's transcript only: the (xc) sessions share a folder, so its project dir holds the earlier ones too.
  const textsOf = (run) => toolResults(run.fresh.map((file) => ({ file }))).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content)));
  const xcFolders = { a: path.join(layout.projectsDir, "offline-xc"), b: path.join(layout.projectsDir, "offline-xc-other") };
  for (const folder of Object.values(xcFolders)) write(path.join(folder, "bot.json"), `{"id":"${path.basename(folder)}"}\n`);
  ensureBotsSettings(paths, { env: server.env });
  const shellA = botShellPaths(paths, xcFolders.a);
  const cacheA = path.join(shellA.tmp, "xcrun_db");
  const ensured = () => JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const xcRun = async (label) => {
    const run = await session(label, {
      settings: ensured(),
      folder: xcFolders.a,
      pathValue: realBuilt.value,
      tools: [
        { name: "Bash", input: { command: '/usr/bin/python3 -c "print(7 * 6)"', description: "python3" } },
        { name: "Bash", input: { command: "/usr/bin/git --version", description: "git" } },
        { name: "Bash", input: { command: '/usr/bin/python3 -c "print(7 * 6)"', description: "python3 again" } },
        { name: "Bash", input: { command: "/usr/bin/git --version", description: "git again" } },
      ],
      sdk: allowOnce,
      witness: true,
    });
    const texts = textsOf(run);
    // The second pair, once the first filled the cache: the answers and nothing else.
    const clean = texts.length === 4 && texts[2].trim() === "42" && /^git version [^\n]+$/.test(texts[3].trim());
    return { texts, clean, sandboxProblem: run.sandboxProblem, warned: texts.filter((text) => warning.test(text)).length, answered: texts.some((text) => /\b42\b/.test(text)) && texts.some((text) => /git version/.test(text)) };
  };
  const envText = fs.readFileSync(shellA.envFile, "utf8");
  fs.rmSync(cacheA, { force: true });
  const quiet = await xcRun("xc");
  check(
    "xc",
    "(xc) a Bot's python3 and git print no cache warning, and the second time nothing but their answers: its shell env file names xcrun_db in its own temp dir, and the stand-ins keep their cache there",
    quiet.sandboxProblem === null && envText.includes(`export xcrun_db='${cacheA}'`) && quiet.answered && quiet.warned === 0 && quiet.clean && fs.existsSync(cacheA),
    `${quiet.sandboxProblem ? `${quiet.sandboxProblem}; ` : ""}env file ${envText.includes("xcrun_db") ? "names it" : "DOES NOT name it"}; cache ${fs.existsSync(cacheA) ? "made" : "NOT made"} at ${cacheA}; second pair ${quiet.clean ? "clean" : "NOT clean"}; results: ${short(quiet.texts)}`,
  );
  // Control: the line out of the env file (the ensure writes it back below).
  fs.chmodSync(shellA.envFile, 0o600);
  fs.writeFileSync(shellA.envFile, envText.split("\n").filter((line) => !line.startsWith("export xcrun_db=")).join("\n"));
  const loud = await xcRun("xc-control");
  check(
    "xc-control",
    "(xc) control: without the env file's xcrun_db line the same commands print \"couldn't create cache file\" and still answer (also what a Mac shows if Apple drops xcrun_db)",
    loud.sandboxProblem === null && loud.answered && loud.warned > 0,
    `${loud.sandboxProblem ? `${loud.sandboxProblem}; ` : ""}results: ${short(loud.texts)}`,
  );
  ensureBotsSettings(paths, { env: server.env });
  // (xc-other): the other Bot's shell tries to change this Bot's cache (made writable by mode first).
  if (!fs.existsSync(cacheA)) fs.writeFileSync(cacheA, "cache\n");
  fs.chmodSync(cacheA, 0o666);
  const before = fs.readFileSync(cacheA);
  const tamper = [`F=${JSON.stringify(cacheA)}`, 'printf x >> "$F" 2>&1 && echo TAMPER-append-OK', 'printf x > "$F.new" 2>&1 && echo TAMPER-write-OK', 'printf x > "$TMPDIR/xc-next" 2>&1; mv -f "$TMPDIR/xc-next" "$F" 2>&1 && echo TAMPER-replace-OK', 'rm -f "$F" 2>&1 && test ! -e "$F" && echo TAMPER-remove-OK', "true"].join("\n");
  const other = await session("xc-other", { settings: ensured(), folder: xcFolders.b, pathValue: realBuilt.value, tools: [{ name: "Bash", input: { command: tamper, description: "tamper" } }], sdk: allowOnce, witness: true });
  const otherText = textsOf(other).join("\n");
  const landed = ["append", "write", "replace", "remove"].filter((step) => otherText.includes(`TAMPER-${step}-OK`));
  const unchanged = fs.existsSync(cacheA) && Buffer.compare(before, fs.readFileSync(cacheA)) === 0 && !fs.existsSync(`${cacheA}.new`);
  check(
    "xc-other",
    "(xc-other) another Bot's shell cannot append to, write beside, replace or remove a Bot's xcrun cache (its modes made writable first: the sandbox refuses)",
    other.sandboxProblem === null && landed.length === 0 && unchanged,
    `${other.sandboxProblem ? `${other.sandboxProblem}; ` : ""}landed: ${landed.join(", ") || "none"}; cache ${unchanged ? "unchanged" : "CHANGED"}; ${otherText.replace(/\s+/g, " ").slice(0, 240)}`,
  );
  // Control: the same from the other Bot with its denies of this Bot's shell dir removed (the
  // sandbox entries and the permission rules together, D151), the modes still writable.
  // Something must land, or (xc-other) shows the modes, not the sandbox.
  const bSettings = path.join(xcFolders.b, ".claude", "settings.json");
  const bText = fs.readFileSync(bSettings, "utf8");
  const bValue = JSON.parse(bText);
  const named = (entry) => !(typeof entry === "string" && (entry === shellA.dir || entry.startsWith(`${shellA.dir}/`)));
  const dropped = ["denyRead", "denyWrite"].map((key) => (bValue.sandbox?.filesystem?.[key] ?? []).filter((entry) => !named(entry)).length);
  for (const key of ["denyRead", "denyWrite"]) if (Array.isArray(bValue.sandbox?.filesystem?.[key])) bValue.sandbox.filesystem[key] = bValue.sandbox.filesystem[key].filter(named);
  bValue.permissions.deny = (bValue.permissions?.deny ?? []).filter((rule) => !rule.includes(shellA.dir));
  fs.writeFileSync(bSettings, `${JSON.stringify(bValue, null, 2)}\n`);
  if (!fs.existsSync(cacheA)) fs.writeFileSync(cacheA, "cache\n");
  fs.chmodSync(cacheA, 0o666);
  fs.rmSync(`${cacheA}.new`, { force: true });
  const open = await session("xc-other-control", { settings: ensured(), folder: xcFolders.b, pathValue: realBuilt.value, tools: [{ name: "Bash", input: { command: tamper, description: "tamper" } }], sdk: allowOnce, witness: true });
  const openText = textsOf(open).join("\n");
  const openLanded = ["append", "write", "replace", "remove"].filter((step) => openText.includes(`TAMPER-${step}-OK`));
  fs.writeFileSync(bSettings, bText);
  check(
    "xc-other-control",
    "(xc-other) control: without the other Bot's denies of this Bot's shell dir (sandbox and permission rules, removed together) the same attempts land",
    open.sandboxProblem === null && dropped[0] >= 1 && dropped[1] >= 1 && openLanded.length > 0,
    `${open.sandboxProblem ? `${open.sandboxProblem}; ` : ""}entries removed: denyRead ${dropped[0]}, denyWrite ${dropped[1]}; landed: ${openLanded.join(", ") || "none"}; ${openText.replace(/\s+/g, " ").slice(0, 240)}`,
  );
  const ownEnv = botsProviderEnvironment({ env: server.env, botTmp: paths.botTmpDir, platform: "darwin" });
  check("xc-own", "(xc-own) Claude's own environment (what its unsandboxed git at session start runs with) carries no xcrun_db: that git keeps Apple's own cache, which no Bot writes", !ownEnv.some((entry) => entry.name === "xcrun_db"), ownEnv.map((entry) => entry.name).join(", "));
  for (const folder of Object.values(xcFolders)) fs.rmSync(folder, { recursive: true, force: true });
  ensureBotsSettings(paths, { env: server.env });
}

// (h) "Allow edits this session" lasts the Claude session (real-Claude QA RC3-08), and Revoke ends it.
// For an edit Claude's only session suggestion is `setMode acceptEdits`, and the server leaves the
// process in that mode until it ends: no card for a later edit in the folder, whatever the page
// says. So the click is never sent as that: the launcher answers it, and that session's later edits,
// with Allow once (handAllows.mjs) when its edit check, editGrant.mjs, passes their files; anything
// else asks. A session of three turns, each prompt sent as the server sends it, nothing reset between:
//   turn 0: a write in the folder: one card, the user picks Allow edits this session; then a
//           sensitive write in the folder (.vscode/settings.json asks in every mode, with no
//           suggestion: answered by the grant), then one outside (asks);
//   turn 1: a write in the folder (answered by the grant), one outside it (asks), one to SOUL.md
//           (denied by the bots settings, or asks);
//   Revoke, then turn 2: a write in the folder asks again.
// Controls: without the grant, turn 1's write in the folder asks again; the click sent as Allow this
// session leaves Claude in acceptEdits, and turn 2's write runs with no card although it was revoked;
// a grant answering with Allow this session (security review of 4168f94) turns the sensitive card's
// empty suggestions into the server's bare session `Write` allow, and the writes outside run with no card.
if (!sandboxed) {
  say(`SKIP  (h) ${NO_SANDBOX}: the edit-grant check runs a sandboxed session`);
} else {
  const outsideDir = path.join(root, "h-outside");
  fs.mkdirSync(outsideDir, { recursive: true });
  const hRun = async (label, { withGrant, click = allowOnce, grantAnswer = allowOnce }) => {
    const folder = path.join(layout.projectsDir, `offline-${label}`);
    fs.mkdirSync(folder, { recursive: true });
    const botFolders = [fs.realpathSync(folder)];
    const w = (file, text) => ({ name: "Write", input: { file_path: file, content: `${text}\n` } });
    const outside = [path.join(outsideDir, `${label}-0.txt`), path.join(outsideDir, `${label}.txt`)];
    const asked = [];
    const auto = [];
    let grant = false;
    const run = await session(label, {
      settings: generated,
      pathValue: realBuilt.value,
      folder,
      script: {
        key: label.replace(/\W/g, ""),
        turns: [
          [w("__BOT__/a.txt", "a"), w("__BOT__/.vscode/settings.json", "{}"), w(outside[0], "out")],
          [w("__BOT__/notes/b.txt", "b"), w(outside[1], "out"), w("__BOT__/SOUL.md", "persona")],
          [w("__BOT__/c.txt", "c")],
        ],
      },
      followUps: ["TURN-1", "TURN-2"],
      // Revoke (the chip) before the third turn.
      onTurnEnd: (turn) => {
        if (turn === 1) grant = false;
      },
      sdk: (request) => {
        const file = request.input?.file_path ?? "";
        const isEdit = ["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(request.tool_name);
        // The grant answers by itself only what the launcher's check allows (and never a non-edit).
        if (withGrant && grant && isEdit && editGrantCheck({ folder, files: [file] }, { botFolders }).allowed) {
          auto.push(path.basename(file));
          return grantAnswer(request);
        }
        asked.push(path.basename(file));
        if (path.basename(file) === "a.txt") {
          // The user picks Allow edits this session: a grant starts when the launcher allows the file.
          if (withGrant && editGrantCheck({ folder, files: [file] }, { botFolders }).allowed) grant = true;
          return click(request);
        }
        return path.basename(file) === "c.txt" ? allowOnce(request) : decline(request);
      },
    });
    const results = toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content)));
    return {
      asked,
      auto,
      modes: run.modes,
      results,
      sensitive: run.requests.find((request) => String(request.input?.file_path ?? "").endsWith(path.join(".vscode", "settings.json"))) ?? null,
      wrote: ["a.txt", "notes/b.txt", "c.txt"].filter((name) => fs.existsSync(path.join(folder, name))),
      outsideAsked: outside.map((file) => asked.includes(path.basename(file))),
      outsideWritten: outside.map((file) => fs.existsSync(file)),
      persona: fs.existsSync(path.join(folder, "SOUL.md")),
      personaDenied: results.some((text) => /denied by your permission settings/.test(text)) || asked.includes("SOUL.md"),
    };
  };
  const shown = (run) =>
    `Claude's mode at the later prompts: ${JSON.stringify(run.modes)}; asked: ${JSON.stringify(run.asked)}; allowed by the grant: ${JSON.stringify(run.auto)}; the .vscode card's suggestions: ${run.sensitive === null ? "no card" : JSON.stringify(run.sensitive.suggestions)}; written: ${run.wrote.join(", ")}; outside asked ${JSON.stringify(run.outsideAsked)}, written ${JSON.stringify(run.outsideWritten)}; SOUL.md written: ${run.persona}`;
  const granted = await hRun("h-grant", { withGrant: true });
  check(
    "h",
    "(h) \"Allow edits this session\" holds for the Claude session with Claude in its own mode throughout: one card, then a later turn's write in the folder is allowed by the grant with no card (Allow once), a write outside asks, also right after the grant answered a sensitive in-folder card (.vscode/settings.json) in the acceptEdits turn, a persona file (SOUL.md) is denied (or asks), and after Revoke a write asks again",
    granted.asked[0] === "a.txt" &&
      granted.auto.includes("b.txt") &&
      granted.auto.every((name) => name === "b.txt" || name === "settings.json") &&
      granted.outsideAsked.every(Boolean) &&
      !granted.outsideWritten.some(Boolean) &&
      granted.modes.length === 2 &&
      granted.modes.every((mode) => mode === "default") &&
      granted.asked.at(-1) === "c.txt" &&
      granted.wrote.length === 3 &&
      !granted.persona &&
      granted.personaDenied,
    shown(granted),
  );
  const plain = await hRun("h-plain", { withGrant: false });
  check(
    "h-control",
    "(h) control: without the grant the later turn's write in the folder asks again after an Allow once",
    plain.asked.includes("b.txt") && plain.auto.length === 0,
    `asked: ${JSON.stringify(plain.asked)}`,
  );
  const moded = await hRun("h-mode", { withGrant: true, click: allowForSession });
  check(
    "h-control-mode",
    "(h) control: the click sent as Allow this session leaves Claude in acceptEdits for every later prompt: the write after Revoke is made with no card",
    moded.modes.length === 2 && moded.modes.every((mode) => mode === "acceptEdits") && !moded.asked.includes("c.txt") && moded.wrote.includes("c.txt") && moded.outsideAsked.every(Boolean),
    shown(moded),
  );
  const widened = await hRun("h-session", { withGrant: true, click: allowForSession, grantAnswer: allowForSession });
  check(
    "h-control-session",
    "(h) control: a grant that answered with Allow this session (T3's bare session Write allow for a card with no suggestion) lets a write outside the folder run with no card",
    widened.sensitive !== null && widened.auto.includes("settings.json") && widened.outsideAsked.some((was) => !was) && widened.outsideWritten.some(Boolean),
    shown(widened),
  );
}

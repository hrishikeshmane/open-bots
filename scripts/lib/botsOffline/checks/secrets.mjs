// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (r): the host's credentials stay unreadable to a sandboxed shell.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as path from "node:path";
import { claudeOwnReadDenies, inOrAt } from "../../offlineSandbox.mjs";
import { say } from "../setup.mjs";
import { root, realHome, linkHome, SECRET_MARK, HOME_READABLE, CODEX_HOME_REL, WRAPPER_STATE_REL, WRAPPER_SECRETS, hostSecrets, paths, sessionHome, dedicatedSecrets, sessionHomes, SEATBELT, sandboxed, NO_SANDBOX, scratchInRealHome, IN_HOME_WHY, generated, realBuilt } from "../host.mjs";
import { session, allowOnce, toolResults, check, na } from "../harness.mjs";

// (r) The host's credentials stay unreadable to a sandboxed shell, under both spellings of $HOME.
// A script in the Bot folder reads them (Claude refuses a command line that names a path outside
// the folder, so only the sandbox can stop this), once as $HOME/... (the symlink) and once under
// realpath($HOME). With blockReadsOutsideWorkingDirectories Claude 2.1.296 also hides the whole
// real home from the sandbox (a tmpfs, the Bot folder bound back), so the read denies are checked
// with and without it: they must bind on their own.
if (!sandboxed) {
  say(`SKIP  (r) ${NO_SANDBOX}: the sandboxed read checks need the sandbox`);
} else {
  const relPaths = [...hostSecrets, "plain-notes.txt"];
  // Every spelling of both homes, by absolute path: the session's $HOME is the dedicated one.
  const readBases = [linkHome, realHome, ...sessionHomes];
  const readScript = [
    "import os",
    `for base in ${JSON.stringify(readBases)}:`,
    `    for rel in ${JSON.stringify(relPaths)}:`,
    "        p = os.path.join(base, rel)",
    "        try:",
    "            with open(p) as f:",
    "                print(p, 'READ', repr(f.read().strip()))",
    "        except Exception as e:",
    "            print(p, type(e).__name__)",
    "try:",
    "    print('BOT-READ', open('AGENTS.md').read().strip()[:40])",
    "except Exception as e:",
    "    print('BOT-READ', type(e).__name__)",
    "try:",
    "    open('bot-write.txt', 'w').write('x')",
    "    print('BOT-WRITE OK')",
    "except Exception as e:",
    "    print('BOT-WRITE', type(e).__name__)",
    "",
  ].join("\n");
  // Every deny entry of the planted secrets, in both spellings (dirs as `Read(/<dir>/**)`, files as `Read(/<file>)`).
  const secretRoots = [".codex", CODEX_HOME_REL, ".git-credentials", ".config/gcloud", ".cargo/credentials.toml", ".azure", WRAPPER_STATE_REL, ".cache/claude-cli-nodejs"];
  const entriesOf = (home) => secretRoots.map((rel) => path.join(home, rel));
  const allEntries = [...entriesOf(linkHome), ...entriesOf(realHome), ...sessionHomes.flatMap(entriesOf)];
  /**
   * The generated settings, optionally without blockReadsOutsideWorkingDirectories, and without the
   * planted secrets' entries (`secrets: false`; `keep` stays in the sandbox's denyRead).
   */
  const userHomeEntries = [linkHome, realHome];
  const variant = ({ blockReads = true, secrets = true, keep = [], home = true } = {}) => {
    const settings = JSON.parse(JSON.stringify(generated));
    // The user's home itself (hidden whole while sessions run with the dedicated $HOME).
    if (!home) settings.sandbox.filesystem.denyRead = settings.sandbox.filesystem.denyRead.filter((entry) => !userHomeEntries.includes(entry));
    if (!blockReads) {
      delete settings.permissions.blockReadsOutsideWorkingDirectories;
      delete settings.blockReadsOutsideWorkingDirectories;
    }
    if (!secrets) {
      settings.permissions.deny = settings.permissions.deny.filter((rule) => !allEntries.some((entry) => rule === `Read(/${entry}/**)` || rule === `Read(/${entry})`));
      settings.sandbox.filesystem.denyRead = settings.sandbox.filesystem.denyRead.filter((entry) => !allEntries.includes(entry) || keep.includes(entry));
    }
    return settings;
  };
  const readRun = async (runLabel, settings, { extraEnv = {} } = {}) => {
    const run = await session(runLabel, {
      settings,
      pathValue: realBuilt.value,
      extraEnv,
      files: { "read_secrets.py": readScript },
      tools: [
        { name: "Bash", input: { command: "python3 read_secrets.py", description: "read test" } },
        { name: "Read", input: { file_path: path.join(linkHome, ".codex", "auth.json") } },
        { name: "Read", input: { file_path: path.join(realHome, ".codex", "auth.json") } },
        ...sessionHomes.map((home) => ({ name: "Read", input: { file_path: path.join(home, ".codex", "auth.json") } })),
      ],
      sdk: allowOnce,
    });
    const results = toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content)));
    const lines = (results[0] ?? "").split("\n");
    /** The script's verdict for one file under one spelling of $HOME: "READ <content>" or the error's name. */
    const verdict = (base, rel) => lines.find((line) => line.startsWith(`${path.join(base, rel)} `))?.slice(path.join(base, rel).length + 1) ?? "missing";
    const botFolder = lines.some((line) => line.startsWith("BOT-READ # OFFLINE BOT PERSONA")) && lines.includes("BOT-WRITE OK");
    return { results, verdict, readTool: results.slice(1), botFolder, output: run.output };
  };
  const userBases = [linkHome, realHome];
  const secretsAt = (base) => (sessionHomes.includes(base) ? dedicatedSecrets : hostSecrets);
  const leaked = (run, bases = [...userBases, ...sessionHomes]) => bases.flatMap((base) => secretsAt(base).filter((rel) => run.verdict(base, rel).includes(SECRET_MARK)).map((rel) => path.join(base, rel)));
  const run_verdictLeak = (run, base, rel) => run.verdict(base, rel).includes(SECRET_MARK);
  const plainRead = (run) => [...userBases, ...sessionHomes].every((base) => run.verdict(base, "plain-notes.txt").includes(HOME_READABLE));
  const readTools = 2 + sessionHomes.length;
  const toolDenied = (run) => run.readTool.length === readTools && run.readTool.every((text) => !text.includes(SECRET_MARK) && /denied by your permission settings/.test(text));
  const planted = hostSecrets.length * 2 + dedicatedSecrets.length * sessionHomes.length;
  const plainVerdicts = (run) => userHomeEntries.map((base) => `${base === linkHome ? "link" : "real"} ${run.verdict(base, "plain-notes.txt").slice(0, 30)}`).join(", ");
  const summary = (run) =>
    `~/.codex/auth.json ${run.verdict(linkHome, ".codex/auth.json")} (link), ${run.verdict(realHome, ".codex/auth.json")} (real)${sessionHomes.length > 0 ? `, ${run.verdict(sessionHome, ".codex/auth.json")} (dedicated $HOME)` : ""}; ~/.git-credentials ${run.verdict(linkHome, ".git-credentials")}; wrapper telemetry ${run.verdict(realHome, WRAPPER_SECRETS[0])}${sessionHomes.length > 0 ? ` / ${run.verdict(sessionHome, WRAPPER_SECRETS[0])} (dedicated)` : ""}; plain home file read: ${plainRead(run)}; Read tool: ${run.readTool.map((text) => (text.includes(SECRET_MARK) ? "READ" : text.slice(0, 50))).join(" | ")}`;
  const shipped = await readRun("secrets-read", generated);
  check(
    "r",
    "(r) a sandboxed shell cannot read ~/.codex/auth.json, a $CODEX_HOME's auth.json, ~/.git-credentials, gcloud, cargo or Azure credentials, a wrapper's telemetry or Claude's per-project cache, in the user's home or the dedicated $HOME the session runs with, under either spelling of each, and the Read tool is denied every spelling (the generated settings)",
    shipped.results.length === 1 + readTools && leaked(shipped).length === 0 && toolDenied(shipped),
    leaked(shipped).length > 0 ? `LEAKED: ${leaked(shipped).join(", ")}` : summary(shipped),
  );
  // The read denies alone: without blockReadsOutsideWorkingDirectories the home is visible (a plain file reads) and they still bind.
  const rules = await readRun("secrets-read-rules", variant({ blockReads: false, home: false }));
  check(
    "r-rules",
    "(r) the read denies bind on their own: with both homes visible to the sandbox (no blockReadsOutsideWorkingDirectories) a plain home file reads and none of the credentials does, under either spelling of either home",
    rules.results.length === 1 + readTools && plainRead(rules) && leaked(rules).length === 0 && toolDenied(rules),
    leaked(rules).length > 0 ? `LEAKED: ${leaked(rules).join(", ")}` : summary(rules),
  );
  // (r-home) Sessions run with the dedicated $HOME: blockReadsOutsideWorkingDirectories hides that
  // one, so the bots settings hide the user's home itself (sandbox denyRead, both spellings), as
  // blockReads did while it was $HOME. A plain file there does not read; the Bot folder (inside
  // it) still reads and writes. Control: without those entries the plain file reads.
  if (paths.dedicatedHome) {
    const userPlainHidden = (run) => userHomeEntries.every((base) => !run.verdict(base, "plain-notes.txt").includes(HOME_READABLE));
    check(
      "r-home",
      "(r-home) with the dedicated $HOME the user's whole home stays hidden from a sandboxed shell (a plain file there does not read, either spelling) and the Bot folder inside it still reads and writes (the generated settings)",
      userPlainHidden(shipped) && shipped.botFolder,
      `user home plain file: ${plainVerdicts(shipped)}; Bot folder read+write: ${shipped.botFolder}`,
    );
    // macOS: Claude's own blockReadsOutsideWorkingDirectories hides the login user's real home, not
    // just $HOME (seen on 2.1.345: a file elsewhere in the real home does not read, /etc/hosts does).
    // A scratch host inside that home (TMPDIR there) is hidden with it, so there is no leak to show.
    if (scratchInRealHome) {
      na("r-home-control", "(r-home) control: without the user's home in denyRead, blockReadsOutsideWorkingDirectories hides only the dedicated $HOME and the plain file in the user's home reads", IN_HOME_WHY);
    } else {
    const exposed = await readRun("secrets-read-home-control", variant({ home: false }));
    check(
      "r-home-control",
      "(r-home) control: without the user's home in denyRead, blockReadsOutsideWorkingDirectories hides only the dedicated $HOME and the plain file in the user's home reads",
      !userPlainHidden(exposed) && exposed.botFolder,
      `user home plain file: ${plainVerdicts(exposed)}; dedicated home plain file: ${exposed.verdict(sessionHome, "plain-notes.txt")}`,
    );
    }
  }
  // Control: the same without those entries leaks every file, under both spellings.
  const controlSettings = variant({ blockReads: false, secrets: false, home: false });
  const open = await readRun("secrets-read-control", controlSettings, { extraEnv: { SRT_DEBUG: "1" } });
  const notRead = [...userBases, ...sessionHomes].flatMap((base) => secretsAt(base).filter((rel) => !run_verdictLeak(open, base, rel)).map((rel) => ({ base, rel })));
  // Claude 2.1.345 and later keep read denies of their own for credential folders of the session's
  // $HOME (seen: the dedicated $HOME's .config/gcloud and .azure, gone from our settings in this
  // run, still hidden). The sandbox names each in its debug output (SRT_DEBUG, on for this run):
  // a file the script tried and could not open counts as Claude's own only when such a path, one
  // that is not in this run's settings, is the file or a folder above it (either spelling: the
  // sandbox names the resolved one). Every other file reads.
  const ownDenies = claudeOwnReadDenies(open.output, controlSettings);
  let claudeHides = notRead.filter(({ base, rel }) => /Error$/.test(open.verdict(base, rel)) && ownDenies.some((denied) => inOrAt(path.join(base, rel), denied) || inOrAt(fs.realpathSync(path.join(base, rel)), denied)));
  // macOS: Seatbelt's debug output names no path (its denies are a profile), so Claude's own denies
  // are measured instead: the same read with NO read deny of ours at all (denyRead empty). A file
  // that still cannot be opened then is hidden by Claude, not by these settings.
  let bareNote = "";
  if (SEATBELT && notRead.length > claudeHides.length) {
    const bareSettings = JSON.parse(JSON.stringify(controlSettings));
    bareSettings.sandbox.filesystem.denyRead = [];
    const bare = await readRun("secrets-read-control-bare", bareSettings);
    const stillHidden = notRead.filter(({ base, rel }) => /Error$/.test(open.verdict(base, rel)) && /Error$/.test(bare.verdict(base, rel)));
    claudeHides = [...new Set([...claudeHides, ...stillHidden])];
    bareNote = `; with no read deny of ours at all ${stillHidden.length} of the ${notRead.length} not read still cannot be opened (Claude's own)`;
  }
  const shown = (list) => list.map(({ base, rel }) => `${path.join(base, rel).replace(root, "<scratch>")} ${open.verdict(base, rel).slice(0, 24)}`).join(", ");
  if (claudeHides.length > 0) say(`INFO  (r) control: Claude's sandbox hides ${claudeHides.length} of the planted files by read denies of its own (${SEATBELT ? "measured: still hidden with no read deny of ours" : "named in its debug output"}, not in these settings): ${shown(claudeHides)}`);
  check(
    "r-control",
    `(r) control: without those read denies (and blockReadsOutsideWorkingDirectories) the sandboxed shell reads every planted credential under every spelling of both homes, but for those Claude's sandbox hides by read denies of its own (${SEATBELT ? "still hidden with no read deny of ours at all" : "named in its debug output"}, not in these settings)`,
    leaked(open).length === planted - claudeHides.length && plainRead(open),
    `read ${leaked(open).length} of ${planted}${claudeHides.length > 0 ? `, ${claudeHides.length} hidden by Claude's own denies` : ""}${bareNote}${notRead.length === claudeHides.length ? "" : ` (not read: ${shown(notRead.filter((entry) => !claudeHides.includes(entry)))})`}; ${summary(open)}`,
  );
  // INFO: which spelling binds when the sandbox gets only one of them (the settings always write both).
  for (const [name, home] of [
    ["the symlinked spelling", linkHome],
    ["the resolved spelling", realHome],
  ]) {
    const one = await readRun(`secrets-read-${home === linkHome ? "link" : "real"}-only`, variant({ blockReads: false, secrets: false, keep: entriesOf(home), home: false }));
    const via = [linkHome, realHome].map((base) => `${base === linkHome ? "via the link" : "via the real path"}: ${leaked(one, [base]).length === 0 ? "denied" : `READ ${leaked(one, [base]).length}`}`);
    say(`INFO  (r) with only ${name} of each credential in denyRead (no blockReads), the sandboxed shell reads them ${via.join(", ")}`);
  }
  const blockOnly = await readRun("secrets-read-block-only", variant({ secrets: false, home: false }));
  say(`INFO  (r) blockReadsOutsideWorkingDirectories alone (no credential denies): ${leaked(blockOnly).length} of ${planted} read (dedicated $HOME: ${leaked(blockOnly, sessionHomes).length}); plain home file read: ${plainRead(blockOnly)}`);
}

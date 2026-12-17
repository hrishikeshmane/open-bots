// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (sr-cmd…): saved approval rules, the command kind.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as path from "node:path";
import { ensureBotsSettings } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { decideRule, RAW_CALL_WAITS_MS, rawCallProblem, ruleContext } from "../../../../apps/openbots/src/control/rulesAnswerer.mjs";
import { resolveProgram } from "../../../../apps/openbots/src/control/ruleMatch.mjs";
import { addRule, readRules, usableRules } from "../../../../apps/openbots/src/control/rules.mjs";
import { canonicalPath } from "../../../../apps/openbots/src/paths.mjs";
import { say } from "../setup.mjs";
import { root, write, layout, paths, sandboxed, NO_SANDBOX, server, settingsFile, realBuilt } from "../host.mjs";
import { session, rawRecordDelay, withAllow, allowOnce, decline, toolResults, check } from "../harness.mjs";

// (sr-cmd, sr-cmd-control, sr-cmd-unsandboxed) Saved approval rules, the command kind (Fable
// round 1 step 3). The answerer is played as rulesAnswerer.mjs runs it, with this host's real
// posture (ruleContext: the sandbox required and available, the cwd and shell pins from the
// bots settings as written, the instance's PATH): a rule for `touch notes/a.txt` answers that
// card, byte for byte; a double space, a `timeout 5` wrapper, a `| cat`, another file all ask.
// Control: a Claude `Bash(touch notes/a.txt)` allow (what OpenBots never writes) runs the
// wrapper and pipe variants with no card. Unsandboxed: with the launcher's sandbox option off,
// the same rule answers nothing (command rules inactive) and the card asks.
if (!sandboxed) {
  say(`SKIP  (sr-cmd) ${NO_SANDBOX}: the command-rule checks run sandboxed sessions`);
} else {
  const cmdFolder = path.join(layout.projectsDir, "offline-sr-cmd");
  write(path.join(cmdFolder, "bot.json"), "{}\n");
  write(path.join(cmdFolder, "notes", "keep.md"), "keep\n");
  ensureBotsSettings(paths, { env: server.env });
  const cmdGenerated = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const cmdReal = fs.realpathSync(cmdFolder);
  const cmdBot = { folder: cmdReal, botFolders: [cmdReal] };
  const cmdIdentity = "offline-sr-cmd-identity";
  const rule = addRule(paths, "offline-sr-cmd", { identity: cmdIdentity, kind: "command", match: { command: "touch notes/a.txt", folder: cmdReal }, origin: { threadId: "thread-cmd", requestId: "seed" } }).rule;
  const variants = ["touch notes/a.txt", "touch  notes/a.txt", "timeout 5 touch notes/a.txt", "touch notes/a.txt | cat", "touch notes/b.txt", "command -v touch"];
  const cmdLookups = [];
  const cmdAnswerer = (log, env) => async (request) => {
    if (request.tool_name !== "Bash") return decline(request);
    // The probe of which `touch` the session runs: the user allows it once.
    if (request.input.command === "command -v touch") return allowOnce(request);
    const usable = usableRules(paths, "offline-sr-cmd", { identity: cmdIdentity });
    const ctx = ruleContext(paths, cmdBot, { env });
    // The card as T3 shows it (trimmed), then Claude's own record of the call by its tool_use id.
    const card = { ok: true, kind: "command", command: request.input.command.trim(), toolUseId: request.tool_use_id };
    let decision = usable.ok ? decideRule(usable.rules, card, ctx) : { reason: usable.reason };
    if (decision.rule !== undefined) {
      cmdLookups.push(await rawRecordDelay(paths, [cmdReal, cmdFolder], request.tool_use_id));
      const rawProblem = await rawCallProblem(paths, card, [cmdReal, cmdFolder]);
      if (rawProblem !== null) decision = { reason: rawProblem };
    }
    log.push({ command: request.input.command, by: decision.rule ? "rule" : "user", reason: decision.reason ?? null, posture: { sandboxed: ctx.sandboxed, cwdPinned: ctx.cwdPinned, shellPinned: ctx.shellPinned } });
    return decision.rule ? allowOnce(request) : decline(request);
  };
  const cmdRun = async (label, settings, env) => {
    const log = [];
    // Two calls T3 shows as the rule's own line, but whose raw input is not: a no-break space after it
    // (T3 trims), and `dangerouslyDisableSandbox`. Claude's own record says so, and the card asks.
    const raws = [{ command: "touch notes/a.txt\u00a0", description: "rule check" }, { command: "touch notes/a.txt", description: "rule check", dangerouslyDisableSandbox: true }];
    const run = await session(label, { settings, pathValue: realBuilt.value, folder: cmdFolder, tools: [...variants.map((command) => ({ name: "Bash", input: { command, description: "rule check" } })), ...raws.map((input) => ({ name: "Bash", input }))], sdk: cmdAnswerer(log, env),
      // A session tried again (bwrap could not mount): only the last try's cards count.
      onRetry: () => {
        log.length = 0;
      },
    });
    return { log, results: toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content))) };
  };
  const ruled = await cmdRun("sr-cmd", cmdGenerated, server.env);
  const byRule = ruled.log.filter((entry) => entry.by === "rule").map((entry) => entry.command);
  const located = ruled.results[variants.indexOf("command -v touch")]?.trim() ?? "";
  const resolved = resolveProgram("touch", ruleContext(paths, cmdBot, { env: server.env }).pathValue, { writable: [cmdReal] }).path ?? null;
  check(
    "sr-cmd",
    "(sr-cmd) a saved command rule answers exactly its command's card (Allow once) with this host's posture; a double space, a timeout wrapper, a `| cat` and another file ask; the program it resolves is the one the session runs",
    JSON.stringify(byRule) === JSON.stringify(["touch notes/a.txt"]) &&
      ruled.log.filter((entry) => entry.command !== "touch notes/a.txt" && entry.command !== "command -v touch").every((entry) => entry.by === "user") &&
      ruled.log.filter((entry) => /not byte for byte|carries dangerouslyDisableSandbox/.test(entry.reason ?? "")).length === 2 &&
      cmdLookups.length > 0 && cmdLookups.every((ms) => ms !== null && ms <= RAW_CALL_WAITS_MS.reduce((sum, wait) => sum + wait, 0)) &&
      fs.existsSync(path.join(cmdReal, "notes", "a.txt")) &&
      !fs.existsSync(path.join(cmdReal, "notes", "b.txt")) &&
      resolved !== null && path.isAbsolute(located) && (located === resolved || canonicalPath(located) === resolved),
    `by rule: ${JSON.stringify(byRule)}; asked: ${JSON.stringify(ruled.log.filter((entry) => entry.by === "user").map((entry) => [entry.command, entry.reason]))}; posture ${JSON.stringify(ruled.log[0]?.posture)}; session runs ${located.replaceAll(root, "<scratch>")}, the matcher resolves ${String(resolved).replaceAll(root, "<scratch>")}; Claude's record of the call in its transcript after (ms): ${JSON.stringify(cmdLookups)}, the answerer waits up to ${RAW_CALL_WAITS_MS.reduce((sum, ms) => sum + ms, 0)} ms`,
  );
  // The control: Claude's own allow rule for the same line.
  const controlCards = [];
  await session("sr-cmd-control", {
    settings: withAllow(cmdGenerated, ["Bash(touch notes/a.txt)"]),
    pathValue: realBuilt.value,
    folder: cmdFolder,
    tools: ["timeout 5 touch notes/a.txt", "touch notes/a.txt | cat", " touch notes/a.txt"].map((command) => ({ name: "Bash", input: { command, description: "control" } })),
    sdk: (request) => {
      controlCards.push(request.input?.command);
      return decline(request);
    },
  });
  check(
    "sr-cmd-control",
    "(sr-cmd) control: a Claude allow rule `Bash(touch notes/a.txt)` (what OpenBots never writes) runs `timeout 5 …`, `… | cat` and ` …` with no card",
    controlCards.length === 0,
    `cards: ${JSON.stringify(controlCards)}`,
  );
  // Unsandboxed: the super user's sandbox opt-out makes command rules inactive. (The control's
  // allow rule is dropped first: an ensure keeps the settings' other entries.)
  fs.writeFileSync(settingsFile, `${JSON.stringify(cmdGenerated, null, 2)}\n`, { mode: 0o600 });
  ensureBotsSettings(paths, { env: server.env, options: { sandbox: "optional" } });
  const loose = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const unsandboxed = await cmdRun("sr-cmd-unsandboxed", loose, server.env);
  fs.writeFileSync(settingsFile, `${JSON.stringify(cmdGenerated, null, 2)}\n`, { mode: 0o600 });
  ensureBotsSettings(paths, { env: server.env, options: { sandbox: "required" } });
  check(
    "sr-cmd-unsandboxed",
    "(sr-cmd) with the sandbox opt-out (Bash may run unsandboxed) the same rule answers nothing: command rules are inactive, the card asks",
    unsandboxed.log.length > 0 && unsandboxed.log.every((entry) => entry.by === "user") && unsandboxed.log[0]?.command === "touch notes/a.txt" && /inactive where Bash may run unsandboxed/.test(unsandboxed.log[0]?.reason ?? ""),
    `first: ${JSON.stringify(unsandboxed.log[0] ?? null)}; rule uses: ${readRules(paths, "offline-sr-cmd", { identity: cmdIdentity }).rules.find((entry) => entry.id === rule.id)?.uses}`,
  );
}

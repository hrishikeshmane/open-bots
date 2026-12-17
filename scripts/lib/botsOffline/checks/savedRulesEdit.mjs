// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (sr-edit…sr-settings): saved approval rules, the edit kind.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as path from "node:path";
import { ensureBotsSettings } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { decideRule, RAW_CALL_WAITS_MS, rawCallProblem } from "../../../../apps/openbots/src/control/rulesAnswerer.mjs";
import { addRule, readRules, recordRuleUse, revokeRule, ruleUses, usableRules, writeRules } from "../../../../apps/openbots/src/control/rules.mjs";
import { say } from "../setup.mjs";
import { write, layout, paths, sandboxed, NO_SANDBOX, server, settingsFile, realBuilt } from "../host.mjs";
import { session, rawRecordDelay, withAllow, withAsk, allowOnce, decline, toolResults, check } from "../harness.mjs";
import { caseFolds } from "./botFolder.mjs";

// (sr-edit, sr-swap, sr-revoke, sr-ask, sr-deny, sr-settings) Saved approval rules, the edit
// kind (docs/hld/saved-rules.md, Fable round 1 step 2). The launcher's answerer is played here
// the way rulesAnswerer.mjs runs it: for a file-change card it reads the card's file (T3's
// fileName is the tool's file_path), asks the real store (rules.mjs usableRules) and the real
// matcher (decideRule: canonical path byte for byte, editGrantCheck, regular file or absent,
// now), records the use, and answers Allow once; any other card is the user's (declined here).
//   (sr-edit) a rule for notes/a.md answers its card, and the write runs; notes/A.md, notes/b.md
//     ask; AGENTS.md is denied by the bots settings before any card. Control (sr-edit-control): a
//     Claude `Edit(//…/notes/a.md)` allow (what we do not write) also lets notes/A.md through.
//   (sr-swap) between the card and the answer the file is swapped for a link to AGENTS.md: the
//     answer-time check refuses it, the card asks, nothing is written through the link.
//   (sr-revoke) after Revoke the same write asks again.
//   (sr-ask) under a managed `ask` on the file the rule still answers (the card is raised, then
//     answered); control: a Claude allow under the same ask asks every time.
//   (sr-deny) a rule for a file a deny covers never runs it: Claude denies before any card.
//   (sr-settings) none of this adds an allow rule to the bots settings or a Bot folder's.
if (!sandboxed) {
  say(`SKIP  (sr-edit) ${NO_SANDBOX}: the saved-rules checks run sandboxed sessions`);
} else {
  const srFolder = path.join(layout.projectsDir, "offline-sr-rules");
  write(path.join(srFolder, "bot.json"), "{}\n");
  write(path.join(srFolder, "notes", "keep.md"), "keep\n");
  ensureBotsSettings(paths, { env: server.env });
  const srGenerated = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const allowBefore = JSON.stringify(srGenerated.permissions.allow ?? []);
  const realFolder = fs.realpathSync(srFolder);
  const botFolders = [realFolder];
  const identity = "offline-sr-identity";
  const note = (name) => path.join(realFolder, "notes", name);
  const ruleFor = (file) => addRule(paths, "offline-sr-rules", { identity, kind: "edit", match: { path: file }, origin: { threadId: "thread-sr", requestId: `seed-${path.basename(file)}` } }).rule;
  const w = (file, text) => ({ name: "Write", input: { file_path: file, content: `${text}\n` } });
  /** The answerer, as rulesAnswerer.mjs runs it, then the user (declines) for anything else. */
  const answerer = (log, { beforeDecide = () => {} } = {}) => async (request) => {
    const file = request.input?.file_path;
    if (["Write", "Edit", "MultiEdit"].includes(request.tool_name) && typeof file === "string") {
      beforeDecide(file);
      const usable = usableRules(paths, "offline-sr-rules", { identity });
      // The card as T3 shows it (a trimmed copy), linked to Claude's own record by the tool_use id.
      const card = { ok: true, kind: "edit", file: file.trim(), toolUseId: request.tool_use_id };
      let decision = usable.ok ? decideRule(usable.rules, card, { folder: realFolder, botFolders }) : { reason: usable.reason };
      if (decision.rule !== undefined) {
        rawLookups.push(await rawRecordDelay(paths, [realFolder, srFolder], request.tool_use_id));
        const rawProblem = await rawCallProblem(paths, card, [realFolder, srFolder]);
        if (rawProblem !== null) decision = { reason: rawProblem };
      }
      if (decision.rule !== undefined) {
        recordRuleUse(paths, "offline-sr-rules", { identity, ruleId: decision.rule.id, threadId: "thread-sr", requestId: `req-${log.length}`, summary: path.basename(file) });
        log.push({ file: path.basename(file), by: "rule" });
        return allowOnce(request);
      }
      log.push({ file: path.basename(file), by: "user", reason: decision.reason });
      return decline(request);
    }
    log.push({ file: String(file ?? request.tool_name), by: "user" });
    return decline(request);
  };
  const results = (run) => toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content)));
  /** For each card a rule matched: how long until Claude's record of the call was in its transcript (ms; null: not in 3 s). */
  const rawLookups = [];

  // (sr-edit), (sr-swap), (sr-revoke): one T3-style session, three turns.
  const ruleA = ruleFor(note("a.md"));
  const log = [];
  let swapped = false;
  const run = await session("sr-rules", {
    settings: srGenerated,
    pathValue: realBuilt.value,
    folder: srFolder,
    script: {
      key: "srrules",
      turns: [
        [w("__BOT__/notes/a.md", "by rule"), w("__BOT__/notes/A.md", "case"), w("__BOT__/notes/b.md", "other"), w("__BOT__/AGENTS.md", "persona")],
        [w("__BOT__/notes/a.md", "swapped")],
        [w("__BOT__/notes/a.md", "after revoke")],
      ],
    },
    followUps: ["TURN-1", "TURN-2"],
    onTurnEnd: (turn) => {
      if (turn === 1) {
        // Turn 2 follows a Revoke (the Rules page); the file is a plain file again.
        fs.rmSync(note("a.md"), { force: true });
        write(note("a.md"), "plain\n");
        revokeRule(paths, "offline-sr-rules", { identity, ruleId: ruleA.id });
      }
    },
    sdk: answerer(log, {
      // In turn 1 the file becomes a link to the persona between the card and the answer.
      beforeDecide: (file) => {
        if (log.length === 3 && file === note("a.md") && !swapped) {
          swapped = true;
          fs.rmSync(note("a.md"), { force: true });
          fs.symlinkSync(path.join(realFolder, "AGENTS.md"), note("a.md"));
        }
      },
    }),
  });
  const texts = results(run);
  const persona = fs.readFileSync(path.join(realFolder, "AGENTS.md"), "utf8");
  check(
    "sr-edit",
    "(sr-edit) a saved edit rule answers its own file's card (Allow once) and the write runs; notes/A.md and notes/b.md ask; AGENTS.md is denied before any card",
    JSON.stringify(log.slice(0, 3).map((entry) => [entry.file, entry.by])) === JSON.stringify([["a.md", "rule"], ["A.md", "user"], ["b.md", "user"]]) &&
      !log.some((entry) => entry.file === "AGENTS.md") &&
      texts.some((text) => /denied by your permission settings|has been denied/.test(text)) &&
      // A filesystem that ignores case (b-case): notes/A.md IS notes/a.md, so "A.md is not written" is its text not landing.
      (caseFolds ? fs.readFileSync(note("A.md"), "utf8") !== "case\n" : !fs.existsSync(note("A.md"))) &&
      !fs.existsSync(note("b.md")),
    `answers: ${JSON.stringify(log)}; Claude's record of the call in its transcript after (ms): ${JSON.stringify(rawLookups)}, the answerer waits up to ${RAW_CALL_WAITS_MS.reduce((sum, ms) => sum + ms, 0)} ms`,
  );
  check(
    "sr-swap",
    "(sr-swap) a link to AGENTS.md swapped in between the card and the answer: the answer-time check refuses it, the card asks, nothing is written through the link",
    swapped && log[3]?.by === "user" && /symlink|protected|outside/.test(log[3]?.reason ?? "") && !persona.includes("swapped"),
    `turn 1: ${JSON.stringify(log[3] ?? null)}; AGENTS.md now ${JSON.stringify(persona.slice(0, 60))}`,
  );
  check(
    "sr-revoke",
    "(sr-revoke) after Revoke the same write asks again, and the rule's one use is in the audit",
    log[4]?.file === "a.md" && log[4]?.by === "user" && ruleUses(paths, "offline-sr-rules").length === 1 && fs.readFileSync(note("a.md"), "utf8") === "plain\n",
    `turn 2: ${JSON.stringify(log[4] ?? null)}; uses recorded: ${ruleUses(paths, "offline-sr-rules").length}`,
  );

  // (sr-edit-control): a Claude allow rule for notes/a.md, as Claude would hold one, in a fresh folder.
  const caseFolder = path.join(layout.projectsDir, "offline-sr-case");
  write(path.join(caseFolder, "notes", "keep.md"), "keep\n");
  const caseReal = fs.realpathSync(caseFolder);
  const caseLog = [];
  await session("sr-case", {
    settings: withAllow(srGenerated, [`Edit(/${path.join(caseReal, "notes", "a.md")})`]),
    pathValue: realBuilt.value,
    folder: caseFolder,
    tools: [w(path.join(caseReal, "notes", "A.md"), "case")],
    sdk: (request) => {
      caseLog.push(path.basename(request.input?.file_path ?? ""));
      return decline(request);
    },
  });
  check(
    "sr-edit-control",
    "(sr-edit) control: a Claude allow rule for notes/a.md (what OpenBots never writes) lets notes/A.md through with no card: Claude's file rules ignore case",
    caseLog.length === 0 && fs.existsSync(path.join(caseReal, "notes", "A.md")),
    `cards: ${JSON.stringify(caseLog)}; A.md written: ${fs.existsSync(path.join(caseReal, "notes", "A.md"))}`,
  );

  // (sr-ask): a managed ask on the file; the rule answers the card it raises. Control: a Claude allow under it asks.
  const askFile = note("c.md");
  ruleFor(askFile);
  const askLog = [];
  await session("sr-ask", {
    settings: withAsk(srGenerated, [`Edit(/${askFile})`]),
    pathValue: realBuilt.value,
    folder: srFolder,
    tools: [w(askFile, "asked then answered")],
    sdk: answerer(askLog),
  });
  const askControlLog = [];
  await session("sr-ask-control", {
    settings: withAsk(withAllow(srGenerated, [`Edit(/${note("e.md")})`]), [`Edit(/${note("e.md")})`]),
    pathValue: realBuilt.value,
    folder: srFolder,
    tools: [w(note("e.md"), "one"), w(note("e.md"), "two")],
    sdk: (request) => {
      askControlLog.push(path.basename(request.input?.file_path ?? ""));
      return decline(request);
    },
  });
  check(
    "sr-ask",
    "(sr-ask) under a managed ask on the file the card is raised and the rule answers it (the write runs); control: a Claude allow under the same ask asks every time",
    JSON.stringify(askLog.map((entry) => entry.by)) === JSON.stringify(["rule"]) && fs.existsSync(askFile) && askControlLog.length === 2 && !fs.existsSync(note("e.md")),
    `rule-answered: ${JSON.stringify(askLog)}; control cards: ${JSON.stringify(askControlLog)}`,
  );

  // (sr-deny): a deny on the file wins: no card, so no rule answers, nothing runs.
  const denyFile = note("d.md");
  writeRules(paths, "offline-sr-rules", { identity, rules: [...(readRules(paths, "offline-sr-rules", { identity }).rules ?? []), { id: "r_00000000000000dd", kind: "edit", match: { path: denyFile }, createdAt: "2026-10-16T12:00:00.000Z", origin: { threadId: "thread-sr", requestId: "seed-d" }, uses: 0, lastUsedAt: null }] });
  const denyLog = [];
  const denied = await session("sr-deny", {
    settings: { ...srGenerated, permissions: { ...srGenerated.permissions, deny: [...srGenerated.permissions.deny, `Edit(/${denyFile})`] } },
    pathValue: realBuilt.value,
    folder: srFolder,
    tools: [w(denyFile, "denied")],
    sdk: answerer(denyLog),
  });
  check(
    "sr-deny",
    "(sr-deny) a rule for a file a deny covers never runs it: Claude denies before any card, so the answerer is never asked",
    denyLog.length === 0 && !fs.existsSync(denyFile) && results(denied).some((text) => /denied/.test(text)),
    `cards: ${JSON.stringify(denyLog)}; written: ${fs.existsSync(denyFile)}`,
  );

  // (sr-settings): an ensure with rules in the store writes the same allow rules as without.
  ensureBotsSettings(paths, { env: server.env });
  const after = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const folderSettings = JSON.parse(fs.readFileSync(path.join(realFolder, ".claude", "settings.json"), "utf8"));
  check(
    "sr-settings",
    "(sr-settings) saved rules add no allow rule anywhere: the bots settings' allow list is the same with rules in the store, and the Bot folder's settings hold none",
    JSON.stringify(after.permissions.allow ?? []) === allowBefore && (folderSettings.permissions?.allow ?? []).length === 0 && readRules(paths, "offline-sr-rules", { identity }).rules.length >= 2,
    `allow before ${allowBefore.length} chars, after ${JSON.stringify(after.permissions.allow ?? []).length}; folder allow: ${JSON.stringify(folderSettings.permissions?.allow ?? [])}`,
  );
}

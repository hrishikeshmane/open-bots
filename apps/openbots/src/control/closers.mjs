// Who closed a card, when the launcher knows (review round 2; bot-kit notify `Closer`): the away
// decliner (`away-declined`) and a saved rule (`used`) from the Bot's rules audit, and
// `openbots answer` from the record it leaves in <state>/control/terminal-answers/<request>.json
// (0600, one file per answer, kept a week). Anything else is nobody's: the follow-up says only
// "answered", never a guess. Read by the notifier and, through the supervisor, the channel hosts.
import * as fs from "node:fs";
import * as path from "node:path";

import { readRuleAudit } from "./rules.mjs";

export const TERMINAL_ANSWERS_DIR = "terminal-answers";
const KEEP_MS = 7 * 86_400_000;
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

const answersDir = (paths) => path.join(paths.controlDir, TERMINAL_ANSWERS_DIR);

/** `openbots answer`'s record of what it sent (and a prune of records older than a week). */
export function recordTerminalAnswer(paths, { botId, threadId, requestId, decision, now = Date.now() }) {
  if (!SAFE.test(String(requestId))) return;
  const dir = answersDir(paths);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    try {
      if (now - fs.lstatSync(file).mtimeMs > KEEP_MS) fs.rmSync(file, { force: true });
    } catch {
      // gone meanwhile
    }
  }
  const file = path.join(dir, `${requestId}.json`);
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify({ botId, threadId, requestId, decision, at: new Date(now).toISOString() })}\n`, { mode: 0o600 });
  fs.utimesSync(tmp, now / 1000, now / 1000);
  fs.renameSync(tmp, file);
}

/** "terminal" | "away" | "rule" | null for `requestId` of `botId`. Never throws. */
export function closerOf(paths, botId, requestId, { now = Date.now() } = {}) {
  try {
    if (!SAFE.test(String(requestId)) || !SAFE.test(String(botId))) return null;
    const file = path.join(answersDir(paths), `${requestId}.json`);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat?.isFile() && now - stat.mtimeMs <= KEEP_MS && JSON.parse(fs.readFileSync(file, "utf8"))?.botId === botId) return "terminal";
    const audit = readRuleAudit(paths, botId);
    for (const entry of audit.entries ?? []) {
      if (entry.requestId !== requestId) continue;
      if (entry.event === "away-declined") return "away";
      if (entry.event === "used") return "rule";
    }
    return null;
  } catch {
    return null;
  }
}

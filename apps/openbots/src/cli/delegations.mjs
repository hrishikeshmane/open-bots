import * as fs from "node:fs";
import * as path from "node:path";

import { createBotsCli } from "../botsCli.mjs";
import { removeCopies } from "../chatsCopy.mjs";
import { installBrowserForCli } from "../computer/browserInstall.mjs";
import { forgetTerminalAnswer, markTerminalAnswerSent, recordTerminalAnswer } from "../control/closers.mjs";
import { controlPaths } from "../control/config.mjs";
import { createControlCall } from "../controlCall.mjs";
import { executorCommand } from "../executorCli.mjs";
import { importKit } from "../kit.mjs";
import { loadScriptClient } from "../limits/kit.mjs";
import { createOperateSession } from "../operateSession.mjs";
import { resetRefusal } from "../paths.mjs";
import { clearCachedSession } from "../scriptToken.mjs";
import { signCommand } from "../signCli.mjs";
import { skillsCommand } from "../skillsCli.mjs";
import { toolsCommand } from "../toolsCli.mjs";
import { ask, locked, notRunningWords, readPid, refuseConflictingPorts, remoteCli, supervisorAlive, t3Cli, t3Connection, t3Listener } from "./context.mjs";
import { dieNotStopped, stopUnlocked } from "./lifecycle.mjs";

/** One fresh server session per action, revoked at once (operateSession.mjs): `answer`, `routines run`. */
export const withOperateSession = (cli, body) =>
  createOperateSession({
    t3Cli: (args) => t3Cli(cli, args, { throws: args[2] === "revoke" }),
    listener: (...args) => t3Listener(cli, ...args),
    url: cli.t3Url,
    // The app's approval gate (t3-adapter approvalGate.ts): a codex-bots accept needs the launcher's verdict.
    connect: async (options, run) => (await loadScriptClient()).withRoutinesSession({ ...options, connection: t3Connection(cli), codexApprovalCheck: (...args) => codexApprovalCheckOverApi(cli, ...args) }, run),
    die: cli.die,
  })(body);

/** The launcher's verdict on a codex-bots call (POST /v1/codex-bots/approval-check), for the gate in `answer`'s session. */
export const codexApprovalCheckOverApi = (cli, input) => createControlCall({ layout: cli.layout, port: cli.ctlPort, die: cli.die, running: () => supervisorAlive(cli, readPid(cli)), notRunning: (line) => notRunningWords(cli, line) }).apiTry("POST", "/v1/codex-bots/approval-check", input);

/** `answer`, `routines`, `receipts` (botsCli.mjs): the launcher API for reads, a fresh session for changes. */
export const botsCli = (cli) => {
  const { api, apiTry } = createControlCall({ layout: cli.layout, port: cli.ctlPort, die: cli.die, running: () => supervisorAlive(cli, readPid(cli)), notRunning: (line) => notRunningWords(cli, line) });
  return createBotsCli({
    values: cli.values,
    positionals: cli.positionals,
    say: cli.say,
    die: cli.die,
    api,
    apiTry,
    withSession: (...args) => withOperateSession(cli, ...args),
    recordAnswer: (answer) => recordTerminalAnswer(controlPaths(cli.layout), answer),
    forgetAnswer: (answer) => forgetTerminalAnswer(controlPaths(cli.layout), answer),
    markAnswerSent: (answer) => markTerminalAnswerSent(controlPaths(cli.layout), answer),
    statusKit: () => importKit("bot-kit/status"),
  });
};

/**
 * `reset`: deletes this install's T3 home (every chat, T3's settings, paired browsers and T3's
 * routines) after the T3 home's path is typed back, on a terminal or as `--confirm <path>`, in
 * dev and prod alike (fresh-install QA FI-06: `--dev` alone silently acted on the dev stack).
 */
export async function confirmReset(cli) {
  cli.say(`reset deletes ${cli.layout.t3Home}: every chat, the server's own settings, the paired browsers and sessions, and the routines (the server runs them). The copies of the chats OpenBots kept for going back a version go too.`);
  cli.say(`it keeps the rest of ${cli.layout.root}: the Bot folders (projects/), Bot state, the Bots' Claude and Codex config dirs and logins, connectors, Executor, push settings and logs. The Bots stay as folders without their chats; pair the web app again afterwards.`);
  const typed = cli.values.confirm ?? (process.stdin.isTTY ? await ask(`type ${cli.layout.t3Home} to delete it: `) : null);
  if (typed === null) cli.die(`nothing deleted: pass --confirm ${cli.layout.t3Home} (no terminal to ask on)`, "NOT_CONFIRMED");
  if (path.resolve(typed.trim()) !== path.resolve(cli.layout.t3Home)) cli.die(`nothing deleted: that is not ${cli.layout.t3Home}`, "NOT_CONFIRMED");
}

export async function runDelegations(cli, command) {
  switch (command) {
    case "remote": {
      refuseConflictingPorts(cli, { keys: ["t3", "web", "control"] });
      const sub = cli.positionals[1] ?? "status";
      const commands = remoteCli(cli);
      if (!["enable", "status", "check", "off"].includes(sub)) cli.die(`remote takes enable, status, check or off, not ${JSON.stringify(sub)}`, "USAGE");
      await commands[sub]();
      break;
    }
    case "devices":
      refuseConflictingPorts(cli, { keys: ["t3", "web", "control"] });
      await remoteCli(cli).devices();
      break;
    case "executor":
      await executorCommand(cli.positionals[1] ?? "status", cli.values, cli.layout, { say: cli.say, die: cli.die });
      break;
    case "tools":
      await toolsCommand(cli.positionals[1] ?? "status", cli.values, cli.layout, { say: cli.say, die: cli.die, browser: installBrowserForCli });
      break;
    case "sign":
      await signCommand(cli.positionals[1], cli.values, { say: cli.say, die: cli.die });
      break;
    case "answer":
      refuseConflictingPorts(cli, { keys: ["t3", "control"] });
      await botsCli(cli).answer();
      break;
    case "routines":
      refuseConflictingPorts(cli, { keys: ["t3", "control"] });
      await botsCli(cli).routines();
      break;
    case "receipts":
      refuseConflictingPorts(cli, { keys: ["control"] });
      await botsCli(cli).receipts();
      break;
    case "skills":
      skillsCommand(cli.positionals[1], cli.values, { say: cli.say, die: cli.die, backupRoot: path.join(cli.layout.root, "skills-backup") });
      break;
    case "reset": {
      // Only a T3 home inside this install's state root that holds nothing else (security review of FI-06).
      const refusal = resetRefusal(cli.layout);
      if (refusal !== null) cli.die(`nothing deleted: ${refusal}`, "NOT_CONFIRMED");
      await confirmReset(cli);
      const phone = await remoteCli(cli).releaseForStop();
      await locked(cli, async () => {
        const stopped = await stopUnlocked(cli);
        // What still runs has the chats' database open.
        if (!stopped.gone) dieNotStopped(cli, stopped, "nothing was deleted", { done: phone === null ? "" : `Already done: its phone URL is off${phone.back ? " until `openbots start`" : ""}` });
        fs.rmSync(cli.layout.t3Home, { recursive: true, force: true });
        removeCopies(cli.layout);
        clearCachedSession(cli.scriptTokenFile);
        cli.say(`deleted ${cli.layout.t3Home}. Start it again with \`openbots start\`: it signs your browser in again.`);
      });
      break;
    }
  }
}

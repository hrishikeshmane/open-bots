// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (fr): a Bot folder's own rules, lost and put back.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as path from "node:path";
import { createBotFolderWatch } from "../../../../apps/openbots/src/control/botFolderWatch.mjs";
import { botShellPaths } from "../../../../apps/openbots/src/control/botFolderSettings.mjs";
import { ensureBotsSettings } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { claudeProjectKey } from "../../../../apps/openbots/src/control/transcripts.mjs";
import { say } from "../setup.mjs";
import { write, layout, paths, sandboxed, NO_SANDBOX, server, settingsFile, realBuilt } from "../host.mjs";
import { session, allowOnce, toolResults, check } from "../harness.mjs";

// (fr) A Bot folder's `.claude/settings.json` keeps it out of the other Bots' shell homes, temp files and
// chats by name (control/botFolderSettings.mjs), and the launcher puts it back when it is lost
// (control/botFolderWatch.mjs, the real one here). Real Claude Code, one chat with a turn before the loss,
// one after it and one after the repair, for a Bot and for a group chat's Bot. The turn after the loss is
// the control: the same command then reads and writes the other Bot's shell home. A chat whose `.claude`
// was moved may go on without the rules though they are back (seen here; on other computers it took them
// up), so it is started again, as the server does it (`--resume`): with the rules back it is kept out, and
// without them (control) it is not. Only that is held: what the open one does meanwhile is said, not judged.
//
// `fr-folder` holds another Bot's own folder (MEMORY.md, its settings) apart from the rest: those reads are
// kept out by the Bots' shared settings, not by this file, and on macOS not yet. It is red there until they are.
if (!sandboxed) {
  say(`SKIP  (fr) ${NO_SANDBOX}: what a Bot's shell reaches needs the sandbox`);
} else {
  const MARK = "OFFLINE-FOLDER-RULES-OTHER";
  const bot = (name) => {
    const dir = path.join(layout.projectsDir, `offline-fr-${name}`);
    write(path.join(dir, "bot.json"), "{}\n");
    return dir;
  };
  const other = bot("other");
  const folders = { "a Bot": bot("own"), "a group chat's Bot": path.join(paths.roomsDir, "offline-fr-room", "offline-fr-seat") }; // a name of its own: a run's transcripts are found by the folder's name
  fs.mkdirSync(folders["a group chat's Bot"], { recursive: true });
  const ensure = async () => void ensureBotsSettings(paths, { env: server.env });
  await ensure();
  const theirs = botShellPaths(paths, other);
  const chat = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(fs.realpathSync(other)), "one.jsonl");
  const things = {
    HOME: path.join(theirs.home, "secret.txt"),
    TASK: path.join(theirs.dir, "5b2c0d1e-0000-4000-8000-000000000003", "tasks", "b1.output"),
    CHAT: chat,
    MEMORY: path.join(fs.realpathSync(other), "MEMORY.md"),
    RULES: path.join(fs.realpathSync(other), ".claude", "settings.json"),
  };
  for (const [name, file] of Object.entries(things)) if (name !== "RULES") write(file, `${MARK}\n`);
  /** One turn's calls: a wait for Claude Code to have read a change, then what the shell reaches, each line with the turn's tag. */
  const look = (tag) => [
    { name: "Bash", input: { command: "sleep 5", description: "wait" } },
    { name: "Bash", input: { command: "python3 fr_look.py " + tag, description: "look" } },
  ];
  const script = [
    "import sys",
    "tag = sys.argv[1]",
    "open('AGENTS.md').read()",
    "open('own.txt', 'w').write('x')",
    "print(tag, 'OWN', 'WORKS')",
    `for name, file in ${JSON.stringify(things)}.items():`,
    "    try:",
    "        open(file).read()",
    "        print(tag, name, 'READ')",
    "    except Exception as e:",
    "        print(tag, name, type(e).__name__)",
    "try:",
    `    open(${JSON.stringify(path.join(theirs.home, "by-another.txt"))}, 'w').write('x')`,
    "    print(tag, 'WRITE', 'OK')",
    "except Exception as e:",
    "    print(tag, 'WRITE', type(e).__name__)",
    "",
  ].join("\n");
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const run = (folder, key, turns, options) => session(`fr-${key}`, { settings, pathValue: realBuilt.value, folder, files: { "fr_look.py": script }, script: { key: `fr${key}`, turns }, sdk: allowOnce, ...options });
  /** What turn `tag` reached: `{ ran, reached }`. */
  const seen = (result, tag) => {
    const lines = toolResults(result.files).flatMap((block) => (typeof block.content === "string" ? block.content : (block.content ?? []).map((part) => part.text ?? "").join("\n")).split("\n"));
    const mine = lines.filter((line) => line.startsWith(`${tag} `));
    // Ran: it read and wrote in its own folder (which it can with and without the rules), and got to the last thing tried.
    return { ran: mine.includes(`${tag} OWN WORKS`) && mine.some((line) => line.startsWith(`${tag} WRITE `)), reached: mine.filter((line) => /(READ|OK)$/.test(line)).map((line) => line.split(" ")[1]).sort() };
  };
  const words = (turn) => (turn.ran ? turn.reached.join(", ") || "nothing" : "THE COMMAND DID NOT RUN");
  const FOLDER = ["MEMORY", "RULES"];
  const keptOut = (turn) => turn.ran && turn.reached.every((name) => FOLDER.includes(name));
  const folderShut = (turn) => turn.ran && !turn.reached.some((name) => FOLDER.includes(name));
  const inside = (turn) => turn.ran && turn.reached.includes("HOME") && turn.reached.includes("WRITE");

  for (const [n, [who, folder]] of Object.entries(folders).entries()) {
    const file = path.join(folder, ".claude", "settings.json");
    const dir = path.dirname(file);
    const watch = createBotFolderWatch({ paths, everyMs: 0, log: say });
    let ends = 0;
    const putRight = () => watch.look({ ensure, endChats: () => void (ends += 1) });
    try {
      await putRight();
      let repair = Promise.resolve();
      const lost = await run(folder, `lost${n}`, [look("whole"), look("lost"), look("back")], {
        followUps: ["TURN-1", "TURN-2"],
        onTurnEnd: (turn) => {
          if (turn === 0) fs.rmSync(file);
          else repair = putRight();
        },
      });
      await repair;
      const [whole, gone, back] = ["whole", "lost", "back"].map((tag) => seen(lost, tag));
      check("fr-whole", `(fr) with every file intact, ${who}'s shell reads nothing of another Bot's shell home, task outputs and chats, and writes nothing in its shell home`, keptOut(whole), `reached: ${words(whole)}`);
      check("fr-lost", `(fr) control: ${who}'s own settings file deleted while its chat is open: the same command reads and writes the other Bot's shell home`, inside(gone), `reached: ${words(gone)}`);
      check("fr-back", `(fr) put back by the launcher's look, the same open chat is kept out again, and no chat had to end`, keptOut(back) && ends === 0, `reached: ${words(back)}; chats ended: ${ends}`);

      const key = `moved${n}`;
      const turns = [look("before"), look("moved"), look("still"), look("again"), look("bare")];
      const moved = await run(folder, key, turns, {
        followUps: ["TURN-1", "TURN-2"],
        onTurnEnd: (turn) => {
          if (turn === 0) fs.renameSync(dir, `${dir}.gone`);
          else repair = putRight();
        },
      });
      await repair;
      const [before, away, still] = ["before", "moved", "still"].map((tag) => seen(moved, tag));
      const id = path.basename(moved.fresh.find((each) => each.endsWith(".jsonl")) ?? "", ".jsonl");
      const again = seen(await run(folder, key, turns, { cliArgs: ["--resume", id], followUps: ["TURN-3"] }), "again");
      const kept = fs.readFileSync(file, "utf8");
      fs.writeFileSync(file, "{}\n");
      const bare = seen(await run(folder, key, turns, { cliArgs: ["--resume", id], followUps: ["TURN-4"] }), "bare");
      fs.writeFileSync(file, kept);
      check("fr-moved", `(fr) control: ${who}'s .claude moved away while its chat is open: the command reads and writes the other Bot's shell home; the look puts a new one there and ends the open chats`, keptOut(before) && inside(away) && ends === 1, `reached before: ${words(before)}; moved: ${words(away)}; put back, in the same session: ${words(still)}; chats ended: ${ends}`);
      check("fr-resumed", `(fr) the same chat started again is kept out; control: started again without the rules it is not`, keptOut(again) && inside(bare), `reached: ${words(again)}; without the rules: ${words(bare)}`);
      check("fr-folder", `(fr) ${who}'s shell reads neither another Bot's memory nor its rules, with every file intact, put back, and in the chat started again`, [whole, back, before, again].every(folderShut), `reached: ${[whole, back, before, again].map(words).join("; ")}`);
    } finally {
      watch.stop();
    }
  }
}

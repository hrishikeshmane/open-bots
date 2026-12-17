// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (ro): what asks in a session run the way T3 runs a Bot.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as path from "node:path";
import { say } from "../setup.mjs";
import { SEATBELT, sandboxed, NO_SANDBOX, generated, botsPathValue } from "../host.mjs";
import { session, allowOnce, toolResults, check } from "../harness.mjs";

// (ro) What asks, in a session run the way T3 runs a Bot (PLAN decision on fresh-install QA FI-01,
// the README's wording): a command Claude classes as read-only (uname, ls, cat) runs in the sandbox
// with no card and shows in the transcript; a command that writes asks. Pinned either way: a Claude
// update that changes it fails here.
if (!sandboxed) say(`SKIP  (ro) ${NO_SANDBOX}: the read-only commands run in the sandbox`);
else {
  const ro = await session("readonly-cards", {
    settings: generated,
    pathValue: botsPathValue.value,
    files: { "notes.txt": "OFFLINE-RO-NOTE\n" },
    tools: [
      { name: "Bash", input: { command: "uname -sr", description: "Kernel" } },
      { name: "Bash", input: { command: "ls", description: "List files" } },
      { name: "Bash", input: { command: "cat notes.txt", description: "Read notes" } },
      { name: "Bash", input: { command: "touch written.txt", description: "Write a file" } },
    ],
    sdk: allowOnce,
  });
  const cards = ro.requests.filter((entry) => entry.tool === "Bash").map((entry) => String(entry.input?.command ?? ""));
  const outputs = toolResults(ro.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content)));
  const ran = (SEATBELT ? /Darwin/ : /Linux/).test(outputs[0] ?? "") && /notes\.txt/.test(outputs[1] ?? "") && /OFFLINE-RO-NOTE/.test(outputs[2] ?? "");
  check(
    "ro",
    "(ro) read-only commands (uname, ls, cat) run in the sandbox with no card and their output is in the transcript; a command that writes (touch) asks first (the generated settings, a T3-style session)",
    cards.join("|") === "touch written.txt" && ran && fs.existsSync(path.join(ro.botDir, "written.txt")),
    `cards: ${JSON.stringify(cards)}; outputs: ${outputs.map((text) => text.replace(/\s+/g, " ").slice(0, 30)).join(" | ")}`,
  );
}

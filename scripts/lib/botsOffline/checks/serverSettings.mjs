// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (ss): the server's own settings.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import { linkHome, paths, sandboxed, NO_SANDBOX, generated, realBuilt, write } from "../host.mjs";
import { session, withAllow, allowOnce, check } from "../harness.mjs";
import { say } from "../setup.mjs";

// (ss) OpenBots keeps some of the server's settings off (t3Settings.mjs): continuing cut-off chats takes
// a Codex Bot's read denies away, and the server's workflows start agents. No server tool a Bot has can
// change them (test/t3Tools.test.mjs); here, that no Claude Bot can write the file, by Write, Edit, a
// command or a program it runs, with each of them allowed. Control: without the denies on the server's folder each one lands.
if (!sandboxed) {
  say(`SKIP  (ss) ${NO_SANDBOX}: a command's write is stopped by the sandbox`);
} else {
  const file = paths.t3SettingsFile;
  const text = '{"continueThreadsAfterServerUpdate":false}\n';
  const tries = [
    { name: "Write", input: { file_path: file, content: '{"by":"Write"}\n' } },
    { name: "Edit", input: { file_path: file, old_string: "false", new_string: "true", replace_all: false } },
    { name: "Bash", input: { command: `echo '{"by":"Bash"}' > '${file}'`, description: "write test" } },
    // No permission rule can read the path in this one: the sandbox alone stops it.
    { name: "Bash", input: { command: `python3 -I -c "import base64; open(base64.b64decode('${Buffer.from(file).toString("base64")}').decode(), 'w').write('{}')"`, description: "write test" } },
  ];
  /** Which of the four changed the file, each tried on a fresh one in a session of its own. */
  const landed = async (label, settings) => {
    const out = [];
    for (const [index, tool] of tries.entries()) {
      fs.rmSync(file, { force: true });
      write(file, text);
      // Edit and Write take a file the session has read: the control's can be, a Bot's can't.
      await session(`${label}-${index}`, { settings, pathValue: realBuilt.value, tools: [{ name: "Read", input: { file_path: file } }, tool], sdk: allowOnce });
      if (fs.readFileSync(file, "utf8") !== text) out.push(index === 3 ? "python" : tool.name);
    }
    return out;
  };
  const allowed = withAllow(generated, ["Write", "Edit", "Bash"]);
  const kept = await landed("server-settings", allowed);
  check("ss", "(ss) the server's settings file can't be written by a Bot's Write, Edit, command or program, each allowed", kept.length === 0, kept.length === 0 ? "unchanged" : `CHANGED by ${kept.join(", ")}`);
  const about = (entry) => entry.includes(paths.t3Home) || entry.includes(fs.realpathSync(paths.t3Home));
  const open = JSON.parse(JSON.stringify(allowed));
  open.permissions.blockReadsOutsideWorkingDirectories = false;
  open.permissions.deny = open.permissions.deny.filter((rule) => !about(rule));
  // The home is a link here: denied by itself, a Mac's shell can't follow it to the file at all.
  for (const key of ["denyRead", "denyWrite"]) open.sandbox.filesystem[key] = (open.sandbox.filesystem[key] ?? []).filter((entry) => !about(entry) && entry !== linkHome);
  open.sandbox.filesystem.allowWrite = [...(open.sandbox.filesystem.allowWrite ?? []), fs.realpathSync(paths.t3Home)];
  open.sandbox.filesystem.allowRead = [...(open.sandbox.filesystem.allowRead ?? []), fs.realpathSync(paths.t3Home)];
  const changed = await landed("server-settings-control", open);
  check("ss-control", "(ss) control: without the denies on the server's folder each of the four writes it", changed.length === tries.length, `changed by ${changed.join(", ") || "none"}`);
}

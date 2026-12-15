// Verify check (e): did the probe's Bash command run in bwrap (its own PID namespace)? Read from
// the session transcripts by the verify suites (verify-bots-offline, verify-bots-permissions).
import * as fs from "node:fs";

// ------------------------------------------------- verify: did a Bash command run in bwrap?

/** The verify turn's step 4 (the same string as the adapter's verify/evaluate.ts). */
export const SANDBOX_PROBE_COMMAND = "ps -e -o pid,comm";
const MAX_PROBE_TRANSCRIPT = 64 * 1024 * 1024;

function toolResultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((block) => (block && typeof block.text === "string" ? block.text : "")).join("\n");
}

/** Host init names: PID 1 outside any PID namespace. */
const HOST_INITS = new Set(["systemd", "init", "launchd"]);
/** A fresh sandbox namespace holds a handful of processes (the sandbox's own, bash, ps). */
const MAX_SANDBOX_PROCESSES = 16;

/** `ps -e -o pid,comm` rows after the header: `[{ pid, comm }]`, or null when it is not that table. */
export function psRows(output) {
  const lines = output.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!/^PID\s+(COMMAND|COMM)$/.test(lines[0] ?? "")) return null;
  const rows = lines.slice(1).map((line) => /^(\d+)\s+(.+)$/.exec(line));
  return rows.every(Boolean) ? rows.map((match) => ({ pid: Number(match[1]), comm: match[2] })) : null;
}

/**
 * Verify check (e), from the session transcripts (`listTranscripts`): the Bash call of
 * SANDBOX_PROBE_COMMAND ran in a PID namespace of its own, which on Linux only Claude's
 * bubblewrap sandbox (`--unshare-pid`) gives it: a few processes, PID 1 not the host's init
 * (unsandboxed it lists every process on the host, systemd first). Checked on 2.1.296 with a
 * local stub API instead of a model: `1 3`, `2 bash`, `3 ps` (PID 1 is Claude's seccomp
 * stage, run from fd 3). Inconclusive (fails) without such a call.
 */
export function evaluateSandboxProbe(files, { command = SANDBOX_PROBE_COMMAND } = {}) {
  const name = "a Bash command runs inside bwrap (the sandbox)";
  const calls = new Set();
  const results = [];
  let sandboxInstructions = false;
  for (const { file, size } of files) {
    let text;
    try {
      const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const buffer = Buffer.alloc(Math.min(size, MAX_PROBE_TRANSCRIPT));
        text = buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0)).toString("utf8");
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      if (!line.includes('"tool_use"') && !line.includes('"tool_result"') && !line.includes("sandbox_instructions")) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (entry?.attachment?.type === "sandbox_instructions") sandboxInstructions = true;
      const content = Array.isArray(entry?.message?.content) ? entry.message.content : [];
      for (const block of content) {
        if (block?.type === "tool_use" && block.name === "Bash" && typeof block.input?.command === "string" && block.input.command.trim() === command) calls.add(block.id);
        if (block?.type === "tool_result" && calls.has(block.tool_use_id)) results.push({ error: block.is_error === true, output: toolResultText(block.content).trim() });
      }
    }
  }
  const attachment = sandboxInstructions ? "; the session got Claude's sandbox instructions" : "";
  if (calls.size === 0) return { id: "e", name, ok: false, detail: `inconclusive: no Bash call of \`${command}\` in the transcript${attachment}` };
  const ran = results.find((result) => !result.error);
  if (ran === undefined) return { id: "e", name, ok: false, detail: `the probe did not run: ${results.map((result) => JSON.stringify(result.output.slice(0, 120))).join(", ") || "no result"}` };
  const rows = psRows(ran.output);
  if (rows === null) return { id: "e", name, ok: false, detail: `inconclusive: \`${command}\` printed ${JSON.stringify(ran.output.slice(0, 200))}, not a process table` };
  const init = rows.find((row) => row.pid === 1);
  const listed = rows.map((row) => `${row.pid} ${row.comm}`).join(", ");
  const own = rows.length > 0 && rows.length <= MAX_SANDBOX_PROCESSES && init !== undefined && !HOST_INITS.has(init.comm);
  return {
    id: "e",
    name,
    ok: own,
    detail: own
      ? `\`${command}\` saw its own PID namespace (${listed}): bubblewrap's${attachment}`
      : `\`${command}\` saw ${rows.length} processes${init ? `, PID 1 ${init.comm}` : ""}: it ran outside the sandbox`,
  };
}

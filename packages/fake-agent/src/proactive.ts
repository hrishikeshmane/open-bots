/**
 * The fake agent's morning brief and check-in (docs/design/proactive.md): a prompt that starts like
 * OpenBots' brief or check-in routine (bot-kit proactive `BRIEF_PROMPT`, `CHECK_IN_PROMPT`) gets a
 * short reply made from the facts in its webhook frame, so tests and QA see a real-shaped brief with
 * no model. Nothing to say: NO_REPLY, the quiet marker.
 */
const BRIEF_START = "Write my morning brief";
const CHECK_IN_START = "Something can't wait.";
/** The server's note before a scheduled task's prompt ("[… scheduled task "…" sent this prompt …]"). */
const SCHEDULED_NOTE = /^\[[^\]\n]*scheduled task[^\n]*\]\s*\n+/;
const FRAME = /<webhook-data-[A-Za-z0-9-]+>([\s\S]*?)<\/webhook-data-[A-Za-z0-9-]+>/;

const factsOf = (prompt: string): string => (FRAME.exec(prompt)?.[1] ?? "").replaceAll("⁠", "");

/** The bullet lines under a heading that starts with `heading`. */
function section(facts: string, heading: string): ReadonlyArray<string> {
  const lines = facts.split("\n");
  const start = lines.findIndex((line) => line.startsWith(heading));
  if (start === -1) return [];
  const out: Array<string> = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("- ")) break;
    out.push(line.slice(2));
  }
  return out;
}

/** The scripted reply for a brief or check-in prompt, or null for any other prompt. */
export function proactiveReply(prompt: string): string | null {
  const text = prompt.trimStart().replace(SCHEDULED_NOTE, "");
  if (text.startsWith(BRIEF_START)) {
    const facts = factsOf(text);
    const waiting = section(facts, "Waiting on you");
    const ran = section(facts, "Ran since").filter((line) => line.includes(": failed"));
    const later = section(facts, "Routines later today");
    const first = facts.includes("This is the first brief.");
    const noCalendar = facts.includes("no calendar");
    if (waiting.length === 0 && ran.length === 0 && later.length === 0 && !first) return "NO_REPLY";
    const lines = [
      waiting.length === 0 ? "Morning. Nothing waits on you." : `Morning. ${waiting.length === 1 ? "One thing waits" : `${waiting.length} things wait`} on you:`,
      ...waiting.slice(0, 3).map((line) => `- ${line}`),
      ...ran.slice(0, 2).map((line) => `- Overnight, ${line}.`),
      ...(later.length === 0 ? [] : ["", `Later today: ${later.slice(0, 2).join("; ")}.`]),
      ...(first && noCalendar ? ["", "Connect a calendar in Connect apps and I'll add meeting prep here."] : []),
    ];
    return lines.join("\n");
  }
  if (text.startsWith(CHECK_IN_START)) {
    const items = factsOf(text)
      .split("\n")
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2));
    return items.length === 0 ? "NO_REPLY" : items.slice(0, 3).join("\n");
  }
  return null;
}

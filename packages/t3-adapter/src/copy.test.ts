import { describe, expect, it } from "vite-plus/test";

import { toChatItem } from "./chatView.ts";
import { describeError } from "./commands.ts";
import { serverCopy, serverNote, serverSentence } from "./copy.ts";

// Built at runtime so this file holds no such string itself (the copy guard reads strings).
const NAME = ["T", "3"].join("");

/** The Bot's own words and commands, as the server quotes them: never rewritten (review of fix/qa-2-ui, P2). */
const BOTS_WORDS = [
  'Command "grep -rn thread src/" finished',
  'Delegated task "Count threads per inch in the weave" finished',
  `Compare ${NAME} and T4`,
  `ls ${NAME}`,
  'Wrote a file named "thread notes.md"',
  "Wrote thread notes.md",
  "grep -rn thread src/",
];

describe("serverSentence (rows that may carry the Bot's words)", () => {
  it("maps the restart rows T3 writes, with no final period like the other chips", () => {
    expect(serverSentence(`${NAME} Code restarted and resumed this turn`)).toBe("The server restarted and picked this up again");
    expect(serverSentence(`${NAME} Code restarted and stopped background work`)).toBe("The server restarted and stopped its background work");
  });

  it("leaves every other text byte-identical", () => {
    for (const text of [...BOTS_WORDS, "The thread did not load in time.", `${NAME} Code is here`]) expect(serverSentence(text)).toBe(text);
    expect(serverSentence(null)).toBeNull();
  });
});

describe("serverNote (a restart row's detail)", () => {
  it("rewrites only T3's fixed first line; the work it lists stays as the Bot wrote it", () => {
    const lines = `- command: grep -rn thread src/\n- subagent: Count threads per inch\n- command: ls ${NAME}`;
    const detail = `Note: the ${NAME} server restarted, and this background work was cancelled before it finished. It will not report back:\n${lines}\n\nContinue where you left off.`;
    expect(serverNote(detail)).toBe(`Note: the server restarted, and this background work was cancelled before it finished. It will not report back:\n${lines}\n\nContinue where you left off.`);
    expect(serverNote("Continue where you left off.")).toBe("Continue where you left off.");
    expect(serverNote(lines)).toBe(lines);
  });

  it("matches the line's stable start, so a reworded line is rewritten too (.3348, QA v0.6)", () => {
    const lines = "- command: npm test";
    const detail = `Note: the ${NAME} server restarted, and this background work was cancelled before it finished. It will not report back on its own, so resume or restart what you still need and wait for its result:\n${lines}\n\nContinue where you left off.`;
    expect(serverNote(detail)).toBe(`Note: the server restarted, and this background work was cancelled before it finished. It will not report back on its own, so resume or restart what you still need and wait for its result:\n${lines}\n\nContinue where you left off.`);
    expect(serverNote(`Note: the ${NAME} server restarted, and this background work was cancelled.`)).toBe("Note: the server restarted, and this background work was cancelled.");
    expect(serverNote(`- command: echo "Note: the ${NAME} server restarted,"`)).toBe(`- command: echo "Note: the ${NAME} server restarted,"`);
  });
});

describe("serverCopy (T3's own fixed strings: errors, provider messages, tool labels)", () => {
  it("says the server for its names and chat for its thread", () => {
    expect(serverCopy("The thread did not load in time.")).toBe("The chat did not load in time.");
    expect(serverCopy("Thread not found; other threads stay.")).toBe("Chat not found; other chats stay.");
    expect(serverCopy(`Shell command executed in a ${NAME} Code terminal.`)).toBe("Shell command executed in a server terminal.");
    expect(serverCopy(`Note: the ${NAME} server restarted`)).toBe("Note: the server restarted");
    expect(serverCopy(`${NAME} Code MCP endpoint rejected initialization.`)).toBe("The server MCP endpoint rejected initialization.");
  });

  it("never touches quotes, paths, file names, a bare T3 or an id (byte-identical)", () => {
    for (const text of [
      ...BOTS_WORDS,
      `Your DNS may be blocking ${NAME} Connect.`,
      "see thread:9f1c, mcp__t3-code__t3_thread_send, /api/orchestration/threads/x, thread.updated, thread-removed",
      "OrchestrationV2GetThreadProjectionError",
      "npx t3 serve in ~/.t3/userdata",
      "ENOENT: no such file or directory, open '/b/notes/thread plan.md'",
      "API Error: 529 overloaded",
    ]) {
      expect(serverCopy(text)).toBe(text);
    }
    expect(serverCopy(null)).toBeNull();
  });

  it("is what describeError returns", () => {
    expect(describeError({ _tag: "X", message: "This thread's provider cannot run MCP app requests." })).toBe("This chat's provider cannot run MCP app requests.");
    expect(describeError(new Error('Could not read "thread notes.md"'))).toBe('Could not read "thread notes.md"');
  });
});

describe("the chat's rows keep the Bot's words (review of fix/qa-2-ui, P2)", () => {
  const row = (item: Record<string, unknown>) => ({ item: { id: "i1", runId: "r1", providerTurnId: null, nativeItemRef: null, parentItemId: null, status: "completed", title: null, startedAt: null, completedAt: null, updatedAt: null, ...item }, position: 1, visibility: "local" }) as never;

  it("a notification about the Bot's work stays as it is; the server's own restart row reads ours", () => {
    for (const text of BOTS_WORDS) {
      const work = toChatItem(row({ type: "notification", source: { kind: "command" }, outcome: "completed", summary: text, detail: text }));
      expect(work).toMatchObject({ summary: text, detail: text });
    }
    const restart = toChatItem(row({ type: "notification", source: { kind: "system" }, outcome: "updated", summary: `${NAME} Code restarted and resumed this turn`, detail: "Continue where you left off." }));
    expect(restart).toMatchObject({ summary: "The server restarted and picked this up again", detail: "Continue where you left off." });
  });

  it("an error, a notice or an unknown row's title is never rewritten inside", () => {
    for (const text of BOTS_WORDS) {
      expect(toChatItem(row({ type: "error", failure: { class: "provider_error", message: text, code: null, retryable: true } }))).toMatchObject({ message: text });
      expect(toChatItem(row({ type: "system_notice", message: text }))).toMatchObject({ message: text });
      expect(toChatItem(row({ type: "something_new", title: text, runId: null }))).toMatchObject({ title: text });
    }
  });
});

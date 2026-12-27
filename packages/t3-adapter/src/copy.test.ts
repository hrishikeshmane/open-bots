import { describe, expect, it } from "vite-plus/test";

import { toChatItem } from "./chatView.ts";
import { describeError } from "./commands.ts";
import { providerWords, serverCopy, serverNote, serverSentence, withoutSenderNote, withoutSenderNoteSnippet } from "./copy.ts";

// Built at runtime so this file holds no such string itself (the copy guard reads strings).
const NAME = ["T", "3"].join("");

/** The Bot's own words and commands, as the server quotes them: never rewritten. */
const BOTS_WORDS = [
  'Command "grep -rn thread src/" finished',
  'Delegated task "Count threads per inch in the weave" finished',
  `Compare ${NAME} and T4`,
  `ls ${NAME}`,
  'Wrote a file named "thread notes.md"',
  "Wrote thread notes.md",
  "grep -rn thread src/",
];

describe("providerWords (a failed turn)", () => {
  it("drops the server's note of whom it quotes (v0.1.18), and nothing else", () => {
    expect(providerWords("Claude Code: API Error: 529 Overloaded")).toBe("API Error: 529 Overloaded");
    for (const text of ["API Error: 529 Overloaded", "Claude could not authenticate. Sign in again.", "Claude Code: ", "The tool said Claude Code: no"]) expect(providerWords(text)).toBe(text);
    expect(providerWords(null)).toBeNull();
  });
});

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

/** orchestration-v2/UserFacingErrors.ts SQLITE_RECOVERY_MESSAGES, as the server writes them (v0.1.15). */
const DATABASE_ERRORS = {
  full: `The ${NAME} Code server could not save this change because its database or disk is full (SQLITE_FULL). Free space on the machine running the server, then retry. If space is available, check the server logs for a database size limit.`,
  ioerr: `The ${NAME} Code server could not read or write its database (SQLITE_IOERR). On the machine running the server, check free disk space and disk health, then retry. If it still fails, check the server logs.`,
  cantopen: `The ${NAME} Code server could not open a database file (SQLITE_CANTOPEN). On the machine running the server, check free disk space and that its data and temporary directories exist and are writable, then retry. If it still fails, check the server logs.`,
  readonly: `The ${NAME} Code server database is read-only (SQLITE_READONLY). On the machine running the server, check that its data directory is writable and its disk is mounted read-write, then retry.`,
  busy: `The ${NAME} Code server database is busy (SQLITE_BUSY). Wait a moment, then retry. If this keeps happening, check for another ${NAME} Code process using the same data directory on the server.`,
  corrupt: `The ${NAME} Code server database appears damaged (SQLITE_CORRUPT). Preserve the server data directory and check the server logs before restoring a database backup.`,
  generic: `The ${NAME} Code server could not complete this database request. Retry once; if it still fails, check the server logs for the database error.`,
};

describe("the server's database errors (a send on a full disk)", () => {
  it("says the disk is full and what to do, in OpenBots' words, with no error code or server logs", () => {
    expect(serverCopy(DATABASE_ERRORS.full)).toBe("Your computer's disk is full, so this wasn't saved. Free up some space on it, then try again.");
  });

  it("maps every database error the server writes, and none keeps a code, the server's name or its logs", () => {
    for (const text of Object.values(DATABASE_ERRORS)) {
      const said = serverCopy(text);
      expect(said).not.toBe(text);
      expect(said).not.toMatch(/SQLITE|server|machine|retry/i);
      expect(said).toMatch(/OpenBots|Your computer/);
    }
  });

  it("is what a failed send says (describeError)", () => {
    expect(describeError(new Error(DATABASE_ERRORS.full))).toBe(serverCopy(DATABASE_ERRORS.full));
  });

  it("leaves a Bot's own words about a database alone", () => {
    for (const text of ["The import failed: SQLITE_FULL", "Disk is full (SQLITE_FULL)"]) expect(serverCopy(text)).toBe(text);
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

describe("the chat's rows keep the Bot's words", () => {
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

describe("withoutSenderNote (a reply that repeats the line the server put before its prompt)", () => {
  // contracts orchestrationV2.ts `withMessageSenderNote`: the model reads it before a routine's
  // prompt, a handoff and an MCP message; a Bot that repeats it must not show it (people never read the name).
  const scheduled = `[${NAME} Code: scheduled task "scheduled-task:abc" sent this prompt, not the user typing in this chat.]`;
  const agent = `[${NAME} Code: the agent in ${NAME} thread "thread:1" sent this message, not the user.]`;
  const linked = `[${NAME} Code: the agent in ${NAME} thread "thread:1" on linked environment "env:2" sent this message, not the user.]`;
  const tools = `[${NAME} Code: this message came through ${NAME} Code's tools, not from the user typing in this chat.]`;

  it("drops the line when a reply repeats it, at the start or anywhere on a line of its own", () => {
    expect(withoutSenderNote(`${scheduled}\n\nGood morning! Here is your brief.`)).toBe("Good morning! Here is your brief.");
    expect(withoutSenderNote(`Here is your brief.\n\n${agent}\n\nDone.`)).toBe("Here is your brief.\n\nDone.");
    expect(withoutSenderNote(`${linked}\nOk.`)).toBe("Ok.");
    expect(withoutSenderNote(`  ${tools}  \n\nOk.`)).toBe("Ok.");
    expect(withoutSenderNote(scheduled)).toBe("");
  });

  it("hides the start of one while it streams in, never after", () => {
    expect(withoutSenderNote(`[${NAME} Co`, true)).toBe("");
    expect(withoutSenderNote(`[${NAME} Code: scheduled task "sch`, true)).toBe("");
    expect(withoutSenderNote(`Hello\n[`, true)).toBe("Hello\n");
    expect(withoutSenderNote(`[${NAME} Co`, false)).toBe(`[${NAME} Co`);
  });

  it("leaves the Bot's own words, a quote inside a sentence and code byte-identical", () => {
    for (const text of [...BOTS_WORDS, `It said ${scheduled} in the log.`, "[1] a footnote", "[x] done", `\`${scheduled}\``, `[${NAME} Code: something else]`]) expect(withoutSenderNote(text)).toBe(text);
  });

  it("the feed's reply never shows it", () => {
    const item = toChatItem({ item: { id: "i1", runId: "r1", providerTurnId: null, nativeItemRef: null, parentItemId: null, status: "completed", title: null, startedAt: null, completedAt: null, updatedAt: null, type: "assistant_message", messageId: "m1", text: `${scheduled}\n\nGood morning.`, streaming: false, attachments: [] }, position: 1, visibility: "local" } as never);
    expect((item as { text?: string } | null)?.text).toBe("Good morning.");
  });
});

describe("withoutSenderNoteSnippet (a search snippet of a reply that repeats the sender line)", () => {
  const scheduled = `[${NAME} Code: scheduled task "scheduled-task:abc" sent this prompt, not the user typing in this chat.]`;
  const agent = `[${NAME} Code: the agent in ${NAME} thread "thread:1" sent this message, not the user.]`;
  const linked = `[${NAME} Code: the agent in ${NAME} thread "thread:1" on linked environment "env:2" sent this message, not the user.]`;
  const tools = `[${NAME} Code: this message came through ${NAME} Code's tools, not from the user typing in this chat.]`;

  it("drops a whole note, one the cut began inside and one it ended inside; the cut marks stay", () => {
    expect(withoutSenderNoteSnippet(`${scheduled} Good morning! Here is your brief.`)).toBe("Good morning! Here is your brief.");
    expect(withoutSenderNoteSnippet(`…the brief. ${agent} Done.`)).toBe("…the brief. Done.");
    expect(withoutSenderNoteSnippet(`…typing in this chat.] Good morning! Here is your brief.`)).toBe("…Good morning! Here is your brief.");
    expect(withoutSenderNoteSnippet(`…"env:2" sent this message, not the user.] Ok.`)).toBe("…Ok.");
    expect(withoutSenderNoteSnippet(`…"scheduled-task:abc" sent this prompt, not the user typing in this chat.] Ok.`)).toBe("…Ok.");
    expect(withoutSenderNoteSnippet(`Here is your brief. [${NAME} Code: scheduled task "sch…`)).toBe("Here is your brief.…");
    expect(withoutSenderNoteSnippet(`Here is your brief. [${NAME} Co…`)).toBe("Here is your brief.…");
    expect(withoutSenderNoteSnippet(`…Here. ${linked} ${tools}…`)).toBe("…Here.…");
    // Nothing but the note: nothing to show (bot-kit's results then leave it out).
    expect(withoutSenderNoteSnippet(scheduled)).toBe("");
    expect(withoutSenderNoteSnippet(`…not the user.]`)).toBe("…");
  });

  it("leaves everything else byte-identical", () => {
    for (const text of [...BOTS_WORDS, "the quarterly report", "…see [1] a footnote…", "[x] done…", "a list [", "the docs [here…", "see […", "a [T…", `[${NAME} Code: something else]`, `…not the user] done`, `x${scheduled} y`, "…] a bracket of the Bot's own", "…t.] cut inside a word", `It said ${scheduled}… no`.replace(scheduled, `[${NAME} Code: other`)]) {
      expect(withoutSenderNoteSnippet(text)).toBe(text);
    }
  });

  // Every snippet T3's search can cut around a match (ThreadSearch `buildSearchSnippet`, whose
  // module can't load here: it starts at a word within 24 characters before the match, collapses
  // whitespace, keeps at most 238 characters, "…" where it cut), and from the start of the reply,
  // one cut at every length.
  it("removes every trace of the note from any snippet cut from such a reply", () => {
    const snippetsOf = (text: string) => {
      const out: Array<string> = [];
      for (let start = 0; start < text.length; start += 1) {
        if (start > 0 && !/\s/u.test(text[start - 1]!)) continue;
        const shown = text.slice(start).replace(/\s+/gu, " ").trim();
        const ends = start === 0 ? Array.from({ length: shown.length }, (_, index) => index + 1) : [Math.min(shown.length, 238)];
        for (const end of ends) out.push(`${start > 0 ? "…" : ""}${shown.slice(0, end)}${end < shown.length ? "…" : ""}`);
      }
      return out;
    };
    const before = "Here is what I found in the quarterly numbers for you.";
    const after = "Good morning! Revenue is up and the Lisbon trip is booked for Friday.";
    const fragments = [`${NAME} Code`, "sent this", "typing in this chat", "not the user", "scheduled-task", "linked environment", "came through"];
    const wrong: Array<string> = [];
    let checked = 0;
    for (const note of [scheduled, agent, linked, tools]) {
      const padded = Array.from({ length: 24 }, (_, count) => `${before}\n${"Detail line. ".repeat(count)}\n\n${note}\n\n${after}`);
      for (const text of [`${note}\n\n${after}`, `${before}\n\n${note}`, `${before} ${note} ${after}`, ...padded]) {
        for (const snippet of snippetsOf(text)) {
          const shown = withoutSenderNoteSnippet(snippet);
          // The reply's own words are all still there, whole or as cut.
          const lost = snippet.split(/[ …]/u).some((word) => word !== "" && !note.includes(word) && !shown.includes(word));
          if (lost || fragments.some((fragment) => shown.includes(fragment)) || shown.includes(`[${NAME}`) || /^[^[]*\]/u.test(shown)) wrong.push(`${snippet} -> ${shown}`);
          checked += 1;
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(checked).toBeGreaterThan(5_000);
  });
});


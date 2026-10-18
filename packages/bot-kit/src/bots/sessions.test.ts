import { describe, expect, it } from "vite-plus/test";

import { decodeBotSpec } from "../domain/index.ts";
import { renderBotFolder, renderPersonaFiles } from "./persona.ts";
import {
  changedSessionFiles,
  livePendingRestarts,
  loadsAtSessionStart,
  parsePendingRestarts,
  PENDING_RESTART_MAX_AGE_MS,
  restartBackoffMs,
  restartNote,
  restartState,
  threadBusyReason,
  SESSION_START_FILES,
  threadLooksQuiet,
  withoutPendingRestart,
  withPendingRestarts,
} from "./sessions.ts";

const raw = {
  specVersion: 1,
  id: "rc-main",
  version: "1.0.0",
  name: "RC Main",
  description: "QA Bot",
  avatar: { shape: "circle", color: "#4b9cf5" },
  persona: { soul: "Calm.", rules: "- Be brief." },
  provenance: { createdWith: "test" },
};
const spec = decodeBotSpec(raw);

describe("session-start files", () => {
  it("are CLAUDE.md and every file it imports (what Claude loads when a session starts)", () => {
    const claudeMd = renderPersonaFiles(spec)["CLAUDE.md"]!;
    const imports = [...claudeMd.matchAll(/^@(\S+)$/gm)].map((match) => match[1]);
    expect([...SESSION_START_FILES].toSorted()).toEqual(["CLAUDE.md", ...imports].toSorted());
    expect(loadsAtSessionStart("MEMORY.md")).toBe(true);
    expect(loadsAtSessionStart("./USER.md")).toBe(true);
    // The Bot reads notes and the first-run ritual with its tools, when it needs them.
    expect(loadsAtSessionStart("memory/trips.md")).toBe(false);
    expect(loadsAtSessionStart("BOOTSTRAP.md")).toBe(false);
    expect(loadsAtSessionStart("bot.json")).toBe(false);
    expect(loadsAtSessionStart("notes/MEMORY.md")).toBe(false);
  });

  it("changedSessionFiles: only session-start files whose contents differ from the recorded digests", () => {
    const before = renderBotFolder(spec);
    const generated = before.generated;
    const same = { "bot.json": before.files["bot.json"]!, ...renderPersonaFiles(spec) };
    expect(changedSessionFiles(generated, same)).toEqual([]);
    const edited = decodeBotSpec({ ...raw, persona: { soul: "Calm.", rules: "- Be brief.\n- End every reply with the word: Cheers." } });
    const next = { "bot.json": "{}", ...renderPersonaFiles(edited) };
    expect(changedSessionFiles(generated, next)).toEqual(["AGENTS.md"]);
    // No record (an adopted Bot): everything written that a session loads.
    expect(changedSessionFiles(null, next)).toEqual(["AGENTS.md", "CLAUDE.md", "IDENTITY.md", "SOUL.md"]);
  });
});

describe("pending restarts", () => {
  const entry = (threadId: string, since = "2026-10-15T18:00:00.000Z") => ({ environmentId: "env", threadId, slug: "rc-main", since });

  it("adds, replaces by thread and removes", () => {
    let list = withPendingRestarts([], [entry("a"), entry("b")]);
    list = withPendingRestarts(list, [entry("a", "2026-10-15T18:05:00.000Z")]);
    expect(list.map((item) => [item.threadId, item.since])).toEqual([
      ["b", "2026-10-15T18:00:00.000Z"],
      ["a", "2026-10-15T18:05:00.000Z"],
    ]);
    expect(withoutPendingRestart(list, { environmentId: "env", threadId: "b" }).map((item) => item.threadId)).toEqual(["a"]);
    expect(withoutPendingRestart(list, { environmentId: "other", threadId: "b" })).toBe(list);
    // A restart that began before a newer save of the thread leaves the newer entry alone.
    expect(withoutPendingRestart(list, { environmentId: "env", threadId: "a", since: "2026-10-15T18:00:00.000Z" })).toBe(list);
    expect(withoutPendingRestart(list, { environmentId: "env", threadId: "a", since: "2026-10-15T18:05:00.000Z" }).map((item) => item.threadId)).toEqual(["b"]);
  });

  it("forgets entries older than the cap (T3 has ended that session on its own by then)", () => {
    const now = Date.parse("2026-10-15T18:00:00.000Z");
    expect(PENDING_RESTART_MAX_AGE_MS).toBe(6 * 3_600_000);
    const list = [entry("old", "2026-10-15T11:59:59.999Z"), entry("new", "2026-10-15T17:59:00.000Z"), entry("bad", "never")];
    expect(livePendingRestarts(list, now).map((item) => item.threadId)).toEqual(["new"]);
    const fresh = [entry("new", "2026-10-15T18:00:00.000Z")];
    expect(livePendingRestarts(fresh, now)).toBe(fresh);
    // A thread still busy after the cap keeps its entry (its old session is still in use).
    expect(livePendingRestarts(list, now, (item) => item.threadId === "old").map((item) => item.threadId)).toEqual(["old", "new"]);
  });

  it("parses only well-formed stored entries", () => {
    expect(parsePendingRestarts(null)).toEqual([]);
    expect(parsePendingRestarts({ threadId: "a" })).toEqual([]);
    expect(parsePendingRestarts([entry("a"), { threadId: "b" }, { ...entry("c"), extra: 1 }, "x"])).toEqual([entry("a"), entry("c")]);
    // The saving tab's id is kept (Codex Bots without Web Locks), anything else in its place is not.
    expect(parsePendingRestarts([{ ...entry("d"), tab: "t1" }, { ...entry("e"), tab: 5 }])).toEqual([{ ...entry("d"), tab: "t1" }, entry("e")]);
  });

  it("a shell row looks quiet with no run in use, none about to start and no background work", () => {
    expect(threadLooksQuiet({ activeRunId: null, activityRunStatus: null })).toBe(true);
    expect(threadLooksQuiet({ activeRunId: null, activityRunStatus: null, status: "completed", backgroundTasks: 0 })).toBe(true);
    expect(threadBusyReason({ activeRunId: "run-1", activityRunStatus: "running" })).toBe("run");
    expect(threadBusyReason({ activeRunId: null, activityRunStatus: "waiting" })).toBe("run");
    expect(threadBusyReason({ activeRunId: null, activityRunStatus: null, status: "queued" })).toBe("queued");
    // A background command (a dev server) T3 doesn't count as activity still holds the session.
    expect(threadBusyReason({ activeRunId: null, activityRunStatus: null, status: "completed", backgroundTasks: 1 })).toBe("background");
  });

  it("backs off after each busy answer, from 3 s doubling to 5 minutes", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 30].map(restartBackoffMs)).toEqual([3_000, 6_000, 12_000, 24_000, 48_000, 96_000, 192_000, 300_000, 300_000]);
  });
});

describe("restartNote", () => {
  it("says when the Bot sees the edit", () => {
    expect(restartNote(null)).toBeNull();
    expect(restartNote({ applied: 1, waiting: 0 })).toBe("applies from its next turn");
    expect(restartNote({ applied: 0, waiting: 0 })).toBe("applies from its next turn");
    expect(restartNote({ applied: 1, waiting: 1, failed: 1 })).toBe("applies once it finishes what it's doing");
    expect(restartNote({ applied: 0, waiting: 1, background: 1, failed: 0 })).toBe("applies once the work it left running in the background ends");
    expect(restartState({ applied: 0, waiting: 1, background: 1 })).toBe("background");
    // T3 couldn't be reached: not "busy", and not applied either.
    expect(restartNote({ applied: 0, waiting: 0, failed: 1 })).toBe("applies once its session can be restarted (OpenBots keeps trying)");
    expect([restartState(null), restartState({ applied: 1, waiting: 0 }), restartState({ applied: 0, waiting: 1 }), restartState({ applied: 0, waiting: 0, failed: 1 })]).toEqual(["none", "applied", "waiting", "retrying"]);
  });
});

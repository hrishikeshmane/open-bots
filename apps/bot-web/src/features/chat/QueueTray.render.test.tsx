/**
 * The queue tray's lines: yours offer Send now; a routine's fire and another agent's message read
 * as theirs and don't (Send now would push their words into your run). Another agent's line is its
 * first readable line, never a raw `<handoff-…>` envelope (research 29 WP12, arena E).
 */
import { handoffEnvelope } from "@open-bots/bot-kit/handoffs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { QueueTray, queueHeldAfter } from "./QueueTray";

const ENVELOPE = handoffEnvelope({ nonce: "5b1e09aa", id: "h1", from: { name: "Chief of Staff", botId: "chief" }, task: "Draft a reply to Dana.", context: "", files: [], reply: true });

const tray = (messages: ReadonlyArray<Record<string, unknown>>, steerBlocked = false) =>
  renderToStaticMarkup(
    <QueueTray
      steerBlocked={steerBlocked}
      onCancel={() => {}}
      onResume={() => {}}
      onSteer={() => {}}
      queue={{ messages: messages.map((message, index) => ({ runId: `r${index}`, messageId: `m${index}`, text: "", ...message })) as never, held: false, canPromoteToSteer: true }}
      routineTitles={new Map([["task-1", "Morning brief"]])}
    />,
  );
const rows = (html: string) => html.split('<div class="flex min-w-0 items-center gap-2').slice(1);

describe("QueueTray", () => {
  it("offers Send now on your own queued message only", () => {
    const [mine, routine, agent] = rows(tray([{ text: "Also check the logs", createdBy: "user", creationSource: "web" }, { text: "Brief me", scheduledTaskId: "task-1" }, { text: ENVELOPE, createdBy: "agent" }]));
    expect(mine).toContain("Send now");
    expect(routine).toContain("Morning brief");
    expect(routine).not.toContain("Send now");
    expect(agent).toContain('data-sender="agent"');
    expect(agent).not.toContain("Send now");
  });

  it("names another agent's message and shows its words, never the envelope's tags", () => {
    const [agent] = rows(tray([{ text: ENVELOPE, senderThreadId: "t-chief" }]));
    expect(agent).toContain("Another agent");
    expect(agent).toContain("A handoff from Chief of Staff, another of your owner&#x27;s Bots.");
    expect(agent).not.toMatch(/&lt;handoff-|handoff-5b1e09aa/u);
  });

  it("says a routine's fire waits for your answer while a card holds the chat, never 'after the current reply' (qa-fresh Q-04)", () => {
    const [behindCard] = rows(tray([{ text: "Brief me", scheduledTaskId: "task-1" }], true));
    expect(behindCard).toContain("Morning brief");
    expect(behindCard).toContain("waits for your answer, then runs");
    expect(behindCard).not.toContain("current reply");
    const [behindWork] = rows(tray([{ text: "Brief me", scheduledTaskId: "task-1" }]));
    expect(behindWork).toContain("runs next, after the current reply");
  });

  it("says a routine queued behind a paused queue runs once you resume, never 'after the current reply'", () => {
    // Two routines due together while signed out: the first fails, the second waits in a queue
    // T3 holds after the failure, and no reply is working.
    const paused = renderToStaticMarkup(<QueueTray heldAfter="error" onCancel={() => {}} onResume={() => {}} onSteer={() => {}} queue={{ messages: [{ runId: "r0", messageId: "m0", text: "Brief me", scheduledTaskId: "task-1" }] as never, held: true, canPromoteToSteer: false }} routineTitles={new Map([["task-1", "Morning brief"]])} />);
    const [routine] = rows(paused);
    expect(routine).toContain("Morning brief");
    expect(routine).toContain("runs once you resume");
    expect(routine).not.toContain("current reply");
  });

  // H8: T3 holds the queue after a reply fails too, not only after Stop; the tray says which.
  it("shows a queued message's files by name, never the [file] lines the Bot reads", () => {
    const [one, two, only] = rows(
      tray([
        { text: "Here is a file\n\n[file] inbox/notes.txt · Text · 3.9 MB", createdBy: "user", creationSource: "web" },
        { text: "Both\n\n[file] inbox/a.pdf · PDF · 1 KB\n[file] inbox/b.csv · CSV · 2 KB", createdBy: "user", creationSource: "web" },
        { text: "[file] inbox/photo.png · Image · 3 KB", createdBy: "user", creationSource: "web" },
      ]),
    );
    for (const row of [one, two, only]) expect(row).not.toContain("[file]");
    expect(one).toContain("Here is a file");
    expect(one).toContain("notes.txt");
    expect(two).toContain("2 files");
    expect(only).toContain("photo.png");
  });

  it("says what paused a held queue: a Stop, a reply that failed, or a restart", () => {
    const held = (heldAfter: "stop" | "error" | "restart") =>
      renderToStaticMarkup(<QueueTray heldAfter={heldAfter} onCancel={() => {}} onResume={() => {}} onSteer={() => {}} queue={{ messages: [{ runId: "r0", messageId: "m0", text: "Then B", createdBy: "user", creationSource: "web" }] as never, held: true, canPromoteToSteer: false }} />);
    expect(held("error")).toContain("Paused after an error · 1 queued");
    expect(held("error")).not.toContain("Stop");
    expect(held("stop")).toContain("Paused after Stop · 1 queued");
    expect(queueHeldAfter([{ status: "completed" }, { status: "failed" }, { status: "queued" }])).toBe("error");
    expect(queueHeldAfter([{ status: "failed" }, { status: "interrupted" }, { status: "queued" }])).toBe("stop");
    expect(queueHeldAfter([])).toBe("stop");
    // A restart's recovery ends the run `cancelled`: nobody pressed Stop.
    expect(queueHeldAfter([{ status: "completed" }, { status: "cancelled" }, { status: "queued" }])).toBe("restart");
    expect(held("restart")).toContain("Paused when OpenBots restarted · 1 queued");
    expect(held("restart")).not.toContain("Stop");
  });

  it("a message sent as OpenBots stopped, held once it is back with no run cut: a restart, not a Stop", () => {
    const runs = [
      { status: "completed", requestedAt: "2026-12-16T23:06:08.746Z" },
      { status: "queued", requestedAt: "2026-12-16T23:19:04.950Z" },
    ];
    // The server started after the message was sent: its recovery holds the queue.
    expect(queueHeldAfter(runs, "2026-12-16T23:19:20.000Z")).toBe("restart");
    // Sent after the server started (a Stop between runs holds it too), or the start unknown: a Stop.
    expect(queueHeldAfter(runs, "2026-12-16T23:00:00.000Z")).toBe("stop");
    expect(queueHeldAfter(runs, null)).toBe("stop");
    // A run a Stop cut stays a Stop, whenever the server started.
    expect(queueHeldAfter([{ status: "interrupted", requestedAt: "2026-12-16T23:06:08.746Z" }, ...runs.slice(1)], "2026-12-16T23:19:20.000Z")).toBe("stop");
  });
});

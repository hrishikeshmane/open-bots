import { describe, expect, it } from "vite-plus/test";

import { latestRunCompletion, samePreview, toThreadPreview } from "./threadView.ts";

const message = (overrides: Record<string, unknown>) => ({
  id: "m",
  role: "assistant",
  text: "Hello",
  createdBy: "agent",
  streaming: false,
  updatedAt: "2026-10-14T07:42:00.000Z",
  ...overrides,
});

describe("toThreadPreview", () => {
  it("takes the newest non-empty user or assistant message", () => {
    const preview = toThreadPreview({
      messages: [message({ text: "Older" }), message({ id: "m2", role: "assistant", text: "Archived 14 newsletters" }), message({ role: "system", text: "compacted" }), message({ text: "   " })],
    } as never);
    expect(preview).toEqual({ messageId: "m2", role: "assistant", text: "Archived 14 newsletters", at: "2026-10-14T07:42:00.000Z", fromUser: false, streaming: false });
  });

  it("a reply that repeats the server's sender line previews without it (people never read its name)", () => {
    const name = ["T", "3"].join("");
    const note = `[${name} Code: scheduled task "scheduled-task:abc" sent this prompt, not the user typing in this chat.]`;
    expect(toThreadPreview({ messages: [message({ text: `${note}\n\nYour brief is ready.` })] } as never)?.text).toBe("Your brief is ready.");
    // Only the line: nothing else to show, so the message before it is the preview.
    expect(toThreadPreview({ messages: [message({ id: "m1", text: "Earlier" }), message({ id: "m2", text: note })] } as never)?.messageId).toBe("m1");
  });

  it("tells two messages apart by id even when they read the same", () => {
    const a = toThreadPreview({ messages: [message({ id: "m1" })] } as never);
    const b = toThreadPreview({ messages: [message({ id: "m2" })] } as never);
    expect(samePreview(a, b)).toBe(false);
  });

  it("tells the person's messages from routine and agent ones that use the user role", () => {
    expect(toThreadPreview({ messages: [message({ role: "user", createdBy: "user", text: "Send it." })] } as never)?.fromUser).toBe(true);
    expect(toThreadPreview({ messages: [message({ role: "user", createdBy: "system", text: "Morning scan" })] } as never)?.fromUser).toBe(false);
  });

  it("skips queued messages: they are not sent yet (QA-025)", () => {
    // /script slow, two messages queued, then Stop: "Paused after Stop · 2 queued".
    const projection = {
      messages: [
        message({ id: "m1", role: "user", createdBy: "user", text: "/script slow" }),
        message({ id: "m2", role: "assistant", text: "Comparing the venues now; this takes a while." }),
        message({ id: "m3", role: "user", createdBy: "user", text: "queued A: summarize" }),
        message({ id: "m4", role: "user", createdBy: "user", text: "queued B: second" }),
      ],
      runs: [
        { id: "r1", status: "interrupted", userMessageId: "m1" },
        { id: "r2", status: "queued", userMessageId: "m3", queueHeld: true },
        { id: "r3", status: "queued", userMessageId: "m4", queueHeld: true },
      ],
    };
    expect(toThreadPreview(projection as never)).toMatchObject({ role: "assistant", text: "Comparing the venues now; this takes a while." });
    // Once a queued run starts, its message is sent.
    const started = { ...projection, runs: projection.runs.map((run) => (run.id === "r2" ? { ...run, status: "running" } : run)) };
    expect(toThreadPreview(started as never)).toMatchObject({ role: "user", text: "queued A: summarize", fromUser: true });
  });

  it("never previews a prompt the server wrote for the model: its restart prompt or its own /compact (Q-31)", () => {
    const cut = message({ id: "m1", role: "assistant", text: "Here is the first half of the essay" });
    const restart = message({ id: "m2", role: "user", createdBy: "agent", creationSource: "server", text: "Continue where you left off. Your last turn was cut short, so a command…" });
    expect(toThreadPreview({ messages: [cut, restart] } as never)).toMatchObject({ messageId: "m1", text: "Here is the first half of the essay" });
    const reply = message({ id: "m3", role: "assistant", text: "And the second half." });
    expect(toThreadPreview({ messages: [cut, restart, reply] } as never)).toMatchObject({ messageId: "m3" });
    expect(toThreadPreview({ messages: [cut, message({ id: "m4", role: "user", createdBy: "agent", creationSource: "server", text: "/compact" })] } as never)).toMatchObject({ messageId: "m1" });
    // Another chat's message, a channel's or a handoff's the server delivers is someone's words.
    expect(toThreadPreview({ messages: [cut, message({ id: "m5", role: "user", createdBy: "agent", creationSource: "server", senderThreadId: "t-2", text: "From the other Bot" })] } as never)).toMatchObject({ messageId: "m5" });
    expect(toThreadPreview({ messages: [cut, message({ id: "m6", role: "user", createdBy: "user", creationSource: "server", text: "From Slack" })] } as never)).toMatchObject({ messageId: "m6" });
  });

  it("is null without messages and cuts long texts", () => {
    expect(toThreadPreview({ messages: [] } as never)).toBeNull();
    expect(toThreadPreview({ messages: [message({ text: "x".repeat(5_000) })] } as never)?.text).toHaveLength(2_000);
  });

  it("compares previews by what they read", () => {
    const a = toThreadPreview({ messages: [message({})] } as never);
    const b = toThreadPreview({ messages: [message({})] } as never);
    expect(a).not.toBe(b);
    expect(samePreview(a, b)).toBe(true);
    expect(samePreview(a, null)).toBe(false);
    expect(samePreview(null, null)).toBe(true);
  });
});

describe("latestRunCompletion", () => {
  it("is the newest completion of any run, not the last run's (a queued message cancelled while the reply before it worked)", () => {
    // /script slow, a message queued, × on it: the queued run is listed last and ended first.
    const runs = [
      { id: "r1", status: "completed", completedAt: "2026-12-16T23:20:09.000Z" },
      { id: "r2", status: "cancelled", completedAt: "2026-12-16T23:20:04.000Z" },
    ];
    expect(latestRunCompletion(runs)).toBe(Date.parse("2026-12-16T23:20:09.000Z"));
    const running = [{ id: "r1", status: "running", completedAt: null }];
    expect(latestRunCompletion(running)).toBe(-Infinity);
  });
});

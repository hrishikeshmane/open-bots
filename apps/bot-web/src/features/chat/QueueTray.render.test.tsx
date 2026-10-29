/**
 * The queue tray's lines: yours offer Steer now; a routine's fire and another agent's message read
 * as theirs and don't (Steer now would push their words into your run). Another agent's line is its
 * first readable line, never a raw `<handoff-…>` envelope (research 29 WP12, arena E).
 */
import { handoffEnvelope } from "@open-bots/bot-kit/handoffs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { QueueTray } from "./QueueTray";

const ENVELOPE = handoffEnvelope({ nonce: "5b1e09aa", id: "h1", from: { name: "Chief of Staff", botId: "chief" }, task: "Draft a reply to Dana.", context: "", files: [], reply: true });

const tray = (messages: ReadonlyArray<Record<string, unknown>>) =>
  renderToStaticMarkup(
    <QueueTray
      onCancel={() => {}}
      onResume={() => {}}
      onSteer={() => {}}
      queue={{ messages: messages.map((message, index) => ({ runId: `r${index}`, messageId: `m${index}`, text: "", ...message })) as never, held: false, canPromoteToSteer: true }}
      routineTitles={new Map([["task-1", "Morning brief"]])}
    />,
  );
const rows = (html: string) => html.split('<div class="flex min-w-0 items-center gap-2').slice(1);

describe("QueueTray", () => {
  it("offers Steer now on your own queued message only", () => {
    const [mine, routine, agent] = rows(tray([{ text: "Also check the logs", createdBy: "user", creationSource: "web" }, { text: "Brief me", scheduledTaskId: "task-1" }, { text: ENVELOPE, createdBy: "agent" }]));
    expect(mine).toContain("Steer now");
    expect(routine).toContain("Morning brief");
    expect(routine).not.toContain("Steer now");
    expect(agent).toContain('data-sender="agent"');
    expect(agent).not.toContain("Steer now");
  });

  it("names another agent's message and shows its words, never the envelope's tags", () => {
    const [agent] = rows(tray([{ text: ENVELOPE, senderThreadId: "t-chief" }]));
    expect(agent).toContain("Another agent");
    expect(agent).toContain("A handoff from Chief of Staff, another of your owner&#x27;s Bots.");
    expect(agent).not.toMatch(/&lt;handoff-|handoff-5b1e09aa/u);
  });
});

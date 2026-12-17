// @vitest-environment jsdom
/**
 * A chat's failed calls whose result the wire left out are read once, newest first and bounded,
 * and only the ones Claude Code refused before they started come back (their steps say "Couldn't").
 */
import type { ChatItem } from "@open-bots/t3-adapter";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../connection/client", () => ({ t3: { thread: { getItem: {} } } }));
vi.mock("../../lib/commands", () => ({ runCommand: async () => ({ ok: false, error: "not in this test" }) }));

const { callsToRead, READ_AT_MOST, useNeverRan } = await import("./useNeverRan");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const command = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, kind: "command", status: "failed", command: "touch x", program: "touch", exitCode: null, failed: true, outputOmitted: true, workspacePreparation: false, ...extra }) as unknown as ChatItem;
const tool = (id: string, extra: Record<string, unknown> = {}) => ({ id, kind: "tool", status: "failed", toolName: "Read", outputFailed: true, outputOmitted: true, ...extra }) as unknown as ChatItem;

describe("callsToRead", () => {
  it("reads only settled failed calls whose result the wire left out and that have no exit code", () => {
    const items = [
      command("ran-failed", { exitCode: 3 }),
      command("ok", { status: "completed", failed: false }),
      command("running", { status: "running" }),
      command("no-output", { outputOmitted: false }),
      command("known", { neverRan: true }),
      command("candidate"),
      tool("tool-ok", { status: "completed", outputFailed: false }),
      tool("tool-candidate"),
    ];
    expect(callsToRead(items)).toEqual(["tool-candidate", "candidate"]);
  });
  it("reads the newest first, at most a bound per chat", () => {
    const many = Array.from({ length: READ_AT_MOST + 5 }, (_, index) => command(`c${index}`));
    const read = callsToRead(many);
    expect(read).toHaveLength(READ_AT_MOST);
    expect(read[0]).toBe(`c${READ_AT_MOST + 4}`);
  });
});

describe("useNeverRan", () => {
  it("asks once per call and keeps only the ones the full item says never ran", async () => {
    const asked: Array<string> = [];
    const full: Record<string, ChatItem | null> = { refused: command("refused", { neverRan: true }), ran: command("ran"), gone: null };
    const read = async (itemId: string) => {
      asked.push(itemId);
      return full[itemId] ?? null;
    };
    let seen: ReadonlySet<string> | null = null;
    const Probe = (props: { items: ReadonlyArray<ChatItem> }) => {
      seen = useNeverRan({ items: props.items } as never, "env" as never, "thread" as never, read);
      return null;
    };
    const element = document.createElement("div");
    const root = createRoot(element);
    const items = [command("ran"), command("refused"), command("gone")];
    await act(async () => root.render(createElement(Probe, { items })));
    await act(async () => {});
    expect([...(seen ?? [])]).toEqual(["refused"]);
    // A later update of the same chat asks nothing again.
    await act(async () => root.render(createElement(Probe, { items: [...items, command("ok", { status: "completed", failed: false })] })));
    await act(async () => {});
    expect(asked.toSorted()).toEqual(["gone", "ran", "refused"]);
    await act(async () => root.unmount());
  });
});

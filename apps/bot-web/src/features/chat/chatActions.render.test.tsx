// @vitest-environment jsdom
/**
 * A chat's own `/` menu, from what the chat knows (chatActions, the seam ChatView spreads into
 * useComposerExtras): where the server starts fresh contexts and the Bot's model can tidy up, the
 * provider's own /clear and /compact never show, whether or not ours can run this moment.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { chatActions } from "./chatActions";
import { useComposerExtras } from "./composerExtras";

vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ setDetailsOpen: () => undefined, commandContext: { navigate: () => undefined } }) }));
vi.mock("../../connection/client", () => ({ t3: { attachments: {} } }));
vi.mock("../../connection/hooks", () => ({ useServerInfo: () => null }));
vi.mock("../../lib/commands", () => ({ runCommand: vi.fn() }));
vi.mock("../connectors/dialogStore", () => ({ openConnectApps: () => undefined }));
vi.mock("../details/intents", () => ({ requestRoutineDialog: () => undefined }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const commands = { slashCommands: [{ name: "clear", description: "Start a new session with empty context" }, { name: "compact", description: "Summarize the conversation" }, { name: "goal", description: "Set a goal" }], skills: [] };
const claude = { instanceId: "claude-bots", supportsCompact: true };
const idle = { working: false };
const empty = { activity: idle, pending: { approvals: [], questions: [] }, items: [] } as never;
const answered = { activity: idle, pending: { approvals: [], questions: [] }, items: [{ kind: "user" }, { kind: "assistant" }] } as never;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

function menu(input: Partial<Parameters<typeof chatActions>[0]>): ReadonlyArray<string> {
  const actions = chatActions({ freshContext: true, archived: false, offline: false, chat: empty, provider: claude, startFresh: () => undefined, tidyUp: () => undefined, ...input });
  let seen: ReadonlyArray<string> = [];
  function Probe() {
    seen = useComposerExtras({ environmentId: "env" as never, botSlug: null, provider: commands as never, ...actions }).commands.map((item) => item.label);
    return null;
  }
  root = createRoot(document.createElement("div"));
  act(() => root!.render(createElement(Probe)));
  return seen;
}

describe("a Claude Bot's chat menu", () => {
  it("empty: neither Start fresh nor Tidy up can run yet, and the provider's /clear and /compact don't stand in for them", () => {
    expect(menu({ chat: empty })).toEqual(["/goal"]);
  });

  it("after an answer: Start fresh and Tidy up, once each", () => {
    expect(menu({ chat: answered })).toEqual(["Start fresh", "Tidy up", "/goal"]);
  });

  it("archived or offline: ours can't run, and theirs still stay hidden", () => {
    expect(menu({ chat: answered, offline: true })).toEqual(["Start fresh", "/goal"]);
    expect(menu({ chat: answered, archived: true })).toEqual(["/goal"]);
  });

  it("a server without fresh contexts, and a model that can't tidy up, keep the provider's own", () => {
    expect(menu({ chat: answered, freshContext: false, provider: { instanceId: "codex", supportsCompact: false } })).toEqual(["/clear", "/compact", "/goal"]);
  });
});

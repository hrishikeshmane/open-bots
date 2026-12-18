// @vitest-environment jsdom
/**
 * The `/` menu's items: this chat's own actions first, then the provider's commands without the
 * ones OpenBots names itself (Start fresh for `/clear`, Tidy up for `/compact`), whether or not
 * those can run this moment.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { useComposerExtras } from "./composerExtras";

vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ setDetailsOpen: () => undefined, commandContext: { navigate: () => undefined } }) }));
vi.mock("../../connection/client", () => ({ t3: { attachments: {} } }));
vi.mock("../../connection/hooks", () => ({ useServerInfo: () => null }));
vi.mock("../../lib/commands", () => ({ runCommand: vi.fn() }));
vi.mock("../connectors/dialogStore", () => ({ openConnectApps: () => undefined }));
vi.mock("../details/intents", () => ({ requestRoutineDialog: () => undefined }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const provider = { slashCommands: [{ name: "clear", description: "Start a new session with empty context" }, { name: "compact", description: "Summarize the conversation" }, { name: "goal", description: "Set a goal" }], skills: [] };

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

function labels(input: { readonly onStartFresh: (() => void) | null; readonly onTidyUp: (() => void) | null; readonly offers: { readonly startFresh: boolean; readonly tidyUp: boolean } }): ReadonlyArray<string> {
  let seen: ReadonlyArray<string> = [];
  function Probe() {
    seen = useComposerExtras({ environmentId: "env" as never, botSlug: null, provider: provider as never, ...input }).commands.map((item) => item.label);
    return null;
  }
  root = createRoot(document.createElement("div"));
  act(() => root!.render(createElement(Probe)));
  return seen;
}

describe("the / menu", () => {
  it("lists Start fresh and Tidy up, never the provider's /clear and /compact beside them", () => {
    expect(labels({ onStartFresh: () => undefined, onTidyUp: () => undefined, offers: { startFresh: true, tidyUp: true } })).toEqual(["Start fresh", "Tidy up", "/goal"]);
  });

  it("in a chat with nothing to clear or tidy yet, lists neither theirs nor ours", () => {
    expect(labels({ onStartFresh: null, onTidyUp: null, offers: { startFresh: true, tidyUp: true } })).toEqual(["/goal"]);
  });

  it("keeps a provider's command where this chat has no word of its own for it", () => {
    expect(labels({ onStartFresh: null, onTidyUp: null, offers: { startFresh: false, tidyUp: false } })).toEqual(["/clear", "/compact", "/goal"]);
    expect(labels({ onStartFresh: null, onTidyUp: null, offers: { startFresh: false, tidyUp: true } })).toEqual(["/clear", "/goal"]);
    expect(labels({ onStartFresh: null, onTidyUp: null, offers: { startFresh: true, tidyUp: false } })).toEqual(["/compact", "/goal"]);
  });
});

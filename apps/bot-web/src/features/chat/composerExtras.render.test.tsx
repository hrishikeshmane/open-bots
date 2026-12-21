// @vitest-environment jsdom
/**
 * The `/` menu's items: this chat's own actions first, then the provider's commands without the
 * ones OpenBots names itself (Start fresh for `/clear`, Tidy up for `/compact`), whether or not
 * those can run this moment, and without Claude Code's commands that write a file outside the chat,
 * print a home or internal path, or change the Bot's own instructions.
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

const provider = { driver: "claudeAgent", slashCommands: [{ name: "clear", description: "Start a new session with empty context" }, { name: "compact", description: "Summarize the conversation" }, { name: "goal", description: "Set a goal" }], skills: [] };

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

function items(input: { readonly onStartFresh: (() => void) | null; readonly onTidyUp: (() => void) | null; readonly offers: { readonly startFresh: boolean; readonly tidyUp: boolean } }, from: object = provider): ReadonlyArray<{ readonly id: string; readonly label: string }> {
  let seen: ReadonlyArray<{ readonly id: string; readonly label: string }> = [];
  function Probe() {
    seen = useComposerExtras({ environmentId: "env" as never, botSlug: null, provider: from as never, ...input }).commands.map((item) => ({ id: item.id, label: item.label }));
    return null;
  }
  root = createRoot(document.createElement("div"));
  act(() => root!.render(createElement(Probe)));
  return seen;
}

const labels = (input: Parameters<typeof items>[0], from?: object) => items(input, from).map((item) => item.label);

/** A Claude Bot's chat as measured: Claude Code lists its built-in commands and bundled skills as commands. */
const claude = (...names: ReadonlyArray<string>) => ({ driver: "claudeAgent", slashCommands: ["goal", ...names].map((name) => ({ name })), skills: [] });
const plain = { onStartFresh: null, onTidyUp: null, offers: { startFresh: false, tidyUp: false } };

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

  it("never lists Claude Code's commands that write a file outside the chat", () => {
    // A heap snapshot in the server's home; a debug log and a usage report in the Bots' Claude home;
    // the Claude settings every Bot shares; the Bot folder's settings.local.json.
    expect(labels(plain, claude("heapdump", "debug", "insights", "config", "autocompact", "output-style"))).toEqual(["/goal"]);
  });

  it("never lists Claude Code's commands that print a home or internal path", () => {
    expect(labels(plain, claude("context", "agents"))).toEqual(["/goal"]);
  });

  it("never lists Claude Code's commands that change the Bot's own instructions or settings", () => {
    expect(labels(plain, claude("init", "doctor", "update-config", "fewer-permission-prompts", "auto-mode-setup", "run-skill-generator", "plugin-authoring"))).toEqual(["/goal"]);
  });

  it("keeps a person's skill that shares a name with an unlisted command, and the same name from another provider", () => {
    expect(items(plain, { ...claude("init"), skills: [{ name: "init", description: "My own setup notes" }] })).toEqual([
      { id: "prompt:command:goal", label: "/goal" },
      { id: "prompt:skill:init", label: "/init" },
    ]);
    expect(labels(plain, { driver: "codex", slashCommands: [{ name: "init" }], skills: [] })).toEqual(["/init"]);
  });
});

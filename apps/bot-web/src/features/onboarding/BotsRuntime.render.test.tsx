// @vitest-environment jsdom
/**
 * Settings › Usage & providers before setup speaks plain words (QA alpha.13, shot 10): the Bots' settings
 * file path and the instance names under a warning wait behind Details.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../connection/launcher", () => ({ setBotsOptions: async () => ({ ok: true }) }));

const { SettingsFilePanel } = await import("./BotsRuntime");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});

const PATH = "/home/sam/.openbots/claude-bots/settings.json";
const info = {
  settingsPath: PATH,
  droppedSettings: [],
  unvalidatedSettingsKeys: [],
  problems: [],
  builtInInstances: [],
  textGeneration: { instanceId: "claude-bots", model: null, botsInstance: true, pinned: true, projectOverrides: [], warning: "The server's text generation instance \"claude-bots\" is not set up yet.", reason: "missing" },
};

describe("SettingsFilePanel", () => {
  it("shows plain words first; the path and names only behind Details", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(createElement(SettingsFilePanel, { info: info as never })));
    expect(host.textContent).not.toContain(PATH);
    expect(host.textContent).not.toMatch(/claude-bots|instance|chat server/);
    expect(host.querySelector("[data-testid=readiness-warning]")?.textContent).toContain("Chat titles wait until your Bots are set up");
    await act(async () => host!.querySelector<HTMLButtonElement>("[data-testid=settings-file-details]")!.click());
    expect(host.querySelector("[data-testid=settings-file-path]")?.textContent).toBe(PATH);
    expect(host.textContent).toContain("claude-bots");
  });
});

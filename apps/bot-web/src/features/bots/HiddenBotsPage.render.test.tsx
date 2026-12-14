// @vitest-environment jsdom
/**
 * Hidden Bots (QA a-12): each row is the Bot's name and what it does (else its role), never its
 * folder's slug, which nobody reads.
 */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const placement = { hidden: true, pinned: false, section: "", label: "" };
const record = (slug: string, name: string, description: string, label?: string) => ({
  slug,
  spec: { name, description, avatar: { shape: "blob", color: "blue" }, ...(label ? { label } : {}) },
  state: { placement },
});
const state = { records: [] as Array<ReturnType<typeof record>> };

vi.mock("../../lib/bots", () => ({
  useBotDirectory: () => ({ status: "ready", environmentId: "env", root: "/bots", records: state.records, taken: [] }),
  placeBot: async () => ({ ok: true }),
}));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => null, useIsPhoneCredential: () => false }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ openPalette: () => undefined }) }));
vi.mock("../../app/shell/PageHeader", () => ({
  PageHeader: (props: { readonly title: string }) => createElement("h1", null, props.title),
  PageBody: (props: { readonly children?: ReactNode }) => createElement("main", null, props.children),
}));
vi.mock("./parts", () => ({ DirectoryGate: (props: { readonly children?: ReactNode }) => createElement("div", null, props.children) }));
vi.mock("./Avatar", () => ({ BotAvatar: () => createElement("span", { "data-avatar": "" }) }));
vi.mock("@tanstack/react-router", () => ({ Link: (props: { readonly children?: ReactNode }) => createElement("a", null, props.children) }));

const { HiddenBotsPage } = await import("./HiddenBotsPage");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function rows() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(HiddenBotsPage)));
  return [...host.querySelectorAll("[data-testid=hidden-bot-row]")].map((row) => row.querySelector("[data-testid=hidden-bot-line]")?.textContent ?? null);
}

describe("Hidden Bots", () => {
  it("shows what each Bot does, else its role, and never its slug (QA a-12)", async () => {
    state.records = [record("fox", "Fox Renamed", ""), record("pip", "Pip", "Plans meals for the week"), record("ana", "Ana", "  ", "Researcher")];
    expect(await rows()).toEqual([null, "Plans meals for the week", "Researcher"]);
    expect(host!.textContent).not.toMatch(/\bfox\b/);
  });
});

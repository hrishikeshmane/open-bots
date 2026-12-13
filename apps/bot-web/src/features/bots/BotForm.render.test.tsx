// @vitest-environment jsdom
/**
 * The Bot form's limits are shown before they bite (qa-2 a-05, a-11): a quiet count by the label
 * once a field nears its limit, a line when an input stops taking characters, and a too-long
 * Rules paste said in words with the limit and its length, never the validator's.
 */
import { validateDraft, type BotDraft } from "@open-bots/bot-kit/bots";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../connection/control", () => ({ launcherControlClient: () => null, useIsPhoneCredential: () => false }));

const { BotForm } = await import("./BotForm");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const draft = (patch: Partial<BotDraft>): BotDraft => ({
  name: "Scout",
  description: "",
  rules: "Be brief.",
  soul: "",
  avatar: { shape: "circle", color: "blue" },
  role: "",
  tag: "",
  section: "",
  pinned: false,
  model: { instanceId: "claude-bots", model: "claude-sonnet-5-5" },
  ...patch,
});

async function show(value: BotDraft, part: "profile" | "instructions") {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<BotForm draft={value} issues={validateDraft(value)} onChange={() => {}} part={part} providers={[]} sections={[]} />));
  return host;
}
const text = (testId: string) => host!.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;

describe("the Bot form's limits (qa-2 a-05, a-11)", () => {
  it("counts a role as it nears 24 characters, and says where it stops", async () => {
    await show(draft({ role: "Inbox" }), "profile");
    expect(text("bot-role-count")).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    await show(draft({ role: "A very long role that" }), "profile");
    expect(text("bot-role-count")).toBe("21 / 24");
    await act(async () => root!.unmount());
    host!.remove();
    const full = await show(draft({ role: "A very long role that ke" }), "profile");
    expect(text("bot-role-count")).toBe("24 / 24");
    expect(full.textContent).toContain("Roles stop at 24 characters.");
  });

  it("counts Rules near 20,000, and a too-long paste says the limit and its length", async () => {
    await show(draft({ rules: "r".repeat(16_500) }), "instructions");
    expect(text("bot-rules-count")).toBe("16,500 / 20,000");
    await act(async () => root!.unmount());
    host!.remove();
    const over = await show(draft({ rules: "r".repeat(20_030) }), "instructions");
    expect(text("bot-rules-count")).toBe("20,030 / 20,000");
    const alert = over.querySelector("[role=alert]")?.textContent;
    expect(alert).toBe("Rules can be 20,000 characters at most; this is 20,030.");
    expect(over.textContent).not.toContain("Expected a value");
  });
});

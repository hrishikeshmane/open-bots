/** Hide says what happened (QA Q-16): "Hid Ana", with Undo that shows it again. */
import { describe, expect, it, vi } from "vite-plus/test";

import type { ToastOptions } from "../../lib/toast";

const writes: Array<{ readonly slug: string; readonly patch: unknown }> = [];
vi.mock("./botData", () => ({
  updateBotState: async (slug: string, patch: unknown) => {
    writes.push({ slug, patch });
    return { ok: true, value: undefined };
  },
  setPrimary: async () => ({ ok: true, value: undefined }),
  markBotRead: async () => ({ ok: true, value: undefined }),
}));
vi.mock("../../connection/client", () => ({ t3: {} }));
vi.mock("../../connection/control", () => ({ isPhoneCredential: () => false }));
vi.mock("../../lib/commands", () => ({ runCommand: async () => ({ ok: true }) }));
vi.mock("../../lib/handoffs", () => ({ pauseHandoffs: async () => ({ ok: true }), saveHandoffSettings: async () => ({ ok: true }) }));
vi.mock("./useRoster", () => ({ currentRoster: () => ({ view: { sectionNames: [], order: [] }, environmentId: null }) }));
vi.mock("~/lib/toast", () => ({ toast: () => "id" }));

const { hideBot } = await import("./actions");

describe("hiding a Bot", () => {
  it("toasts “Hid Ana” with Undo, and Undo shows it again", async () => {
    const toasts: Array<ToastOptions> = [];
    const result = await hideBot({ slug: "ana", name: "Ana" }, (options) => toasts.push(options));
    expect(result.ok).toBe(true);
    expect(writes).toEqual([{ slug: "ana", patch: { hidden: true } }]);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ title: "Hid Ana", actionProps: { children: "Undo" } });
    expect(toasts[0]!.description).toBeUndefined();
    toasts[0]!.actionProps!.onClick!({} as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(writes.at(-1)).toEqual({ slug: "ana", patch: { hidden: false } });
  });
});

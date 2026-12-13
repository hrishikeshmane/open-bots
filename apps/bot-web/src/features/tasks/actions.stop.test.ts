/** A Stop on one Tasks row stops that one run, as the chat's own Stop does: handoffs stay on (qa-2 d-13). */
import { describe, expect, it, vi } from "vite-plus/test";

const calls: Array<{ readonly what: string; readonly input?: unknown }> = [];
const toasts: Array<{ readonly title: string; readonly description?: string }> = [];
vi.mock("../../connection/client", () => ({ t3: { thread: { interrupt: "interrupt" } } }));
vi.mock("../../lib/commands", () => ({
  runCommand: async (command: string, input: unknown) => {
    calls.push({ what: command, input });
    return { ok: true, value: undefined };
  },
}));
vi.mock("../../lib/handoffs", () => ({
  pauseHandoffs: async () => {
    calls.push({ what: "pauseHandoffs" });
    return null;
  },
  saveHandoffSettings: async () => ({ ok: true }),
}));
vi.mock("../../lib/toast", () => ({ toast: (options: { readonly title: string; readonly description?: string }) => toasts.push(options) }));
vi.mock("~/lib/toast", () => ({ toast: (options: { readonly title: string; readonly description?: string }) => toasts.push(options) }));
vi.mock("../../connection/control", () => ({ isPhoneCredential: () => false }));

const { setTasksEnvironment, stopWork } = await import("./actions");

describe("Stop on a Tasks row", () => {
  it("interrupts that run only and says nothing about handoffs", async () => {
    setTasksEnvironment("env" as never);
    const records = new Map([["scout", { slug: "scout", name: "Talent Scout", homeThread: { id: "home-scout" } }]]) as never;
    const task = { key: "working:home-scout", slug: "scout", threadId: null, room: null, line: "Sourcing", at: null, runId: "run-1", routineId: null };
    await expect(stopWork(task, records)).resolves.toBeNull();
    expect(calls).toEqual([{ what: "interrupt", input: { environmentId: "env", threadId: "home-scout", runId: "run-1" } }]);
    expect(toasts.map((toast) => `${toast.title} ${toast.description ?? ""}`).join(" ")).not.toMatch(/handoff/i);
  });
});

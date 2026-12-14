/**
 * An upload into a Bot's inbox/ that failed says whether trying again can help (the composer's
 * Retry, qa-3 h-02): only when the computer didn't answer, never on a refusal.
 */
import { describe, expect, it, vi } from "vite-plus/test";

const upload = vi.hoisted(() => ({ result: { ok: false, status: 0, error: "fetch failed" } as Record<string, unknown> }));
vi.mock("../connection/control", () => ({ launcherControlClient: () => ({ uploadFile: async () => upload.result }), useLauncherControl: () => null }));
const { uploadToInbox } = await import("./files");

const pdf = new File([new Uint8Array(64).fill(1)], "big-report.pdf", { type: "application/pdf" });

describe("uploadToInbox", () => {
  it("offers a retry when the computer didn't answer (a restart cut the upload)", async () => {
    upload.result = { ok: false, status: 0, error: "fetch failed" };
    expect(await uploadToInbox("chief", pdf)).toEqual({ ok: false, error: "big-report.pdf: OpenBots on your computer didn't answer.", retry: true });
  });

  it("offers none when the computer refused the file", async () => {
    upload.result = { ok: false, status: 413, error: "too large" };
    expect(await uploadToInbox("chief", pdf)).toEqual({ ok: false, error: "big-report.pdf: The file is too large.", retry: false });
    upload.result = { ok: false, status: 409, code: "inbox_full", error: "this Bot's inbox is full" };
    expect(await uploadToInbox("chief", pdf)).toMatchObject({ ok: false, retry: false });
  });
});

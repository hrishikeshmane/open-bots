import { describe, expect, it } from "vite-plus/test";

import type { ActionResult, DeleteReport } from "../../lib/bots";
import type { ToastOptions } from "../../lib/toast";
import { AFTER_DELETE, finishDelete, startDelete } from "./deleteFlow";

const done: ActionResult<DeleteReport> = { ok: true, value: { folderKept: null, routinesDeleted: 0, transcripts: null } };

describe("where a delete lands (QA Q-16)", () => {
  it("lands on Home at once, before the delete ends, then says it is done", async () => {
    const steps: Array<string> = [];
    let finish: (result: ActionResult<DeleteReport>) => void = () => {};
    const running = startDelete({
      name: "Ana",
      slug: "ana",
      navigate: (options) => steps.push(`go ${options.to} replace=${options.replace}`),
      remove: () => new Promise((resolve) => (finish = resolve)),
      notify: (options) => steps.push(`toast ${options.title}`),
    });
    // Home, not the next Bot in the sidebar; the delete is still running.
    expect(AFTER_DELETE).toBe("/");
    expect(steps).toEqual(["go / replace=true"]);
    finish(done);
    await running;
    expect(steps).toEqual(["go / replace=true", "toast Deleted Ana"]);
  });
});

describe("the delete's toast", () => {
  it("says it is done, with no Undo", async () => {
    const toasts: Array<ToastOptions> = [];
    await finishDelete({ name: "Ana", remove: async () => done, notify: (options) => toasts.push(options) });
    expect(toasts).toEqual([{ title: "Deleted Ana" }]);
  });

  it("says what failed and retries on Retry until it is done", async () => {
    const toasts: Array<ToastOptions> = [];
    let attempts = 0;
    const remove = async (): Promise<ActionResult<DeleteReport>> => (++attempts === 1 ? { ok: false, error: "The server didn't answer." } : done);
    await finishDelete({ name: "Ana", remove, notify: (options) => toasts.push(options) });
    expect(toasts[0]).toMatchObject({ type: "error", title: "Couldn't delete Ana", description: "The server didn't answer.", actionProps: { children: "Retry" } });
    toasts[0]!.actionProps!.onClick!({} as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(attempts).toBe(2);
    expect(toasts[1]).toEqual({ title: "Deleted Ana" });
  });

  it("says it failed, with Retry, when the delete throws instead of answering (never a silent end)", async () => {
    const toasts: Array<ToastOptions> = [];
    let attempts = 0;
    const remove = async (): Promise<ActionResult<DeleteReport>> => {
      attempts += 1;
      if (attempts === 1) throw new TypeError("Cannot read properties of undefined (reading 'id')");
      return done;
    };
    await finishDelete({ name: "Ana", slug: "ana", remove, notify: (options) => toasts.push(options) });
    expect(toasts[0]).toMatchObject({ type: "error", title: "Couldn't delete Ana", description: "Something went wrong. Retry finishes what's left.", actionProps: { children: "Retry" } });
    toasts[0]!.actionProps!.onClick!({} as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(attempts).toBe(2);
    expect(toasts[1]).toEqual({ title: "Deleted Ana" });
  });

  it("says what the launcher couldn't remove instead of a plain done", async () => {
    const toasts: Array<ToastOptions> = [];
    const leftover: ActionResult<DeleteReport> = { ok: true, value: { folderKept: null, routinesDeleted: 0, transcripts: { removed: 1, kept: ["/x is a symlink"] } as never } };
    await finishDelete({ name: "Ana", remove: async () => leftover, notify: (options) => toasts.push(options) });
    expect(toasts).toEqual([{ type: "error", title: "Deleted, but one part of its transcripts stayed: /x is a symlink" }]);
  });
});

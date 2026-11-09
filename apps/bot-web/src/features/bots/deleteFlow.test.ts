import { describe, expect, it } from "vite-plus/test";

import type { ActionResult, DeleteReport } from "../../lib/bots";
import type { ToastOptions } from "../../lib/toast";
import { botAfterDelete, finishDelete } from "./deleteFlow";

const rows = (...slugs: ReadonlyArray<string>) => slugs.map((slug) => ({ slug }));
const done: ActionResult<DeleteReport> = { ok: true, value: { folderKept: null, routinesDeleted: 0, transcripts: null } };

describe("where a delete lands", () => {
  it("opens the Bot that takes the deleted one's place in the sidebar", () => {
    expect(botAfterDelete(rows("ana", "bo", "cy"), "bo")).toBe("cy");
    expect(botAfterDelete(rows("ana", "bo", "cy"), "ana")).toBe("bo");
  });

  it("opens the one before when the last goes, the top one for a Bot the sidebar didn't list, none when it was the only one", () => {
    expect(botAfterDelete(rows("ana", "bo", "cy"), "cy")).toBe("bo");
    expect(botAfterDelete(rows("ana", "bo"), "hidden-one")).toBe("ana");
    expect(botAfterDelete(rows("ana"), "ana")).toBeNull();
    expect(botAfterDelete([], "ana")).toBeNull();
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

  it("says what the launcher couldn't remove instead of a plain done", async () => {
    const toasts: Array<ToastOptions> = [];
    const leftover: ActionResult<DeleteReport> = { ok: true, value: { folderKept: null, routinesDeleted: 0, transcripts: { removed: 1, kept: ["/x is a symlink"] } as never } };
    await finishDelete({ name: "Ana", remove: async () => leftover, notify: (options) => toasts.push(options) });
    expect(toasts).toEqual([{ type: "error", title: "Deleted, but one part of its transcripts stayed: /x is a symlink" }]);
  });
});

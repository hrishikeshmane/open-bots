/** A batch's rows say what a single card would: the path with nothing hidden in it, and where a link really leads. */
import type { DecisionBatch } from "@open-bots/bot-kit/chat";
import { describe, expect, it } from "vite-plus/test";

import { batchItemViews } from "./DockBatch";

const batch = (...details: ReadonlyArray<string>) =>
  ({
    kind: "batch",
    key: "batch:a",
    batchKind: "file-change",
    rows: details.map((detail, index) => ({ kind: "approval", key: `request:r${index}`, approval: { requestId: `r${index}`, requestKind: "file-change" }, detail, note: null, request: { prompt: null, inputLabel: "Files", input: detail } })),
  }) as unknown as DecisionBatch;

describe("batch rows", () => {
  it("name the real place of an edit through a link, on that row only", () => {
    const views = batchItemViews(batch("/b/scout/shared/plan.md", "/b/scout/notes.md"), { drafts: null, botFolder: "/b/scout", leadsTo: (id) => (id === "r0" ? "/srv/n\u202edm.exe" : null) });
    expect(views.map((view) => [view.target, view.flags])).toEqual([
      ["shared/plan.md", ["A link leads to /srv/n⟦U+202E⟧dm.exe"]],
      ["notes.md", []],
    ]);
  });

  it("spell out what doesn't show in a path, and still flag one outside the folder", () => {
    const [view] = batchItemViews(batch("/etc/AG\u200bENTS.md"), { drafts: null, botFolder: "/b/scout" });
    expect([view!.target, view!.flags]).toEqual(["/etc/AG⟦U+200B⟧ENTS.md", ["Outside the Bot's folder"]]);
  });
});

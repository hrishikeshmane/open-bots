import { botStateJson, draftFromTemplate, joinBotRecords, newBotState, planNewBot, specDrift, type BotRecord } from "@open-bots/bot-kit/bots";
import type { ProjectSummary } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import { makeSpecCache, type SpecCache, type SpecRead } from "./specCache";

const model = { instanceId: "fake", model: "default" };
const version = (rules: string) =>
  planNewBot({
    draft: { ...draftFromTemplate(undefined, { model, avatar: { shape: "pill", color: "#4b9cf5" } }), name: "Travel Planner", rules },
    context: { root: "/r", taken: [], now: "2026-10-14T00:00:00.000Z", createdWith: "t" },
  });
const project = (id: string): ProjectSummary => ({ id, title: "Travel Planner", workspaceRoot: "/r/travel-planner", defaultModel: model }) as unknown as ProjectSummary;

/** Tab A's directory for one Bot, joined the way directory.ts joins it: what it shows, and what it must read first. */
function tabA(cache: SpecCache, plan: ReturnType<typeof version>, projectId: string, listingRevision: string) {
  const state = newBotState({ plan, environmentId: "env", projectId, homeThreadId: "t", routineTasks: {}, now: "2026-10-14T00:00:00.000Z" });
  const reads: Array<SpecRead> = [];
  const [record] = joinBotRecords({
    listing: { root: "/r", bots: [{ botId: plan.slug, folder: true, state: botStateJson(state), problem: null, revision: listingRevision }] },
    projects: [project(projectId)],
    threads: [],
    specFor: ({ project: bot, state: stored }) => {
      const read = { workspaceRoot: bot.workspaceRoot, projectId: bot.id, expected: stored?.generated["bot.json"] ?? null };
      const copy = cache.lookup("env", read);
      if (copy === null) reads.push(read);
      return copy?.contents ?? null;
    },
  });
  return { record: record as BotRecord, reads };
}

describe("the bot.json cache across tabs (QA-042 review)", () => {
  const first = version("Be brief.");
  const recreated = version("Answer in Portuguese.");
  const editedAgain = version("Answer in Portuguese. Book nothing.");

  it("re-reads a Bot deleted and made again elsewhere (same slug, new project) instead of showing the old persona or a false drift", () => {
    const cache = makeSpecCache();
    // Tab A reads the Bot.
    const opened = tabA(cache, first, "p1", "rev-1");
    expect(opened.record.spec).toBeNull();
    expect(opened.reads).toEqual([{ workspaceRoot: "/r/travel-planner", projectId: "p1", expected: first.generated["bot.json"] }]);
    cache.store("env", opened.reads[0]!, first.files["bot.json"]!);
    const shown = tabA(cache, first, "p1", "rev-1");
    expect(shown.record.spec?.persona.rules).toBe("Be brief.");
    expect(specDrift(shown.record)).toBe("ok");

    // Tab B deletes it and makes it again (a new project), with other rules. On focus tab A gets
    // the new listing and project: the copy it holds is for p1, so it is not used.
    const after = tabA(cache, recreated, "p2", "rev-2");
    expect(after.record.spec).toBeNull();
    expect(after.record.botJsonIntegrity).toBeNull();
    expect(after.reads).toEqual([{ workspaceRoot: "/r/travel-planner", projectId: "p2", expected: recreated.generated["bot.json"] }]);
    cache.store("env", after.reads[0]!, recreated.files["bot.json"]!);
    const fresh = tabA(cache, recreated, "p2", "rev-2");
    expect(fresh.record.spec?.persona.rules).toBe("Answer in Portuguese.");
    expect(specDrift(fresh.record)).toBe("ok");
    expect(fresh.reads).toEqual([]);
  });

  it("re-reads when the state names a new digest (an edit saved in another tab), and keeps a genuine drift once checked", () => {
    const cache = makeSpecCache();
    cache.store("env", { workspaceRoot: "/r/travel-planner", projectId: "p2", expected: recreated.generated["bot.json"]! }, recreated.files["bot.json"]!);
    // Tab B saved an edit (same project): its state now records the new digest.
    const edited = tabA(cache, editedAgain, "p2", "rev-3");
    expect(edited.record.spec).toBeNull();
    expect(edited.reads).toHaveLength(1);
    // The re-read finds something else again (a hand edit on disk): that is real drift, and it
    // is not re-read in a loop.
    cache.store("env", edited.reads[0]!, `${editedAgain.files["bot.json"]!.trimEnd()} `);
    const drifted = tabA(cache, editedAgain, "p2", "rev-3");
    expect(specDrift(drifted.record)).toBe("changed");
    expect(drifted.reads).toEqual([]);
  });

  it("uses what this tab just wrote at once, before and after its new state is read", () => {
    const cache = makeSpecCache();
    cache.prime("env", "/r/travel-planner", "p2", editedAgain.files["bot.json"]!, recreated.generated["bot.json"]!);
    // The listing still has the state from before the save: the new text stands in (no flicker).
    const before = tabA(cache, recreated, "p2", "rev-3");
    expect(before.reads).toEqual([]);
    expect(before.record.spec?.persona.rules).toBe("Answer in Portuguese. Book nothing.");
    const saved = tabA(cache, editedAgain, "p2", "rev-4");
    expect(saved.reads).toEqual([]);
    expect(specDrift(saved.record)).toBe("ok");
    // Once the new state is seen, the old digest no longer counts.
    expect(tabA(cache, recreated, "p2", "rev-3").reads).toHaveLength(1);
    expect(cache.readsFor("env")).toEqual([{ workspaceRoot: "/r/travel-planner", projectId: "p2", expected: editedAgain.generated["bot.json"] }]);
    expect(cache.readsFor("other")).toEqual([]);
  });
});

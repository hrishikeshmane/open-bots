import type { ProjectSummary, ThreadSummary } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { encodeBotSpec, integrityOf } from "../domain/index.ts";
import { describeSchedule, toT3Schedule } from "./routines.ts";
import {
  freeBotName,
  botFolderProjectKey,
  botsNamed,
  decodeBotJson,
  dropVanished,
  joinBotRecords,
  repairBotSpec,
  reuseRecords,
  sectionsInUse,
  specDrift,
  splitUnfinishedDeletes,
  specGate,
  toRosterEntry,
  type BotRecord,
} from "./directory.ts";
import { botStateJson, draftFromTemplate, newBotState, planNewBot, startOverSpec } from "./plan.ts";

const model = { instanceId: "fake", model: "default" };
const plan = planNewBot({
  draft: { ...draftFromTemplate(undefined, { model, avatar: { shape: "pill", color: "#4b9cf5" } }), name: "Travel Planner", section: "Personal" },
  context: { root: "/r", taken: [], now: "2026-10-14T00:00:00.000Z", createdWith: "t" },
});
const state = newBotState({ plan, environmentId: "e", projectId: "p-travel", homeThreadId: "t-home", routineTasks: {}, now: "2026-10-14T00:00:00.000Z" });

const project = (id: string, workspaceRoot: string): ProjectSummary =>
  ({ id, title: id, workspaceRoot, defaultModel: null, createdAt: "", updatedAt: "" }) as unknown as ProjectSummary;
const thread = (id: string, projectId: string, extra: Partial<ThreadSummary> = {}): ThreadSummary =>
  ({ id, projectId, pinnedAt: null, autoSettleDisabledAt: null, ...extra }) as unknown as ThreadSummary;

describe("joinBotRecords", () => {
  const stateAt = (slug: string, projectId: string, workspaceRoot: string) =>
    botStateJson({ ...newBotState({ plan, environmentId: "e", projectId, homeThreadId: "t-home", routineTasks: {}, now: "2026-10-14T00:00:00.000Z" }), slug: slug as never, workspaceRoot });
  const listing = {
    root: "/r/",
    roots: ["/real/r"],
    bots: [
      { botId: "travel-planner", folder: true, state: botStateJson(state), problem: null, revision: "rev-1" },
      { botId: "legacy", folder: true, state: null, problem: null },
      { botId: "broken", folder: true, state: { stateVersion: 1 }, problem: null },
      { botId: "orphan-state", folder: false, state: null, problem: "a .openbots/state.json in the folder is ignored" },
      // A folder name shared with an unrelated project elsewhere (the reviewer's repro).
      { botId: "notes", folder: true, state: null, problem: null },
      // A state pointing at a foreign project and folder: never trusted.
      { botId: "hijack", folder: true, state: stateAt("hijack", "p-notes", "/home/u/src/notes"), problem: null },
      // A state naming another folder directly under the root: accepted.
      { botId: "moved", folder: true, state: stateAt("moved", "p-moved", "/r/moved-elsewhere"), problem: null },
      { botId: "alias", folder: true, state: null, problem: null },
      { botId: "new", folder: true, state: null, problem: null },
    ],
  };
  const records = joinBotRecords({
    listing,
    projects: [
      project("p-other", "/r//travel-planner"),
      project("p-travel", "/r/travel-planner/"),
      project("p-legacy", "/r/legacy/"),
      project("p-notes", "/home/u/src/notes"),
      project("p-moved", "/r/moved-elsewhere"),
      project("p-deep", "/r/sub/alias"),
      project("p-alias", "/real/r/alias"),
    ],
    threads: [
      thread("t-old", "p-travel", { pinnedAt: "2026-10-13T00:00:00Z" }),
      thread("t-home", "p-travel"),
      thread("t-legacy", "p-legacy", { autoSettleDisabledAt: "2026-10-13T00:00:00Z" }),
    ],
    specs: new Map([
      ["travel-planner", JSON.stringify(encodeBotSpec(plan.spec))],
      ["legacy", "{not json"],
    ]),
  });
  const bySlug = (slug: string) => records.find((record) => record.slug === slug)!;

  it("lists a folder named like a system page (made by hand: \"new\"), at its own folder: it is the person's, never silently not a Bot", () => {
    expect(bySlug("new")).toMatchObject({ slug: "new", workspaceRoot: "/r/new", project: null });
  });

  it("matches a Bot to the project on <root>/<slug>, preferring its state's projectId", () => {
    expect(records.map((record) => record.slug)).toEqual(["alias", "broken", "hijack", "legacy", "moved", "new", "notes", "orphan-state", "travel-planner"]);
    const travel = bySlug("travel-planner");
    expect(travel.project?.id).toBe("p-travel");
    expect(travel.homeThread?.id).toBe("t-home");
    expect(travel.spec?.name).toBe("Travel Planner");
    expect(travel.state?.placement.section).toBe("Personal");
    expect(travel.stateRevision).toBe("rev-1");
    expect(bySlug("moved").project?.id).toBe("p-moved");
    // Another spelling of the root (a symlinked home) counts; a deeper folder doesn't.
    expect(bySlug("alias").project?.id).toBe("p-alias");
  });

  it("never matches by folder name alone, nor by a state's projectId outside the root", () => {
    expect(bySlug("notes")).toMatchObject({ project: null, workspaceRoot: "/r/notes", homeThread: null });
    expect(bySlug("hijack")).toMatchObject({ project: null, workspaceRoot: "/r/hijack" });
  });

  it("keeps Bots without (readable) state, and says why", () => {
    const legacy = bySlug("legacy");
    expect(legacy).toMatchObject({ state: null, stateProblem: null, workspaceRoot: "/r/legacy/" });
    expect(legacy.homeThread?.id).toBe("t-legacy");
    expect(legacy.specProblem).toMatch(/^bot\.json is invalid/);
    expect(bySlug("broken").stateProblem).toMatch(/^stored state is invalid/);
    expect(bySlug("orphan-state")).toMatchObject({ project: null, workspaceRoot: "/r/orphan-state", stateProblem: "a .openbots/state.json in the folder is ignored" });
  });

  it("knows when bot.json is no longer what this install wrote", () => {
    const travel = bySlug("travel-planner");
    expect(travel.botJsonIntegrity).toBe(integrityOf(JSON.stringify(encodeBotSpec(plan.spec))));
    expect(specDrift({ botJsonIntegrity: plan.generated["bot.json"]!, state })).toBe("ok");
    expect(specDrift({ botJsonIntegrity: integrityOf("tampered"), state })).toBe("changed");
    expect(specDrift({ botJsonIntegrity: plan.generated["bot.json"]!, state: null })).toBe("unverified");
    expect(specDrift({ botJsonIntegrity: null, state })).toBe("unverified");
  });

  it("gates every new baseline on it: save after a review, duplicate and export only when clean", () => {
    const clean = { spec: plan.spec, botJsonIntegrity: plan.generated["bot.json"]!, state };
    const changed = { ...clean, botJsonIntegrity: integrityOf("tampered") };
    const unverified = { ...clean, state: null };
    for (const use of ["save", "duplicate", "export"] as const) {
      expect(specGate(clean, use), use).toBeNull();
      expect(specGate(changed, use), use).toMatch(/changed outside OpenBots/);
      expect(specGate(unverified, use), use).toMatch(/didn't write this bot\.json/);
      expect(specGate({ ...clean, spec: null }, use), use).toMatch(/can't be read/);
    }
    expect(specGate(changed, "save", { reviewed: true })).toBeNull();
    expect(specGate(unverified, "save", { reviewed: true })).toBeNull();
    // Nothing to review in a copy or an export: the tick doesn't open them.
    expect(specGate(changed, "duplicate", { reviewed: true })).toMatch(/save it; then it can be duplicated/);
    expect(specGate(changed, "export", { reviewed: true })).toMatch(/then it can be exported/);
  });

  it("feeds the roster (with the slug) and the section picker", () => {
    const travel = bySlug("travel-planner");
    expect(toRosterEntry(travel, { state: "idle", unread: false, label: "" }, 5)).toMatchObject({ kind: "bot", key: "bot:travel-planner", slug: "travel-planner" });
    expect(toRosterEntry(bySlug("legacy"), { state: "idle", unread: false, label: "" }, null)).toBeNull();
    expect(sectionsInUse(records)).toEqual(["Personal"]);
  });
});

describe("routine schedules", () => {
  it("map ISO weekdays to T3's (Sunday = 0) and read well", () => {
    expect(toT3Schedule({ type: "fixed_time", timeOfDay: "07:30", weekdays: [7, 1] })).toEqual({ type: "daily", timeOfDay: "07:30", weekdays: [0, 1] });
    expect(toT3Schedule({ type: "fixed_time", timeOfDay: "07:30" })).toEqual({ type: "daily", timeOfDay: "07:30" });
    expect(toT3Schedule({ type: "interval", everyMs: 7_200_000 })).toEqual({ type: "interval", everyMs: 7_200_000 });
    expect(toT3Schedule({ type: "webhook" })).toBeNull();
    expect(
      [
        { type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1] },
        { type: "fixed_time", timeOfDay: "10:00", weekdays: [6, 7] },
        { type: "fixed_time", timeOfDay: "12:00" },
        { type: "fixed_time", timeOfDay: "12:00", weekdays: [1, 3] },
        { type: "interval", everyMs: 7_200_000 },
        { type: "interval", everyMs: 3_600_000 },
        { type: "interval", everyMs: 900_000 },
        { type: "webhook" },
      ].map((schedule) => describeSchedule(schedule as never, "en-US")),
    ).toEqual([
      "Weekdays at 7:30 AM",
      "Mondays at 9:00 AM",
      "Weekends at 10:00 AM",
      "Daily at 12:00 PM",
      "Mon, Wed at 12:00 PM",
      "Every 2 hours",
      "Every hour",
      "Every 15 minutes",
      "On a webhook",
    ]);
  });
});

describe("freeBotName", () => {
  const named = (...names: Array<string>) => names.map((name, index) => ({ slug: `b${index}`, spec: { name } as never }));
  it("keeps a free name, numbers a taken one past every number in use", () => {
    expect(freeBotName("Inbox Triage", named("Chief of Staff"))).toBe("Inbox Triage");
    expect(freeBotName("Inbox Triage", named("inbox  triage"))).toBe("Inbox Triage 2");
    expect(freeBotName("Inbox Triage", named("Inbox Triage", "Inbox Triage 2"))).toBe("Inbox Triage 3");
  });
});

describe("botsNamed", () => {
  const records = [
    { slug: "qa1-chief-of-staff", spec: { ...plan.spec, name: "qa1-Chief of Staff" } },
    { slug: "travel-planner", spec: plan.spec },
    { slug: "broken", spec: null },
  ];
  it("finds other Bots that read like the name (QA-036), never the one being edited", () => {
    expect(botsNamed("qa1-Chief of Staff", records)).toEqual(["qa1-Chief of Staff"]);
    for (const name of ["  QA1-chief   of staff ", "qa1-Chief of\u200B Staff", "qa1-Сhief of Staff", "ｑａ１-Chief of Staff"]) {
      expect(botsNamed(name, records), JSON.stringify(name)).toEqual(["qa1-Chief of Staff"]);
    }
    expect(botsNamed("qa1-Chief of Staff", records, "qa1-chief-of-staff")).toEqual([]);
    expect(botsNamed("qa1-Chief", records)).toEqual([]);
    expect(botsNamed("   ", records)).toEqual([]);
  });
});

describe("a delete cut off after the server's part (QA a-01)", () => {
  const listing = {
    root: "/r",
    bots: [
      // Its project went, then the page reloaded before the folder delete was sent.
      { botId: "halfway", folder: true, state: null, problem: null, deleting: true },
      // Its delete failed on the server: still a whole Bot.
      { botId: "refused", folder: true, state: null, problem: null, deleting: true },
      { botId: "kept", folder: true, state: null, problem: null },
      // No delete started: a folder with no project stays (it can be deleted from here).
      { botId: "stray", folder: true, state: null, problem: null },
    ],
  };
  const records = joinBotRecords({ listing, projects: [project("p-refused", "/r/refused"), project("p-kept", "/r/kept")], threads: [], specs: new Map() });

  it("drops a Bot whose delete started and whose project is gone, and names it to finish", () => {
    const { shown, finish } = splitUnfinishedDeletes(listing, records);
    expect(shown.map((record) => record.slug)).toEqual(["kept", "refused", "stray"]);
    expect(finish).toEqual(["halfway"]);
  });

  it("keeps the records as they are when nothing is being deleted", () => {
    const plain = { root: "/r", bots: listing.bots.map(({ deleting: _deleting, ...entry }) => entry) };
    const joined = joinBotRecords({ listing: plain, projects: [], threads: [], specs: new Map() });
    expect(splitUnfinishedDeletes(plain, joined)).toEqual({ shown: joined, finish: [] });
  });
});

describe("a Bot deleted elsewhere (QA-026)", () => {
  const listing = {
    root: "/r",
    bots: [
      { botId: "expense-copy", folder: true, state: null, problem: null },
      { botId: "travel", folder: true, state: null, problem: null },
      { botId: "leftover", folder: true, state: null, problem: null },
    ],
  };
  const join = (projects: ReadonlyArray<ProjectSummary>) => joinBotRecords({ listing, projects, threads: [], specs: new Map() });
  const slugs = (records: ReadonlyArray<{ readonly slug: string }>) => records.map((record) => record.slug);

  it("drops a record whose project the shell dropped after its listing was read, until a fresh listing", () => {
    const seen = new Set<string>();
    const before = [project("p-copy", "/r/expense-copy"), project("p-travel", "/r/travel")];
    expect(slugs(dropVanished(join(before), seen))).toEqual(["expense-copy", "leftover", "travel"]);
    // Tab 2 deleted expense-copy: T3's shell drops the project live; this listing still lists it.
    expect(slugs(dropVanished(join([project("p-travel", "/r/travel")]), seen))).toEqual(["leftover", "travel"]);
    // A folder that never had a project with this listing stays (it can be deleted from here).
    // A fresh listing starts over: a folder whose project is really gone shows again.
    expect(slugs(dropVanished(join([project("p-travel", "/r/travel")]), new Set()))).toEqual(["expense-copy", "leftover", "travel"]);
  });

  it("keys the shell's projects on Bot folders, so a made or deleted Bot re-reads the listing", () => {
    const projects = [project("p-b", "/r/b/"), project("p-a", "/real/r/a"), project("p-deep", "/r/x/y"), project("p-elsewhere", "/home/u/src/notes")];
    expect(botFolderProjectKey(projects, ["/r", "/real/r/"])).toBe("p-a\np-b");
    expect(botFolderProjectKey(projects.slice(1), ["/r", "/real/r"])).toBe("p-a");
    // Projects elsewhere don't count.
    expect(botFolderProjectKey([...projects, project("p-other", "/tmp/repo")], ["/r", "/real/r"])).toBe("p-a\np-b");
  });
});

describe("an invalid bot.json (B12)", () => {
  const good = JSON.parse(JSON.stringify(encodeBotSpec(plan.spec))) as Record<string, unknown>;
  const text = (patch: Record<string, unknown>) => JSON.stringify({ ...good, ...patch });

  it("says which field is wrong", () => {
    expect(decodeBotJson(text({ name: "n".repeat(95) }))).toEqual({ spec: null, problem: "bot.json is invalid: name: Expected a value with a length of at most 80" });
    expect(decodeBotJson("{ nope")).toMatchObject({ spec: null, problem: expect.stringMatching(/^bot\.json is invalid: it isn't JSON \(/) });
    expect(decodeBotJson(text({ name: "n".repeat(95), homepage: 3, avatar: { shape: "blob", color: "red" } })).problem).toMatch(/^bot\.json is invalid: .+ \(\+\d+ more\)$/);
    expect(decodeBotJson(text({}))).toMatchObject({ problem: null });
  });

  it("repairs it with the smallest changes: shorten what's too long, drop what's optional", () => {
    const repaired = repairBotSpec(text({ name: "n".repeat(95), homepage: "not a url" }));
    expect(repaired?.spec.name).toBe("n".repeat(80));
    expect(repaired?.spec.homepage).toBeUndefined();
    expect(repaired?.spec.persona).toEqual(plan.spec.persona);
    expect(repaired?.changes).toEqual(["name: shortened to 80 characters", expect.stringMatching(/^homepage: removed \(/)]);
    expect(repairBotSpec(text({}))).toEqual({ spec: decodeBotJson(text({})).spec, changes: [] });
  });

  it("gives up when a required field is wrong or it isn't JSON; the owner can start over", () => {
    expect(repairBotSpec(text({ persona: 3 }))).toBeNull();
    expect(repairBotSpec("{ nope")).toBeNull();
    expect(repairBotSpec("[]")).toBeNull();
    const fresh = startOverSpec("travel-planner", "open-bots@test");
    expect(fresh).toMatchObject({ id: "travel-planner", name: "travel-planner", version: "1.0.0", starterRoutines: [], requiredConnectors: [] });
  });
});

describe("joinBotRecords at scale (QA-042)", () => {
  // 50 Bots, 50 projects (one per Bot), 400 threads (8 per project, the first pinned): the scale
  // at which the per-render join used to take seconds in the browser. `set` names a fresh set of
  // Bots, so nothing of an earlier set warms the join's caches (they key on folders, states, texts).
  const BOTS = 50;
  const scale = (set: number) => {
    const plans = Array.from({ length: BOTS }, (_, index) =>
      planNewBot({
        draft: { ...draftFromTemplate(undefined, { model, avatar: { shape: "pill", color: "#4b9cf5" } }), name: `Scale ${set} ${String(index).padStart(2, "0")}` },
        context: { root: "/home/u/opne-bots-dev/projects", taken: [], now: "2026-10-14T00:00:00.000Z", createdWith: "t" },
      }),
    );
    const projects = plans.map((each, index) => project(`p-${set}-${index}`, each.workspaceRoot));
    const threadsFor = (stamp: string) =>
      plans.flatMap((_, index) =>
        Array.from({ length: 8 }, (_, n) => thread(`t-${set}-${index}-${n}`, `p-${set}-${index}`, { pinnedAt: n === 0 ? "2026-10-14T00:00:00Z" : null, updatedAt: stamp })),
      );
    const listing = {
      root: "/home/u/opne-bots-dev/projects",
      roots: ["/local/home/u/opne-bots-dev/projects"],
      bots: plans.map((each, index) => ({
        botId: each.slug,
        folder: true,
        state: botStateJson(newBotState({ plan: each, environmentId: "e", projectId: `p-${set}-${index}`, homeThreadId: `t-${set}-${index}-0`, routineTasks: {}, now: "2026-10-14T00:00:00.000Z" })),
        problem: null,
        revision: `rev-${set}-${index}`,
      })),
    };
    const files = new Map(plans.map((each) => [each.workspaceRoot, each.files["bot.json"]!] as const));
    const specFor = ({ project: bot }: { readonly project: ProjectSummary }) => files.get(bot.workspaceRoot) ?? null;
    return { set, plans, projects, threadsFor, listing, specFor };
  };
  const time = (run: () => void) => {
    const started = performance.now();
    run();
    return performance.now() - started;
  };

  it("joins in under 20 ms, then a shell update in well under that, keeping the records it didn't change", () => {
    // `npm run check` runs every package's tests at once (load averages of 6 to 9 seen): one
    // measurement can catch a stall that isn't the join's. So the best of three cold joins, each
    // over a fresh set of Bots (never warmed by the one before), must be in budget, and likewise
    // the best of three updates.
    const runs = [0, 1, 2].map((set) => {
      const { plans, projects, threadsFor, listing, specFor } = scale(set);
      const threads = threadsFor("2026-10-14T00:00:00Z");
      let first: ReadonlyArray<BotRecord> = [];
      const cold = time(() => {
        first = joinBotRecords({ listing, projects, threads, specFor });
      });
      // A thread somewhere updates (a new threads array; every other thread object is the same).
      const updated = threads.map((each) => (each.id === `t-${set}-7-3` ? { ...each, updatedAt: "2026-10-14T00:01:00Z" } : each));
      let again: ReadonlyArray<BotRecord> = [];
      const warm = time(() => {
        again = reuseRecords(first, joinBotRecords({ listing, projects, threads: updated, specFor }));
      });
      return { set, plans, projects, listing, specFor, updated, first, again, cold, warm };
    });
    for (const run of runs) {
      expect(run.first).toHaveLength(BOTS);
      expect(run.first.every((record) => record.project !== null && record.homeThread?.pinnedAt !== null && record.spec !== null && specDrift(record) === "ok")).toBe(true);
      // Nobody's home thread changed: the very same directory.
      expect(run.again).toBe(run.first);
    }
    expect(Math.min(...runs.map((run) => run.cold))).toBeLessThan(20);
    expect(Math.min(...runs.map((run) => run.warm))).toBeLessThan(5);

    // A home thread changes: only that record is new.
    const { set, plans, projects, listing, specFor, updated, again } = runs[0]!;
    const home = updated.map((each) => (each.id === `t-${set}-7-0` ? { ...each, updatedAt: "2026-10-14T00:02:00Z" } : each));
    const third = reuseRecords(again, joinBotRecords({ listing, projects, threads: home, specFor }));
    expect(third).not.toBe(again);
    expect(third.filter((record, index) => record !== again[index]).map((record) => record.slug)).toEqual([plans[7]!.slug]);
  });
});

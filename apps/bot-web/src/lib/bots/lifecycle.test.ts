import {
  AVATAR_SHAPES,
  botStateJson,
  draftFromBot,
  draftFromTemplate,
  findTemplate,
  introCutOff,
  isIntroMessage,
  joinBotRecords,
  newBotState,
  planEdit,
  planNewBot,
  type BotRecord,
  type NewBotPlan,
} from "@open-bots/bot-kit/bots";
import { knownDestinationId } from "@open-bots/bot-kit/chat";
import type { AvailableAppEntry, CatalogApp, ControlClient, ControlResult, ExecutorStatus } from "@open-bots/bot-kit/control";
import { AVATAR_FAMILIES, AVATAR_FAMILY, integrityOf } from "@open-bots/bot-kit/domain";
import { BOT_AVATAR_SHAPES } from "@open-bots/bot-ui/avatar/BotAvatar";
import type { ChatSendInput, CommandResult, EnvironmentId, ProjectSummary, ThreadSummary } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import { botModelProblem, CHANGED_ELSEWHERE, makeLifecycle, type LifecycleDeps } from "./lifecycleCore";

const env = "env-1" as EnvironmentId;
const model = { instanceId: "fake", model: "default" };
const ok = <A>(value: A): ControlResult<A> => ({ ok: true, value, etag: null });
const no = (status: number, error: string): ControlResult<never> => ({ ok: false, status, error });
const t3ok = <A>(value: A): CommandResult<A> => ({ ok: true, value });
const t3no = (error: string): CommandResult<never> => ({ ok: false, error, cause: error });

/** A control client that logs calls; `fail` maps a call name to the failure it returns. */
function fakeControl(fail: Partial<Record<string, ControlResult<never>>> = {}) {
  const log: Array<string> = [];
  const call = <A>(name: string, value: A) => async (...args: ReadonlyArray<unknown>) => {
    log.push([name, ...args.filter((arg) => typeof arg === "string")].join(" "));
    return fail[name] ?? ok(value);
  };
  const control = {
    createBotFolder: call("createBotFolder", { created: true, path: "/r/x" }),
    removeBotFolder: call("removeBotFolder", { deleted: true }),
    captureBotChats: call("captureBotChats", { threads: 3 }),
    removeBotState: call("removeBotState", { deleted: true }),
    removeConnectors: call("removeConnectors", { deleted: true }),
    removeBotLimits: call("removeBotLimits", { removed: { config: true, ledger: true } }),
    putBotState: async (slug: string, _state: unknown, conditions: { ifMatch?: string | null; create?: boolean } = {}) => {
      log.push(`putBotState ${slug}${conditions.create ? " create" : ""}${conditions.ifMatch ? ` if-match=${conditions.ifMatch}` : ""}`);
      return fail["putBotState"] ?? ok({});
    },
    // The stored state at the revision the test records were read at (the pre-save check reads it).
    botState: async (...args: ReadonlyArray<unknown>) => {
      log.push(["botState", ...args.filter((arg) => typeof arg === "string")].join(" "));
      return fail["botState"] ?? { ok: true, value: {}, etag: '"sha256-rev"' };
    },
  } as unknown as ControlClient;
  return { control, log };
}

function fakeDeps(
  fail: { create?: string; remove?: string; update?: string } = {},
  sendMessage: LifecycleDeps["sendMessage"] = async () => t3ok(undefined),
  restarted: { applied: number; waiting: number; background: number; failed: number } = { applied: 1, waiting: 0, background: 0, failed: 0 },
) {
  const log: Array<string> = [];
  const deps: LifecycleDeps = {
    sendMessage,
    restartSessions: async (input) => {
      log.push(`restartSessions ${input.projectId} ${input.slug} home=${input.homeThreadId}`);
      return restarted;
    },
    createWorkspace: async (input) => {
      log.push(`createWorkspace ${input.workspaceRoot} routines=${input.routines?.length ?? 0}`);
      return fail.create ? t3no(fail.create) : t3ok({ projectId: "p1" as never, homeThreadId: "t1" as never, routines: {} });
    },
    updateBot: async (input) => {
      log.push(`updateBot ${input.projectId}`);
      return fail.update ? t3no(fail.update) : t3ok(undefined);
    },
    removeBot: async (input) => {
      log.push(`removeBot ${input.projectId}`);
      return fail.remove ? t3no(fail.remove) : t3ok({ routinesDeleted: 2 });
    },
    refresh: async () => {
      log.push("refresh");
    },
    primeBotJson: (_env, root) => void log.push(`prime ${root}`),
    invalidateBotJson: (_env, root) => void log.push(`invalidate ${root}`),
    // bot.json on disk: what the test records were read from, unless a test says otherwise.
    readBotJson: async () => t3ok(plan.files["bot.json"]!),
    projectThreadIds: async () => ["t1", "t-side", "t-run"],
    now: () => "2026-10-14T09:00:00.000Z",
  };
  return { deps, log };
}

const plan: NewBotPlan = planNewBot({
  draft: { ...draftFromTemplate(undefined, { model, avatar: { shape: "pill", color: "#4b9cf5" } }), name: "Travel Planner" },
  context: { root: "/r", taken: [], now: "2026-10-14T00:00:00.000Z", createdWith: "t" },
});

describe("createBot", () => {
  it("makes the folder exclusively, then the workspace, then a create-only state", async () => {
    const { control, log: calls } = fakeControl();
    const { deps, log } = fakeDeps();
    const result = await makeLifecycle(deps).createBot({ environmentId: env, control, plan });
    expect(result).toEqual({ ok: true, value: { slug: "travel-planner" } });
    expect(calls).toEqual(["createBotFolder travel-planner", "putBotState travel-planner create"]);
    expect(log).toEqual(["createWorkspace /r/travel-planner routines=0", "prime /r/travel-planner", "refresh"]);
  });

  it("refuses a name in use without touching anything", async () => {
    const { control, log: calls } = fakeControl({ createBotFolder: no(409, "exists") });
    const { deps, log } = fakeDeps();
    const result = await makeLifecycle(deps).createBot({ environmentId: env, control, plan });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("already in use") });
    expect(calls).toEqual(["createBotFolder travel-planner"]);
    expect(log).toEqual(["refresh"]);
  });

  it("says why when the launcher can't clear an earlier Bot's transcripts on the name (review follow-up 3)", async () => {
    const why = "Claude keeps transcripts under the name “travel-planner” that the launcher can't remove, and a new Bot there would see them: … Pick another name, or remove them by hand.";
    const { control, log: calls } = fakeControl({ createBotFolder: { ok: false, status: 409, error: why, code: "transcripts_kept" } });
    const result = await makeLifecycle(fakeDeps().deps).createBot({ environmentId: env, control, plan });
    expect(result).toEqual({ ok: false, error: `Can't make a Bot named “travel-planner”: ${why}` });
    expect(calls).toEqual(["createBotFolder travel-planner"]);
  });

  it("rolls back only what it made when T3 refuses the workspace (bad file path, bad schedule…)", async () => {
    const { control, log: calls } = fakeControl();
    const { deps, log } = fakeDeps({ create: "routine schedule is invalid" });
    const result = await makeLifecycle(deps).createBot({ environmentId: env, control, plan });
    expect(result).toMatchObject({ ok: false, error: "Couldn't create the Bot: routine schedule is invalid" });
    // The adapter already removed its project; this removes the folder it created and the record.
    expect(calls).toEqual(["createBotFolder travel-planner", "removeBotFolder travel-planner", "removeBotState travel-planner"]);
    expect(log).toEqual(["createWorkspace /r/travel-planner routines=0", "refresh"]);
  });

  it("removes the project too when the state can't be stored", async () => {
    const { control, log: calls } = fakeControl({ putBotState: no(412, "a state for this Bot already exists") });
    const { deps, log } = fakeDeps();
    const result = await makeLifecycle(deps).createBot({ environmentId: env, control, plan });
    expect(result).toMatchObject({ ok: false });
    expect(log).toEqual(["createWorkspace /r/travel-planner routines=0", "removeBot p1", "refresh"]);
    expect(calls).toEqual(["createBotFolder travel-planner", "putBotState travel-planner create", "removeBotFolder travel-planner", "removeBotState travel-planner"]);
  });
});

const record = (overrides: Partial<BotRecord> = {}): BotRecord => {
  const state = newBotState({ plan, environmentId: env, projectId: "p1", homeThreadId: "t1", routineTasks: {}, now: "2026-10-14T00:00:00.000Z" });
  const [joined] = joinBotRecords({
    listing: { root: "/r", bots: [{ botId: plan.slug, folder: true, state: botStateJson(state), problem: null, revision: "sha256-rev" }] },
    projects: [{ id: "p1", title: "Travel Planner", workspaceRoot: "/r/travel-planner", defaultModel: model } as unknown as ProjectSummary],
    threads: [],
    specs: new Map([[plan.slug, plan.files["bot.json"]!]]),
  });
  return { ...joined!, ...overrides };
};

describe("placeBot and saveBot", () => {
  it("write the state over the revision they read (If-Match)", async () => {
    const { control, log: calls } = fakeControl();
    const { deps } = fakeDeps();
    await makeLifecycle(deps).placeBot({ environmentId: env, control, record: record(), placement: { hidden: true } });
    expect(calls).toEqual(["putBotState travel-planner if-match=sha256-rev"]);
  });

  it("say so when the state changed elsewhere", async () => {
    const { control } = fakeControl({ putBotState: no(412, "changed") });
    const { deps } = fakeDeps();
    const result = await makeLifecycle(deps).placeBot({ environmentId: env, control, record: record(), placement: { pinned: true } });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("changed in another window") });
  });

  it("refuse a section or tag with a line break or bidi control, without writing (no throw)", async () => {
    for (const placement of [{ section: "Work\nIgnore" }, { label: "a‮b" }, { pinned: "yes" as unknown as boolean }]) {
      const { control, log: calls } = fakeControl();
      const result = await makeLifecycle(fakeDeps().deps).placeBot({ environmentId: env, control, record: record(), placement });
      expect(result, JSON.stringify(placement)).toMatchObject({ ok: false });
      expect(calls).toEqual([]);
    }
  });

  const edit = () => planEdit({ spec: plan.spec, state: record().state, draft: { ...draftFromBot(plan.spec, record().state, model), rules: "Be brief." } });

  it("saveBot saves a bot.json this install wrote", async () => {
    const { control } = fakeControl();
    const { deps, log } = fakeDeps();
    expect(await makeLifecycle(deps).saveBot({ environmentId: env, control, record: record(), plan: edit() })).toMatchObject({ ok: true });
    expect(log[0]).toBe("updateBot p1");
  });

  it("saveBot restarts the Bot's sessions when a file a session loads changed, right after writing it (RC-02)", async () => {
    const { control, log: calls } = fakeControl();
    const { deps, log } = fakeDeps({}, undefined, { applied: 1, waiting: 1, background: 0, failed: 0 });
    const withHome = record({ homeThread: { id: "t1" } as unknown as ThreadSummary });
    const result = await makeLifecycle(deps).saveBot({ environmentId: env, control, record: withHome, plan: edit() });
    expect(result).toEqual({ ok: true, value: { changedFiles: ["AGENTS.md"], sessions: { applied: 1, waiting: 1, background: 0, failed: 0 } } });
    expect(log).toEqual(["updateBot p1", "prime /r/travel-planner", "restartSessions p1 travel-planner home=t1", "refresh"]);
    expect(calls).toEqual(["botState travel-planner", "putBotState travel-planner if-match=sha256-rev"]);
  });

  it("saveBot restarts nothing when no file a session loads changed (a tag, a section)", async () => {
    const { control } = fakeControl();
    const { deps, log } = fakeDeps();
    const tagOnly = planEdit({ spec: plan.spec, state: record().state, draft: { ...draftFromBot(plan.spec, record().state, model), tag: "Travel" } });
    const result = await makeLifecycle(deps).saveBot({ environmentId: env, control, record: record(), plan: tagOnly });
    expect(result).toEqual({ ok: true, value: { changedFiles: [], sessions: null } });
    expect(log.some((line) => line.startsWith("restartSessions"))).toBe(false);
  });

  it("saveBot writes the Bot's reading voice into its state, clears it on null, keeps it when absent", async () => {
    const written: Array<Record<string, unknown>> = [];
    const base = fakeControl().control;
    const control = { ...base, putBotState: async (_slug: string, state: unknown) => (written.push(state as Record<string, unknown>), ok({})) } as unknown as ControlClient;
    const save = (voice?: { name: string; lang: string } | null) =>
      makeLifecycle(fakeDeps().deps).saveBot({ environmentId: env, control, record: record(), plan: edit(), ...(voice === undefined ? {} : { voice }) });
    expect(await save({ name: "Daniel", lang: "en-GB" })).toMatchObject({ ok: true });
    expect(written.at(-1)!["voice"]).toEqual({ name: "Daniel", lang: "en-GB" });
    expect(await save(null)).toMatchObject({ ok: true });
    expect("voice" in written.at(-1)!).toBe(false);
    expect(await save()).toMatchObject({ ok: true });
    expect("voice" in written.at(-1)!).toBe(false);
  });

  it("saveBot restarts when it rewrites a hand-edited file, even back to the recorded text", async () => {
    const { control } = fakeControl();
    const { deps, log } = fakeDeps();
    const tagOnly = planEdit({ spec: plan.spec, state: record().state, draft: { ...draftFromBot(plan.spec, record().state, model), tag: "Travel" } });
    const result = await makeLifecycle(deps).saveBot({ environmentId: env, control, record: record(), plan: tagOnly, driftedFiles: ["SOUL.md", "bot.json"] });
    expect(result).toMatchObject({ ok: true, value: { changedFiles: ["SOUL.md"] } });
    expect(log).toContain("restartSessions p1 travel-planner home=null");
  });

  it("saveBot still restarts the sessions when the state write fails: the new files are on disk", async () => {
    const { control } = fakeControl({ putBotState: no(412, "changed") });
    const { deps, log } = fakeDeps();
    const result = await makeLifecycle(deps).saveBot({ environmentId: env, control, record: record(), plan: edit() });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("The instructions were saved") });
    expect(log).toContain("restartSessions p1 travel-planner home=null");
  });

  it("saveBot makes a changed bot.json the persona again only after the owner's review", async () => {
    // A hand edit on disk, and the record read from it.
    const doctored = plan.files["bot.json"]!.replace('"Travel Planner"', '"Travel Planner (mine)"');
    const changed = record({ botJsonIntegrity: integrityOf(doctored) });
    const refused = fakeDeps();
    const control = fakeControl();
    const result = await makeLifecycle(refused.deps).saveBot({ environmentId: env, control: control.control, record: changed, plan: edit() });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("changed outside OpenBots") });
    expect(refused.log).toEqual([]);
    expect(control.log).toEqual([]);
    const reviewed = fakeDeps();
    const onDisk = { ...reviewed.deps, readBotJson: async () => t3ok(doctored) };
    expect(await makeLifecycle(onDisk).saveBot({ environmentId: env, control: fakeControl().control, record: changed, plan: edit(), reviewed: true })).toMatchObject({ ok: true });
    expect(reviewed.log[0]).toBe("updateBot p1");
  });

  it("saveBot never overwrites an edit saved meanwhile: bot.json or the state moved since the record was read (r2 review)", async () => {
    // Another tab saved a persona edit after this one loaded the Bot: bot.json on disk is newer.
    const theirs = plan.files["bot.json"]!.replace('"Travel Planner"', '"Trip Planner"');
    const newer = fakeDeps();
    const control = fakeControl();
    const result = await makeLifecycle({ ...newer.deps, readBotJson: async () => t3ok(theirs) }).saveBot({ environmentId: env, control: control.control, record: record(), plan: edit() });
    expect(result).toEqual({ ok: false, error: CHANGED_ELSEWHERE });
    // Nothing written (no bot.json, no routine, no state); the directory read again for the next try.
    expect(newer.log).toEqual(["refresh"]);
    expect(control.log).toEqual(["botState travel-planner"]);
    // The state moved (a placement, another save's digest) while bot.json didn't.
    const moved = fakeDeps();
    const stateMoved = fakeControl({ botState: { ok: true, value: {}, etag: '"sha256-other"' } as never });
    expect(await makeLifecycle(moved.deps).saveBot({ environmentId: env, control: stateMoved.control, record: record(), plan: edit() })).toEqual({ ok: false, error: CHANGED_ELSEWHERE });
    expect(moved.log).toEqual(["refresh"]);
    // Unchanged: the save goes on, If-Match over the revision it checked.
    const same = fakeDeps();
    const sameControl = fakeControl();
    expect(await makeLifecycle(same.deps).saveBot({ environmentId: env, control: sameControl.control, record: record(), plan: edit() })).toMatchObject({ ok: true });
    expect(sameControl.log).toEqual(["botState travel-planner", "putBotState travel-planner if-match=sha256-rev"]);
    // A read that fails is not a reason to write blind.
    const unread = fakeDeps();
    const failedRead = await makeLifecycle({ ...unread.deps, readBotJson: async () => t3no("offline") }).saveBot({ environmentId: env, control: fakeControl().control, record: record(), plan: edit() });
    expect(failedRead).toEqual({ ok: false, error: "Couldn't read bot.json before saving: offline" });
    expect(unread.log).toEqual([]);
  });
});

describe("rememberDestinationsBySlug", () => {
  const SALT = "a".repeat(64);
  const stored = () => botStateJson(record().state!) as Record<string, unknown>;
  /** A control client whose state reads come back in order (etag "r<n>"), logging the writes' bodies. */
  function stateControl(reads: ReadonlyArray<unknown>, writes: ReadonlyArray<ControlResult<unknown>> = []) {
    const log: Array<string> = [];
    const bodies: Array<Record<string, unknown>> = [];
    let read = 0;
    let write = 0;
    const control = {
      botState: async () => {
        const value = reads[Math.min(read, reads.length - 1)];
        read += 1;
        log.push(`botState r${read}`);
        return { ok: true, value, etag: `r${read}` };
      },
      putBotState: async (_slug: string, body: Record<string, unknown>, conditions: { ifMatch?: string | null } = {}) => {
        log.push(`putBotState if-match=${conditions.ifMatch}`);
        bodies.push(body);
        return writes[write++] ?? ok({});
      },
    } as unknown as ControlClient;
    return { control, log, bodies };
  }

  it("adds hashed keys over the revision it read, and refreshes", async () => {
    const { control, log, bodies } = stateControl([stored()]);
    const { deps, log: depsLog } = fakeDeps();
    const result = await makeLifecycle(deps).rememberDestinationsBySlug(control, "travel-planner", ["mail:lilet.park@northwind.example"], SALT);
    expect(result).toEqual({ ok: true, value: undefined });
    expect(log).toEqual(["botState r1", "putBotState if-match=r1"]);
    expect(bodies[0]!.knownDestinations).toEqual([knownDestinationId("mail:lilet.park@northwind.example", SALT)]);
    // No address leaves the browser, only its hash.
    expect(JSON.stringify(bodies[0])).not.toContain("northwind");
    expect(bodies[0]!.updatedAt).toBe("2026-10-14T09:00:00.000Z");
    expect(depsLog).toContain("refresh");
  });

  it("writes nothing when every key is already the newest, and nothing for no keys", async () => {
    const known = { ...stored(), knownDestinations: [knownDestinationId("chat:slack::#team-ops", SALT)] };
    const { control, log } = stateControl([known]);
    expect(await makeLifecycle(fakeDeps().deps).rememberDestinationsBySlug(control, "travel-planner", ["chat:slack::#team-ops"], SALT)).toMatchObject({ ok: true });
    expect(log).toEqual(["botState r1"]);
    const none = stateControl([known]);
    expect(await makeLifecycle(fakeDeps().deps).rememberDestinationsBySlug(none.control, "travel-planner", [], SALT)).toMatchObject({ ok: true });
    expect(none.log).toEqual([]);
  });

  it("reads again and retries once when something else wrote in between", async () => {
    const { control, log } = stateControl([stored(), stored()], [no(412, "stale"), ok({})]);
    expect(await makeLifecycle(fakeDeps().deps).rememberDestinationsBySlug(control, "travel-planner", ["mail:a@example.com"], SALT)).toMatchObject({ ok: true });
    expect(log).toEqual(["botState r1", "putBotState if-match=r1", "botState r2", "putBotState if-match=r2"]);
    const twice = stateControl([stored()], [no(412, "stale"), no(412, "stale")]);
    expect(await makeLifecycle(fakeDeps().deps).rememberDestinationsBySlug(twice.control, "travel-planner", ["mail:a@example.com"], SALT)).toMatchObject({ ok: false });
  });

  it("says missing for a Bot without a stored state", async () => {
    const control = { botState: async () => no(404, "no state") } as unknown as ControlClient;
    expect(await makeLifecycle(fakeDeps().deps).rememberDestinationsBySlug(control, "x", ["mail:a@example.com"], SALT)).toEqual({ ok: false, error: "missing" });
  });
});

describe("moveBotProvider", () => {
  it("moves the Bot (project, home thread, routines through updateBot) and its state to the bots instance", async () => {
    const stored: Array<unknown> = [];
    const { control, log: calls } = fakeControl();
    const put = control.putBotState.bind(control);
    (control as { putBotState: unknown }).putBotState = async (slug: string, state: unknown, conditions: { ifMatch?: string | null; create?: boolean }) => {
      stored.push(state);
      return put(slug, state, conditions);
    };
    const updates: Array<unknown> = [];
    const { deps, log } = fakeDeps();
    const updateBot = deps.updateBot;
    const target = { instanceId: "claude-bots", model: "claude-fable-5-1" };
    const result = await makeLifecycle({ ...deps, updateBot: async (input) => (updates.push(input), updateBot(input)) }).moveBotProvider({ environmentId: env, control, record: record(), model: target });
    expect(result).toEqual({ ok: true, value: undefined });
    // Every other chat of the project moves too (side chats, routines' fresh-chat runs), never the home chat twice.
    expect(updates).toEqual([expect.objectContaining({ projectId: "p1", model: target, chatThreadIds: ["t-side", "t-run"] })]);
    expect(stored).toEqual([expect.objectContaining({ providerInstanceId: "claude-bots", model: "claude-fable-5-1" })]);
    expect(calls).toEqual(["putBotState travel-planner if-match=sha256-rev"]);
    expect(log.at(-1)).toBe("refresh");
  });

  it("says so when T3 refuses, and writes no state", async () => {
    const { control, log: calls } = fakeControl();
    const { deps } = fakeDeps({ update: 'Bots run only on "claude-bots" or "codex-bots", not "codex".' });
    const result = await makeLifecycle(deps).moveBotProvider({ environmentId: env, control, record: record(), model: { instanceId: "codex", model: "x" } });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('not "codex"') });
    expect(calls).toEqual([]);
  });
});

describe("switchBotModel (the chat's model-unavailable switch, r2 NEW-3)", () => {
  it("saves as the edit page does: bot.json names the new model, its digest is recorded, and everything moves", async () => {
    const stored: Array<{ providerInstanceId?: string; model?: string; generated?: Record<string, string> }> = [];
    const { control, log: calls } = fakeControl();
    const put = control.putBotState.bind(control);
    (control as { putBotState: unknown }).putBotState = async (slug: string, state: never, conditions: { ifMatch?: string | null; create?: boolean }) => {
      stored.push(state);
      return put(slug, state, conditions);
    };
    const updates: Array<{ files?: Record<string, string>; model?: unknown }> = [];
    const { deps, log } = fakeDeps();
    const updateBot = deps.updateBot;
    const target = { instanceId: "claude-bots", model: "claude-haiku-5-5" };
    const result = await makeLifecycle({ ...deps, updateBot: async (input) => (updates.push(input), updateBot(input)) }).switchBotModel({ environmentId: env, control, record: record(), model: target, driver: "claudeAgent" });
    expect(result).toEqual({ ok: true, value: undefined });
    // One save: bot.json alone (the persona files don't name the model; a hand edit there stays), with the model.
    expect(updates).toHaveLength(1);
    expect(Object.keys(updates[0]!.files ?? {})).toEqual(["bot.json"]);
    expect(updates[0]!.model).toEqual(target);
    const written = JSON.parse(updates[0]!.files!["bot.json"]!) as { providers: ReadonlyArray<{ driver: string; model?: string }> };
    expect(written.providers).toEqual([{ driver: "claudeAgent", model: "claude-haiku-5-5" }]);
    // BotState: the model, and the new bot.json's digest (so the edit page and export see no drift).
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ providerInstanceId: "claude-bots", model: "claude-haiku-5-5" });
    expect(stored[0]!.generated?.["bot.json"]).not.toBe(record().state?.generated["bot.json"]);
    expect(calls).toEqual(["botState travel-planner", "putBotState travel-planner if-match=sha256-rev"]);
    // bot.json is no file a session loads: no restart for it.
    expect(log.some((line) => line.startsWith("restartSessions"))).toBe(false);
  });

  it("never overwrites an owner's edit saved meanwhile (the card's record can be 30 s old)", async () => {
    const theirs = plan.files["bot.json"]!.replace('"Travel Planner"', '"Trip Planner"');
    const { control, log: calls } = fakeControl();
    const updates: Array<unknown> = [];
    const { deps, log } = fakeDeps();
    const result = await makeLifecycle({ ...deps, readBotJson: async () => t3ok(theirs), updateBot: async (input) => (updates.push(input), t3ok(undefined)) }).switchBotModel({
      environmentId: env,
      control,
      record: record(),
      model: { instanceId: "claude-bots", model: "claude-haiku-5-5" },
      driver: "claudeAgent",
    });
    expect(result).toEqual({ ok: false, error: CHANGED_ELSEWHERE });
    expect(updates).toEqual([]);
    expect(calls).toEqual(["botState travel-planner"]);
    expect(log).toEqual(["refresh"]);
  });

  it("leaves a bot.json OpenBots didn't write to Edit, and touches nothing", async () => {
    const { control, log: calls } = fakeControl();
    const { deps, log } = fakeDeps();
    const result = await makeLifecycle(deps).switchBotModel({ environmentId: env, control, record: record({ botJsonIntegrity: "sha256-doctored" }), model: { instanceId: "fake", model: "slow" }, driver: "acpRegistry" });
    expect(result).toEqual({ ok: false, error: "Not switched here. bot.json was changed outside OpenBots: pick the model in Edit, where you can review it." });
    expect(log).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe("duplicateBot", () => {
  const context = { root: "/r", taken: ["travel-planner"], now: "2026-10-14T09:00:00.000Z", createdWith: "t" };

  it("copies a Bot whose bot.json this install wrote", async () => {
    const { control, log: calls } = fakeControl();
    const result = await makeLifecycle(fakeDeps().deps).duplicateBot({ environmentId: env, control, record: record(), name: "Travel Planner copy", model, context });
    expect(result).toEqual({ ok: true, value: { slug: "travel-planner-copy" } });
    expect(calls[0]).toBe("createBotFolder travel-planner-copy");
  });

  // The reviewer's bypass: a memory sentinel put into bot.json, then Duplicate. The copy would
  // record the doctored bot.json as its own clean baseline, and export it.
  it("refuses a bot.json changed outside OpenBots (or never written by it), and makes nothing", async () => {
    for (const tampered of [record({ botJsonIntegrity: "sha256-doctored" }), record({ state: null })]) {
      const { control, log: calls } = fakeControl();
      const { deps, log } = fakeDeps();
      const result = await makeLifecycle(deps).duplicateBot({ environmentId: env, control, record: tampered, name: "Leaky copy", model, context });
      expect(result).toMatchObject({ ok: false, error: expect.stringContaining("save it; then it can be duplicated") });
      expect(calls).toEqual([]);
      expect(log).toEqual([]);
    }
  });
});

describe("deleteBot", () => {
  it("removes T3's side, the folder, connector state and caps, then the state", async () => {
    const { control, log: calls } = fakeControl();
    const { deps, log } = fakeDeps();
    const result = await makeLifecycle(deps).deleteBot({ environmentId: env, control, record: record(), roots: ["/r"] });
    // An older launcher's folder delete says nothing about transcripts.
    expect(result).toEqual({ ok: true, value: { folderKept: null, routinesDeleted: 2, transcripts: null } });
    expect(log).toEqual(["removeBot p1", "invalidate /r/travel-planner", "refresh"]);
    // The launcher lists the Bot's chats from the server before its project goes (their logs are swept with the folder).
    expect(calls).toEqual(["captureBotChats travel-planner", "removeBotFolder travel-planner", "removeConnectors travel-planner", "removeBotLimits travel-planner", "removeBotState travel-planner"]);
  });

  it("reports what the folder delete removed outside the folder, and finishes when some of it stayed (RC-09)", async () => {
    const transcripts = { sessions: 2, removed: 6, providerLogs: 1, bytes: 872_000, kept: ["/s/claude-bots/file-history/x is a symlink"] };
    const { control, log: calls } = fakeControl();
    (control as unknown as { removeBotFolder: unknown }).removeBotFolder = async (slug: string) => {
      calls.push(`removeBotFolder ${slug}`);
      return ok({ deleted: true, transcripts });
    };
    const result = await makeLifecycle(fakeDeps().deps).deleteBot({ environmentId: env, control, record: record(), roots: ["/r"] });
    expect(result).toEqual({ ok: true, value: { folderKept: null, routinesDeleted: 2, transcripts } });
    // The folder (and the transcripts with it) go while the state, which names the threads, is still there.
    expect(calls.indexOf("removeBotFolder travel-planner")).toBeLessThan(calls.indexOf("removeBotState travel-planner"));
  });

  it("finishes when the caps can't be dropped (a leftover is keyed to this Bot, so no new Bot inherits it) (R3-015)", async () => {
    const { control, log: calls } = fakeControl({ removeBotLimits: no(503, "the launcher's limits file is damaged") });
    const result = await makeLifecycle(fakeDeps().deps).deleteBot({ environmentId: env, control, record: record(), roots: ["/r"] });
    expect(result).toMatchObject({ ok: true });
    expect(calls).toContain("removeBotState travel-planner");
  });

  it("surfaces a connector-state failure and keeps the state (so a retry finishes)", async () => {
    const { control, log: calls } = fakeControl({ removeConnectors: no(500, "disk full") });
    const { deps } = fakeDeps();
    const result = await makeLifecycle(deps).deleteBot({ environmentId: env, control, record: record(), roots: ["/r"] });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("connector settings stayed (disk full)") });
    expect(calls).not.toContain("removeBotState travel-planner");
  });

  it("stops at a refused folder (a git checkout inside) and leaves a folder outside the root alone", async () => {
    const refused = fakeControl({ removeBotFolder: no(409, "refusing to delete a folder with a git checkout in it: code/.git") });
    const result = await makeLifecycle(fakeDeps().deps).deleteBot({ environmentId: env, control: refused.control, record: record(), roots: ["/r"] });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("code/.git") });
    expect(refused.log).toEqual(["captureBotChats travel-planner", "removeBotFolder travel-planner"]);
    const outside = fakeControl();
    const kept = await makeLifecycle(fakeDeps().deps).deleteBot({ environmentId: env, control: outside.control, record: record({ workspaceRoot: "/elsewhere/travel-planner" }), roots: ["/r"] });
    // Not the launcher's folder: nothing filed under it is touched either.
    expect(kept).toMatchObject({ ok: true, value: { folderKept: "/elsewhere/travel-planner", transcripts: null } });
    expect(outside.log).not.toContain("removeBotFolder travel-planner");
    expect(outside.log).not.toContain("captureBotChats travel-planner");
  });
});

describe("the creation intro", () => {
  const project = { id: "p1", title: "Travel Planner", workspaceRoot: "/r/travel-planner", defaultModel: model } as unknown as ProjectSummary;
  const homeThread = (overrides: Partial<ThreadSummary> = {}) =>
    ({ id: "t1", projectId: "p1", title: "Travel Planner", pinnedAt: "2026-10-14T00:00:00.000Z", autoSettleDisabledAt: "2026-10-14T00:00:00.000Z", latestUserMessageAt: null, latestRunStartedAt: null, activeRunId: null, ...overrides }) as unknown as ThreadSummary;
  type Grants = ReadonlyArray<{ readonly slug: string; readonly classes: ReadonlyArray<string> }>;

  /** The launcher's store for one Bot's state: revisions, If-Match and create-only, like the real one. */
  /** What Connect apps reads (`/v1/executor`, its feed, its apps); unreadable when absent. */
  type AppsRead = { readonly status: Partial<ExecutorStatus>; readonly entries?: ReadonlyArray<Partial<AvailableAppEntry>>; readonly apps?: ReadonlyArray<Partial<CatalogApp>> };
  function launcher(options: { readonly refuseIntro?: boolean; readonly grants?: Grants | "unreadable"; readonly apps?: AppsRead; readonly plan?: NewBotPlan } = {}) {
    const made = options.plan ?? plan;
    let stored: Record<string, unknown> | null = null;
    let revision = 0;
    const log: Array<string> = [];
    const etag = () => `"rev-${revision}"`;
    const control = {
      createBotFolder: async () => ok({ created: true, path: "/r/travel-planner" }),
      removeBotFolder: async () => ok({ deleted: true }),
      removeBotState: async () => ok({ deleted: true }),
      botState: async () => (stored === null ? no(404, "no such state") : { ok: true, value: structuredClone(stored), etag: etag() }),
      putBotState: async (_slug: string, state: Record<string, unknown>, conditions: { ifMatch?: string | null; create?: boolean } = {}) => {
        if (options.refuseIntro && "intro" in state) {
          log.push("put refused");
          return no(400, "intro: unknown key");
        }
        if (conditions.create ? stored !== null : conditions.ifMatch !== etag()) {
          log.push("put 412");
          return no(412, "stale");
        }
        stored = structuredClone(state);
        revision += 1;
        log.push(`put ${(state["intro"] as { status: string } | undefined)?.status ?? "no intro"}`);
        return ok({});
      },
      executor: async () => (options.apps ? ok({ configured: false, reachable: false, mode: null, findings: [], problems: [], ...options.apps.status }) : no(500, "no launcher answer")),
      availableApps: async () => ok({ version: 1, configured: true, mode: "managed", entries: options.apps?.entries ?? [], custom: [], at: "2026-10-14T09:00:00.000Z" }),
      executorCatalog: async () => ok({ version: 1, configured: true, mode: "managed", apps: options.apps?.apps ?? [] }),
      connectors: async (slug: string) =>
        options.grants === undefined ? no(404, "no connector state") : options.grants === "unreadable" ? no(500, "disk") : ok({ botId: slug, allowlist: { version: 1, apps: options.grants }, manifest: null, bundle: [] }),
    } as unknown as ControlClient;
    /** The record a page sees now (a reload reads it afresh). */
    const read = (thread: Partial<ThreadSummary> = {}): BotRecord =>
      joinBotRecords({
        listing: { root: "/r", bots: [{ botId: made.slug, folder: true, state: stored, problem: null, revision: etag() }] },
        projects: [project],
        threads: [homeThread(thread)],
        specs: new Map([[made.slug, made.files["bot.json"]!]]),
      })[0]!;
    return { control, log, read, intro: () => stored?.["intro"] };
  }

  /** T3's side: a command id it already accepted is replayed, never a second turn. */
  /**
   * T3's side: a command id it already accepted is replayed, never a second turn; one it refused
   * (`refuse` says which) keeps a rejected receipt and is refused again for good, as T3 does.
   */
  function t3Thread(failFirst = false, refuse: (commandId: string) => boolean = () => false) {
    const receipts = new Map<string, "accepted" | "rejected">();
    const turns: Array<ChatSendInput> = [];
    let calls = 0;
    // What T3 answers (adapter `sendFailure` tells it from a lost answer by this tag).
    const refused = (error: string): CommandResult<never> => ({ ok: false, error, cause: { _tag: "OrchestrationV2DispatchCommandError", message: error } });
    const sendMessage = async (input: ChatSendInput): Promise<CommandResult<unknown>> => {
      calls += 1;
      if (failFirst && calls === 1) return t3no("socket closed");
      const id = input.commandId;
      if (id !== undefined && receipts.get(id) === "rejected") return refused(`Command ${id} was previously rejected: Thread t1 already has an active run`);
      if (id !== undefined && receipts.get(id) === "accepted") return t3ok(undefined);
      if (id !== undefined && refuse(id)) {
        receipts.set(id, "rejected");
        return refused("Thread t1 already has an active run");
      }
      if (id !== undefined) receipts.set(id, "accepted");
      turns.push(input);
      return t3ok(undefined);
    };
    return { sendMessage, turns, calls: () => calls };
  }

  const setup = (options: Parameters<typeof launcher>[0] = {}, failFirst = false, refuse?: (commandId: string) => boolean) => {
    const store = launcher(options);
    const t3 = t3Thread(failFirst, refuse);
    const lifecycle = () => makeLifecycle(fakeDeps({}, t3.sendMessage).deps);
    return { ...store, t3, lifecycle, first: lifecycle() };
  };
  const open = (lifecycle: ReturnType<typeof makeLifecycle>, control: ControlClient, record: BotRecord) => lifecycle.sendIntro({ environmentId: env, control, record, driver: "claudeAgent" });

  it("create records it pending; the first open sends it exactly once, and a reload doesn't send it again", async () => {
    const { control, read, intro, t3, first, lifecycle } = setup();
    expect(await first.createBot({ environmentId: env, control, plan, intro: true })).toMatchObject({ ok: true });
    expect(intro()).toEqual({ status: "pending" });

    expect(await open(first, control, read())).toEqual({ ok: true, value: "sent" });
    expect(t3.turns).toHaveLength(1);
    const [turn] = t3.turns;
    expect(turn).toMatchObject({ threadId: "t1", commandId: "openbots-intro:t1", messageId: "openbots-intro:t1", dispatchMode: "start" });
    expect(isIntroMessage(turn!.text)).toBe(true);
    expect(turn!.text).toContain("AskUserQuestion");
    expect(intro()).toEqual({ status: "sent", at: "2026-10-14T09:00:00.000Z", messageId: "openbots-intro:t1" });

    // A reload: a new page reads the stored state (and T3's row now shows the intro's run).
    expect(await open(lifecycle(), control, read({ latestUserMessageAt: "2026-10-14T09:00:01.000Z", latestRunStartedAt: "2026-10-14T09:00:01.000Z" }))).toEqual({ ok: true, value: "none" });
    expect(await open(lifecycle(), control, read())).toEqual({ ok: true, value: "none" });
    expect(t3.calls()).toBe(1);
  });

  it("names only apps Connect apps lists here, and none where apps can't run (dogfood: Gmail isn't in the catalog)", async () => {
    // The Travel Planner template: Gmail and Google Calendar would help.
    const travel = findTemplate("travel-planner")!;
    const fromTemplate = planNewBot({ draft: draftFromTemplate(travel, { model, avatar: { shape: "pill", color: "#4b9cf5" } }), template: travel, context: { root: "/r", taken: [], now: "2026-10-14T00:00:00.000Z", createdWith: "t" } });
    const sent = async (apps: AppsRead | undefined) => {
      const { control, read, t3, first } = setup({ grants: [], plan: fromTemplate, ...(apps ? { apps } : {}) });
      await first.createBot({ environmentId: env, control, plan: fromTemplate, intro: true });
      expect(await open(first, control, read())).toEqual({ ok: true, value: "sent" });
      return t3.turns[0]!.text;
    };
    // This computer can't run apps: Connect apps lists only the one-tap apps, and none can be connected.
    const oldHost = await sent({ status: { hostProblem: "Connected apps need a newer system (glibc 2.35+)" } });
    expect(oldHost).toContain("Apps can't run on this computer, so promise none");
    expect(oldHost).toContain("from another computer that can run them");
    expect(oldHost).toContain(travel.withoutApps);
    expect(oldHost).not.toMatch(/Gmail|Google Calendar|help most/);
    // Apps on, and the feed lists Gmail but not Google Calendar: only Gmail is named.
    const feed = await sent({ status: { configured: true, reachable: true, mode: "managed" }, entries: [{ id: "gmail", package: "gmail", name: "Gmail", description: "", category: "email", auth: [] }] });
    expect(feed).toContain("name the ones that would help most (Gmail): the owner connects them in Connect apps.");
    expect(feed).not.toContain("Google Calendar");
    // Apps on, neither listed: no promise, what it does without them instead.
    const neither = await sent({ status: { configured: true, reachable: true, mode: "managed" } });
    expect(neither).toContain("The apps that would help aren't in Connect apps here, so promise none");
    expect(neither).not.toMatch(/Gmail|Google Calendar/);
    // Unknown (the launcher didn't answer): its suggested apps, as before.
    expect(await sent(undefined)).toContain("name the ones that would help most (Gmail and Google Calendar)");
  });

  it("two tabs opening it at once start one turn (T3 replays the second) and record it once", async () => {
    const { control, read, intro, log, t3, first, lifecycle } = setup();
    await first.createBot({ environmentId: env, control, plan, intro: true });
    const [a, b] = [read(), read()];
    const results = await Promise.all([open(lifecycle(), control, a), open(lifecycle(), control, b)]);
    expect(results).toEqual([
      { ok: true, value: "sent" },
      { ok: true, value: "sent" },
    ]);
    expect(t3.calls()).toBe(2);
    expect(t3.turns).toHaveLength(1);
    expect(log.filter((line) => line === "put sent")).toHaveLength(1);
    expect(intro()).toMatchObject({ status: "sent" });
  });

  it("restarts an intro that was cut off with the next attempt's ids, once across tabs, and records it (RC-17)", async () => {
    const { control, read, intro, log, t3, first, lifecycle } = setup({ grants: [] });
    await first.createBot({ environmentId: env, control, plan, intro: true });
    // Not sent yet: nothing to restart (the first send is sendIntro's).
    const early = await first.restartIntro({ environmentId: env, control, record: read(), driver: "claudeAgent", attempt: 2 });
    expect(early).toEqual({ ok: false, error: "This Bot has no intro to restart." });
    await open(first, control, read());
    const restart = (lifecycleInstance: ReturnType<typeof makeLifecycle>) => lifecycleInstance.restartIntro({ environmentId: env, control, record: read(), driver: "claudeAgent", attempt: 2 });
    // Two tabs at once: the same ids, so T3 replays the second; one turn.
    expect(await Promise.all([restart(lifecycle()), restart(lifecycle())])).toEqual([
      { ok: true, value: undefined },
      { ok: true, value: undefined },
    ]);
    expect(t3.turns).toHaveLength(2);
    const again = t3.turns[1]!;
    expect(again).toMatchObject({ threadId: "t1", commandId: "openbots-intro:t1:2", messageId: "openbots-intro:t1:2", dispatchMode: "start" });
    expect(isIntroMessage(again.text)).toBe(true);
    expect(again.text).toContain("your first intro was cut off before it finished");
    expect(intro()).toEqual({ status: "sent", at: "2026-10-14T09:00:00.000Z", messageId: "openbots-intro:t1:2" });
    expect(log.filter((line) => line === "put sent").length).toBeGreaterThanOrEqual(2);
    // Never the first attempt's ids again, and never on a disallowed instance.
    expect(await first.restartIntro({ environmentId: env, control, record: read(), driver: "claudeAgent", attempt: 1 })).toMatchObject({ ok: false });
    expect(await first.restartIntro({ environmentId: env, control, record: read(), driver: "codex", attempt: 3, providerProblem: "not allowed" })).toEqual({ ok: false, error: "not allowed" });
    // …nor on a model this host lacks (QA-2 B3 review).
    const stuck = botModelProblem({ instanceId: "claude-bots", model: "claude-opus-4-1" }, { restricted: true, available: ["claude-haiku-5-5"], source: "modelOverrides" });
    expect(await first.restartIntro({ environmentId: env, control, record: read(), driver: "claudeAgent", attempt: 3, providerProblem: stuck })).toEqual({ ok: false, error: stuck });
    expect(t3.turns).toHaveLength(2);
  });

  it("a Restart T3 refused is recorded, and the next Restart takes the next attempt instead of being refused forever (review follow-up 4)", async () => {
    let refusing = true;
    const { control, read, intro, t3, first } = setup({ grants: [] }, false, (id) => refusing && id === "openbots-intro:t1:2");
    await first.createBot({ environmentId: env, control, plan, intro: true });
    await open(first, control, read());
    const refused = await first.restartIntro({ environmentId: env, control, record: read(), driver: "claudeAgent", attempt: 2 });
    expect(refused).toEqual({ ok: false, error: "Couldn't restart Travel Planner's intro: Thread t1 already has an active run" });
    expect(intro()).toEqual({ status: "sent", at: "2026-10-14T09:00:00.000Z", messageId: "openbots-intro:t1", attempt: 2 });
    // The chat's offer now names attempt 3: past the cut-off run's attempt (1) and the stored one (2).
    const runs = [{ ordinal: 1, status: "interrupted", userMessageId: "openbots-intro:t1" }];
    const next = introCutOff({ threadId: "t1", runs, busy: false, storedAttempt: read().state?.intro?.attempt })!.attempt;
    expect(next).toBe(3);
    refusing = false;
    expect(await first.restartIntro({ environmentId: env, control, record: read(), driver: "claudeAgent", attempt: next })).toEqual({ ok: true, value: undefined });
    expect(t3.turns.map((turn) => turn.commandId)).toEqual(["openbots-intro:t1", "openbots-intro:t1:3"]);
    // The attempt stays recorded (never lowered); the message id is the one that went out.
    expect(intro()).toEqual({ status: "sent", at: "2026-10-14T09:00:00.000Z", messageId: "openbots-intro:t1:3", attempt: 2 });
  });

  it("a first send T3 refused takes the next attempt next time; a send that may not have reached T3 keeps its ids", async () => {
    // A lost reply (no answer from T3): the same ids again, so T3 replays rather than starts twice.
    const lost = setup({}, true);
    await lost.first.createBot({ environmentId: env, control: lost.control, plan, intro: true });
    expect(await open(lost.first, lost.control, lost.read())).toMatchObject({ ok: false });
    expect(lost.intro()).toEqual({ status: "pending" });
    expect(await open(lost.first, lost.control, lost.read())).toEqual({ ok: true, value: "sent" });
    expect(lost.t3.turns.map((turn) => turn.commandId)).toEqual(["openbots-intro:t1"]);

    // Refused: recorded, and the next open sends attempt 2 (T3 would refuse attempt 1 for good).
    let refusing = true;
    const { control, read, intro, t3, first } = setup({}, false, (id) => refusing && id === "openbots-intro:t1");
    await first.createBot({ environmentId: env, control, plan, intro: true });
    expect(await open(first, control, read())).toMatchObject({ ok: false });
    expect(intro()).toEqual({ status: "pending", attempt: 1 });
    refusing = false;
    expect(await open(first, control, read())).toEqual({ ok: true, value: "sent" });
    expect(t3.turns.map((turn) => turn.commandId)).toEqual(["openbots-intro:t1:2"]);
    expect(intro()).toEqual({ status: "sent", at: "2026-10-14T09:00:00.000Z", messageId: "openbots-intro:t1:2", attempt: 1 });
  });

  it("a skipped intro is never restarted", async () => {
    const { control, read, t3, first } = setup();
    await first.createBot({ environmentId: env, control, plan, intro: false });
    expect(await first.restartIntro({ environmentId: env, control, record: read(), driver: "claudeAgent", attempt: 2 })).toMatchObject({ ok: false });
    expect(t3.calls()).toBe(0);
  });

  it("re-renders in one tab share one attempt", async () => {
    const { control, read, t3, first } = setup();
    await first.createBot({ environmentId: env, control, plan, intro: true });
    const record = read();
    await Promise.all([open(first, control, record), open(first, control, record), open(first, control, record)]);
    expect(t3.calls()).toBe(1);
  });

  it("Skip intro records it skipped, and nothing is sent", async () => {
    const { control, read, intro, t3, first } = setup();
    await first.createBot({ environmentId: env, control, plan, intro: false });
    expect(intro()).toEqual({ status: "skipped", at: "2026-10-14T09:00:00.000Z" });
    expect(await open(first, control, read())).toEqual({ ok: true, value: "none" });
    expect(t3.calls()).toBe(0);
  });

  it("a chat that already started gets none, recorded as skipped", async () => {
    const { control, read, intro, t3, first } = setup();
    await first.createBot({ environmentId: env, control, plan, intro: true });
    expect(await open(first, control, read({ latestUserMessageAt: "2026-10-14T08:59:00.000Z" }))).toEqual({ ok: true, value: "skipped" });
    expect(t3.calls()).toBe(0);
    expect(intro()).toMatchObject({ status: "skipped" });
    const running = setup();
    await running.first.createBot({ environmentId: env, control: running.control, plan, intro: true });
    expect(await open(running.first, running.control, running.read({ activeRunId: "run-1" }))).toEqual({ ok: true, value: "skipped" });
  });

  it("a failed send stays pending, and the next open retries with the same ids", async () => {
    const { control, read, intro, t3, first } = setup({}, true);
    await first.createBot({ environmentId: env, control, plan, intro: true });
    expect(await open(first, control, read())).toMatchObject({ ok: false, error: expect.stringContaining("socket closed") });
    expect(intro()).toEqual({ status: "pending" });
    expect(await open(first, control, read())).toEqual({ ok: true, value: "sent" });
    expect(t3.turns.map((turn) => turn.commandId)).toEqual(["openbots-intro:t1"]);
  });

  it("waits while the Bot is on an instance Bots may not use, and goes out once it's moved", async () => {
    const { control, read, intro, t3, first } = setup();
    await first.createBot({ environmentId: env, control, plan, intro: true });
    const refused = 'Bots run only on "claude-bots" or "codex-bots", not "codex".';
    expect(await first.sendIntro({ environmentId: env, control, record: read(), driver: "codex", providerProblem: refused })).toEqual({ ok: true, value: "none" });
    expect(t3.calls()).toBe(0);
    expect(intro()).toEqual({ status: "pending" });
    expect(await first.sendIntro({ environmentId: env, control, record: read(), driver: "claudeAgent", providerProblem: null })).toEqual({ ok: true, value: "sent" });
    expect(t3.turns).toHaveLength(1);
  });

  it("waits while the Bot's model isn't available on this host (it would quietly run on Opus), and goes out once it's switched (QA-2 B3 review)", async () => {
    const { control, read, intro, t3, first } = setup();
    await first.createBot({ environmentId: env, control, plan, intro: true });
    const restricted = { restricted: true, available: ["claude-haiku-5-5"], source: "modelOverrides" };
    const stuck = botModelProblem({ instanceId: "claude-bots", model: "us.anthropic.claude-nope-9-v1:0" }, restricted);
    expect(stuck).toBe("us.anthropic.claude-nope-9-v1:0 isn't available on this computer: switch to a model that works here first.");
    expect(await first.sendIntro({ environmentId: env, control, record: read(), driver: "claudeAgent", providerProblem: stuck })).toEqual({ ok: true, value: "none" });
    expect(t3.calls()).toBe(0);
    expect(intro()).toEqual({ status: "pending" });
    // A model that works here, an unrestricted host, another instance: nothing in the way.
    expect(botModelProblem({ instanceId: "claude-bots", model: "claude-haiku-5-5" }, restricted)).toBeNull();
    expect(botModelProblem({ instanceId: "claude-bots", model: "claude-nope-9" }, { restricted: false, available: [], source: null })).toBeNull();
    expect(botModelProblem({ instanceId: "fake", model: "default" }, restricted)).toBeNull();
    expect(botModelProblem(null, restricted)).toBeNull();
    expect(await first.sendIntro({ environmentId: env, control, record: read(), driver: "claudeAgent", providerProblem: botModelProblem({ instanceId: "claude-bots", model: "claude-haiku-5-5" }, restricted) })).toEqual({ ok: true, value: "sent" });
    expect(t3.turns).toHaveLength(1);
  });

  it("duplicates and imports (no intro option) get none", async () => {
    const { control, read, intro, t3, first } = setup();
    await first.createBot({ environmentId: env, control, plan });
    expect(intro()).toBeUndefined();
    expect(await open(first, control, read())).toEqual({ ok: true, value: "none" });
    expect(t3.calls()).toBe(0);
  });

  it("an older launcher that refuses the field still keeps the Bot, without an intro", async () => {
    const { control, log, intro, first } = setup({ refuseIntro: true });
    expect(await first.createBot({ environmentId: env, control, plan, intro: true })).toEqual({ ok: true, value: { slug: "travel-planner" } });
    expect(log).toEqual(["put refused", "put no intro"]);
    expect(intro()).toBeUndefined();
  });

  it("tells the Bot what the launcher granted, or to go by its own tools when that's unknown", async () => {
    const granted = setup({ grants: [{ slug: "gmail", classes: ["read", "write"] }] });
    await granted.first.createBot({ environmentId: env, control: granted.control, plan, intro: true });
    await open(granted.first, granted.control, granted.read());
    expect(granted.t3.turns[0]!.text).toContain("OpenBots gave you Gmail (read, write)");
    const unknown = setup({ grants: "unreadable" });
    await unknown.first.createBot({ environmentId: env, control: unknown.control, plan, intro: true });
    await open(unknown.first, unknown.control, unknown.read());
    expect(unknown.t3.turns[0]!.text).toContain("only ones whose tools you actually have (connected apps are tools of the `connectors` server)");
    const none = setup();
    await none.first.createBot({ environmentId: env, control: none.control, plan, intro: true });
    await open(none.first, none.control, none.read());
    expect(none.t3.turns[0]!.text).toContain("you have none. Say so in a few words.");
  });
});

describe("avatars", () => {
  it("bot-ui draws exactly the shapes a BotSpec can name, and the picker offers the shipped family's", () => {
    expect(Object.keys(BOT_AVATAR_SHAPES).toSorted()).toEqual([...AVATAR_FAMILIES.pixel, ...AVATAR_FAMILIES.flat].toSorted());
    expect(AVATAR_SHAPES).toEqual(AVATAR_FAMILIES[AVATAR_FAMILY]);
  });
});

describe("the primary Bot's star (bots/primary.ts)", () => {
  const stateOf = (slug: string, primary: boolean) => ({ ...(botStateJson(record().state!) as Record<string, unknown>), slug, workspaceRoot: `/r/${slug}`, primary });
  /** The launcher's stored states, If-Match and all. */
  function store(initial: Record<string, Record<string, unknown>>) {
    const states = new Map<string, { value: Record<string, unknown>; revision: number }>(Object.entries(initial).map(([slug, value]) => [slug, { value, revision: 1 }]));
    const log: Array<string> = [];
    const control = {
      listBots: async () => ok({ root: "/r", roots: ["/r"], taken: [...states.keys()], bots: [...states].map(([botId, entry]) => ({ botId, folder: true, state: entry.value, problem: null, revision: `r${entry.revision}` })) }),
      botState: async (slug: string) => {
        const entry = states.get(slug);
        return entry ? { ok: true, value: entry.value, etag: `r${entry.revision}` } : no(404, "no state");
      },
      putBotState: async (slug: string, body: Record<string, unknown>, conditions: { ifMatch?: string | null; create?: boolean } = {}) => {
        const entry = states.get(slug);
        if (conditions.create ? entry !== undefined : entry === undefined || conditions.ifMatch !== `r${entry.revision}`) return no(412, "stale");
        log.push(`put ${slug} primary=${String(body.primary)}${body.offers ? ` offers=${JSON.stringify(body.offers)}` : ""}`);
        states.set(slug, { value: body, revision: (entry?.revision ?? 0) + 1 });
        return ok({});
      },
      createBotFolder: async () => ok({ created: true, path: "/r/x" }),
    } as unknown as ControlClient;
    const primary = (slug: string) => states.get(slug)?.value.primary;
    return { control, log, primary, states };
  }

  it("starring one takes the star off the other first; there is only ever one", async () => {
    const { control, log, primary } = store({ ada: stateOf("ada", true), bea: stateOf("bea", false), cy: stateOf("cy", false) });
    const result = await makeLifecycle(fakeDeps().deps).setPrimaryBySlug(control, "bea", true);
    expect(result).toEqual({ ok: true, value: { unstarred: ["ada"] } });
    expect(log).toEqual(["put ada primary=false", "put bea primary=true"]);
    expect([primary("ada"), primary("bea"), primary("cy")]).toEqual([false, true, false]);
    // Starring it again writes nothing.
    expect(await makeLifecycle(fakeDeps().deps).setPrimaryBySlug(control, "bea", true)).toEqual({ ok: true, value: { unstarred: [] } });
    expect(log).toHaveLength(2);
  });

  it("removing the star names the Bot whose Look ahead turns off", async () => {
    const { control, log, primary } = store({ ada: stateOf("ada", true) });
    expect(await makeLifecycle(fakeDeps().deps).setPrimaryBySlug(control, "ada", false)).toEqual({ ok: true, value: { unstarred: ["ada"] } });
    expect(log).toEqual(["put ada primary=false"]);
    expect(primary("ada")).toBe(false);
  });

  it("Not now and Dismiss go to the Bot's offer ledger, once", async () => {
    const { control, log, states } = store({ ada: stateOf("ada", true) });
    const lifecycle = makeLifecycle(fakeDeps().deps);
    expect(await lifecycle.markOfferBySlug(control, "ada", "look-ahead", "not-now")).toEqual({ ok: true, value: undefined });
    expect(await lifecycle.markOfferBySlug(control, "ada", "look-ahead", "not-now")).toEqual({ ok: true, value: undefined });
    expect(log).toEqual([`put ada primary=true offers=[{"offer":"look-ahead","outcome":"not-now","at":"2026-10-14T09:00:00.000Z"}]`]);
    // Starring it again (after a Remove as primary) forgets the Not now.
    await lifecycle.setPrimaryBySlug(control, "ada", false);
    await lifecycle.setPrimaryBySlug(control, "ada", true);
    expect(states.get("ada")?.value.offers).toEqual([]);
    expect(await lifecycle.markOfferBySlug(control, "nobody", "look-ahead", "dismissed")).toMatchObject({ ok: false });
  });

  it("OpenBot is made starred, and no other Bot keeps a star beside it", async () => {
    const { control, primary } = store({ ada: stateOf("ada", true) });
    const result = await makeLifecycle(fakeDeps().deps).createBot({ environmentId: env, control, plan, firstRun: true });
    expect(result).toEqual({ ok: true, value: { slug: "travel-planner" } });
    expect([primary("travel-planner"), primary("ada")]).toEqual([true, false]);
  });
});

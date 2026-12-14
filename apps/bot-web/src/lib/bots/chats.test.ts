import { botStateJson, draftFromTemplate, joinBotRecords, newBotState, planNewBot, type BotRecord } from "@open-bots/bot-kit/bots";
import type { ControlClient, ControlResult } from "@open-bots/bot-kit/control";
import { decodeBotState } from "@open-bots/bot-kit/domain";
import type { CommandResult, EnvironmentId, ProjectSummary, ThreadSummary } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import { makeChatActions, type ChatDeps } from "./chatsCore";
import { botChatOfPath, presenceBody } from "../presence";

const env = "env-1" as EnvironmentId;
const model = { instanceId: "fake", model: "default" };
const t3ok = <A>(value: A): CommandResult<A> => ({ ok: true, value });
const t3no = (error: string): CommandResult<never> => ({ ok: false, error, cause: error });

const plan = planNewBot({
  draft: { ...draftFromTemplate(undefined, { model, avatar: { shape: "pill", color: "#4b9cf5" } }), name: "Travel Planner" },
  context: { root: "/r", taken: [], now: "2026-10-14T00:00:00.000Z", createdWith: "t" },
});

const record = (chatThreadIds: ReadonlyArray<string> = []): BotRecord => {
  const state = { ...newBotState({ plan, environmentId: env, projectId: "p1", homeThreadId: "t1", routineTasks: {}, now: "2026-10-14T00:00:00.000Z" }), previousThreadIds: ["t0"], chatThreadIds };
  const [joined] = joinBotRecords({
    listing: { root: "/r", bots: [{ botId: plan.slug, folder: true, state: botStateJson(state as never), problem: null, revision: "rev-1" }] },
    projects: [{ id: "p1", title: "Travel Planner", workspaceRoot: "/r/travel-planner", defaultModel: model } as unknown as ProjectSummary],
    threads: [{ id: "t1", projectId: "p1", pinnedAt: "2026-10-14T00:00:00.000Z", autoSettleDisabledAt: null } as unknown as ThreadSummary],
    specs: new Map([[plan.slug, plan.files["bot.json"]!]]),
  });
  return joined!;
};

/** The launcher's stored state, revisioned: `conflicts` 412s the next writes (another tab won). */
function fakeLauncher(initial: BotRecord, options: { conflicts?: number; deleteFails?: string; phone?: boolean } = {}) {
  let stored = botStateJson(initial.state!) as Record<string, unknown>;
  let revision = 1;
  let conflicts = options.conflicts ?? 0;
  const log: Array<string> = [];
  const control = {
    botState: async (slug: string): Promise<ControlResult<unknown>> => {
      log.push(`read ${slug}`);
      return { ok: true, value: stored, etag: `"rev-${revision}"` };
    },
    putBotState: async (slug: string, state: Record<string, unknown>, conditions: { ifMatch?: string | null }) => {
      if (options.phone) {
        log.push(`put ${slug} local_only`);
        return { ok: false, status: 403, error: "Change this on your computer.", code: "local_only" };
      }
      if (conflicts > 0) {
        conflicts -= 1;
        revision += 1;
        log.push(`put ${slug} 412`);
        return { ok: false, status: 412, error: "changed" };
      }
      if (conditions.ifMatch !== `"rev-${revision}"`) return { ok: false, status: 412, error: "stale" };
      stored = state;
      revision += 1;
      log.push(`put ${slug} chats=${(state["chatThreadIds"] as ReadonlyArray<string>).join(",")}`);
      return { ok: true, value: state, etag: `"rev-${revision}"` };
    },
    deleteBotChat: async (slug: string, threadId: string) => {
      log.push(`delete ${slug} ${threadId}`);
      return options.deleteFails
        ? { ok: false, status: 409, error: options.deleteFails }
        : { ok: true, value: { deleted: true, transcripts: { sessions: 1, removed: 2, providerLogs: 1, bytes: 10, kept: [] } } };
    },
  } as unknown as ControlClient;
  return { control, log, chats: () => decodeBotState(stored).chatThreadIds as ReadonlyArray<string> };
}

function fakeDeps(fail: { create?: string } = {}) {
  const log: Array<string> = [];
  const deps: ChatDeps = {
    createChat: async (input) => {
      log.push(`createChat ${input.projectId} ${input.threadId} "${input.title}" ${input.model.instanceId}/${input.model.model}`);
      return fail.create ? t3no(fail.create) : t3ok({ threadId: input.threadId });
    },
    renameChat: async (input) => {
      log.push(`renameChat ${input.threadId} "${input.title}"`);
      return t3ok(undefined);
    },
    archiveChat: async (input) => {
      log.push(`archiveChat ${input.threadId} ${input.archived}`);
      return t3ok(undefined);
    },
    refresh: async () => void log.push("refresh"),
    newId: () => "t-new",
    now: () => "2026-10-16T10:00:00.000Z",
  };
  return { deps, log };
}

describe("side chat actions (docs/hld/side-chats.md)", () => {
  it("create records the id in BotState first, then makes the chat on the Bot's model", async () => {
    const launcher = fakeLauncher(record());
    const { deps, log } = fakeDeps();
    const made = await makeChatActions(deps).createChat({ environmentId: env, control: launcher.control, record: record(), title: "New chat" });
    expect(made).toEqual({ ok: true, value: { threadId: "t-new" } });
    expect([...launcher.log, ...log]).toEqual(["read travel-planner", "put travel-planner chats=t-new", 'createChat p1 t-new "New chat" fake/default', "refresh"]);
    expect(launcher.chats()).toEqual(["t-new"]);
  });

  it("a chat the server refused leaves no recorded id; a race with another tab is read again once", async () => {
    const refused = fakeLauncher(record(["t-a"]));
    const failing = fakeDeps({ create: "no such project" });
    const result = await makeChatActions(failing.deps).createChat({ environmentId: env, control: refused.control, record: record(["t-a"]), title: "New chat" });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("no such project") });
    expect(refused.chats()).toEqual(["t-a"]);

    const raced = fakeLauncher(record(), { conflicts: 1 });
    const { deps } = fakeDeps();
    expect(await makeChatActions(deps).createChat({ environmentId: env, control: raced.control, record: record(), title: "New chat" })).toMatchObject({ ok: true });
    expect(raced.log.filter((line) => line.startsWith("put"))).toEqual(["put travel-planner 412", "put travel-planner chats=t-new"]);
  });

  it("a phone starts a chat too: the recorded chats are the computer's, the chat is still made", async () => {
    const launcher = fakeLauncher(record(), { phone: true });
    const { deps, log } = fakeDeps();
    expect(await makeChatActions(deps).createChat({ environmentId: env, control: launcher.control, record: record(), title: "New chat" })).toEqual({ ok: true, value: { threadId: "t-new" } });
    expect(launcher.log).toEqual(["read travel-planner", "put travel-planner local_only"]);
    expect(log).toEqual(['createChat p1 t-new "New chat" fake/default', "refresh"]);
  });

  it("refuses a name that doesn't show, and never touches the home chat", async () => {
    const launcher = fakeLauncher(record(["t-side"]));
    const { deps, log } = fakeDeps();
    const actions = makeChatActions(deps);
    expect(await actions.createChat({ environmentId: env, control: launcher.control, record: record(), title: "‮evil" })).toMatchObject({ ok: false, error: expect.stringContaining("don't show") });
    for (const threadId of ["t1", "t0"]) {
      expect(await actions.renameChat({ environmentId: env, record: record(), threadId, title: "x" })).toMatchObject({ ok: false });
      expect(await actions.archiveChat({ environmentId: env, record: record(), threadId, archived: true })).toMatchObject({ ok: false, error: expect.stringContaining("home chat") });
      expect(await actions.deleteChat({ control: launcher.control, record: record(), threadId })).toMatchObject({ ok: false, error: expect.stringContaining("home chat") });
    }
    expect(log).toEqual([]);
    expect(launcher.log).toEqual([]);
    expect(await actions.renameChat({ environmentId: env, record: record(), threadId: "t-side", title: "  Trip planning " })).toEqual({ ok: true, value: undefined });
    expect(await actions.archiveChat({ environmentId: env, record: record(), threadId: "t-side", archived: true })).toEqual({ ok: true, value: undefined });
    expect(log).toEqual(['renameChat t-side "Trip planning"', "archiveChat t-side true"]);
  });

  it("delete goes through the launcher, then the id leaves BotState; a refusal changes nothing", async () => {
    const launcher = fakeLauncher(record(["t-a", "t-side"]));
    const { deps } = fakeDeps();
    const done = await makeChatActions(deps).deleteChat({ control: launcher.control, record: record(["t-a", "t-side"]), threadId: "t-side" });
    expect(done).toMatchObject({ ok: true, value: { kept: [] } });
    expect(launcher.log).toEqual(["delete travel-planner t-side", "read travel-planner", "put travel-planner chats=t-a"]);
    const refused = fakeLauncher(record(["t-side"]), { deleteFails: "not a chat of this Bot" });
    expect(await makeChatActions(deps).deleteChat({ control: refused.control, record: record(["t-side"]), threadId: "t-side" })).toMatchObject({ ok: false, error: expect.stringContaining("not a chat of this Bot") });
    expect(refused.chats()).toEqual(["t-side"]);
  });
});

describe("presence names the chat", () => {
  it("botChatOfPath: the home chat, a side chat, nothing else", () => {
    expect(botChatOfPath("/bots/brief", "brief")).toEqual({ slug: "brief", threadId: null });
    expect(botChatOfPath("/bots/brief/", "brief")).toEqual({ slug: "brief", threadId: null });
    expect(botChatOfPath("/bots/brief/chats/t%3A1", "brief")).toEqual({ slug: "brief", threadId: "t:1" });
    // A clean segment (bot-kit chatPathSegment) and an old link's encoded id name the same chat.
    expect(botChatOfPath("/bots/brief/chats/~project~p1~t1", "brief")).toEqual({ slug: "brief", threadId: "thread:project:p1:t1" });
    expect(botChatOfPath("/bots/brief/chats/thread%3Aproject%3Ap1%3At1", "brief")).toEqual({ slug: "brief", threadId: "thread:project:p1:t1" });
    for (const path of ["/bots/brief/memory", "/bots/brief/chats/", "/bots/brief/chats/a/b", "/bots/briefing", "/bots/brief/chats/%E0%A4"]) expect(botChatOfPath(path, "brief"), path).toBeNull();
  });
  it("presenceBody carries a side chat's thread, and nothing for the home chat", () => {
    const base = { clientId: "abcdef0123456789abcdef01", slug: "brief", visible: true, focused: true, idleMs: 0 };
    expect(presenceBody({ ...base, threadId: "t-side" }).view).toEqual({ kind: "bot", slug: "brief", threadId: "t-side" });
    expect(presenceBody({ ...base, threadId: null }).view).toEqual({ kind: "bot", slug: "brief" });
  });

});

describe("side chat failures, in words", () => {
  it("words a throw and an unreadable saved state as plain sentences, never their own text (qa-4 words)", async () => {
    const launcher = fakeLauncher(record());
    const { deps } = fakeDeps();
    const throwing: ChatDeps = {
      ...deps,
      renameChat: async () => {
        throw new TypeError("Cannot read properties of undefined (reading 'title')");
      },
    };
    expect(await makeChatActions(throwing).renameChat({ environmentId: env, record: record(["t-a"]), threadId: "t-a", title: "Trips" })).toEqual({ ok: false, error: "Couldn't rename it. Try again." });
    const garbled = { ...launcher.control, botState: async () => ({ ok: true, value: { schemaVersion: "nope" }, etag: '"rev-1"' }) } as unknown as ControlClient;
    const made = await makeChatActions(deps).createChat({ environmentId: env, control: garbled, record: record(), title: "New chat" });
    expect(made).toEqual({ ok: false, error: "This Bot's saved settings can't be read, so nothing changed." });
    const orphan = { ...record(), project: null } as BotRecord;
    const lost = await makeChatActions(deps).createChat({ environmentId: env, control: launcher.control, record: orphan, title: "New chat" });
    expect(lost).toEqual({ ok: false, error: "This Bot can't be found on your computer right now. Reload the page, then try again." });
  });
});

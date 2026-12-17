// The private stack calm-shots.ts shoots, seeded (the header of calm-shots.ts lists what): six Bots from
// the templates, their chats, memory, a routine run, a handoff, an approval, a question, a side chat, a
// group chat and Connect apps; and the finale's step that answers what waits on the owner.
import * as fs from "node:fs";
import * as path from "node:path";

import { botStateJson, draftFromTemplate, newBotState, planNewBot } from "../../packages/bot-kit/src/bots/plan.ts";
import { findTemplate } from "../../packages/bot-kit/src/bots/templates.ts";
import type { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { newRoomMessageId } from "../../packages/bot-kit/src/control/rooms.ts";
import type { HandoffRecord } from "../../packages/bot-kit/src/handoffs/record.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ScriptOptions } from "../../packages/t3-adapter/src/script.ts";

const FAKE = { instanceId: "fake", model: "default" };

// ---- seeding: four Bots from the templates ---------------------------------------------------
export const CHIEF = "chief-of-staff";
export const INBOX = "inbox-triage";
export const RESEARCH = "research-analyst";
export const EXPENSE = "expense-manager";
// Two more: an empty chat (Travel Planner) and one that works while it is shot (Project Tracker).
export const TRAVEL = "travel-planner";
export const TRACKER = "project-tracker";
const PLACEMENT: Record<string, { section: string; tag: string; pinned: boolean }> = {
  [CHIEF]: { section: "Work", tag: "Priority", pinned: true },
  [INBOX]: { section: "", tag: "", pinned: false },
  [RESEARCH]: { section: "", tag: "", pinned: false },
  [EXPENSE]: { section: "", tag: "", pinned: false },
  [TRAVEL]: { section: "", tag: "", pinned: false },
  [TRACKER]: { section: "", tag: "", pinned: false },
};

/** What the seeding takes from the run: the private stack's clients and folders, and the run's helpers. */
type SeedDeps = {
  readonly control: ReturnType<typeof makeControlClient>;
  readonly listing: { readonly value: { readonly root: string } };
  readonly environmentId: string;
  readonly t3: () => ScriptOptions;
  readonly seed: <A>(step: string, run: () => Promise<A>) => Promise<A | null>;
  readonly until: <A>(label: string, read: () => Promise<A>, ok: (value: A) => boolean, ms?: number) => Promise<A>;
  readonly sleep: (ms: number) => Promise<unknown>;
  readonly state: string;
  readonly scratch: string;
  readonly openbots: (...args: Array<string>) => string;
  readonly repo: string;
};

/** Seeds the stack, each step through the run's `seed` (logged, never fatal); returns what the shots read. */
export async function seedStack({ control, listing, environmentId, t3, seed, until, sleep, state, scratch, openbots, repo }: SeedDeps) {
  await seed("the owner's name (Alex)", async () => {
    const named = await control.owner.set("Alex");
    if (!named.ok) throw new Error(named.error);
  });
  const homes: Record<string, string> = {};
  const projects: Record<string, string> = {};
  const routineIds: Record<string, Array<string>> = {};
  for (const id of [CHIEF, INBOX, RESEARCH, EXPENSE, TRAVEL, TRACKER]) {
    await seed(`Bot ${id} from its template`, async () => {
      const template = findTemplate(id);
      if (!template) throw new Error(`no template ${id}`);
      const draft = { ...draftFromTemplate(template, { model: FAKE, avatar: template.avatar }), ...PLACEMENT[id]! };
      const now = new Date().toISOString();
      const plan = planNewBot({ draft, template, context: { root: listing.value.root, taken: Object.keys(homes), now, createdWith: "OpenBots@qa-calm-shots", driver: "acpRegistry" } });
      const folder = await control.createBotFolder(plan.slug);
      if (!folder.ok) throw new Error(`folder: ${folder.error}`);
      const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: plan.workspaceRoot, title: plan.spec.name }));
      for (const [file, contents] of Object.entries(plan.files)) await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, file, contents));
      const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: plan.spec.name, model: FAKE, runtimeMode: "approval-required" }));
      await withT3Script(t3(), (client) => client.pinThread(threadId));
      const routineTasks: Record<string, string> = {};
      for (const routine of plan.routines) {
        const made = await withT3Script(t3(), (client) => client.upsertRoutine({ title: routine.title, prompt: routine.prompt, schedule: routine.schedule, enabled: false, projectId: projectId as never, threadId: threadId as never, model: FAKE }));
        routineTasks[routine.key] = made.id;
      }
      routineIds[plan.slug] = Object.values(routineTasks);
      const botState = newBotState({ plan, environmentId, projectId, homeThreadId: threadId, routineTasks, now, intro: false });
      const saved = await control.putBotState(plan.slug, botStateJson(botState), { create: true });
      if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
      homes[plan.slug] = threadId;
      projects[plan.slug] = projectId;
    });
  }
  await seed("the bots provider and the handoff worker", async () => {
    await control.ensureBotsProvider();
    const handoffSettings = path.join(state, "control", "handoffs", "settings.json");
    await until("the handoff worker", async () => fs.existsSync(handoffSettings), (ok) => ok, 30_000);
  });

  const idle = async (slug: string, ms = 60_000) => until(`${slug} idle`, () => withT3Script(t3(), (client) => client.thread(homes[slug]!)), (view) => !view.running, ms);
  const ownerSend = async (slug: string, text: string) => {
    if (!homes[slug]) throw new Error(`no Bot ${slug}`);
    await idle(slug);
    await withT3Script(t3(), (client) => client.send(homes[slug]!, text));
    await sleep(500);
    await idle(slug);
  };
  const records = async (slug: string): Promise<ReadonlyArray<HandoffRecord>> => {
    const list = await control.handoffs.list(slug);
    return list.ok ? list.value.records : [];
  };

  await seed("Inbox Triage: a few messages, one markdown reply", async () => {
    await ownerSend(INBOX, "Anything urgent in my inbox this morning?");
    await ownerSend(INBOX, "Sort the newsletters into Later and keep receipts by month.");
    await ownerSend(INBOX, "/script markdown");
  });
  await seed("Project Tracker: a long reply, then a failed one", async () => {
    await ownerSend(TRACKER, "Give me the weekly brief.");
    await ownerSend(TRACKER, "/script long-reply");
    await ownerSend(TRACKER, "What changed since Monday?");
    await ownerSend(TRACKER, "/script fail");
  });
  await seed("memory for Chief of Staff and Inbox Triage", async () => {
    const memory: Record<string, Record<string, string>> = {
      [CHIEF]: {
        "MEMORY.md": "# Memory\n\n## Open loops\n\n- 2026-10-16: Send Sam the offsite dates by Friday.\n- 2026-10-15: Dana wants the Q4 budget sheet before planning.\n\n## Preferences\n\n- 2026-10-14: Morning brief under 15 lines, decisions first.\n",
        "USER.md": "- Name: Alex\n- Role and team: Head of Operations\n- Time zone and working hours: Europe/Lisbon, 9:00-18:00\n",
      },
      [INBOX]: { "MEMORY.md": "# Memory\n\n- 2026-10-15: Newsletters go to the digest, never the inbox.\n- 2026-10-14: Receipts are kept by month.\n" },
    };
    for (const [slug, files] of Object.entries(memory)) {
      for (const [file, contents] of Object.entries(files)) {
        const current = await control.memoryFile(slug, file);
        const saved = await control.putMemoryFile(slug, file, contents, { ifMatch: current.ok ? (current.etag ?? null) : null });
        if (!saved.ok) throw new Error(`${slug}/${file}: ${saved.error}`);
      }
    }
  });
  await seed("Expense Manager: a routine run by hand", async () => {
    const id = routineIds[EXPENSE]?.[0];
    if (!id) throw new Error("no starter routine");
    await withT3Script(t3(), (client) => client.runRoutineNow(id));
    await sleep(2000);
    await idle(EXPENSE, 60_000);
  });
  await seed("Chief of Staff: a handoff to Inbox Triage waiting for the owner", async () => {
    await ownerSend(CHIEF, "Can you ask Inbox Triage to draft a reply to Dana about the budget sheet?");
    await ownerSend(CHIEF, `/script handoff ${INBOX}`);
    await until("the handoff waits", () => records(CHIEF), (list) => list.some((record) => record.source.botId === CHIEF && record.state === "awaiting-owner"), 60_000);
  });
  await seed("Research Analyst: an approval pending", async () => {
    await ownerSend(RESEARCH, "Find three venues for the November offsite in Lisbon.");
    await idle(RESEARCH);
    await withT3Script(t3(), (client) => client.send(homes[RESEARCH]!, "/approve publish the venue notes to notes/offsite.md"));
    await until("the approval card", () => withT3Script(t3(), (client) => client.threadChat(homes[RESEARCH]!)), (chat) => chat.pending.approvals.some((approval) => approval.live), 60_000);
  });
  await seed("Expense Manager: a question waiting (one choice that takes your own words: Something else)", async () => {
    await ownerSend(EXPENSE, "Can you hold a venue for the offsite?");
    await withT3Script(t3(), (client) => client.send(homes[EXPENSE]!, "/script question-other"));
    await until("the question", () => withT3Script(t3(), (client) => client.threadChat(homes[EXPENSE]!)), (chat) => chat.pending.questions.length > 0, 60_000);
  });
  // A side chat of Expense Manager's for the shots that leave a mark in a chat (a raced answer, a
  // failed upload's words): its home chat's shots stay as they were.
  let sideChat: string | null = null;
  await seed("Expense Manager: a side chat (Venues)", async () => {
    if (!projects[EXPENSE]) throw new Error("no Bot expense-manager");
    sideChat = await withT3Script(t3(), (client) => client.launchThread({ projectId: projects[EXPENSE]! as never, title: "Venues", model: FAKE, runtimeMode: "approval-required" }));
  });
  let roomSlug: string | null = null;
  await seed("a room of three with a few messages", async () => {
    const made = await control.rooms.create({ name: "Offsite", purpose: "Plan the November offsite", bots: [CHIEF, INBOX, EXPENSE], lead: CHIEF });
    if (!made.ok) throw new Error(`room: ${made.error}`);
    roomSlug = made.value.slug;
    const room = made.value;
    const mention = (slug: string) => `@${room.members.find((member) => member.slug === slug)?.mentionName ?? slug}`;
    const replies = async () => {
      const log = await control.rooms.log(room.slug);
      return log.ok ? log.value.filter((line) => line.kind === "reply").length : 0;
    };
    const roomSay = async (text: string, after: number) => {
      const posted = await control.rooms.post(room.slug, { id: newRoomMessageId(Date.now(), (count) => crypto.getRandomValues(new Uint8Array(count))), text });
      if (!posted.ok) throw new Error(`room post: ${posted.error}`);
      await until(`${after} room replies`, replies, (count) => count >= after, 120_000);
    };
    await roomSay("Where should we hold the offsite? 8 people, mid November.", 1);
    await roomSay(`${mention(INBOX)} ${mention(EXPENSE)} can we keep it under 10k?`, 3);
  });
  await seed("Connect apps on the fake Executor", async () => {
    const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8")) as { apps: Array<Record<string, unknown>>; accountInfo: Record<string, Record<string, unknown>> };
    fixture.apps = fixture.apps.filter((app) => ["gmail", "google-calendar", "slack"].includes(String(app.slug)));
    if (fixture.accountInfo.acc_fake_work_mail) fixture.accountInfo.acc_fake_work_mail = { ...fixture.accountInfo.acc_fake_work_mail, label: "alex@example.com" };
    const fixtureFile = path.join(scratch, "executor-fixture.json");
    fs.writeFileSync(fixtureFile, JSON.stringify(fixture));
    openbots("executor", "setup", "--fake", "--fixture", fixtureFile);
    await until("the fake Executor answers", () => control.executor(), (read) => read.ok && read.value.configured && read.value.reachable, 60_000);
  });
  /**
   * Answers what waits on the owner (the approval, both questions, the handoff, the failed reply), so
   * Tasks has nothing waiting: its offline line shows only then (TasksPage `tasks-nothing-waits`).
   */
  const clearWaiting = async () => {
    for (const slug of [RESEARCH, EXPENSE]) {
      const chat = await withT3Script(t3(), (client) => client.threadChat(homes[slug]!));
      for (const approval of chat.pending.approvals) await withT3Script(t3(), (client) => client.respond(homes[slug]!, approval.requestId, "decline"));
      for (const asked of chat.pending.questions) {
        const answers = Object.fromEntries(asked.questions.map((question) => [question.id, question.options[0]?.value ?? "Later"]));
        await withT3Script(t3(), (client) => client.answer(homes[slug]!, asked.requestId, answers));
      }
    }
    for (const record of await records(CHIEF)) if (record.state === "awaiting-owner") await control.handoffs.decline(record.id);
    // A reply that went well after the failed one: the chat no longer ends in a failure.
    await ownerSend(TRACKER, "Thanks, that's all for now.");
    for (const slug of [RESEARCH, EXPENSE, CHIEF]) await idle(slug, 60_000);
  };
  return { homes, idle, sideChat, roomSlug, clearWaiting };
}

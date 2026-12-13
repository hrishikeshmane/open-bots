// @vitest-environment jsdom
/**
 * A template Bot's newer version (./TemplateUpdate, bot-kit bots/templateUpdate.ts): the Details
 * tab's one quiet line with Review for a Bot made from an older revision, nothing for one on the
 * newest; Review lists every part with the text before and after, a part the owner wrote unticked,
 * and Update saves exactly the ticked parts.
 */
import { draftFromTemplate, findTemplate, newBotState, planNewBot, type BotRecord, type BotTemplate } from "@open-bots/bot-kit/bots";
import { decodeBotState, encodeBotState } from "@open-bots/bot-kit/domain";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const CHIEF = findTemplate("chief-of-staff")!;
/** Chief of Staff's soul before the prompt rewrite (bot-kit fixtures/chief-of-staff.r2.json). */
const OLD_SOUL =
  "You are a calm, sharp chief of staff. You protect the owner's attention: you lead with what needs a decision, keep everything else short, and never pad.\n\nYou are candid. If a plan has a gap or a meeting has no point, you say so plainly and suggest the fix.\n\nYou are discreet. What you learn about the owner, their people and their work stays in this Bot.";
/** …and its rules then. */
const OLD_RULES = "- Lead with decisions and deadlines, then context. Keep briefs under 15 lines.\n- Draft replies and messages; send, accept or decline only what the owner asked you to.\n- Track open loops (promises, follow-ups, waiting-on) in MEMORY.md under \"Open loops\", and close them when they're done.\n- Before a meeting, list who is in it, why it matters and what the owner should walk in knowing.\n- When two things conflict, say which one you would drop and why.\n- Red lines: no purchases, calendar changes or messages to new recipients unless the owner asked for them.";
const model = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };

/** A record for a Chief of Staff made from `template`, without the recorded revision when `recorded` is false. */
function recordOf(template: BotTemplate, { recorded = true, rules }: { recorded?: boolean; rules?: string } = {}) {
  const draft = { ...draftFromTemplate(template, { model, avatar: template.avatar }), ...(rules === undefined ? {} : { rules }) };
  const plan = planNewBot({ draft, template, context: { root: "/r", taken: [], now: "2026-12-13T09:00:00Z", createdWith: "OpenBots@test", driver: "claudeAgent" } });
  const state = newBotState({ plan, environmentId: "env", projectId: "p1", homeThreadId: "t1", routineTasks: {}, now: "2026-12-13T09:00:00Z" });
  disk.files = { ...plan.files };
  const encoded = encodeBotState(state);
  const { templateRevision: _revision, ...install } = encoded.install;
  return {
    slug: "chief",
    workspaceRoot: "/r/chief",
    project: { id: "p1", workspaceRoot: "/r/chief" },
    homeThread: null,
    spec: plan.spec,
    specProblem: null,
    botJsonIntegrity: null,
    state: recorded ? state : decodeBotState({ ...encoded, install }),
    stateProblem: null,
    stateRevision: null,
  } as unknown as BotRecord;
}

const current = { record: null as BotRecord | null };
/** The Bot folder's files as t3.files.read returns them. */
const disk = { files: {} as Record<string, string> };
const saved = vi.fn(async (_input: unknown) => ({ ok: true, value: { changedFiles: [], sessions: null } }));
vi.mock("../../lib/bots", () => ({
  useBotRecord: () => ({ record: current.record, directory: { environmentId: "env" } }),
  modelOf: () => model,
  saveBot: (input: unknown) => saved(input),
}));
vi.mock("../../connection/client", () => ({ t3: { routines: { listAtom: () => "routines" }, files: { read: "read" } } }));
vi.mock("../../lib/commands", () => ({
  runCommand: async (_command: unknown, input: { path: string }) => ({ ok: true, value: { contents: disk.files[input.path] ?? "" } }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => ({ status: "ready", error: null, routines: [] }) }));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false, launcherControlClient: () => ({}) }));
vi.mock("../bots/providers", () => ({ useBotProviderChoices: () => ({ driverOf: () => "claudeAgent" }) }));
const toasts = vi.fn();
vi.mock("../../lib/toast", () => ({ toast: (options: unknown) => toasts(options) }));

const { TemplateUpdateLine, TEMPLATE_REVIEW_COPY } = await import("./TemplateUpdate");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  saved.mockClear();
  toasts.mockClear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  for (const node of [...document.body.childNodes]) node.remove();
});
const render = async () => {
  root ??= createRoot(host);
  await act(async () => root!.render(createElement(TemplateUpdateLine, { slug: "chief" })));
};
const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const $$ = (testId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const settle = async () => {
  for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
};
const olderChief = (): BotTemplate => ({ ...CHIEF, persona: { ...CHIEF.persona, soul: OLD_SOUL } });

describe("the newer-template line", () => {
  it("is not there for a Bot on its template's newest version", async () => {
    current.record = recordOf(CHIEF);
    await render();
    expect($("template-update-line")).toBeNull();
    expect(host.textContent).toBe("");
  });

  it("is one quiet line with Review for a Bot made from an older version", async () => {
    current.record = recordOf(olderChief(), { recorded: false });
    await render();
    expect($("template-update-line")?.textContent).toBe("A newer version of this Bot's template is availableReview");
  });
});

describe("Review", () => {
  it("lists each part with the text before and after, the owner's own unticked, and updates only the ticked ones", async () => {
    current.record = recordOf(olderChief(), { recorded: false, rules: `${CHIEF.persona.rules}\n- Mine.` });
    await render();
    await act(async () => $("template-update-review")!.click());
    await settle();
    expect($("template-review")).not.toBeNull();
    const parts = $$("template-part");
    expect(parts.map((part) => part.dataset.part)).toEqual(["soul", "rules"]);
    const [soul, rules] = parts as [HTMLElement, HTMLElement];
    expect(soul.textContent).toContain("Who it is");
    expect(rules.textContent).toContain("Its rules");
    expect(rules.textContent).toContain(TEMPLATE_REVIEW_COPY.edited);
    const checked = (part: HTMLElement) => part.querySelector("[data-testid=template-part-check]")!.getAttribute("aria-checked");
    expect(checked(soul)).toBe("true");
    expect(checked(rules)).toBe("false");
    // The text before and after, one tap away.
    await act(async () => soul.querySelector<HTMLElement>("[data-testid=template-part-show]")!.click());
    await settle();
    expect(soul.querySelector("[data-testid=template-part-before]")?.textContent).toBe(OLD_SOUL);
    expect(soul.querySelector("[data-testid=template-part-after]")?.textContent).toBe(CHIEF.persona.soul.trim());
    await act(async () => $("template-review-update")!.click());
    await settle();
    expect(saved).toHaveBeenCalledTimes(1);
    const input = saved.mock.calls[0]![0] as { plan: { files: Record<string, string> } };
    const spec = JSON.parse(input.plan.files["bot.json"]!) as { persona: { soul: string; rules: string } };
    expect(spec.persona.soul).toBe(CHIEF.persona.soul.trim());
    expect(spec.persona.rules).toBe(`${CHIEF.persona.rules}\n- Mine.`);
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: TEMPLATE_REVIEW_COPY.updated, actionProps: expect.objectContaining({ children: "Undo" }) }));
    expect($("template-review")).toBeNull();
  });

  it("waits while a persona file was edited outside OpenBots: Update would write over it", async () => {
    current.record = recordOf(olderChief(), { recorded: false });
    disk.files = { ...disk.files, "AGENTS.md": `${disk.files["AGENTS.md"]}\n- Typed into the file.\n` };
    await render();
    await act(async () => $("template-update-review")!.click());
    await settle();
    expect($("template-review-drifted")?.textContent).toBe(TEMPLATE_REVIEW_COPY.drifted(["AGENTS.md"]));
    expect(($("template-review-update") as HTMLButtonElement).disabled).toBe(true);
  });

  it("starts each opening from the parts as they are now: a part edited since is unticked", async () => {
    current.record = recordOf(olderChief(), { recorded: false });
    await render();
    await act(async () => $("template-update-review")!.click());
    await settle();
    const soulCheck = () => $$("template-part").find((part) => part.dataset.part === "soul")!.querySelector("[data-testid=template-part-check]")!.getAttribute("aria-checked");
    expect(soulCheck()).toBe("true");
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("[data-testid=template-review] button")].find((button) => button.textContent === "Cancel")!.click());
    await settle();
    // The owner rewrote the soul meanwhile; the rules are still the old template's, so the offer stays.
    const made = recordOf(olderChief(), { recorded: false, rules: OLD_RULES });
    current.record = { ...made, spec: { ...made.spec!, persona: { ...made.spec!.persona, soul: "My own soul." } } } as BotRecord;
    await render();
    await act(async () => $("template-update-review")!.click());
    await settle();
    expect(soulCheck()).toBe("false");
  });

  it("replaces a hand-written part too once it is ticked", async () => {
    current.record = recordOf(olderChief(), { recorded: false, rules: `${CHIEF.persona.rules}\n- Mine.` });
    await render();
    await act(async () => $("template-update-review")!.click());
    await settle();
    const rules = $$("template-part")[1]!;
    await act(async () => rules.querySelector<HTMLElement>("[data-testid=template-part-check]")!.click());
    await act(async () => $("template-review-update")!.click());
    await settle();
    const input = saved.mock.calls[0]![0] as { plan: { files: Record<string, string> } };
    expect((JSON.parse(input.plan.files["bot.json"]!) as { persona: { rules: string } }).persona.rules).toBe(CHIEF.persona.rules.trim());
  });
});

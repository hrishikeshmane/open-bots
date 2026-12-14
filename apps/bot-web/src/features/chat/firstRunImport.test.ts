// @vitest-environment jsdom
import type { BringInAnswer, BringInRecord, ControlResult } from "@open-bots/bot-kit/control";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// No launcher unless a test hands one in.
vi.mock("../../connection/control", () => ({ launcherControlClient: () => null }));

const { bringInAnswered, dismissFirstRunBringIn, firstRunBringIn, keepFirstRunImport, summaryFromMarkdown } = await import("./firstRunImport");

afterEach(() => window.localStorage.clear());

/** A launcher that keeps one answer (`stored`), or one that answers every call with `refusal`. */
function launcher(stored: BringInAnswer | null, refusal: ControlResult<never> | null = null) {
  const writes: Array<BringInAnswer> = [];
  const answer = (): ControlResult<BringInRecord> => refusal ?? { ok: true, value: { answer: stored } };
  const client = {
    owner: {
      bringIn: {
        get: async () => answer(),
        set: async (value: BringInAnswer) => {
          writes.push(value);
          if (refusal === null) stored = stored === "brought" ? "brought" : value;
          return answer();
        },
      },
    },
  };
  return { client, writes, stored: () => stored };
}
const OLD_LAUNCHER = { ok: false, status: 404, error: "GET /v1/owner/bring-in failed (404)" } as const;

describe("the first run's bring-in seam", () => {
  it("turns the import's message into a bubble: its sentence, then its list, without the closing line", () => {
    expect(summaryFromMarkdown("Here's what came over from Claude Code and Codex:\n\n- 2 new Bots: Reviewer and Planner\n- 4 memories about you, in my memory\n\nAsk me about any of it.")).toEqual({
      title: "Here's what came over from Claude Code and Codex:",
      bullets: ["2 new Bots: Reviewer and Planner", "4 memories about you, in my memory"],
    });
    expect(summaryFromMarkdown("I looked in Codex and found nothing new to bring in.")).toEqual({ title: "I looked in Codex and found nothing new to bring in.", bullets: [] });
    expect(summaryFromMarkdown("Here's what came over from Codex:\n\n- 1 skill, listed only\n\nSome of it didn't come over: A note couldn't be written.\n\nAsk me about any of it.").bullets).toEqual(["1 skill, listed only", "Some of it didn't come over: A note couldn't be written."]);
  });

  it("decides from the launcher's answer, else this browser's, else asks", () => {
    expect(bringInAnswered("not_now", null)).toBe(true);
    expect(bringInAnswered("brought", null)).toBe(true);
    expect(bringInAnswered(null, "not_now")).toBe(true);
    expect(bringInAnswered(undefined, "brought")).toBe(true);
    expect(bringInAnswered(null, null)).toBe(false);
    expect(bringInAnswered(undefined, null)).toBe(false);
  });

  it("a browser that never answered isn't asked when the launcher has the answer (a second or cleared browser, QA q5)", async () => {
    const asked = launcher("not_now");
    expect(await firstRunBringIn({ botSlug: "openbot", client: asked.client })).toEqual({ summary: null, answered: true });
    expect(await firstRunBringIn({ botSlug: "openbot", client: launcher("brought").client })).toEqual({ summary: null, answered: true });
    expect(asked.writes).toEqual([]);
  });

  it("asks when neither the launcher nor this browser has an answer", async () => {
    const none = launcher(null);
    expect(await firstRunBringIn({ botSlug: "openbot", client: none.client })).toEqual({ summary: null, answered: false });
    expect(await firstRunBringIn({ botSlug: "openbot", client: launcher(null, OLD_LAUNCHER).client })).toEqual({ summary: null, answered: false });
    expect(await firstRunBringIn({ botSlug: "openbot", client: null })).toEqual({ summary: null, answered: false });
    expect(none.writes).toEqual([]);
  });

  it("an answer given in this browser before the update still counts, and the computer records it on the launcher once", async () => {
    window.localStorage.setItem("openbots:first-run-bring-in:v1", JSON.stringify({ openbot: { dismissed: true } }));
    const empty = launcher(null);
    expect(await firstRunBringIn({ botSlug: "openbot", client: empty.client })).toEqual({ summary: null, answered: true });
    await vi.waitFor(() => expect(empty.writes).toEqual(["not_now"]));
    expect(empty.stored()).toBe("not_now");
    // Recorded: the next read takes the launcher's and writes nothing.
    expect(await firstRunBringIn({ botSlug: "openbot", client: empty.client })).toEqual({ summary: null, answered: true });
    expect(empty.writes).toEqual(["not_now"]);
    // A phone reads it and never writes; an older launcher (no route) leaves this browser's answer in charge.
    const phone = launcher(null);
    expect(await firstRunBringIn({ botSlug: "openbot", client: phone.client, record: false })).toEqual({ summary: null, answered: true });
    expect(await firstRunBringIn({ botSlug: "openbot", client: launcher(null, OLD_LAUNCHER).client })).toEqual({ summary: null, answered: true });
    expect(phone.writes).toEqual([]);
    // Nothing of this browser's is removed.
    expect(JSON.parse(window.localStorage.getItem("openbots:first-run-bring-in:v1")!)).toEqual({ openbot: { dismissed: true } });
  });

  it("Not now and what came over are kept per Bot here and as the install's answer on the launcher", async () => {
    const shared = launcher(null);
    dismissFirstRunBringIn("openbot", shared.client);
    await vi.waitFor(() => expect(shared.writes).toEqual(["not_now"]));
    const kept = keepFirstRunImport("other", "Here's what came over from Codex:\n\n- 1 new Bot: Planner\n\nAsk me about any of it.", shared.client);
    await vi.waitFor(() => expect(shared.writes).toEqual(["not_now", "brought"]));
    expect(shared.stored()).toBe("brought");
    // This browser, with a launcher that can't be reached: its own copy answers, the summary shows again after a reload.
    expect(await firstRunBringIn({ botSlug: "other", client: null })).toEqual({ summary: kept, answered: true });
    expect(await firstRunBringIn({ botSlug: "openbot", client: null })).toEqual({ summary: null, answered: true });
    expect(await firstRunBringIn({ botSlug: "third", client: null })).toEqual({ summary: null, answered: false });
    // A launcher that refuses the write: still answered here.
    const refusing = launcher(null, { ok: false, status: 403, error: "refused" });
    dismissFirstRunBringIn("fourth", refusing.client);
    expect(await firstRunBringIn({ botSlug: "fourth", client: null })).toEqual({ summary: null, answered: true });
  });

  it("reads damaged storage as nothing kept", async () => {
    window.localStorage.setItem("openbots:first-run-bring-in:v1", "{not json");
    expect(await firstRunBringIn({ botSlug: "openbot", client: null })).toEqual({ summary: null, answered: false });
    window.localStorage.setItem("openbots:first-run-bring-in:v1", JSON.stringify({ openbot: { summary: { title: 3 } } }));
    expect(await firstRunBringIn({ botSlug: "openbot", client: null })).toEqual({ summary: null, answered: false });
  });
});

import { describe, expect, it } from "vite-plus/test";

import type { RuleOffer } from "@open-bots/bot-kit/control";

import { awayDeclinedOf, cardsToAsk, phoneOffer, declinedKey, MAX_CLOSED_ASKED, MAX_OWNER_NO, notifyRulesChanged, onRulesChanged, OWNER_NO_KEY, ownerNoOf, rememberOwnerNo, ruleCandidates, saveCardRule, suspendRuleThatBeatDeny, withOffer } from "./savedRules";

type CandidateChat = Parameters<typeof ruleCandidates>[0] & object;
const approvalItem = (requestId: string, requestKind = "file-change") => ({ kind: "approval", id: `ap-${requestId}`, requestId, requestKind }) as never;
const request = (id: string, fields: Record<string, unknown> = {}) => ({ id, kind: "file-change", status: "cancelled", decision: null, interruption: "stop", ...fields }) as never;
const chatOf = (parts: { approvals?: ReadonlyArray<{ requestId: string; live: boolean; requestKind?: string }>; requests?: ReadonlyArray<never>; items?: ReadonlyArray<never> }): CandidateChat =>
  ({
    pending: { approvals: (parts.approvals ?? []).map((card) => ({ requestKind: "file-change", ...card })), questions: [] },
    requests: parts.requests ?? [],
    items: parts.items ?? [],
  }) as never;

describe("which cards the launcher is asked about (Allow next time, QA RQ-02)", () => {
  it("every listed card of a kind rules cover, and the ones the server closed with nobody's answer", () => {
    const chat = chatOf({
      approvals: [{ requestId: "live", live: true }, { requestId: "ended", live: false }, { requestId: "question", live: true, requestKind: "mcp-elicitation" }],
      requests: [
        request("live", { status: "pending" }),
        request("stopped"),
        request("cancelled-by-stop", { status: "resolved", decision: "cancel", interruption: null }),
        request("restarted", { status: "expired", interruption: "restart" }),
        request("left-open", { leftOpen: true }),
        request("denied", { status: "resolved", decision: "decline", interruption: null }),
        request("allowed", { status: "resolved", decision: "accept", interruption: null }),
        request("not-shown"),
        request("an-app", { kind: "mcp-elicitation" }),
      ],
      items: ["live", "ended", "stopped", "cancelled-by-stop", "restarted", "left-open", "denied", "allowed"].map((id) => approvalItem(id)).concat(approvalItem("an-app", "mcp-elicitation")),
    });
    expect(ruleCandidates(chat)).toEqual([
      { requestId: "live", state: "live" },
      { requestId: "ended", state: "ended" },
      { requestId: "stopped", state: "closed" },
      { requestId: "cancelled-by-stop", state: "closed" },
      { requestId: "restarted", state: "closed" },
      { requestId: "left-open", state: "closed" },
    ]);
    expect(ruleCandidates(null)).toEqual([]);
  });

  it("never offers Allow next time on a card its owner said no to here, whoever closed it first (QA-2)", () => {
    // The owner's Deny bounced: a Stop's `cancel` closed the card first, and T3 names no one on an answer.
    const chat = chatOf({
      approvals: [{ requestId: "live-denied", live: true }, { requestId: "ended-denied", live: false }],
      requests: [request("stopped-denied", { status: "resolved", decision: "cancel", interruption: null }), request("stopped")],
      items: ["live-denied", "ended-denied", "stopped-denied", "stopped"].map((id) => approvalItem(id)),
    });
    const saidNo = (requestId: string) => requestId.endsWith("-denied");
    expect(ruleCandidates(chat, { saidNo })).toEqual([
      { requestId: "live-denied", state: "live" },
      { requestId: "stopped", state: "closed" },
    ]);
  });

  it("remembers the owner's no per thread, across reloads, the newest few hundred", () => {
    const data = new Map<string, string>();
    const store = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) };
    rememberOwnerNo("thread-1", "req-1", store);
    rememberOwnerNo("thread-1", "req-1", store);
    expect(ownerNoOf("thread-1", store)("req-1")).toBe(true);
    expect(ownerNoOf("thread-2", store)("req-1")).toBe(false);
    expect(ownerNoOf("thread-1", store)("req-2")).toBe(false);
    expect(JSON.parse(data.get(OWNER_NO_KEY)!)).toEqual(["thread-1 req-1"]);
    // What a reload reads: storage keeps the newest MAX_OWNER_NO.
    for (let index = 0; index < MAX_OWNER_NO + 5; index += 1) rememberOwnerNo("thread-1", `bulk-${index}`, store);
    const stored = JSON.parse(data.get(OWNER_NO_KEY)!) as Array<string>;
    expect(stored).toHaveLength(MAX_OWNER_NO);
    expect(stored).not.toContain("thread-1 req-1");
    expect(stored).toContain(`thread-1 bulk-${MAX_OWNER_NO + 4}`);
    // This page still knows the oldest one (its own memory), and a damaged entry never throws.
    expect(ownerNoOf("thread-1", store)("req-1")).toBe(true);
    data.set(OWNER_NO_KEY, "{not json");
    expect(ownerNoOf("thread-1", store)("bulk-1")).toBe(true);
    expect(ownerNoOf("thread-1", store)("never-denied")).toBe(false);
  });

  it("still hides a denied card in this page when storage is blocked or full", () => {
    const blocked = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    rememberOwnerNo("thread-b", "req-b", blocked);
    expect(ownerNoOf("thread-b", blocked)("req-b")).toBe(true);
    // No storage at all: this page's memory too.
    rememberOwnerNo("thread-n", "req-n", null);
    expect(ownerNoOf("thread-n", null)("req-n")).toBe(true);
    expect(ownerNoOf("thread-n", null)("req-other")).toBe(false);
  });

  it("a check that comes back after the owner's Deny never puts the offer back (the Stop/Deny race)", () => {
    const offer: RuleOffer = { offered: true, kind: "command", summary: "Run rmdir out/archive", exact: "rmdir out/archive", next: true, saved: false, tool: null, note: null, reason: null };
    const before: ReadonlyMap<string, RuleOffer> = new Map();
    // Asked while the card was open; the owner denies; the answer lands after.
    rememberOwnerNo("thread-r", "req-late", null);
    expect(withOffer(before, "req-late", offer, ownerNoOf("thread-r", null)).has("req-late")).toBe(false);
    expect(withOffer(before, "req-other", offer, ownerNoOf("thread-r", null)).get("req-other")).toBe(offer);
  });

  it("a phone asks about live cards only, and is never offered a rule (it can never save one)", () => {
    const listed = [{ requestId: "live", state: "live" as const }, { requestId: "closed", state: "closed" as const }];
    expect(cardsToAsk(listed, { phone: true })).toEqual(listed.filter((card) => card.state === "live"));
    expect(phoneOffer({ offered: true, kind: "edit", summary: "Edit a.md", exact: "/b/a.md", next: false, saved: false, tool: null, note: null, reason: null, leadsTo: "/srv/a.md" })).toMatchObject({ offered: false, exact: null, leadsTo: "/srv/a.md" });
    expect(cardsToAsk(listed, { phone: false })).toEqual(listed);
  });

  it("asks about the newest few closed cards only", () => {
    const ids = Array.from({ length: MAX_CLOSED_ASKED + 5 }, (_, index) => `closed-${index}`);
    const closed = ruleCandidates(chatOf({ requests: ids.map((id) => request(id)), items: ids.map((id) => approvalItem(id)) }));
    expect(closed.map((card) => card.requestId)).toEqual(ids.slice(-MAX_CLOSED_ASKED));
  });
});

describe("a Bot's Rules lists read again when this tab changes or uses a rule (QA RQ-01)", () => {
  it("tells every listener which Bot's rules changed, until it unsubscribes", () => {
    const heard: Array<string> = [];
    const stop = onRulesChanged((slug, change) => heard.push(`${slug}:${change}`));
    notifyRulesChanged("scout");
    // A use (the Rules lists' counts) is told apart from a rule made, revoked, suspended or resumed.
    notifyRulesChanged("pm-claude", "used");
    stop();
    notifyRulesChanged("scout");
    expect(heard).toEqual(["scout:changed", "pm-claude:used"]);
  });
});

/** The launcher's rules API, faked: `allowed` lists the cards a rule answered. */
function fakeRules(allowed: ReadonlyArray<{ requestId: string; ruleId: string }>) {
  const suspended: Array<{ ruleId: string; requestId: string | undefined; reason: string }> = [];
  return {
    suspended,
    control: {
      uses: async () => ({ ok: true as const, value: allowed.map((entry) => ({ ...entry, summary: "Edit notes/a.md", at: null })) }),
      suspend: async (_bot: string, ruleId: string, input: { reason: "deny-race" | "paused"; requestId?: string }) => {
        suspended.push({ ruleId, requestId: input.requestId, reason: input.reason });
        return { ok: true as const, value: null };
      },
    },
  };
}

describe("a user's Deny never silently loses to a saved rule (Fable round 1 change 5)", () => {
  it("suspends the rule that answered the card before the Deny reached T3", async () => {
    const { control, suspended } = fakeRules([{ requestId: "req-1", ruleId: "r_0000000000000001" }]);
    const result = await suspendRuleThatBeatDeny(control as never, "scout", "thread-1", "req-1");
    expect(result.use?.ruleId).toBe("r_0000000000000001");
    expect(suspended).toEqual([{ ruleId: "r_0000000000000001", requestId: "req-1", reason: "deny-race" }]);
  });

  it("reports a card the Bot's permission level answered first, and suspends nothing (a level is no rule)", async () => {
    const { control, suspended } = fakeRules([{ requestId: "req-1", ruleId: "level:important" }]);
    const result = await suspendRuleThatBeatDeny(control as never, "scout", "thread-1", "req-1");
    expect(result.use?.ruleId).toBe("level:important");
    expect(suspended).toEqual([]);
  });

  it("leaves rules alone when no rule answered that card (the Deny won)", async () => {
    const { control, suspended } = fakeRules([{ requestId: "req-other", ruleId: "r_0000000000000001" }]);
    const result = await suspendRuleThatBeatDeny(control as never, "scout", "thread-1", "req-1");
    expect(result.use).toBeNull();
    expect(suspended).toEqual([]);
  });
});

describe("cards the away decliner closed (QA design note: not the owner's \"Denied\")", () => {
  const REAL = "runtime-request:provider:claudeAgent:provider-turn:provider-turn%3Aprovider%3AclaudeAgent%3Anative-turn%3Aturn%253Arun-attempt%253Arun%253Arun%25253Athread%25253Aa9a53a19-b975-4f5d-822a-884bdabec647%25253Aordinal%25253A1%253Aattempt%253A1:native-request:toolu_stub_bash_0_1:e99810b3-cb4f-4fe5-96c2-51faa3edda42";
  it("keeps only the away closers, and reads them again when the declined cards change", () => {
    expect([...awayDeclinedOf({ [REAL]: "away", "req-rule": "rule", "req-term": "terminal" })]).toEqual([REAL]);
    const requests = [{ id: REAL, decision: "decline" }, { id: "req-ok", decision: "accept" }] as never;
    expect(declinedKey(requests)).toBe(REAL);
    expect(declinedKey(undefined)).toBe("");
  });
});

describe("saving a card's rule", () => {
  const offer = { offered: true, kind: "edit", summary: null, exact: "/a.md", next: false, saved: false, tool: null, note: null, reason: null } as const;
  const card = { threadId: "t1", requestId: "r1" };
  const run = async (over: { readonly offer?: Partial<RuleOffer>; readonly grant?: unknown; readonly allowed?: unknown; readonly failure?: string }) => {
    const calls: Array<unknown> = [];
    const control = {
      editGrant: async () => over.grant ?? { ok: true, value: { grantedAt: null, allowed: {}, waiting: {} } },
      rules: { create: async (...args: Array<unknown>) => (calls.push(args.slice(2)), { ok: true, value: { rule: null, answered: true, summary: null, allowed: over.allowed ?? null } }) },
    } as never;
    let went = 0;
    const made = await saveCardRule(control, "scout", card, { ...offer, ...over.offer } as never, { place: "/real/a.md", allow: async () => ((went += 1), over.failure ?? null) });
    return { calls, made, failure: made.saved ? await made.allow() : null, went: () => went };
  };

  it("an edit's says where the card's file goes, and its Allow goes on while a command runs", async () => {
    const waits = await run({ allowed: { state: "waiting", command: null }, failure: "Not now." });
    expect([waits.calls, waits.went(), waits.failure]).toEqual([[["/a.md", { nextTime: false, place: "/real/a.md" }]], 1, "Not now."]);
    for (const state of ["sent", "gone"]) expect((await run({ allowed: { state } })).went()).toBe(0);
  });

  it("a launcher that can't hold an edit's Allow makes no rule and allows nothing", async () => {
    const old = await run({ grant: { ok: false, status: 404, error: "no such route" } });
    expect([old.calls, old.made]).toEqual([[], { saved: false, failure: expect.stringMatching(/version before is still running/) }]);
    expect((await run({ grant: { ok: false, status: 0, error: "Can't reach your computer right now." } })).calls).toEqual([]);
  });

  it("a command's, and a rule for next time only, are saved as before", async () => {
    const no = { ok: false, status: 404, error: "no such route" };
    expect((await run({ offer: { kind: "command" }, grant: no })).calls).toEqual([["/a.md", { nextTime: false }]]);
    expect((await run({ offer: { next: true }, grant: no })).calls).toEqual([["/a.md", { nextTime: true }]]);
  });
});

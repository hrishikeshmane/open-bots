/**
 * The proactive loop's decisions: the owner's day, the brief once a day (across a sleep, a restart
 * and a zone change), nothing in quiet hours, the silence rule and the daily cap.
 */
import { describe, expect, it } from "vite-plus/test";

import { isoAt } from "../chat/format.ts";
import { recommendedOption } from "../chat/questions.ts";
import type { Digest } from "../status/digest.ts";
import {
  BRIEF_PROMPT,
  CARD_WAIT_MS,
  CHECK_IN_GAP_MS,
  CHECK_IN_PROMPT,
  EMPTY_FACTS,
  EMPTY_STORE,
  FACTS_PLACEHOLDER,
  MAX_CHECK_INS_PER_DAY,
  briefLines,
  checkInReasons,
  dayNow,
  dayWindow,
  factsFromDigest,
  markSent,
  parseProactiveStore,
  parseSwitchesPatch,
  proactiveStep,
  withDay,
  type DayWindow,
  type ProactiveDay,
  type ProactiveFacts,
  type StepInput,
} from "./index.ts";

const NY = "America/New_York";
const MIN = 60_000;
const HOUR = 60 * MIN;
const WINDOW: DayWindow = { start: "22:00", end: "07:00", zone: NY };
// Friday Dec 11 2026, 7:00 AM in New York (EST, UTC−5).
const SEVEN = Date.parse("2026-12-11T12:00:00.000Z");

const card = (minutesWaiting: number, now: number, id = "r1") => ({
  key: `card:t1:${id}`,
  bot: "Scout",
  chat: "Home",
  kind: "approval" as const,
  label: "run npm publish",
  since: now - minutesWaiting * MIN,
});

const base = (overrides: Partial<StepInput> = {}): StepInput => ({
  now: SEVEN + MIN,
  switches: { brief: true, checkIns: true },
  window: WINDOW,
  day: null,
  lastBriefAt: null,
  everBriefed: true,
  facts: EMPTY_FACTS,
  brief: null,
  checkIn: null,
  ...overrides,
});

/** Runs a look, and when it sends, records it as sent (the worker's path), like the store would. */
function look(input: StepInput): { readonly day: ProactiveDay; readonly sent: string | null; readonly wait: string | null } {
  const out = proactiveStep(input);
  return { day: out.send === null ? out.day : markSent(out.day, out.send, input.now), sent: out.send?.kind ?? null, wait: out.wait };
}

describe("the owner's day", () => {
  it("starts when quiet hours end and is named by that local date", () => {
    expect(dayNow(SEVEN + MIN, WINDOW)).toMatchObject({ phase: "day", date: "2026-12-11", startedAt: SEVEN, endsAt: Date.parse("2026-12-12T03:00:00.000Z") });
    // 11:30 PM: quiet, still Friday's day; 2 AM: quiet, still Friday's.
    expect(dayNow(Date.parse("2026-12-12T04:30:00.000Z"), WINDOW)).toMatchObject({ phase: "quiet", date: "2026-12-11" });
    expect(dayNow(Date.parse("2026-12-12T07:00:00.000Z"), WINDOW)).toMatchObject({ phase: "quiet", date: "2026-12-11", nextStartAt: Date.parse("2026-12-12T12:00:00.000Z") });
    // 6:59 AM is quiet; 7:00 AM is Saturday's day.
    expect(dayNow(SEVEN + 24 * HOUR - MIN, WINDOW).phase).toBe("quiet");
    expect(dayNow(SEVEN + 24 * HOUR, WINDOW)).toMatchObject({ phase: "day", date: "2026-12-12" });
  });

  it("handles a window that doesn't wrap midnight", () => {
    const late: DayWindow = { start: "01:00", end: "09:00", zone: NY };
    // 11 PM Friday: still Friday's day (it ends at 1 AM).
    expect(dayNow(Date.parse("2026-12-12T04:00:00.000Z"), late)).toMatchObject({ phase: "day", date: "2026-12-11" });
    expect(dayNow(Date.parse("2026-12-12T07:00:00.000Z"), late)).toMatchObject({ phase: "quiet", date: "2026-12-11" });
  });

  it("keeps the wall time across a daylight-saving change", () => {
    // Sunday Mar 8 2026 in New York springs forward at 2 AM: 7 AM is 11:00 UTC that day.
    expect(dayNow(Date.parse("2026-03-08T11:00:00.000Z"), WINDOW)).toMatchObject({ phase: "day", date: "2026-03-08", startedAt: Date.parse("2026-03-08T11:00:00.000Z") });
  });

  it("reads the notifications' quiet hours, else 22:00–07:00 on the owner's zone", () => {
    expect(dayWindow({ start: "23:00", end: "08:00", timeZone: null }, NY)).toEqual({ start: "23:00", end: "08:00", zone: NY });
    expect(dayWindow({ start: "23:00", end: "08:00", timeZone: "Europe/Berlin" }, NY).zone).toBe("Europe/Berlin");
    expect(dayWindow({ start: "07:00", end: "07:00" }, NY)).toEqual({ start: "22:00", end: "07:00", zone: NY });
    expect(dayWindow(null, "Not/AZone")).toEqual({ start: "22:00", end: "07:00", zone: "UTC" });
  });
});

describe("the morning brief", () => {
  const facts: ProactiveFacts = { ...EMPTY_FACTS, cards: [card(5, SEVEN)] };

  it("sends nothing while both switches are off, or in quiet hours", () => {
    expect(proactiveStep(base({ switches: { brief: false, checkIns: false }, facts })).wait).toBe("off");
    expect(proactiveStep(base({ now: SEVEN - 30 * MIN, facts })).wait).toBe("quiet-hours");
    expect(proactiveStep(base({ now: SEVEN + 16 * HOUR, facts })).wait).toBe("quiet-hours");
  });

  it("goes once when quiet hours end, never twice, across a restart", () => {
    const first = look(base({ facts }));
    expect(first.sent).toBe("brief");
    expect(first.day.brief?.outcome).toBe("sent");
    expect(first.day.told).toContain("card:t1:r1");
    // A restart reads the stored day back: the next look sends no second brief.
    const stored = parseProactiveStore(JSON.parse(JSON.stringify({ ...EMPTY_STORE, days: withDay([], first.day), lastBriefAt: isoAt(SEVEN + MIN), everBriefed: true })));
    const again = look(base({ now: SEVEN + 2 * HOUR, facts, day: stored!.days.at(-1)!, lastBriefAt: SEVEN + MIN, checkIn: null }));
    expect(again.sent).toBeNull();
  });

  it("catches up when the computer wakes after quiet hours end, and is missed past the morning", () => {
    expect(look(base({ now: SEVEN + 3 * HOUR, facts })).sent).toBe("brief");
    const late = proactiveStep(base({ now: SEVEN + 6 * HOUR + MIN, facts }));
    expect(late.send).toBeNull();
    expect(late.day.brief?.outcome).toBe("missed");
  });

  it("stays quiet on a day with nothing to say, and costs no turn", () => {
    const out = proactiveStep(base({ facts: EMPTY_FACTS }));
    expect(out.send).toBeNull();
    expect(out.day.brief?.outcome).toBe("quiet");
  });

  it("the first brief always goes, and says it is the first", () => {
    const out = proactiveStep(base({ facts: EMPTY_FACTS, everBriefed: false }));
    expect(out.send).toEqual({ kind: "brief", keys: [], firstBrief: true });
  });

  it("goes when the Bot can read a calendar, even with nothing waiting", () => {
    expect(proactiveStep(base({ facts: { ...EMPTY_FACTS, reads: { calendar: true, mail: false } } })).send?.kind).toBe("brief");
  });

  it("waits for a pause while the owner is talking to the Bot", () => {
    const busy = proactiveStep(base({ facts, brief: "busy" }));
    expect(busy).toMatchObject({ send: null, wait: "busy" });
    expect(busy.day.brief).toBeNull();
    expect(look(base({ now: SEVEN + 20 * MIN, facts, day: busy.day })).sent).toBe("brief");
  });

  it("holds a second brief after a zone change makes a new date at once", () => {
    const sent = look(base({ facts }));
    // The owner flies to Tokyo: it is already 9 PM Friday there, then 7 AM Saturday 10 hours later,
    // a new date 10 hours after the New York brief.
    const tokyo: DayWindow = { ...WINDOW, zone: "Asia/Tokyo" };
    const at = Date.parse("2026-12-11T22:00:00.000Z");
    expect(dayNow(at, tokyo)).toMatchObject({ phase: "day", date: "2026-12-12" });
    const out = proactiveStep(base({ now: at, window: tokyo, facts, day: sent.day, lastBriefAt: SEVEN + MIN }));
    expect(out.send).toBeNull();
    expect(out.day.brief?.outcome).toBe("held");
    // The next Tokyo morning sends one.
    expect(look(base({ now: at + 24 * HOUR, window: tokyo, facts, day: out.day, lastBriefAt: SEVEN + MIN })).sent).toBe("brief");
  });

  it("a paused brief doesn't hold check-ins back", () => {
    const out = proactiveStep(base({ now: SEVEN + 2 * HOUR, facts: { ...EMPTY_FACTS, cards: [card(70, SEVEN + 2 * HOUR)] }, brief: "routine-off" }));
    expect(out.send?.kind).toBe("check-in");
    expect(out.day.brief).toBeNull();
  });
});

describe("check-ins: the silence rule", () => {
  const briefed = (at: number): ProactiveDay => markSent({ date: "2026-12-11", zone: NY, brief: null, checkIns: [], told: [] }, { kind: "brief", keys: [], firstBrief: false }, at);

  it("a quiet day sends nothing", () => {
    expect(proactiveStep(base({ now: SEVEN + 4 * HOUR, day: briefed(SEVEN + MIN) })).wait).toBe("nothing-meets-the-bar");
  });

  it("a card that waited under an hour doesn't meet the bar; over an hour it does, once", () => {
    const now = SEVEN + 4 * HOUR;
    expect(checkInReasons({ ...EMPTY_FACTS, cards: [card(59, now)] }, new Set(), now)).toEqual([]);
    const facts = { ...EMPTY_FACTS, cards: [card(61, now)] };
    const first = look(base({ now, day: briefed(SEVEN + MIN), facts }));
    expect(first.sent).toBe("check-in");
    expect(first.day.checkIns).toHaveLength(1);
    // The same card a gap later: told today, nothing to say.
    expect(look(base({ now: now + CHECK_IN_GAP_MS, day: first.day, facts: { ...EMPTY_FACTS, cards: [card(61 + 90, now + CHECK_IN_GAP_MS)] } })).wait).toBe("nothing-meets-the-bar");
  });

  it("names each reason the bar knows, the most urgent first", () => {
    const now = SEVEN + 4 * HOUR;
    const facts: ProactiveFacts = {
      ...EMPTY_FACTS,
      cards: [card(75, now)],
      ran: [{ key: "run:a:1", bot: "Scout", title: "Inbox sweep", at: now - HOUR, failed: true }, { key: "run:b:1", bot: "Scout", title: "Digest", at: now - HOUR, failed: false }],
      paused: [{ key: "paused:scout", bot: "Scout", cap: 48 }],
      urgent: [{ key: "event:1", bot: "Ops", title: "Sentry: new issue in api", at: now }],
      meetings: [{ key: "meet:1", title: "Design review", startsAt: now + 20 * MIN, prepReady: true }, { key: "meet:2", title: "Later", startsAt: now + 3 * HOUR, prepReady: true }],
    };
    expect(checkInReasons(facts, new Set(), now).map((reason) => reason.kind)).toEqual(["meeting-soon", "card-waiting", "run-failed", "cap-paused", "urgent-event"]);
    expect(checkInReasons(facts, new Set(["run:a:1"]), now).map((reason) => reason.kind)).not.toContain("run-failed");
  });

  it("never in quiet hours, never before the gap, at most three a day", () => {
    const failed = (n: number, at: number) => ({ ...EMPTY_FACTS, ran: [{ key: `run:x:${n}`, bot: "Scout", title: "Sweep", at, failed: true }] });
    expect(proactiveStep(base({ now: SEVEN + 15 * HOUR + 30 * MIN, day: briefed(SEVEN + MIN), facts: failed(1, SEVEN + 15 * HOUR) })).wait).toBe("quiet-hours");
    expect(proactiveStep(base({ now: SEVEN + 60 * MIN, day: briefed(SEVEN + MIN), facts: failed(1, SEVEN + 30 * MIN) })).wait).toBe("too-soon");
    // Every hour, the owner's choice: an hour after the brief is late enough.
    expect(proactiveStep(base({ now: SEVEN + 62 * MIN, switches: { brief: true, checkIns: true, checkInHours: 1 }, day: briefed(SEVEN + MIN), facts: failed(1, SEVEN + 30 * MIN) })).send?.kind).toBe("check-in");
    let day = briefed(SEVEN + MIN);
    let now = SEVEN + MIN + CHECK_IN_GAP_MS;
    for (let n = 0; n < MAX_CHECK_INS_PER_DAY; n += 1) {
      const out = look(base({ now, day, facts: failed(n, now - MIN) }));
      expect(out.sent).toBe("check-in");
      day = out.day;
      now += CHECK_IN_GAP_MS;
    }
    expect(proactiveStep(base({ now, day, facts: failed(9, now - MIN) })).wait).toBe("daily-cap");
  });

  it("check-ins alone (brief off) still wait for the bar", () => {
    const now = SEVEN + HOUR;
    expect(proactiveStep(base({ now, switches: { brief: false, checkIns: true } })).wait).toBe("nothing-meets-the-bar");
    expect(proactiveStep(base({ now, switches: { brief: false, checkIns: true }, facts: { ...EMPTY_FACTS, cards: [card(65, now)] } })).send?.kind).toBe("check-in");
  });

  it("turning both off stops it", () => {
    const now = SEVEN + 4 * HOUR;
    expect(proactiveStep(base({ now, switches: { brief: false, checkIns: false }, day: briefed(SEVEN + MIN), facts: { ...EMPTY_FACTS, cards: [card(90, now)] } })).send).toBeNull();
  });
});

describe("facts", () => {
  const now = SEVEN + 30 * MIN;
  const digest = {
    bots: [
      {
        slug: "scout",
        name: "Scout",
        lastRun: { at: isoAt(SEVEN - 3 * HOUR), chat: "Home", outcome: "failed", line: "" },
        waiting: { cards: [{ chat: "Home", chatId: "t1", requestId: "r1", kind: "approval", label: "run   npm publish", since: isoAt(now - 2 * HOUR), target: null }], handoffs: 1, heldMessages: 0 },
        routines: [
          { id: "sweep", title: "Inbox sweep", enabled: true, nextRunAt: isoAt(SEVEN + 4 * HOUR), lastRunStatus: "succeeded", lastRunAt: isoAt(SEVEN - 3 * HOUR) },
          { id: "old", title: "Weekly", enabled: true, nextRunAt: isoAt(SEVEN + 72 * HOUR), lastRunStatus: "succeeded", lastRunAt: isoAt(SEVEN - 50 * HOUR) },
          { id: "own-brief", title: "Morning brief", enabled: true, nextRunAt: null, lastRunStatus: "succeeded", lastRunAt: isoAt(SEVEN) },
        ],
        runsToday: { count: 48, cap: 48, paused: true },
      },
    ],
  } as unknown as Pick<Digest, "bots">;
  const facts = factsFromDigest(digest, { now, since: SEVEN - 9 * HOUR, until: SEVEN + 15 * HOUR, own: ["own-brief"], reads: { calendar: false, mail: false } });

  it("takes what waits, what ran overnight (the Bot's own failure word wins), today's routines and pauses", () => {
    expect(facts.cards).toEqual([{ key: "card:t1:r1", bot: "Scout", chat: "Home", kind: "approval", label: "run npm publish", since: now - 2 * HOUR }]);
    expect(facts.handoffs).toHaveLength(1);
    const home = factsFromDigest({ bots: [{ ...digest.bots[0]!, waiting: { ...digest.bots[0]!.waiting, cards: [{ ...digest.bots[0]!.waiting.cards[0]!, chat: "Scout" }] } }] }, { now, since: SEVEN - 9 * HOUR, until: SEVEN + 15 * HOUR, own: [], reads: { calendar: false, mail: false } });
    expect(home.cards[0]?.chat).toBe("its chat");
    expect(facts.ran).toEqual([{ key: `run:sweep:${SEVEN - 3 * HOUR}`, bot: "Scout", title: "Inbox sweep", at: SEVEN - 3 * HOUR, failed: true }]);
    expect(facts.today.map((item) => item.title)).toEqual(["Inbox sweep"]);
    expect(facts.paused).toEqual([{ key: "paused:scout", bot: "Scout", cap: 48 }]);
  });

  it("writes them as a few plain lines", () => {
    const text = briefLines(facts, { now, zone: NY, quietStart: "22:00", firstBrief: true });
    expect(text).toContain('- Scout: approval "run npm publish" in Home, waiting 2 h');
    expect(text).toContain("Ran since 10:00 PM:\n- Scout · Inbox sweep: failed at 4:00 AM");
    expect(text).toContain("Routines later today:\n- 11:00 AM Scout · Inbox sweep");
    expect(text).toContain("Apps you can read: no calendar or mail.");
    expect(text).toContain("This is the first brief.");
    expect(text.split("\n").length).toBeLessThan(15);
  });

  it("an empty day still reads as plain facts", () => {
    expect(briefLines(EMPTY_FACTS, { now, zone: NY, quietStart: "22:00", firstBrief: false })).toBe(
      ["Now: Friday, December 11 at 7:30 AM (America/New_York).", "Waiting on you: nothing.", "Ran since 10:00 PM: nothing.", "Routines later today: none.", "Apps you can read: no calendar or mail."].join("\n"),
    );
  });

  it("the prompts end with the facts placeholder T3 fills", () => {
    expect(BRIEF_PROMPT.endsWith(FACTS_PLACEHOLDER)).toBe(true);
    expect(CHECK_IN_PROMPT.endsWith(FACTS_PLACEHOLDER)).toBe(true);
    expect(BRIEF_PROMPT).toContain("NO_REPLY");
  });
});

describe("the store and its routes", () => {
  it("refuses a damaged file and reads a good one", () => {
    expect(parseProactiveStore(EMPTY_STORE)).toEqual(EMPTY_STORE);
    expect(parseProactiveStore({ ...EMPTY_STORE, settings: { brief: "yes" } })).toBeNull();
    expect(parseProactiveStore({ ...EMPTY_STORE, days: [{ date: "2026-12-11", zone: "Mars/Base", brief: null, checkIns: [], told: [] }] })).toBeNull();
    expect(parseProactiveStore({ ...EMPTY_STORE, routines: { botId: "chief", identity: null, briefId: "b", checkInId: null, secret: "short" } })).toBeNull();
  });

  it("a patch says whether it widens (a phone may only turn things off)", () => {
    const on = { brief: true, checkIns: false, checkInHours: 2 as const, updatedAt: null };
    expect(parseSwitchesPatch({ brief: false }, on)).toEqual({ next: { brief: false, checkIns: false, checkInHours: 2 }, widens: false });
    expect(parseSwitchesPatch({ checkIns: true }, on)?.widens).toBe(true);
    expect(parseSwitchesPatch({ checkInHours: 4 }, on)?.widens).toBe(false);
    expect(parseSwitchesPatch({ checkInHours: 1 }, on)?.widens).toBe(true);
    expect(parseSwitchesPatch({ checkInHours: 3 }, on)).toBeNull();
    // A file from before the interval reads as every 2 hours.
    expect(parseProactiveStore({ ...EMPTY_STORE, settings: { brief: true, checkIns: true, updatedAt: null } })?.settings.checkInHours).toBe(2);
    expect(parseSwitchesPatch({ brief: true, extra: 1 }, on)).toBeNull();
    expect(parseSwitchesPatch({}, on)).toBeNull();
  });
});

describe("a decision carries a recommendation", () => {
  it("the card shows the Bot's pick marked, and the label without the mark", () => {
    expect(recommendedOption("Ship Friday (Recommended)")).toEqual({ label: "Ship Friday", recommended: true });
    expect(recommendedOption("Ship Friday")).toEqual({ label: "Ship Friday", recommended: false });
    expect(recommendedOption("(Recommended)")).toEqual({ label: "(Recommended)", recommended: false });
  });
});

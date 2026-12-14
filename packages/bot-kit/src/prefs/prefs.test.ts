import type { KeyValueStorage, ProviderView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_BOT_EFFORT,
  DEFAULT_PREFS,
  PROVIDER_EFFORT,
  botsOffStartingModel,
  startingModelChoice,
  startingModelLabel,
  withDefaultEffort,
  PREFS_KEY,
  RECOMMENDED_BOT_MODEL,
  decodePrefs,
  makePrefsStore,
  haikuVersion,
  modelCostHints,
  movedBotModel,
  modelsRanInChat,
  newestHaiku,
  parsePrefs,
  pickNewBotModel,
  ranHere,
  readPrefs,
  recommendedMissingNote,
  resolveDefaultBotModel,
  restrictBotsModels,
  switchTargetModel,
  modelUnavailableHere,
  unavailableModelNote,
  writePrefs,
} from "./index.ts";

function storage(initial: Record<string, string> = {}): KeyValueStorage & { readonly map: Map<string, string> } {
  const map = new Map(Object.entries(initial));
  return { map, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value), removeItem: (key) => void map.delete(key) };
}

describe("prefs decoding", () => {
  it("uses the versioned key and the defaults when nothing is stored", () => {
    expect(PREFS_KEY).toBe("openbots.prefs.v1");
    expect(readPrefs(storage())).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS).toMatchObject({ version: 1, defaultModel: null, welcome: { seenAt: null } });
  });

  it("falls back field by field instead of dropping the whole document", () => {
    const prefs = decodePrefs({
      version: 1,
      defaultModel: { instanceId: "claude-bots", model: "" },
      newBotIntro: "yes",
      welcome: { seenAt: "2026-10-14T10:00:00.000Z" },
      extra: 1,
      // The removed in-browser notification switches (research 18 bug 1): read past, never kept in Prefs.
      notifications: { enabled: true },
      bots: { "env-1/chief": { notifications: false } },
    });
    expect(prefs.defaultModel).toBeNull();
    expect(prefs.newBotIntro).toBe(true);
    expect(prefs.welcome.seenAt).toBe("2026-10-14T10:00:00.000Z");
    expect(prefs).not.toHaveProperty("extra");
    expect(prefs).not.toHaveProperty("notifications");
    expect(prefs).not.toHaveProperty("bots");
  });

  it("survives corrupt JSON and non-objects", () => {
    expect(parsePrefs("{nope")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("[]")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("null")).toEqual(DEFAULT_PREFS);
    expect(readPrefs({ getItem: () => { throw new Error("blocked"); }, setItem: () => {}, removeItem: () => {} })).toEqual(DEFAULT_PREFS);
  });

  it("reads the fields it knows from a newer version", () => {
    expect(parsePrefs(JSON.stringify({ version: 2, defaultModel: { instanceId: "fake", model: "default" } })).defaultModel).toEqual({
      instanceId: "fake",
      model: "default",
    });
  });
});

describe("Appearance: accent and spellcheck", () => {
  // What v0.5.0 stored after "Colored bubbles: off" and "Intro chat: off" in Settings, read back
  // byte for byte from a browser profile that v0.5.0 itself wrote (qa-4's upgrade stack).
  const V05_BUBBLES_OFF = '{"version":1,"defaultModel":null,"newBotIntro":false,"welcome":{"seenAt":null},"roster":{"showRawT3Projects":false,"sectionOrder":[],"pinOrder":[]},"chat":{"tintedBubbles":false}}';

  it("a browser upgraded from v0.5 with Colored bubbles off keeps it: the neutral accent, once and for good", () => {
    const store = storage({ [PREFS_KEY]: V05_BUBBLES_OFF });
    expect(readPrefs(store)).toMatchObject({ accent: "neutral", newBotIntro: false });
    // Any later write stores the accent itself, so the choice no longer rests on the old switch.
    writePrefs(store, { spellcheck: false });
    expect(JSON.parse(store.getItem(PREFS_KEY) ?? "{}").accent).toBe("neutral");
    expect(readPrefs(store).accent).toBe("neutral");
    // Changed in Settings afterwards: that wins.
    writePrefs(store, { accent: "bot" });
    expect(readPrefs(store).accent).toBe("bot");
  });

  it("Colored bubbles on, or off from an unreleased build whose default was off, reads as Bot color", () => {
    expect(parsePrefs(V05_BUBBLES_OFF.replace('"tintedBubbles":false', '"tintedBubbles":true')).accent).toBe("bot");
    // 2026-10-20 to 11-09 builds stored welcome.openBotAt and defaulted the switch off: not a choice.
    expect(parsePrefs(V05_BUBBLES_OFF.replace('"welcome":{"seenAt":null}', '"welcome":{"seenAt":null,"openBotAt":null}')).accent).toBe("bot");
    // An accent stored beside it wins; a document with no welcome at all is not known to be a release's.
    expect(parsePrefs(V05_BUBBLES_OFF.replace('"version":1,', '"version":1,"accent":"bot",')).accent).toBe("bot");
    expect(parsePrefs(JSON.stringify({ version: 1, newBotIntro: false, chat: { tintedBubbles: false } })).accent).toBe("bot");
    expect(readPrefs(storage()).accent).toBe("bot");
  });

  it("keeps the accent chosen in Settings, and reads a value it doesn't know as Bot color", () => {
    const store = storage({ [PREFS_KEY]: JSON.stringify({ version: 1, chat: { tintedBubbles: true } }) });
    writePrefs(store, { accent: "neutral" });
    expect(readPrefs(store).accent).toBe("neutral");
    writePrefs(store, { newBotIntro: false });
    expect(readPrefs(store).accent).toBe("neutral");
    expect(parsePrefs(JSON.stringify({ accent: "purple" })).accent).toBe("bot");
  });

  it("checks spelling unless it was turned off", () => {
    const store = storage();
    expect(readPrefs(store).spellcheck).toBe(true);
    writePrefs(store, { spellcheck: false });
    expect(readPrefs(store).spellcheck).toBe(false);
    expect(parsePrefs(JSON.stringify({ spellcheck: "no" })).spellcheck).toBe(true);
  });

  it("reads Medium width and the system's motion until they are chosen, and keeps each choice", () => {
    const store = storage({ [PREFS_KEY]: JSON.stringify({ version: 1, accent: "neutral" }) });
    expect([readPrefs(store).chatWidth, readPrefs(store).motion]).toEqual(["medium", "system"]);
    writePrefs(store, { chatWidth: "wide" });
    writePrefs(store, { motion: "reduced" });
    expect([readPrefs(store).chatWidth, readPrefs(store).motion, readPrefs(store).accent]).toEqual(["wide", "reduced", "neutral"]);
    expect(JSON.parse(store.getItem(PREFS_KEY)!)).toMatchObject({ chatWidth: "wide", motion: "reduced" });
    expect(parsePrefs(JSON.stringify({ chatWidth: "huge", motion: "none" }))).toMatchObject({ chatWidth: "medium", motion: "system" });
  });
});

describe("writePrefs", () => {
  it("merges patches and stores the whole document", () => {
    const store = storage();
    writePrefs(store, { defaultModel: { instanceId: "claude-bots", model: "claude-sonnet-5-5" } });
    const next = writePrefs(store, { welcome: { seenAt: "t" } });
    expect(next.defaultModel).toEqual({ instanceId: "claude-bots", model: "claude-sonnet-5-5" });
    expect(next.welcome.seenAt).toBe("t");
    expect(JSON.parse(store.map.get(PREFS_KEY)!)).toEqual(next);
    expect(writePrefs(store, { defaultModel: null }).defaultModel).toBeNull();
  });

  it("keeps keys it does not know and a newer version when rewriting", () => {
    const store = storage({ [PREFS_KEY]: JSON.stringify({ version: 2, futureKey: { a: 1 }, notifications: { enabled: true, digest: "daily" }, welcome: { seenAt: "t", tour: 3 } }) });
    const next = writePrefs(store, { newBotIntro: false });
    expect(next.newBotIntro).toBe(false);
    expect(JSON.parse(store.map.get(PREFS_KEY)!)).toMatchObject({
      version: 2,
      futureKey: { a: 1 },
      // An older version's keys stay as they were.
      notifications: { enabled: true, digest: "daily" },
      welcome: { seenAt: "t", tour: 3 },
    });
  });

  it("adds the new-Bot intro switch without a version bump: on unless turned off", () => {
    const store = storage({ [PREFS_KEY]: JSON.stringify({ version: 1, welcome: { seenAt: "t" } }) });
    expect(readPrefs(store).newBotIntro).toBe(true);
    expect(writePrefs(store, { newBotIntro: false }).newBotIntro).toBe(false);
    expect(readPrefs(store)).toMatchObject({ newBotIntro: false, welcome: { seenAt: "t" } });
    expect(writePrefs(store, { welcome: { seenAt: "u" } }).newBotIntro).toBe(false);
    expect(decodePrefs({ version: 1, newBotIntro: "no" }).newBotIntro).toBe(true);
  });

  it("adds the roster layout without a version bump (older documents read the defaults)", () => {
    const store = storage({ [PREFS_KEY]: JSON.stringify({ version: 1, welcome: { seenAt: "t" } }) });
    expect(readPrefs(store).roster).toEqual({ showRawT3Projects: false, sectionOrder: [], pinOrder: [], sidebarOrder: "recent" });
    writePrefs(store, { roster: { showRawT3Projects: true } });
    const next = writePrefs(store, { roster: { pinOrder: ["chief", "inbox"] } });
    expect(next.roster).toEqual({ showRawT3Projects: true, sectionOrder: [], pinOrder: ["chief", "inbox"], sidebarOrder: "recent" });
    expect(next.welcome.seenAt).toBe("t");
    expect(JSON.parse(store.map.get(PREFS_KEY)!)).toMatchObject({ version: 1, roster: { showRawT3Projects: true, pinOrder: ["chief", "inbox"] } });
  });

  it("decodes roster orders as distinct, trimmed names and drops anything else", () => {
    const prefs = decodePrefs({ roster: { showRawT3Projects: "yes", sectionOrder: [" Daily ", "Daily", "", 3, "Projects"], pinOrder: "chief", sidebarOrder: "alphabet" } });
    expect(prefs.roster).toEqual({ showRawT3Projects: false, sectionOrder: ["Daily", "Projects"], pinOrder: [], sidebarOrder: "recent" });
    expect(decodePrefs({ roster: { sidebarOrder: "yours" } }).roster.sidebarOrder).toBe("yours");
  });

  it("keeps a newer bot-web's roster keys when rewriting", () => {
    const store = storage({ [PREFS_KEY]: JSON.stringify({ version: 1, roster: { compact: true, pinOrder: ["a"] } }) });
    writePrefs(store, { roster: { sectionOrder: ["S"] } });
    expect(JSON.parse(store.map.get(PREFS_KEY)!).roster).toEqual({ compact: true, showRawT3Projects: false, sectionOrder: ["S"], pinOrder: ["a"], sidebarOrder: "recent" });
  });

  it("still returns the merged prefs when storage refuses the write", () => {
    const full: KeyValueStorage = { getItem: () => null, setItem: () => { throw new Error("QuotaExceeded"); }, removeItem: () => {} };
    expect(writePrefs(full, { welcome: { seenAt: "t" } }).welcome.seenAt).toBe("t");
  });
});

describe("makePrefsStore", () => {
  it("keeps a stable snapshot until the stored JSON changes and notifies subscribers", () => {
    const backing = storage();
    const store = makePrefsStore(backing);
    const first = store.get();
    expect(store.get()).toBe(first);
    let calls = 0;
    const unsubscribe = store.subscribe(() => calls++);
    store.set({ welcome: { seenAt: "2026-10-14T10:00:00.000Z" } });
    expect(calls).toBe(1);
    expect(store.get()).not.toBe(first);
    expect(store.get().welcome.seenAt).toBe("2026-10-14T10:00:00.000Z");
    // Another tab writes: refresh notices it once.
    backing.map.set(PREFS_KEY, JSON.stringify({ ...store.get(), newBotIntro: false }));
    store.refresh();
    store.refresh();
    expect(calls).toBe(2);
    expect(store.get().newBotIntro).toBe(false);
    unsubscribe();
    store.set({ newBotIntro: true });
    expect(calls).toBe(2);
  });
});

describe("resolveDefaultBotModel", () => {
  const provider = (instanceId: string, models: Array<[string, boolean]>, enabled = true): ProviderView => ({
    instanceId,
    driver: "claudeAgent",
    displayName: null,
    enabled,
    installed: true,
    status: "ready",
    authStatus: "authenticated",
    authLabel: null,
    message: null,
    homePath: null,
    imageAttachments: true,
    models: models.map(([slug, isDefault]) => ({ slug, name: slug, isDefault })),
  });
  const providers = [provider("claude-bots", [["claude-opus-5-5", false], ["claude-sonnet-5-5", true]]), provider("fake", [["default", true]])];
  const options = { botsInstanceId: "claude-bots" };

  it("uses the saved default when the bots instance still offers it", () => {
    const prefs = { ...DEFAULT_PREFS, defaultModel: { instanceId: "claude-bots", model: "claude-opus-5-5" } };
    expect(resolveDefaultBotModel(prefs, providers, options)).toEqual({ model: prefs.defaultModel, source: "prefs", stale: false });
  });

  it("falls back to the instance default and flags a stale or foreign saved model", () => {
    const gone = { ...DEFAULT_PREFS, defaultModel: { instanceId: "claude-bots", model: "claude-2" } };
    expect(resolveDefaultBotModel(gone, providers, options)).toEqual({
      model: { instanceId: "claude-bots", model: "claude-sonnet-5-5" },
      source: "recommended",
      stale: true,
    });
    const fake = { ...DEFAULT_PREFS, defaultModel: { instanceId: "fake", model: "default" } };
    expect(resolveDefaultBotModel(fake, providers, options).source).toBe("recommended");
    expect(resolveDefaultBotModel(fake, providers, { ...options, allowAnyProvider: true })).toEqual({ model: fake.defaultModel, source: "prefs", stale: false });
    expect(resolveDefaultBotModel(DEFAULT_PREFS, providers, options)).toMatchObject({ source: "recommended", stale: false });
  });

  it("has nothing to offer without an enabled bots instance", () => {
    expect(resolveDefaultBotModel(DEFAULT_PREFS, [provider("claude-bots", [["x", true]], false)], options)).toEqual({ model: null, source: "none", stale: false });
  });
});

describe("pickNewBotModel", () => {
  const provider = (instanceId: string, displayName: string, models: Array<[string, string, boolean]>, patch: Partial<ProviderView> = {}): ProviderView => ({
    instanceId,
    driver: instanceId === "fake" ? "acpRegistry" : "claudeAgent",
    displayName,
    enabled: true,
    installed: true,
    status: "ready",
    authStatus: "authenticated",
    authLabel: null,
    message: null,
    homePath: null,
    imageAttachments: true,
    models: models.map(([slug, name, isDefault]) => ({ slug, name, isDefault })),
    ...patch,
  });
  const bots = provider("claude-bots", "Bots (Claude)", [["claude-fable-5-1", "Claude Fable 5.1", true], ["claude-haiku-5-5", "Claude Haiku 5.5", false]]);
  const fake = provider("fake", "Fake", [["default", "Fake agent (no model)", true]], { authStatus: "unknown" });
  const options = { botsInstanceId: "claude-bots", allowAnyProvider: true, fallbackInstanceId: "fake" };
  const haiku = { ...DEFAULT_PREFS, defaultModel: { instanceId: "claude-bots", model: "claude-haiku-5-5" } };

  it("uses what Settings shows when that instance can run Bots", () => {
    expect(pickNewBotModel(haiku, [bots, fake], { ...options, botsVerified: true })).toEqual({ model: haiku.defaultModel, passedOver: null, note: null });
    expect(pickNewBotModel(DEFAULT_PREFS, [bots, fake], { ...options, botsVerified: true }).model).toEqual({ instanceId: "claude-bots", model: "claude-fable-5-1" });
    const fakeSaved = { ...DEFAULT_PREFS, defaultModel: { instanceId: "fake", model: "default" } };
    expect(pickNewBotModel(fakeSaved, [bots, fake], { ...options, botsVerified: false })).toMatchObject({ model: fakeSaved.defaultModel, note: null });
  });

  it("says which model it picked and why when the bots login is unverified (QA-021)", () => {
    const unverified = pickNewBotModel(DEFAULT_PREFS, [bots, fake], { ...options, botsVerified: false });
    expect(unverified.model).toEqual({ instanceId: "fake", model: "default" });
    expect(unverified.note).toBe(
      "Starts on Fake agent (no model) · Fake: Bots (Claude) hasn't confirmed its login yet, so the default (Claude Fable 5.1 · Bots (Claude)) can't run Bots yet.",
    );
    const loggedOut = pickNewBotModel(haiku, [{ ...bots, authStatus: "unauthenticated" }, fake], { ...options, botsVerified: false });
    expect(loggedOut.passedOver).toEqual({ model: haiku.defaultModel, why: "isn't logged in yet" });
    expect(loggedOut.note).toContain("your default from Settings (Claude Haiku 5.5 · Bots (Claude))");
    expect(pickNewBotModel(haiku, [{ ...bots, status: "error" }, fake], { ...options, botsVerified: true }).passedOver?.why).toBe("reports an error");
  });

  it("dev without --with-claude (claude-bots disabled but still logged in, RC-08): a new Bot starts on the fake agent", () => {
    // The launcher switches claude-bots off; T3 still reports its Bedrock login, and Settings may still name it.
    const disabled = { ...bots, enabled: false };
    const sonnet = { ...DEFAULT_PREFS, defaultModel: { instanceId: "claude-bots", model: "claude-fable-5-1" } };
    for (const prefs of [DEFAULT_PREFS, sonnet, haiku]) {
      for (const botsVerified of [true, false]) {
        const picked = pickNewBotModel(prefs, [disabled, fake], { ...options, botsVerified });
        expect(picked.model).toEqual({ instanceId: "fake", model: "default" });
        // A saved claude-bots default is passed over out loud.
        if (prefs !== DEFAULT_PREFS) expect(picked.note).toContain("is disabled on this server");
      }
    }
  });

  it("offers only the models that resolve on this host for the bots instance (RC-03), and the default follows", () => {
    const models = { restricted: true, available: ["claude-haiku-5-5", "claude-sonnet-5-5"] };
    const restricted = restrictBotsModels([bots, fake], "claude-bots", models);
    expect(restricted.find((entry) => entry.instanceId === "claude-bots")?.models.map((model) => model.slug)).toEqual(["claude-haiku-5-5"]);
    expect(restricted.find((entry) => entry.instanceId === "fake")).toBe(fake);
    expect(restrictBotsModels([bots, fake], "claude-bots", null)).toEqual([bots, fake]);
    expect(restrictBotsModels([bots, fake], "claude-bots", { restricted: false, available: [] })).toEqual([bots, fake]);
    // Fable 5.1 (T3's default) does not resolve: a new Bot starts on Haiku instead.
    expect(pickNewBotModel(DEFAULT_PREFS, restricted, { ...options, botsVerified: true }).model).toEqual({ instanceId: "claude-bots", model: "claude-haiku-5-5" });
    expect(unavailableModelNote({ instanceId: "claude-bots", model: "claude-opus-4-5" }, "claude-bots", models)).toContain("claude-opus-4-5 doesn't run on this server");
    expect(unavailableModelNote({ instanceId: "claude-bots", model: "claude-haiku-5-5" }, "claude-bots", models)).toBeNull();
    expect(unavailableModelNote({ instanceId: "fake", model: "default" }, "claude-bots", models)).toBeNull();
    expect(unavailableModelNote({ instanceId: "claude-bots", model: "claude-opus-4-5" }, "claude-bots", null)).toBeNull();
    // The chat's and readiness's check before a turn (QA-2 B3): the same rule, as a boolean.
    expect(modelUnavailableHere({ instanceId: "claude-bots", model: "us.anthropic.claude-nope-9-v1:0" }, "claude-bots", models)).toBe(true);
    expect(modelUnavailableHere({ instanceId: "claude-bots", model: "claude-sonnet-5-5" }, "claude-bots", models)).toBe(false);
    expect(modelUnavailableHere({ instanceId: "fake", model: "default" }, "claude-bots", models)).toBe(false);
    expect(modelUnavailableHere({ instanceId: "claude-bots", model: "claude-nope-9" }, "claude-bots", { restricted: false, available: [] })).toBe(false);
    expect(modelUnavailableHere(null, "claude-bots", models)).toBe(false);
  });

  it("names the problem even when nothing can run a Bot (a prod build has no fallback)", () => {
    const none = pickNewBotModel(haiku, [{ ...bots, authStatus: "unauthenticated" }], { botsInstanceId: "claude-bots", botsVerified: false });
    expect(none.model).toBeNull();
    expect(none.note).toBe("Bots (Claude) isn't logged in yet, so your default from Settings (Claude Haiku 5.5 · Bots (Claude)) can't run Bots yet.");
    expect(pickNewBotModel(DEFAULT_PREFS, [], { botsInstanceId: "claude-bots", botsVerified: false })).toEqual({ model: null, passedOver: null, note: null });
  });
});

describe("the recommended model for new Bots (QA-044)", () => {
  const provider = (models: Array<[string, string, boolean]>): ProviderView => ({
    instanceId: "claude-bots",
    driver: "claudeAgent",
    displayName: "Bots (Claude)",
    enabled: true,
    installed: true,
    status: "ready",
    authStatus: "authenticated",
    authLabel: null,
    message: null,
    homePath: null,
    imageAttachments: true,
    models: models.map(([slug, name, isDefault]) => ({ slug, name, isDefault })),
  });
  // T3 marks the costliest model as the instance default.
  const full = provider([["claude-fable-5-1", "Claude Fable 5.1", true], ["claude-sonnet-5-5", "Claude Sonnet 5.5", false], ["claude-haiku-5-5", "Claude Haiku 5.5", false]]);
  const noSonnet = provider([["claude-fable-5-1", "Claude Fable 5.1", true], ["claude-haiku-5-5", "Claude Haiku 5.5", false]]);
  const options = { botsInstanceId: "claude-bots", botsVerified: true };

  it("is Claude Sonnet 5.5 on the bots instance when nothing is saved, not T3's instance default", () => {
    expect(RECOMMENDED_BOT_MODEL).toBe("claude-sonnet-5-5");
    expect(resolveDefaultBotModel(DEFAULT_PREFS, [full], options)).toEqual({ model: { instanceId: "claude-bots", model: "claude-sonnet-5-5" }, source: "recommended", stale: false });
    expect(pickNewBotModel(DEFAULT_PREFS, [full], options)).toEqual({ model: { instanceId: "claude-bots", model: "claude-sonnet-5-5" }, passedOver: null, note: null });
    // A saved default still wins.
    const haiku = { ...DEFAULT_PREFS, defaultModel: { instanceId: "claude-bots", model: "claude-haiku-5-5" } };
    expect(pickNewBotModel(haiku, [full], options).model).toEqual(haiku.defaultModel);
    expect(recommendedMissingNote([full], "claude-bots")).toBeNull();
  });

  it("falls back to the instance default when Sonnet 5.5 isn't listed, and says so", () => {
    expect(resolveDefaultBotModel(DEFAULT_PREFS, [noSonnet], options)).toMatchObject({ model: { model: "claude-fable-5-1" }, source: "instance-default" });
    const pick = pickNewBotModel(DEFAULT_PREFS, [noSonnet], options);
    expect(pick.model).toEqual({ instanceId: "claude-bots", model: "claude-fable-5-1" });
    expect(pick.note).toBe("Bots (Claude) doesn't offer Claude Sonnet 5.5, so new Bots start on its default, Claude Fable 5.1.");
  });

  const hostList = [
    { slug: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
    { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
    { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
    { slug: "claude-opus-5-5", name: "Claude Opus 5.5" },
    { slug: "claude-fable-5-1", name: "Claude Fable 5.1" },
    { slug: "default", name: "Fake (no model)" },
  ];

  it("gives every model family a one-line hint, the plan wording only for a model that ran here (FI-02)", () => {
    // Proven on this host: Haiku 5.5 and Opus completed turns (T3's usage summary).
    const proven = modelCostHints(hostList, { proven: new Set(["claude-haiku-5-5", "claude-opus-5-5"]) });
    expect(Object.fromEntries(proven)).toEqual({
      "claude-haiku-4-5": "light, older model · not tried here yet",
      "claude-haiku-5-5": "lightest on your plan",
      "claude-sonnet-5-5": "balanced · not tried here yet",
      "claude-opus-5-5": "uses the most of your plan",
      "claude-fable-5-1": "uses the most · not tried here yet",
      default: null,
    });
    // A fresh install (nothing ran yet): no model claims to be on the plan.
    const fresh = modelCostHints(hostList, { proven: new Set() });
    expect(fresh.get("claude-haiku-5-5")).toBe("lightest · not tried here yet");
    expect([...fresh.values()].some((hint) => hint?.includes("on your plan"))).toBe(false);
    // Not known yet (the summary is loading or unavailable): neither claim.
    expect(Object.fromEntries(modelCostHints(hostList, { proven: null }))).toMatchObject({ "claude-haiku-4-5": "light, older model", "claude-haiku-5-5": "lightest", "claude-opus-5-5": "uses the most" });
  });

  it("counts a 1M-context variant as run here when its base model ran (Claude records the base)", () => {
    const proven = new Set(["claude-opus-5-5"]);
    expect(ranHere(proven, "claude-opus-5-5[1m]")).toBe(true);
    expect(ranHere(proven, "claude-opus-5-5")).toBe(true);
    expect(ranHere(proven, "claude-sonnet-5-5[1m]")).toBe(false);
    expect(ranHere(new Set(["claude-opus-5-5[1m]"]), "claude-opus-5-5")).toBe(false);
    expect(modelCostHints([{ slug: "claude-opus-5-5[1m]", name: "Claude Opus 5.5 (1M)" }], { proven }).get("claude-opus-5-5[1m]")).toBe("uses the most of your plan");
    expect(switchTargetModel({ failed: "claude-haiku-4-5", models: [{ slug: "claude-haiku-4-5", name: "Claude Haiku 4.5" }, { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }, { slug: "claude-opus-5-5[1m]", name: "Claude Opus 5.5 (1M)" }], proven, preferred: ["claude-sonnet-5-5"] })).toEqual({ slug: "claude-opus-5-5[1m]", name: "Claude Opus 5.5 (1M)", proven: true });
  });

  it("knows Haiku versions from slugs and names, never from a date", () => {
    expect(haikuVersion({ slug: "claude-haiku-5-5" })).toEqual([5, 5]);
    expect(haikuVersion({ slug: "claude-haiku-4-5-20251001" })).toEqual([4, 5]);
    expect(haikuVersion({ slug: "claude-3-5-haiku-20241022", name: "Claude Haiku 3.5" })).toEqual([3, 5]);
    expect(haikuVersion({ slug: "claude-sonnet-5-5" })).toBeNull();
    expect(newestHaiku(hostList)).toBe("claude-haiku-5-5");
    expect(newestHaiku([{ slug: "claude-haiku-6[1m]" }, { slug: "claude-haiku-6" }, { slug: "claude-haiku-5-5" }])).toBe("claude-haiku-6");
    expect(newestHaiku([{ slug: "claude-sonnet-5-5" }])).toBeNull();
  });

  it("offers a model that ran here first when a model isn't available, then the preferred ones", () => {
    const models = hostList.filter((model) => model.slug !== "default");
    // Haiku 4.5 failed; Opus ran here: Opus, though Sonnet is the Settings default (not proven).
    expect(switchTargetModel({ failed: "claude-haiku-4-5", models, proven: new Set(["claude-opus-5-5"]), preferred: ["claude-sonnet-5-5"] })).toEqual({ slug: "claude-opus-5-5", name: "Claude Opus 5.5", proven: true });
    // Two proven: the preferred one among them.
    expect(switchTargetModel({ failed: "claude-haiku-4-5", models, proven: new Set(["claude-opus-5-5", "claude-haiku-5-5"]), preferred: [null, "claude-haiku-5-5"] })?.slug).toBe("claude-haiku-5-5");
    // Nothing ran here yet: the first preferred that is listed (the host's own Haiku), not proven.
    expect(switchTargetModel({ failed: "claude-haiku-4-5", models, proven: new Set(), preferred: ["claude-gone", "claude-haiku-5-5"] })).toEqual({ slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", proven: false });
    // No preference listed: the newest Haiku that isn't the failed one.
    expect(switchTargetModel({ failed: "claude-haiku-5-5", models, proven: null, preferred: [] })?.slug).toBe("claude-haiku-4-5");
    expect(switchTargetModel({ failed: "default", models: [{ slug: "default", name: "Default" }], proven: null, preferred: [] })).toBeNull();
  });

  // v0.6 V5, real Codex on Bedrock: openai.gpt-6-luna refused, openai.gpt-5.6-luna had just replied in
  // the chat; the card offered GPT-6.1 Sol, the first listed and the priciest (T3's usage scan proves
  // only Claude models, and no Haiku is listed).
  const codexList = ["openai.gpt-6.1-sol", "openai.gpt-6-astra", "openai.gpt-6-sol", "openai.gpt-6-luna", "openai.gpt-5.6-sol", "openai.gpt-5.6-terra", "openai.gpt-5.6-luna", "openai.gpt-5.5"].map((slug) => ({ slug, name: slug }));
  const preferredClaude = [null, null, "claude-sonnet-5-5"];

  it("on Codex, offers a model that replied in this chat, never the first listed", () => {
    const runs = [
      { status: "completed", instanceId: "codex-bots", model: "openai.gpt-5.6-luna" },
      { status: "failed", instanceId: "codex-bots", model: "openai.gpt-6-luna" },
      { status: "completed", instanceId: "claude-bots", model: "claude-haiku-5-5" },
      { status: "interrupted", instanceId: "codex-bots", model: "openai.gpt-6-sol" },
    ];
    const ran = modelsRanInChat(runs, "codex-bots");
    expect([...ran]).toEqual(["openai.gpt-5.6-luna"]);
    expect(switchTargetModel({ failed: "openai.gpt-6-luna", models: codexList, proven: ran, preferred: preferredClaude })).toEqual({ slug: "openai.gpt-5.6-luna", name: "openai.gpt-5.6-luna", proven: true });
    expect(modelsRanInChat([], "codex-bots").size).toBe(0);
  });

  it("on Codex with nothing proven, offers its light tier, not the priciest", () => {
    expect(switchTargetModel({ failed: "openai.gpt-6-luna", models: codexList, proven: null, preferred: preferredClaude })?.slug).toBe("openai.gpt-5.6-luna");
    expect(switchTargetModel({ failed: "openai.gpt-6-luna", models: codexList, proven: new Set(), preferred: preferredClaude })?.slug).toBe("openai.gpt-5.6-luna");
    // No light tier listed: the first listed, as before.
    expect(switchTargetModel({ failed: "openai.gpt-6-sol", models: codexList.filter((model) => !/luna/.test(model.slug)), proven: null, preferred: [] })?.slug).toBe("openai.gpt-6.1-sol");
  });
});

describe("a provider move (CP-04)", () => {
  // As the QA host listed them (shots 06, 59, 63): Codex newest and priciest first; Claude with Opus as T3's default.
  const codex = ["openai.gpt-6.1-sol", "openai.gpt-6-astra", "openai.gpt-6-sol", "openai.gpt-6-luna", "openai.gpt-5.6-sol", "openai.gpt-5.6-terra", "openai.gpt-5.6-luna", "openai.gpt-5.5"].map((slug, index) => ({ slug, name: slug, isDefault: index === 1 }));
  const claude = [
    { slug: "claude-opus-5-5", name: "Claude Opus 5.5", isDefault: true },
    { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", isDefault: false },
    { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", isDefault: false },
    { slug: "claude-haiku-4-5", name: "Claude Haiku 4.5", isDefault: false },
  ];

  it("lands on the lightest model of the target instance, never its default", () => {
    expect(movedBotModel(codex)).toBe("openai.gpt-5.6-luna");
    expect(movedBotModel(claude)).toBe("claude-haiku-5-5");
  });

  it("prefers a light model that ran here, then nano, then mini, then the default", () => {
    expect(movedBotModel(codex, { proven: new Set(["openai.gpt-6-luna", "openai.gpt-6-sol"]) })).toBe("openai.gpt-6-luna");
    expect(movedBotModel(claude, { proven: new Set(["claude-opus-5-5"]) })).toBe("claude-haiku-5-5");
    const small = ["gpt-6-mini", "gpt-6-nano", "gpt-6"].map((slug) => ({ slug, name: slug }));
    expect(movedBotModel(small)).toBe("gpt-6-nano");
    expect(movedBotModel(small.filter((model) => model.slug !== "gpt-6-nano"))).toBe("gpt-6-mini");
    expect(movedBotModel(codex.filter((model) => !/luna/.test(model.slug)))).toBe("openai.gpt-6-astra");
    expect(movedBotModel([])).toBe("default");
  });

  it("keeps the Sonnet default for a new Bot only (QA-044)", () => {
    expect(movedBotModel(claude, { creating: true })).toBe("claude-sonnet-5-5");
    expect(movedBotModel(codex, { creating: true })).toBe("openai.gpt-5.6-luna");
  });

  it("gives Codex's tiers cost hints the way Claude's have them (CP-08)", () => {
    expect(Object.fromEntries(modelCostHints(codex, { proven: new Set() }))).toEqual({
      "openai.gpt-6.1-sol": "uses the most",
      "openai.gpt-6-astra": "uses the most",
      "openai.gpt-6-sol": "uses the most",
      "openai.gpt-6-luna": "light",
      "openai.gpt-5.6-sol": "uses the most",
      "openai.gpt-5.6-terra": "balanced",
      "openai.gpt-5.6-luna": "lightest",
      "openai.gpt-5.5": null,
    });
  });
});

describe("Sonnet 5.5 at medium effort for every new Bot (owner, 2026-12-13)", () => {
  // What T3 reports today: Claude's `effort`, Codex's `reasoningEffort`, the fake agent's ACP `thought_level`.
  const claudeEffort = { id: "effort", levels: [{ id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }, { id: "max", label: "Max" }] };
  const codexEffort = { id: "reasoningEffort", levels: [{ id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }] };
  const fakeEffort = { id: "thought_level", levels: [{ id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }] };
  const provider = (instanceId: string, driver: string, displayName: string, models: ProviderView["models"], patch: Partial<ProviderView> = {}): ProviderView => ({
    instanceId,
    driver,
    displayName,
    enabled: true,
    installed: true,
    status: "ready",
    authStatus: "authenticated",
    authLabel: null,
    message: null,
    homePath: null,
    imageAttachments: true,
    models,
    ...patch,
  });
  const claude = provider("claude-bots", "claudeAgent", "Bots (Claude)", [
    { slug: "claude-fable-5-1", name: "Claude Fable 5.1", isDefault: true, effort: claudeEffort },
    { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", isDefault: false, effort: claudeEffort },
    { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", isDefault: false, effort: null },
  ]);
  const codex = provider("codex-bots", "codex", "Bots (Codex)", [
    { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol", isDefault: true, effort: codexEffort },
    { slug: "gpt-5.6-luna", name: "GPT-5.6 Luna", isDefault: false, effort: { id: "reasoningEffort", levels: [{ id: "low", label: "Low" }, { id: "high", label: "High" }] } },
  ]);
  const fake = provider("fake", "acpRegistry", "Fake agent (no model)", [{ slug: "default", name: "Fake model", isDefault: true, effort: fakeEffort }], { authStatus: "unknown" });
  const options = { botsInstanceId: "claude-bots", extraInstanceIds: ["codex-bots"], botsVerified: true };
  const medium = { instanceId: "claude-bots", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "medium" }] };

  it("starts a new Bot on Claude Sonnet 5.5 at Medium when the owner hasn't chosen", () => {
    expect(DEFAULT_BOT_EFFORT).toBe("medium");
    expect(pickNewBotModel(DEFAULT_PREFS, [claude, codex], options)).toEqual({ model: medium, passedOver: null, note: null });
    expect(resolveDefaultBotModel(DEFAULT_PREFS, [claude, codex], options)).toEqual({ model: medium, source: "recommended", stale: false });
    expect(startingModelLabel(medium, [claude])).toBe("Claude Sonnet 5.5 · Medium");
  });

  it("keeps the owner's choice: their model, and their effort when they picked one", () => {
    const haiku = { ...DEFAULT_PREFS, defaultModel: { instanceId: "claude-bots", model: "claude-haiku-5-5" } };
    // Haiku takes no effort here: nothing is sent.
    expect(pickNewBotModel(haiku, [claude], options).model).toEqual({ instanceId: "claude-bots", model: "claude-haiku-5-5" });
    // A model picked without an effort starts on the default effort.
    const fable = { ...DEFAULT_PREFS, defaultModel: { instanceId: "claude-bots", model: "claude-fable-5-1" } };
    expect(pickNewBotModel(fable, [claude], options).model).toEqual({ instanceId: "claude-bots", model: "claude-fable-5-1", options: [{ id: "effort", value: "medium" }] });
    // An effort picked on purpose wins, High or the provider's own ("Default effort": no option sent).
    const high = { ...DEFAULT_PREFS, defaultModel: { ...medium, options: [{ id: "effort", value: "high" }] } };
    expect(pickNewBotModel(high, [claude], options).model).toEqual(high.defaultModel);
    const own = { ...DEFAULT_PREFS, defaultModel: { ...medium, options: [{ id: "effort", value: PROVIDER_EFFORT }] } };
    expect(pickNewBotModel(own, [claude], options).model).toEqual({ instanceId: "claude-bots", model: "claude-sonnet-5-5" });
    expect(startingModelLabel({ instanceId: "claude-bots", model: "claude-sonnet-5-5" }, [claude])).toBe("Claude Sonnet 5.5");
    // The stored choice survives a reload.
    expect(decodePrefs({ version: 1, defaultModel: high.defaultModel }).defaultModel).toEqual(high.defaultModel);
  });

  it("falls back to the instance's default when Sonnet 5.5 isn't offered, says so, and still starts at Medium", () => {
    const restricted = restrictBotsModels([claude], "claude-bots", { restricted: true, available: ["claude-fable-5-1", "claude-haiku-5-5"] });
    const pick = pickNewBotModel(DEFAULT_PREFS, restricted, options);
    expect(pick.model).toEqual({ instanceId: "claude-bots", model: "claude-fable-5-1", options: [{ id: "effort", value: "medium" }] });
    expect(pick.note).toBe("Bots (Claude) doesn't offer Claude Sonnet 5.5, so new Bots start on its default, Claude Fable 5.1.");
  });

  it("leaves Codex Bots on Codex's model, at Medium where it has that level", () => {
    const codexSaved = { ...DEFAULT_PREFS, defaultModel: { instanceId: "codex-bots", model: "gpt-6.1-sol" } };
    expect(pickNewBotModel(codexSaved, [claude, codex], options).model).toEqual({ instanceId: "codex-bots", model: "gpt-6.1-sol", options: [{ id: "reasoningEffort", value: "medium" }] });
    // No medium level: nothing is sent, never a level the model doesn't take.
    expect(withDefaultEffort({ instanceId: "codex-bots", model: "gpt-5.6-luna" }, codex.models)).toEqual({ instanceId: "codex-bots", model: "gpt-5.6-luna" });
  });

  it("gives the fake agent Medium too, so a test can see the effort reach the agent", () => {
    const dev = pickNewBotModel(DEFAULT_PREFS, [{ ...claude, enabled: false }, fake], { ...options, allowAnyProvider: true, fallbackInstanceId: "fake" });
    expect(dev.model).toEqual({ instanceId: "fake", model: "default", options: [{ id: "thought_level", value: "medium" }] });
  });

  it("replaces an effort the model doesn't take, keeps other options, and leaves unknown models alone", () => {
    expect(withDefaultEffort({ instanceId: "claude-bots", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "ultra" }, { id: "thinking", value: true }] }, claude.models)).toEqual({
      instanceId: "claude-bots",
      model: "claude-sonnet-5-5",
      options: [{ id: "thinking", value: true }, { id: "effort", value: "medium" }],
    });
    const unknown = { instanceId: "claude-bots", model: "claude-gone", options: [{ id: "effort", value: "high" }] };
    expect(withDefaultEffort(unknown, claude.models)).toBe(unknown);
  });

  it("stores Settings' pick: a new model without an effort, the same model with the level picked or Default", () => {
    expect(startingModelChoice(medium, { instanceId: "claude-bots", model: "claude-fable-5-1" }, claude.models)).toEqual({ instanceId: "claude-bots", model: "claude-fable-5-1" });
    expect(startingModelChoice(medium, { ...medium, options: [{ id: "effort", value: "high" }] }, claude.models)).toEqual({ ...medium, options: [{ id: "effort", value: "high" }] });
    expect(startingModelChoice(medium, { instanceId: "claude-bots", model: "claude-sonnet-5-5" }, claude.models)).toEqual({ ...medium, options: [{ id: "effort", value: PROVIDER_EFFORT }] });
    expect(startingModelChoice(medium, { instanceId: "claude-bots", model: "claude-haiku-5-5" }, claude.models)).toEqual({ instanceId: "claude-bots", model: "claude-haiku-5-5" });
  });

  it("counts the Bots on another model or effort of the same instance, never a Codex Bot", () => {
    const bots = [
      { slug: "on-it", model: medium },
      { slug: "default-effort", model: { instanceId: "claude-bots", model: "claude-sonnet-5-5" } },
      { slug: "fable", model: { instanceId: "claude-bots", model: "claude-fable-5-1", options: [{ id: "effort", value: "medium" }] } },
      { slug: "codex", model: { instanceId: "codex-bots", model: "gpt-6.1-sol" } },
      { slug: "no-model", model: null },
    ];
    expect(botsOffStartingModel(bots, medium)).toEqual(["default-effort", "fable"]);
    expect(botsOffStartingModel(bots, null)).toEqual([]);
    // "Default effort" picked on purpose matches a Bot that sends none.
    expect(botsOffStartingModel(bots, { ...medium, options: [{ id: "effort", value: PROVIDER_EFFORT }] })).toEqual(["on-it", "fable"]);
  });
});

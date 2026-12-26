/**
 * Saved approval rules ("Always allow", docs/hld/saved-rules.md) as bot-web sees them: the
 * launcher makes and answers them; this module asks it. Per chat: which open cards may be
 * "Always allow" (the launcher reads each card from T3 itself and says), which cards rules allowed
 * (the feed's "Allowed by rule"), the "Always allow" command, and the user's Deny that lost the
 * race to a rule (the rule is suspended: "Allowed by rule before your Deny"). A card that can't be
 * answered any more (its session ended, or the server closed it with nobody's answer: a Stop, a
 * restart) is offered "Allow next time" (the rule only). Per Bot: its rules, for the Rules section;
 * every Bot's, for Settings → Rules, both read again whenever this tab changes or uses a rule
 * (`notifyRulesChanged`). Nothing works without a paired launcher, and nothing is offered then.
 */
import type { SharedClaim } from "@open-bots/bot-kit/chat";
import { OLDER_LAUNCHER, type BotRulesView, type CardCloser, type ControlClient, type RuleOffer, type RuleUse } from "@open-bots/bot-kit/control";
import { isLevelRuleId } from "@open-bots/bot-kit/permissions";
import type { ThreadChatView } from "@open-bots/t3-adapter";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { launcherControlClient, useIsPhoneCredential } from "~/connection/control";
import { useLauncherBack, WAIT_MS } from "~/connection/launcherGate";

/** The only instance whose cards rules answer in this step (the launcher's RULES_INSTANCE_ID). */
export const RULES_INSTANCE_ID = "claude-bots";

/** What changed: a rule made, revoked, suspended or resumed (`changed`), or only used (`used`). */
export type RulesChange = "changed" | "used";

const changeListeners = new Set<(slug: string, change: RulesChange) => void>();

/**
 * A Bot's rules changed from this tab (one made, used, revoked, suspended or resumed): every Rules
 * list on screen (the Bot's Rules section, Settings → Rules) reads them again, and on a `changed`
 * the chat asks again about its cards that can't be answered (an "Allow next time" saved or not).
 */
export function notifyRulesChanged(slug: string, change: RulesChange = "changed"): void {
  for (const listener of [...changeListeners]) listener(slug, change);
}

/** Calls `listener` with the Bot's slug (and what changed) on every `notifyRulesChanged`; returns the unsubscribe. */
export function onRulesChanged(listener: (slug: string, change: RulesChange) => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

/** At most this many closed cards per chat are asked about for "Allow next time" (the newest). */
export const MAX_CLOSED_ASKED = 8;

/** A card a rule may come from, and why the launcher is asked about it: open (`live`), listed with its session ended (`ended`), or closed by the server with nobody's answer (`closed`). */
export interface RuleCandidate {
  readonly requestId: string;
  readonly state: "live" | "ended" | "closed";
}

const RULE_KINDS: ReadonlySet<string> = new Set(["file-change", "command"]);

/**
 * The cards of a chat the launcher is asked about (a kind rules cover): every listed card, live
 * or not, and the newest few the server closed with nobody's yes or no (a Stop, a restart: T3
 * drops them from `pending`), whose card or line is still in the chat. The launcher reads each one
 * back from T3 itself and says whether it qualifies.
 */
export function ruleCandidates(
  chat: Pick<ThreadChatView, "pending" | "requests" | "items"> | null,
  options: { readonly saidNo?: (requestId: string) => boolean } = {},
): ReadonlyArray<RuleCandidate> {
  if (chat === null) return [];
  // A card its owner said no to (`saidNo`, from `ownerNoOf`) never offers "Allow next time", whoever closed it first.
  const saidNo = options.saidNo ?? (() => false);
  const open = chat.pending.approvals
    .filter((approval) => RULE_KINDS.has(approval.requestKind) && (approval.live || !saidNo(approval.requestId)))
    .map((approval): RuleCandidate => ({ requestId: approval.requestId, state: approval.live ? "live" : "ended" }));
  const listed = new Set(chat.pending.approvals.map((approval) => approval.requestId));
  const shown = new Set(chat.items.flatMap((item) => (item.kind === "approval" ? [item.requestId] : [])));
  const closed = chat.requests
    .filter((request) => !listed.has(request.id) && RULE_KINDS.has(request.kind) && shown.has(request.id) && !saidNo(request.id))
    .filter((request) => (request.decision === null || request.decision === "cancel") && (request.status !== "pending" || request.leftOpen === true))
    .slice(-MAX_CLOSED_ASKED)
    .map((request): RuleCandidate => ({ requestId: request.id, state: "closed" }));
  return [...open, ...closed];
}

/**
 * The cards this tab asks the launcher about. A phone never saves a rule (the launcher's admin
 * scope refuses it, 403), so it asks about live cards only, for where an edit's file really is
 * (`leadsTo`), and is never offered one (`phoneOffer`).
 */
export function cardsToAsk(candidates: ReadonlyArray<RuleCandidate>, { phone }: { readonly phone: boolean }): ReadonlyArray<RuleCandidate> {
  return phone ? candidates.filter((card) => card.state === "live") : candidates;
}

/** What a phone keeps of the launcher's answer: never an offer. */
export const phoneOffer = (offer: RuleOffer): RuleOffer => ({ ...offer, offered: false, exact: null, saved: false, note: null });

/** Where this browser keeps the cards its owner said no to (thread and request ids, newest last). */
export const OWNER_NO_KEY = "openbots:rules:owner-no:v1";
export const MAX_OWNER_NO = 300;
type KeyStore = Pick<Storage, "getItem" | "setItem">;
const browserStore = (): KeyStore | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};
const ownerNoEntry = (threadId: string, requestId: string) => `${threadId} ${requestId}`;
/** This page's own memory of the owner's no, kept whatever storage does (blocked, full, cleared). */
const ownerNoMemory = new Set<string>();
function ownerNoList(store: KeyStore): Array<string> {
  try {
    const value: unknown = JSON.parse(store.getItem(OWNER_NO_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The owner denied (or cancelled) this card here. T3 can have closed it first (a Stop that beat
 * the Deny: the Deny bounces, and T3 recorded the Stop's `cancel`), and then the launcher reads it
 * as nobody's answer: T3 records no one's name on an answer, so this browser remembers instead, and
 * the card never offers "Allow next time" (QA-2). Kept across reloads, the newest MAX_OWNER_NO.
 */
export function rememberOwnerNo(threadId: string, requestId: string, store: KeyStore | null = browserStore()): void {
  const entry = ownerNoEntry(threadId, requestId);
  ownerNoMemory.add(entry);
  if (store === null) return;
  const list = [...ownerNoList(store).filter((known) => known !== entry), entry].slice(-MAX_OWNER_NO);
  try {
    store.setItem(OWNER_NO_KEY, JSON.stringify(list));
  } catch {
    // storage full or blocked: this page's memory still hides it
  }
}

/** The cards of a thread the owner said no to in this browser (`rememberOwnerNo`: this page's memory and storage), read once: a request id test. */
export function ownerNoOf(threadId: string, store: KeyStore | null = browserStore()): (requestId: string) => boolean {
  const known = new Set(store === null ? [] : ownerNoList(store));
  return (requestId) => {
    const entry = ownerNoEntry(threadId, requestId);
    return ownerNoMemory.has(entry) || known.has(entry);
  };
}

/**
 * The offers with the launcher's answer for one card, unless its owner said no to it (`saidNo`):
 * a check that comes back after the Deny (the Stop/Deny race) never puts an offer back.
 */
export function withOffer(current: ReadonlyMap<string, RuleOffer>, requestId: string, offer: RuleOffer, saidNo: (requestId: string) => boolean): ReadonlyMap<string, RuleOffer> {
  return saidNo(requestId) ? current : new Map(current).set(requestId, offer);
}

/** The launcher's claim registry for approval cards, or null without one. */
export function launcherClaims(control: ControlClient | null = launcherControlClient()): SharedClaim | null {
  if (control === null) return null;
  return async (card, owner) => {
    const result = await control.rules.claim(card, owner);
    return result.ok && result.value.claimed;
  };
}

/**
 * After the user denied a card: when a saved rule had already answered it (the launcher's
 * answerer won the race to T3), the rule is suspended until the user chooses (Fable round 1
 * change 5: a user's Deny never silently loses). Returns the use the rule made, or null.
 */
export async function suspendRuleThatBeatDeny(
  control: Pick<ControlClient["rules"], "uses" | "suspend">,
  botSlug: string,
  threadId: string,
  requestId: string,
): Promise<{ readonly use: RuleUse | null; readonly uses: ReadonlyArray<RuleUse> }> {
  const result = await control.uses(botSlug, threadId);
  if (!result.ok) return { use: null, uses: [] };
  const use = result.value.find((entry) => entry.requestId === requestId) ?? null;
  if (use === null) return { use: null, uses: result.value };
  // The Bot's permission level answered it: there is no rule to stop, the feed says the Deny came late.
  if (isLevelRuleId(use.ruleId)) return { use, uses: result.value };
  const suspended = await control.suspend(botSlug, use.ruleId, { reason: "deny-race", requestId });
  return { use: suspended.ok ? use : null, uses: result.value };
}

/** An edit's Allow, for the card its rule comes from: `place` as the card says it, and what goes on with the Allow while it waits. */
export interface EditAllow {
  readonly place: string | null;
  readonly allow: () => Promise<string | null>;
}

/**
 * Saves a card's rule ("Always allow", "Allow next time") and allows its card. An edit's card is
 * allowed as `edit` says, by the launcher once no command runs: while one does, `edit.allow` goes
 * on with it. `failure`: what to say when the card wasn't allowed (its rule is saved all the same).
 */
export async function saveCardRule(control: Pick<ControlClient, "editGrant"> & { readonly rules: Pick<ControlClient["rules"], "create"> }, botSlug: string, card: { readonly threadId: string; readonly requestId: string }, offer: RuleOffer & { readonly exact: string }, edit: EditAllow): Promise<{ readonly saved: false; readonly failure: string } | { readonly saved: true; readonly paused: boolean; readonly allow: () => Promise<string | null> }> {
  const editing = !offer.next && offer.kind === "edit";
  // A launcher from before it held an edit's Allow would send this one at once: it makes no rule then either.
  if (editing) {
    const holds = await control.editGrant(botSlug, card.threadId);
    if (!holds.ok) return { saved: false, failure: holds.status === 404 ? OLDER_LAUNCHER : holds.error };
  }
  const result = await control.rules.create(botSlug, card, offer.exact, { nextTime: offer.next, ...(editing ? { place: edit.place } : {}) });
  if (!result.ok) return { saved: false, failure: result.error };
  const allowed = result.value.allowed?.state ?? "sent";
  return {
    saved: true,
    // The same rule existed already, paused (a Deny that lost to it): nothing answers by it until it's resumed.
    paused: (result.value.rule?.suspended ?? null) !== null,
    allow: async () => (allowed === "sent" || allowed === "gone" ? null : edit.allow()),
  };
}

export interface ThreadRules {
  /** Request id → the launcher's offer (`offered`: yes; `next`: the card's session ended, "Allow next time"). */
  readonly offers: ReadonlyMap<string, RuleOffer>;
  /** Request id → a web card's tool as Claude's own record names it (the offer's `tool`), for its title. */
  readonly webTools: Readonly<Record<string, string>>;
  /** Request id → the rule use, for cards a rule allowed. */
  readonly uses: Readonly<Record<string, RuleUse>>;
  /** Cards of this chat a rule of the Bot was made from ("Always allow"): their line says "Always allowed". */
  readonly savedFrom: ReadonlySet<string>;
  /** Of those, the ones a browser-site rule was made from ("Allow for this site"): request id → the site. */
  readonly savedSites: Readonly<Record<string, string>>;
  /** Request ids whose user Deny lost to a rule (the rule is suspended now). */
  readonly denyLost: ReadonlySet<string>;
  /** "Always allow" (or "Allow next time") on a card, for exactly the bytes its offer showed: null when done, else why not. */
  readonly alwaysAllow: (requestId: string, edit: EditAllow) => Promise<string | null>;
  /** After the user answered a card: a Deny a rule beat suspends that rule. */
  readonly afterUserAnswer: (requestId: string, decision: string) => Promise<void>;
  /** Rules of this Bot that a lost Deny suspended, for the chat's chip. */
  readonly suspendedByDeny: ReadonlyArray<{ readonly ruleId: string; readonly requestId: string; readonly summary: string | null }>;
  readonly revokeRule: (ruleId: string) => Promise<string | null>;
  readonly resumeRule: (ruleId: string) => Promise<string | null>;
}

const NO_USES: Readonly<Record<string, RuleUse>> = Object.freeze({});
const NO_OFFERS: ReadonlyMap<string, RuleOffer> = new Map();
const NO_TOOLS: Readonly<Record<string, string>> = Object.freeze({});
const NO_IDS: ReadonlySet<string> = new Set();
const NO_SITES: Readonly<Record<string, string>> = {};

/** The chat's declined cards, as one key: the closers are read again only when it changes. */
export const declinedKey = (requests: ThreadChatView["requests"] | undefined): string => (requests ?? []).flatMap((request) => (request.decision === "decline" ? [request.id] : [])).join(" ");

/** Of the launcher's closers, the cards its away decliner closed. */
export const awayDeclinedOf = (closers: Readonly<Record<string, CardCloser>>): ReadonlySet<string> => new Set(Object.entries(closers).flatMap(([requestId, closer]) => (closer === "away" ? [requestId] : [])));

/**
 * The cards of this chat the launcher declined while nobody was there (closers.mjs): their line
 * reads "Declined while you were away", not "Denied". Any provider (the away decliner answers
 * routine and channel cards on every one); read when the chat's declined cards change.
 */
export function useAwayDeclined(threadId: string, chat: ThreadChatView | null, botSlug: string | null): ReadonlySet<string> {
  const control = useMemo(() => (botSlug === null ? null : launcherControlClient()), [botSlug]);
  const key = declinedKey(chat?.requests);
  const [away, setAway] = useState<ReadonlySet<string>>(NO_IDS);
  useEffect(() => {
    if (control === null || botSlug === null || key === "") return;
    let cancelled = false;
    void control.rules.closers(botSlug, threadId).then((result) => {
      if (cancelled || !result.ok) return;
      const ids = awayDeclinedOf(result.value);
      setAway((current) => (current.size === ids.size && [...ids].every((id) => current.has(id)) ? current : ids));
    });
    return () => {
      cancelled = true;
    };
  }, [control, botSlug, threadId, key]);
  return away;
}

/** `devInstances`: a dev launcher's QA instances that get offers too (its `devRuleOfferInstances`, OPEN_BOTS_DEV_FAKE_RULE_OFFERS). */
export function useThreadRules(threadId: string, chat: ThreadChatView | null, botSlug: string | null, devInstances: ReadonlyArray<string> = []): ThreadRules {
  const control = useMemo(() => (botSlug === null ? null : launcherControlClient()), [botSlug]);
  // A dev launcher's QA may offer on the fake agent's cards too (offers only).
  const instance = chat?.model.instanceId ?? null;
  const active = control !== null && botSlug !== null && instance !== null && (instance === RULES_INSTANCE_ID || devInstances.includes(instance));
  // Any Bot's chat: its permission level answers cards on every instance, and those answers read as uses.
  const answered = control !== null && botSlug !== null && instance !== null;
  // A phone never saves a rule (the launcher's admin scope), so a card it can't answer offers nothing there.
  const phone = useIsPhoneCredential();
  const [offers, setOffers] = useState<ReadonlyMap<string, RuleOffer>>(NO_OFFERS);
  const [uses, setUses] = useState<Readonly<Record<string, RuleUse>>>(NO_USES);
  const [denyLost, setDenyLost] = useState<ReadonlySet<string>>(NO_IDS);
  const [suspended, setSuspended] = useState<ThreadRules["suspendedByDeny"]>([]);
  const asked = useRef(new Set<string>());
  const pending = chat?.pending.approvals;
  const requests = chat?.requests;
  const items = chat?.items;
  // Every listed card of a kind rules cover, live or not, and the newest ones the server closed unanswered ("Allow next time").
  const listed = useMemo(
    () => (pending === undefined || requests === undefined || items === undefined ? [] : ruleCandidates({ pending: { approvals: pending, questions: [] }, requests, items }, { saidNo: ownerNoOf(threadId) })),
    [pending, requests, items, threadId],
  );
  const openKey = listed.map((card) => `${card.requestId}|${card.state}`).join(" ");
  // Cards allowed so far: one a rule answered shows "Allowed by rule" once the uses are read again.
  const allowedKey = useMemo(() => (requests ?? []).flatMap((request) => (request.decision === "accept" ? [request.id] : [])).join(" "), [requests]);

  // The uses already seen in this chat: a new one means a rule was used, so its Rules lists are stale.
  const seenUses = useRef<{ readonly key: string; readonly ids: ReadonlySet<string> } | null>(null);
  const refreshUses = useCallback(async () => {
    if (!answered) return;
    const result = await control.rules.uses(botSlug, threadId);
    if (!result.ok) return;
    setUses(Object.fromEntries(result.value.map((use) => [use.requestId, use])));
    const key = `${botSlug} ${threadId}`;
    const ids = new Set(result.value.map((use) => use.requestId));
    const before = seenUses.current?.key === key ? seenUses.current.ids : null;
    seenUses.current = { key, ids };
    if (before !== null && [...ids].some((id) => !before.has(id))) notifyRulesChanged(botSlug, "used");
  }, [answered, control, botSlug, threadId]);

  // A rule made, revoked, suspended or resumed (here or elsewhere in this tab): the cards that can't
  // be answered are asked about again, so "Allow next time" and "Rule saved" stay true.
  const [recheck, setRecheck] = useState(0);
  useEffect(
    () =>
      botSlug === null
        ? undefined
        : onRulesChanged((slug, change) => {
            if (slug !== botSlug || change !== "changed") return;
            for (const key of [...asked.current]) if (!key.endsWith("|live")) asked.current.delete(key);
            setRecheck((value) => value + 1);
          }),
    [botSlug],
  );

  // Each card is asked about once, and again when it can't be answered any more (the offer becomes "Allow next time").
  useEffect(() => {
    if (!answered) return;
    for (const { requestId, state } of active ? cardsToAsk(listed, { phone }) : []) {
      const key = `${requestId}|${state}`;
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      // A launcher still connecting to the server says so (503 in the offer's reason): ask again shortly, a few times.
      const ask = (left: number) =>
        void control.rules.check(botSlug, { threadId, requestId }).then((result) => {
          if (result.ok && !result.value.offered && left > 0 && /not connected/.test(result.value.reason ?? "")) {
            setTimeout(() => ask(left - 1), 3000);
            return;
          }
          // Checked again as it lands: the owner may have said no while the launcher looked.
          if (result.ok) setOffers((current) => withOffer(current, requestId, phone ? phoneOffer(result.value) : result.value, ownerNoOf(threadId)));
        });
      ask(5);
    }
    // When cards close or are allowed (a rule may have answered one), the uses are read again.
    void refreshUses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, answered, openKey, allowedKey, recheck, phone, threadId, botSlug]);

  // The cards of this chat the Bot's rules were made from (their `origin`), read when the chat
  // opens and whenever a rule changes in this tab: "Always allowed", not "Allowed once" (QA pass 2).
  const [savedFrom, setSavedFrom] = useState<ReadonlySet<string>>(NO_IDS);
  const [savedSites, setSavedSites] = useState<Readonly<Record<string, string>>>(NO_SITES);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void control.rules.list(botSlug).then((result) => {
      if (cancelled || !result.ok) return;
      const ids = new Set(result.value.rules.flatMap((rule) => (rule.origin.threadId === threadId ? [rule.origin.requestId] : [])));
      setSavedFrom((current) => (current.size === ids.size && [...ids].every((id) => current.has(id)) ? current : ids));
      const sites: Record<string, string> = {};
      for (const rule of result.value.rules) if (rule.origin.threadId === threadId && rule.kind === "browser-site" && typeof rule.match.site === "string") sites[rule.origin.requestId] = rule.match.site;
      setSavedSites((current) => (JSON.stringify(current) === JSON.stringify(sites) ? current : sites));
    });
    return () => {
      cancelled = true;
    };
  }, [active, control, botSlug, threadId, recheck]);

  // The tool Claude recorded for each web card (T3 shows a WebFetch and a WebSearch alike): its title.
  const webTools = useMemo(() => {
    const tools: Record<string, string> = {};
    for (const [requestId, offer] of offers) if (offer.tool !== null) tools[requestId] = offer.tool;
    return tools;
  }, [offers]);

  const alwaysAllow = useCallback(
    async (requestId: string, edit: EditAllow) => {
      if (!active) return "Connect this browser again to save rules";
      // The bytes the card showed go back: the launcher refuses unless the rule is for exactly them.
      const offer = offers.get(requestId);
      const exact = offer?.exact ?? null;
      if (exact === null) return "This card has no rule to save";
      // One press: its calls together wait for a slow launcher no longer than one would.
      const made = await saveCardRule(launcherControlClient(undefined, Date.now() + WAIT_MS) ?? control, botSlug, { threadId, requestId }, { ...offer!, exact }, edit);
      if (!made.saved) return made.failure;
      const { paused } = made;
      setOffers((current) => {
        const next = new Map(current);
        // Its card may wait for a command to end yet, and still says where the file is.
        if (offer?.next !== true) next.set(requestId, { ...offer!, offered: false });
        // A card that can't be answered stays on screen: it says its rule is saved (and so does every other card for exactly that).
        else if (!paused) for (const [id, other] of current) if (other.next && other.kind === offer.kind && other.exact === offer.exact) next.set(id, { ...other, saved: true });
        return next;
      });
      notifyRulesChanged(botSlug);
      const failure = await made.allow();
      if (failure !== null) return failure;
      await refreshUses();
      return paused ? "A rule for exactly this is saved but paused: resume it in the Bot's Rules" : null;
    },
    [active, control, botSlug, threadId, refreshUses, offers],
  );

  const afterUserAnswer = useCallback(
    async (requestId: string, decision: string) => {
      if (!answered || (decision !== "decline" && decision !== "cancel")) return;
      // The owner said no: whether the answer landed or bounced (a Stop closed it first), it never offers "Allow next time".
      rememberOwnerNo(threadId, requestId);
      for (const key of [...asked.current]) if (key.startsWith(`${requestId}|`) && !key.endsWith("|live")) asked.current.delete(key);
      setOffers((current) => {
        const offer = current.get(requestId);
        if (offer === undefined) return current;
        const next = new Map(current);
        next.delete(requestId);
        return next;
      });
      if (decision !== "decline") return;
      const { use, uses: listed } = await suspendRuleThatBeatDeny(control.rules, botSlug, threadId, requestId);
      setUses(Object.fromEntries(listed.map((entry) => [entry.requestId, entry])));
      if (use === null) return;
      // The user's Deny lost the race to a rule: the rule stops until the user decides.
      notifyRulesChanged(botSlug);
      setDenyLost((current) => new Set(current).add(requestId));
      if (isLevelRuleId(use.ruleId)) return;
      setSuspended((current) => [...current.filter((entry) => entry.ruleId !== use.ruleId), { ruleId: use.ruleId, requestId, summary: use.summary }]);
    },
    [answered, control, botSlug, threadId],
  );

  const revokeRule = useCallback(
    async (ruleId: string) => {
      if (!active) return "Connect this browser again";
      const result = await control.rules.revoke(botSlug, ruleId);
      if (!result.ok) return result.error;
      setSuspended((current) => current.filter((entry) => entry.ruleId !== ruleId));
      notifyRulesChanged(botSlug);
      return null;
    },
    [active, control, botSlug],
  );
  const resumeRule = useCallback(
    async (ruleId: string) => {
      if (!active) return "Connect this browser again";
      const result = await control.rules.resume(botSlug, ruleId);
      if (!result.ok) return result.error;
      setSuspended((current) => current.filter((entry) => entry.ruleId !== ruleId));
      notifyRulesChanged(botSlug);
      return null;
    },
    [active, control, botSlug],
  );

  return {
    offers: active ? offers : NO_OFFERS,
    webTools: active ? webTools : NO_TOOLS,
    uses: answered ? uses : NO_USES,
    savedFrom: active ? savedFrom : NO_IDS,
    savedSites: active ? savedSites : NO_SITES,
    denyLost: answered ? denyLost : NO_IDS,
    alwaysAllow,
    afterUserAnswer,
    suspendedByDeny: active ? suspended : [],
    revokeRule,
    resumeRule,
  };
}

export interface BotRulesState {
  readonly status: "off" | "loading" | "ready" | "error";
  readonly view: BotRulesView | null;
  readonly error: string | null;
  readonly refresh: () => void;
  readonly revoke: (ruleId: string) => Promise<string | null>;
  readonly resume: (ruleId: string) => Promise<string | null>;
}

/** One Bot's rules, for its Rules section. */
export function useBotRules(slug: string | null): BotRulesState {
  const control = useMemo(() => (slug === null ? null : launcherControlClient()), [slug]);
  const [view, setView] = useState<BotRulesView | null>(null);
  const [status, setStatus] = useState<BotRulesState["status"]>(control === null ? "off" : "loading");
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const back = useLauncherBack(status === "error");
  useEffect(() => {
    if (control === null || slug === null) {
      setStatus("off");
      return;
    }
    let live = true;
    void control.rules.list(slug).then((result) => {
      if (!live) return;
      if (result.ok) {
        setView(result.value);
        setStatus("ready");
        setError(null);
      } else if (result.status === 404) {
        // A Bot with no stored state (made in T3, or not set up yet) can't have rules: nothing to show.
        setView(null);
        setStatus("off");
        setError(null);
      } else {
        setStatus("error");
        setError(result.error);
      }
    });
    return () => {
      live = false;
    };
  }, [control, slug, tick, back]);
  const refresh = useCallback(() => setTick((value) => value + 1), []);
  // Made, used, revoked or suspended from a chat (or Settings → Rules): read again.
  useEffect(() => (slug === null ? undefined : onRulesChanged((changed) => changed === slug && refresh())), [slug, refresh]);
  const revoke = useCallback(
    async (ruleId: string) => {
      if (control === null || slug === null) return "Connect this browser again";
      const result = await control.rules.revoke(slug, ruleId);
      notifyRulesChanged(slug);
      return result.ok ? null : result.error;
    },
    [control, slug],
  );
  const resume = useCallback(
    async (ruleId: string) => {
      if (control === null || slug === null) return "Connect this browser again";
      const result = await control.rules.resume(slug, ruleId);
      notifyRulesChanged(slug);
      return result.ok ? null : result.error;
    },
    [control, slug],
  );
  return { status, view, error, refresh, revoke, resume };
}

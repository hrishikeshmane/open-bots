/**
 * `~/lib/limits`: the launcher's cap on automatic work, for the chat (pause/resume chips) and the
 * Bot details (the "Paused automatic work" card, the routine rows' "Limit" marker, the day's
 * count, and when the launcher saw each routine armed, for missed slots). Read through the control
 * API (`GET /v1/bots/:botId/limits`), cached per launcher and Bot and re-read every 30 s while
 * something shows it; a launcher without the limits API answers 404 and reads as "missing".
 *
 *   useBotLimits(slug)          Loadable status (bot-kit BotLimitsResponse)
 *   keepPaused(slug)            Keep paused: hides the card (routines still resume at midnight)
 *   raiseAndResume(slug, body)  Raise to N and resume (the card's `raise` body)
 *   usePlanNotice(env)          the 80% plan-window warning, or "not reported" (T3's plan windows)
 *   useLimitFeedEvents(env, slug)  the chat's chips: pauses, resumes, and the 80% warning
 *   currentBudgetLine(slug)     the budget line a message from the Bot's chat ends with (a fresh read), or null
 */
import { useAtomValue } from "@effect/atom-react";
import type { FeedEvent } from "@open-bots/bot-kit/chat";
import { budgetLine, limitFeedEvents, planNotice, planWarningEvent, type BotLimitsPatch, type BotLimitsResponse, type PlanNotice } from "@open-bots/bot-kit/limits";
import { relativeAt } from "@open-bots/bot-kit/routines";
import { BOTS_PROVIDER_INSTANCE_ID, type EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { t3 } from "../../connection/client";
import { launcherControlClient, readLauncherControl, useLauncherControl } from "../../connection/control";

export type LimitsState =
  | { readonly status: "no-control" }
  | { readonly status: "loading" }
  /** The launcher predates the limits API. */
  | { readonly status: "missing" }
  | { readonly status: "ready"; readonly value: BotLimitsResponse }
  | { readonly status: "error"; readonly error: string; readonly value: BotLimitsResponse | null };

export type LimitsAction = { readonly ok: true; readonly value: BotLimitsResponse } | { readonly ok: false; readonly error: string; readonly status: number; readonly code?: string };

const REFRESH_MS = 30_000;
const NO_CONTROL: LimitsState = { status: "no-control" };
const LOADING: LimitsState = { status: "loading" };

const states = new Map<string, LimitsState>();
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const ownerKey = (control: ReturnType<typeof readLauncherControl>, slug: string) => (control === null ? null : `${control.environmentId} ${control.url} ${slug}`);

function load(slug: string): Promise<void> {
  const control = readLauncherControl();
  const key = ownerKey(control, slug);
  const client = launcherControlClient(control);
  if (key === null || client === null) return Promise.resolve();
  const pending = inflight.get(key);
  if (pending) return pending;
  const promise = client.botLimits(slug).then((result) => {
    const previous = states.get(key);
    const value = previous && "value" in previous ? previous.value : null;
    states.set(
      key,
      result.ok
        ? { status: "ready", value: result.value }
        : result.status === 404 && result.error === "not found"
          ? { status: "missing" }
          : { status: "error", error: result.error, value },
    );
    emit();
  });
  const settled = promise.finally(() => inflight.delete(key));
  inflight.set(key, settled);
  return settled;
}

/** The Bot's limits from the active launcher, re-read every 30 s and when the window regains focus. */
export function useBotLimits(slug: string | null): LimitsState {
  const control = useLauncherControl();
  const key = slug === null ? null : ownerKey(control, slug);
  const state = useSyncExternalStore(subscribe, () => (key === null ? NO_CONTROL : (states.get(key) ?? LOADING)));
  useEffect(() => {
    if (slug === null || key === null) return;
    void load(slug);
    const timer = window.setInterval(() => void load(slug), REFRESH_MS);
    const onFocus = () => void load(slug);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [slug, key]);
  return state;
}

async function put(slug: string, body: BotLimitsPatch): Promise<LimitsAction> {
  const control = readLauncherControl();
  const client = launcherControlClient(control);
  const key = ownerKey(control, slug);
  if (client === null || key === null) return { ok: false, error: "This browser has no launcher token: pair with a link from the pair command.", status: 0 };
  const result = await client.putBotLimits(slug, body);
  if (result.ok) {
    states.set(key, { status: "ready", value: result.value });
    emit();
    return { ok: true, value: result.value };
  }
  void load(slug);
  return { ok: false, error: result.error, status: result.status, ...(result.code === undefined ? {} : { code: result.code }) };
}

/**
 * The budget line for a message sent now from the Bot's chat (bot-kit limits/budgetLine.ts): the
 * count read fresh (at most `waitMs`, else the last good read), null without a launcher, when the
 * read fails, or while the launcher isn't counting: then the message goes without it.
 */
export async function currentBudgetLine(slug: string, waitMs = 1_500): Promise<string | null> {
  const control = readLauncherControl();
  const key = ownerKey(control, slug);
  if (key === null || launcherControlClient(control) === null) return null;
  let timer: number | undefined;
  await Promise.race([load(slug), new Promise<void>((resolve) => (timer = window.setTimeout(resolve, waitMs)))]);
  window.clearTimeout(timer);
  const state = states.get(key);
  return state?.status === "ready" ? budgetLine(state.value) : null;
}

export const keepPaused = (slug: string) => put(slug, { acknowledge: true });
export const raiseAndResume = (slug: string, body: BotLimitsPatch) => put(slug, body);
export const refreshBotLimits = (slug: string) => load(slug);

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** "today at 4:10 PM", "Fri at 9:00 AM" on this browser's clock. */
export const formatWhen = (iso: string, nowMs = Date.now()) => relativeAt(iso, { nowMs, timeZone: browserZone() });

/** The plan window the Bots run on (bots instance first): warn at 80%, else "not reported" on Bedrock and API keys. */
export function usePlanNotice(environmentId: EnvironmentId | null): PlanNotice {
  const plan = useAtomValue(t3.usage.planAtom(environmentId));
  return useMemo(() => planNotice(plan, { preferInstanceIds: [BOTS_PROVIDER_INSTANCE_ID], formatTime: (iso) => formatWhen(iso) }), [plan]);
}

const PLAN_SEEN_KEY = "openbots.planWarning.v1";
const MAX_PLAN_SEEN = 20;

/** When this browser first saw a window at 80% (so its chat chip keeps one place), recorded once. */
function planWarningSeenAt(key: string): string {
  let seen: Record<string, string> = {};
  try {
    const raw = JSON.parse(window.localStorage.getItem(PLAN_SEEN_KEY) ?? "{}") as unknown;
    if (raw && typeof raw === "object") seen = Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    seen = {};
  }
  const known = seen[key];
  if (known) return known;
  const at = new Date().toISOString();
  const next = Object.fromEntries([...Object.entries(seen), [key, at]].slice(-MAX_PLAN_SEEN));
  try {
    window.localStorage.setItem(PLAN_SEEN_KEY, JSON.stringify(next));
  } catch {
    // storage full or off: the chip still shows, placed now
  }
  return at;
}

/** A Bot chat's chips from outside the thread: the limit's pauses and resumes, and the 80% plan warning. */
export function useLimitFeedEvents(environmentId: EnvironmentId | null, slug: string | null): ReadonlyArray<FeedEvent> {
  const limits = useBotLimits(slug);
  const notice = usePlanNotice(slug === null ? null : environmentId);
  const events = limits.status === "ready" ? limits.value.events : null;
  return useMemo(() => {
    const chips = events === null ? [] : [...limitFeedEvents(events)];
    if (slug !== null && notice.state === "warn" && notice.window) {
      const chip = planWarningEvent(notice, planWarningSeenAt(`${notice.window.id}:${notice.window.resetsAt ?? "open"}`));
      if (chip) chips.push(chip);
    }
    return chips;
  }, [events, notice, slug]);
}

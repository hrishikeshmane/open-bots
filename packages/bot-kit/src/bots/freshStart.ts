/**
 * Start fresh (research 25 §6.2, the arena's 2-fresh-start verdict): a Bot gets a new, empty home
 * chat; its persona, memory, routines, apps and grants stay. A session restart doesn't clear a
 * chat's context (T3 resumes its conversation), so only a new chat is clean. The old home chat is
 * kept, unpinned and renamed "Before 21 Oct", and recorded in `BotState.previousThreadIds` (the
 * delete sweep and the chats API already treat those as the Bot's).
 *
 * Pure, and loaded by the launcher too (its POST /v1/bots/:bot/fresh-start, control/freshStart.mjs,
 * kit.mjs `bot-kit/bots/freshStart`), so it imports nothing at run time.
 *
 *   planFreshStart(input)       the next state, and the routines that move to the new chat
 *   earlierHomeTitle(at, zone)  "Before 21 Oct"
 *   isEarlierHomeTitle(title)   a title this made (a retry doesn't rename twice)
 */

/** BotState's own bound on `previousThreadIds` (domain/botState.ts). */
export const MAX_PREVIOUS_THREADS = 1_000;

/** What planFreshStart reads of a BotState (structural: the launcher passes the stored JSON). */
export interface FreshStartState {
  readonly slug: string;
  readonly projectId: string;
  readonly homeThreadId: string | null;
  readonly previousThreadIds?: ReadonlyArray<string>;
  readonly updatedAt?: string;
}

/** A routine as T3 lists it (adapter RoutineView), only what the plan needs. */
export interface FreshStartRoutine {
  readonly id: string;
  readonly projectId: string;
  /** null: it runs in a fresh chat each time (left alone). */
  readonly threadId: string | null;
  readonly enabled: boolean;
}

export type FreshStartPlan<S extends FreshStartState> =
  | {
      readonly ok: true;
      /** The state to write: the new home, the old one appended to `previousThreadIds`. */
      readonly nextState: S;
      readonly newThreadId: string;
      readonly previousThreadId: string;
      /** Home-bound routines (their thread is the old home): each moves, a paused one stays paused. */
      readonly routinesToMove: ReadonlyArray<string>;
      /** The old chat's new name. */
      readonly earlierTitle: string;
      /** The state already says this switch happened (a retry): only the follow-up steps remain. */
      readonly alreadyDone: boolean;
    }
  | { readonly ok: false; readonly code: "no-home" | "home-changed" | "same-chat" | "earlier-chat" | "too-many"; readonly reason: string };

const SHORT_DATE = (timeZone: string | undefined) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", ...(timeZone ? { timeZone } : {}) });

/** "Before 21 Oct": the day of the switch, in the owner's zone when known. */
export function earlierHomeTitle(atMs: number, timeZone?: string): string {
  let formatted: string;
  try {
    formatted = SHORT_DATE(timeZone).format(atMs);
  } catch {
    formatted = SHORT_DATE(undefined).format(atMs);
  }
  // en-GB writes "21 Sept" for September; keep three letters like the other months.
  return `Before ${formatted.replace(/\bSept\b/, "Sep")}`;
}

/** A title `earlierHomeTitle` made ("Before 21 Oct"), so a retry doesn't rename the chat again. */
export function isEarlierHomeTitle(title: string): boolean {
  return /^Before \d{1,2} [A-Z][a-z]{2}$/.test(title.trim());
}

/**
 * The plan for moving Bot `state`'s home to `newThreadId` (the caller picks the id, so a retry
 * names the same chat): idempotent, so the same request after it went through plans only what is
 * left (`alreadyDone`). `expectHome` is the home chat the owner saw; another one means the home
 * moved meanwhile (another tab, a phone) and nothing happens.
 */
export function planFreshStart<S extends FreshStartState>(input: {
  readonly state: S;
  readonly expectHome: string;
  readonly newThreadId: string;
  readonly routines: ReadonlyArray<FreshStartRoutine>;
  /** Now, ISO (the state's `updatedAt`, and the day in the old chat's name). */
  readonly now: string;
  readonly timeZone?: string;
}): FreshStartPlan<S> {
  const { state, expectHome, newThreadId } = input;
  const previous = state.previousThreadIds ?? [];
  const earlierTitle = earlierHomeTitle(Date.parse(input.now), input.timeZone);
  const routinesToMove = (atThread: string) => input.routines.filter((routine) => routine.projectId === state.projectId && routine.threadId === atThread).map((routine) => routine.id);
  if (newThreadId === expectHome) return { ok: false, code: "same-chat", reason: "the new chat must be another chat" };
  // Already switched by this same request: what's left is moving routines that still name the old chat.
  if (state.homeThreadId === newThreadId && previous.includes(expectHome)) {
    return { ok: true, nextState: state, newThreadId, previousThreadId: expectHome, routinesToMove: routinesToMove(expectHome), earlierTitle, alreadyDone: true };
  }
  if (state.homeThreadId === null) return { ok: false, code: "no-home", reason: "this Bot has no home chat yet" };
  if (state.homeThreadId !== expectHome) return { ok: false, code: "home-changed", reason: "the home chat changed meanwhile; look again" };
  if (previous.includes(newThreadId)) return { ok: false, code: "earlier-chat", reason: "that chat was a home chat before" };
  if (previous.length >= MAX_PREVIOUS_THREADS) return { ok: false, code: "too-many", reason: `this Bot started fresh ${MAX_PREVIOUS_THREADS.toLocaleString("en-US")} times already` };
  const nextState = {
    ...state,
    homeThreadId: newThreadId,
    previousThreadIds: [...previous, expectHome],
    updatedAt: input.now,
  } as S;
  return { ok: true, nextState, newThreadId, previousThreadId: expectHome, routinesToMove: routinesToMove(expectHome), earlierTitle, alreadyDone: false };
}

/**
 * The Tasks page (docs/design/tasks.md, mockup docs/design/tasks.html): across every Bot and group
 * chat, what waits on you (oldest first), what is working, what finished today, and the next
 * routine due today. Rows are the sidebar's: the face with its one mark, the name, one line, the
 * time. A question's options and Allow once (for a command or a file edit the row shows whole: bot-kit
 * tasks `allowInPlaceLines`) answer in place; every row opens its chat at that point. One tab stop:
 * ↑/↓ move, Enter opens, A–D / Y / S act on the focused row once it has settled (keys.ts `mayAct`).
 */
import type { NextTask, WaitingTask } from "@open-bots/bot-kit/tasks";
import type { RosterRow, RosterStatus } from "@open-bots/bot-kit/roster";
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { CheckIcon, ChevronLeftIcon, CircleCheckIcon, CloudOffIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { botName, useBotDirectory, type BotRecord } from "../../lib/bots";
import { RosterAvatar } from "../roster/parts";
import { AllowTarget } from "./AllowTarget";
import { usePreviewScope } from "../roster/previews";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@open-bots/t3-adapter";

import { t3 } from "../../connection/client";
import { COARSE_TAP } from "../connection/ui";
import { settingsLink } from "../settings/sections";
import { allowInPlaceLines, answerInPlace } from "@open-bots/bot-kit/tasks";

import { LeadsTo } from "@open-bots/bot-ui/chat/Cards";
import { HeldEditLine } from "@open-bots/bot-ui/chat/HeldEditLine";
import { useHeldCards } from "../chat/heldCards";
import { allowOnce, answerOption, setTasksEnvironment, stopWork, taskPath, type TaskAction } from "./actions";
import { mayAct, optionKey, rowKeyAction, whenText } from "./keys";
import { chatIdOf, useMinute, useTasks, type Task } from "./useTasks";
import { DRAW_ALL_UP_TO, FIRST_ROWS, nextSpan, ROW_ESTIMATE_PX, type Placed, type Span } from "./window";

export const TASKS_EMPTY = "You're all caught up. Nothing needs you right now.";
export const NOTHING_WAITS = "Nothing needs you right now.";
/**
 * While the computer can't be reached the page shows what was saved and can't check for anything
 * new, so it never says you're caught up (the chat's own words for the same state: ChatView).
 */
export const TASKS_OFFLINE = "Offline · showing what was saved";
export const TASKS_OFFLINE_EMPTY = "Can't check for new tasks until your computer is back.";

type AnyTask = Task;

export function TasksPage() {
  usePreviewScope();
  const tasks = useTasks();
  const scroller = useRef<HTMLDivElement | null>(null);
  const directory = useBotDirectory();
  const { mode } = useShell();
  const phone = mode === "phone";
  const now = useMinute() * 60_000;
  const records = useMemo(() => new Map(directory.records.map((record) => [record.slug, record] as const)), [directory.records]);
  useEffect(() => {
    setTasksEnvironment(directory.environmentId);
    return () => setTasksEnvironment(null);
  }, [directory.environmentId]);

  const rows = useMemo<ReadonlyArray<AnyTask>>(
    () => [...tasks.waiting.map((task) => ({ ...task, group: "waiting" as const })), ...tasks.working.map((task) => ({ ...task, group: "working" as const })), ...tasks.done.map((task) => ({ ...task, group: "done" as const }))],
    [tasks.waiting, tasks.working, tasks.done],
  );
  const empty = tasks.ready && rows.length === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain" data-bots-waiting={tasks.botsWaiting} data-testid="tasks-page" data-waiting={tasks.waitingCount} ref={scroller}>
      <div className={cn("mx-auto flex w-full max-w-(--chat-max-width) flex-1 flex-col", phone ? "px-3 pt-[calc(env(safe-area-inset-top)+8px)] pb-10" : "px-6 pt-7 pb-16")}>
        {phone ? (
          <div className="flex h-13 items-center gap-2 px-1">
            <Link aria-label="Back" className="press grid size-11 place-items-center rounded-full text-strong" to="/">
              <ChevronLeftIcon className="size-5.5" />
            </Link>
            <h1 className="text-18 leading-6 font-semibold text-strong">Tasks</h1>
          </div>
        ) : (
          <h1 className="mx-3 text-18 leading-6 font-semibold text-strong">Tasks</h1>
        )}
        {!tasks.ready ? null : empty ? (
          <div className="grid flex-1 place-content-center justify-items-center gap-3 px-6 text-center">
            {/* The one picture on an empty page: still, quiet, the same check a finished row gets (offline: the cloud the reach notice uses). */}
            <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-pill text-muted-foreground">
              {tasks.unreachable ? <CloudOffIcon className="size-5" strokeWidth={1.75} /> : <CircleCheckIcon className="size-5" strokeWidth={1.75} />}
            </span>
            {tasks.unreachable ? (
              <div className="grid gap-1" data-testid="tasks-empty-offline">
                <p className="text-sm text-strong">{TASKS_OFFLINE}</p>
                <p className="text-sm text-muted-foreground">{TASKS_OFFLINE_EMPTY}</p>
              </div>
            ) : (
              <p className="text-sm text-balance text-muted-foreground" data-testid="tasks-empty">
                {TASKS_EMPTY}
              </p>
            )}
          </div>
        ) : (
          <TaskList askPreview={tasks.askPreview} next={tasks.next} now={now} records={records} rows={rows} scroller={scroller} settled={tasks.settled} unreachable={tasks.unreachable} waitingCount={tasks.waitingCount} />
        )}
      </div>
    </div>
  );
}

/** How long the list stays still before the rows in view ask for their previews (a wheel's events come every 16-50 ms). */
export const SETTLE_MS = 150;

const LABEL = "flex gap-1.5 px-3 pt-[22px] pb-2 text-xs font-medium text-muted-foreground";

const GROUPS: ReadonlyArray<{ readonly id: "waiting" | "working" | "done"; readonly title: string }> = [
  { id: "waiting", title: "Waiting on you" },
  { id: "working", title: "Working" },
  { id: "done", title: "Done today" },
];

function TaskList(props: {
  readonly rows: ReadonlyArray<AnyTask>;
  readonly records: ReadonlyMap<string, BotRecord>;
  readonly now: number;
  /** Every source has answered once: rows that show up after this arrived while the page was open. */
  readonly settled: boolean;
  readonly unreachable: boolean;
  readonly waitingCount: number;
  readonly next: NextTask | null;
  readonly scroller: React.RefObject<HTMLDivElement | null>;
  readonly askPreview: (task: AnyTask) => void;
}) {
  const { rows, records } = props;
  const navigate = useNavigate();
  const [focused, setFocused] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLDivElement | null>(null);
  const leaving = useLeaving(rows, list, props.settled);
  // In the order drawn: each group's rows (and the ghosts of rows that left it), group after group.
  const shown = useMemo(() => GROUPS.flatMap((group) => leaving.filter((entry) => entry.task.group === group.id)), [leaving]);
  const live = shown.filter((entry) => !entry.leaving).map((entry) => entry.task);
  const focusKey = focused !== null && live.some((task) => task.key === focused) ? focused : (live[0]?.key ?? null);

  // A row the focus goes to that isn't drawn yet is drawn (the focused row always is) and focused
  // once it is in the DOM (the layout effect below), which scrolls it into view.
  const focusing = useRef<string | null>(null);
  const focusRow = useCallback((key: string) => {
    setFocused(key);
    const row = list.current?.querySelector<HTMLElement>(`[data-task-key="${CSS.escape(key)}"]`);
    focusing.current = row ? null : key;
    row?.focus();
  }, []);

  // ---- the window (window.ts): with many rows only those near the view are drawn ----
  const many = shown.length > DRAW_ALL_UP_TO;
  const [span, setSpan] = useState<Span | null>(null);
  /** Each row's height (its outer box) when it was last drawn, and where each group's first row starts (list px). */
  const heights = useRef(new Map<string, number>());
  const groupTops = useRef(new Map<string, number>());
  const listTop = useRef(0);
  const estimate = () => {
    if (heights.current.size === 0) return ROW_ESTIMATE_PX;
    let sum = 0;
    for (const height of heights.current.values()) sum += height;
    return sum / heights.current.size;
  };
  const placed = useRef<ReadonlyArray<Placed>>([]);
  const guess = many ? estimate() : 0;
  placed.current = many ? shown.map((entry) => ({ group: entry.task.group, height: heights.current.get(entry.task.key) ?? guess })) : [];
  const place = useCallback(() => {
    const view = props.scroller.current;
    if (view === null || placed.current.length === 0) return;
    const screen = view.clientHeight || window.innerHeight;
    const top = view.scrollTop - listTop.current;
    setSpan((current) => nextSpan(current, placed.current, (group) => groupTops.current.get(group), top, top + screen, screen));
  }, [props.scroller]);
  // While the list moves, the rows it passes don't ask for their previews yet (`askPreview` below):
  // a fling through 2,000 rows would read every chat it passes and rebuild every task as each read
  // came back. `moving` is set by a scroll and cleared, with one render, SETTLE_MS after the last.
  const moving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [stills, setStills] = useState(0);
  useEffect(() => {
    const view = props.scroller.current;
    if (!many || view === null) return;
    const scrolled = () => {
      if (moving.current !== null) clearTimeout(moving.current);
      moving.current = setTimeout(() => {
        moving.current = null;
        setStills((count) => count + 1);
      }, SETTLE_MS);
      place();
    };
    view.addEventListener("scroll", scrolled, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      view.removeEventListener("scroll", scrolled);
      window.removeEventListener("resize", place);
      // A scroll just before the list goes: its settle would set state on a page that is gone.
      if (moving.current !== null) clearTimeout(moving.current);
      moving.current = null;
    };
  }, [many, place, props.scroller]);
  const focusIndex = focusKey === null ? -1 : shown.findIndex((entry) => entry.task.key === focusKey);
  const drawn = (index: number) => !many || index === focusIndex || (span === null ? index < FIRST_ROWS : index >= span.from && index <= span.to);
  const drawnKeys = shown.flatMap((entry, index) => (drawn(index) ? [entry.task.key] : [])).join("\n");
  // Only the rows drawn ask for their previews (one bounded read each, the sidebar's cache), once
  // the list is still (`moving`).
  const { askPreview } = props;
  useEffect(() => {
    if (moving.current !== null) return;
    for (const [index, entry] of shown.entries()) if (!entry.leaving && drawn(index)) askPreview(entry.task);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawnKeys, shown, askPreview, stills]);

  // A key or a tap acts only on a row that has stayed put (and, from the keyboard, stayed focused)
  // for ACT_SETTLE_MS: rows arrive, leave and re-sort while the page is open, so nothing may act on
  // a row that just moved under the pointer or just took the focus (keys.ts `mayAct`).
  const focusedAt = useRef(new Map<string, number>());
  const movedAt = useRef(new Map<string, number>());
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const node = list.current;
    if (node === null) return;
    const now = Date.now();
    const base = node.getBoundingClientRect().top;
    // A row leaving closes its space over --duration-exit after this render: every row may slide, so
    // none has settled until it is gone (measured again then). A row drawn for the first time (the
    // window reached it) has never been measured, so it has not settled either.
    const closing = shown.some((entry) => entry.leaving === "collapse");
    for (const row of node.querySelectorAll<HTMLElement>("[data-task-key]")) {
      const key = row.dataset.taskKey!;
      const top = Math.round(row.getBoundingClientRect().top - base);
      if (closing || tops.current.get(key) !== top) movedAt.current.set(key, now);
      tops.current.set(key, top);
    }
    if (many) {
      for (const slot of node.querySelectorAll<HTMLElement>("[data-task-slot]")) {
        const height = slot.getBoundingClientRect().height;
        // A box that has closed (a ghost) or isn't laid out keeps the height it had.
        if (height > 0) heights.current.set(slot.dataset.taskSlot!, height);
      }
      for (const section of node.querySelectorAll<HTMLElement>("[data-group]")) {
        const heading = section.querySelector("h2");
        groupTops.current.set(section.dataset.group!, section.getBoundingClientRect().top - base + (heading?.getBoundingClientRect().height ?? 0));
      }
      const view = props.scroller.current;
      if (view !== null) listTop.current = base - view.getBoundingClientRect().top + view.scrollTop;
      place();
    }
    if (focusing.current !== null) {
      const row = node.querySelector<HTMLElement>(`[data-task-key="${CSS.escape(focusing.current)}"]`);
      if (row) {
        focusing.current = null;
        row.focus();
      }
    }
  });
  const settled = useCallback((key: string, byKey: boolean) => mayAct({ now: Date.now(), movedAt: movedAt.current.get(key) ?? null, focusedAt: byKey ? (focusedAt.current.get(key) ?? null) : null, byKey }), []);
  const noteFocus = useCallback((key: string) => {
    focusedAt.current.set(key, Date.now());
    setFocused(key);
  }, []);
  const previousLive = useRef<ReadonlyArray<string>>([]);
  useEffect(() => {
    previousLive.current = live.map((task) => task.key);
  });
  // The focused row left (answered here or elsewhere): the focus moves to the row now in its place,
  // and that row counts as just focused, so a key pressed again does not act on it at once.
  const liveKeys = live.map((task) => task.key).join("\n");
  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    const row = active?.closest<HTMLElement>("[data-task-key]");
    if (!row || !list.current?.contains(row) || row.closest("[data-leaving]") === null) return;
    const index = previousLive.current.indexOf(row.dataset.taskKey!);
    const next = live[Math.min(Math.max(index, 0), live.length - 1)];
    if (next) focusRow(next.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKeys]);

  const run = useCallback(
    async (task: AnyTask, action: TaskAction) => {
      if (action.kind === "open") {
        void navigate({ href: taskPath(task, records) });
        return;
      }
      if (action.kind === "sign-in") {
        void navigate(settingsLink(task.group === "waiting" ? (task.signInRow ?? "providers") : "providers"));
        return;
      }
      // One answer at a time: an Allow may wait for a command to end.
      if (busy.has(task.key) || !settled(task.key, action.byKey === true)) return;
      setBusy((before) => new Set(before).add(task.key));
      const failed = action.kind === "allow" && task.group === "waiting" ? await allowOnce(task, records) : action.kind === "answer" && task.group === "waiting" ? await answerOption(task, action.index, records) : action.kind === "stop" && task.group === "working" ? await stopWork(task, records) : null;
      setBusy((before) => {
        const next = new Set(before);
        next.delete(task.key);
        return next;
      });
      // A keyboard answer moves on to the next row at once (nothing waits under a pointer there).
      if (failed === null && action.byKey) {
        const at = live.findIndex((other) => other.key === task.key);
        const after = live[at + 1] ?? live[at - 1];
        if (after) focusRow(after.key);
      }
    },
    [navigate, records, live, focusRow, settled, busy],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const at = live.findIndex((task) => task.key === focusKey);
    const move = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? live.length - 1 : null;
    if (move !== null) {
      event.preventDefault();
      const target = live[Math.max(0, Math.min(live.length - 1, move))];
      if (target) focusRow(target.key);
      return;
    }
    // The row the focus is on, never one picked by index: an index can point at another row once rows move.
    const focusedRow = (event.target as HTMLElement).closest<HTMLElement>("[data-task-key]");
    const task = focusedRow && focusedRow.closest("[data-leaving]") === null ? live.find((candidate) => candidate.key === focusedRow.dataset.taskKey) : undefined;
    if (!task) return;
    const action = rowKeyAction(event.key, actionsOf(task, records));
    if (action !== null) {
      event.preventDefault();
      void run(task, { ...action, byKey: true });
    }
  };

  // A group's rows in order; each run of rows not drawn is one empty box of their height.
  const groupRows = (id: AnyTask["group"], first: number): Array<ReactNode> => {
    const out: Array<ReactNode> = [];
    let gap = 0;
    for (let index = first; index < shown.length && shown[index]!.task.group === id; index += 1) {
      const entry = shown[index]!;
      if (!drawn(index)) {
        gap += placed.current[index]!.height;
        continue;
      }
      if (gap > 0) out.push(<div aria-hidden="true" data-tasks-gap="" key={`gap:${entry.task.key}`} style={{ height: gap }} />);
      gap = 0;
      out.push(
        <TaskRow
          busy={busy.has(entry.task.key)}
          entering={entry.entering}
          focused={entry.task.key === focusKey}
          key={entry.task.key}
          leaving={entry.leaving}
          now={props.now}
          onAction={(action) => void run(entry.task, action)}
          onFocus={() => noteFocus(entry.task.key)}
          records={records}
          task={entry.task}
        />,
      );
    }
    if (gap > 0) out.push(<div aria-hidden="true" data-tasks-gap="" key="gap:end" style={{ height: gap }} />);
    return out;
  };

  return (
    <div className="outline-none" data-rows={live.length} data-testid="tasks-list" onKeyDown={onKeyDown} ref={list} role="list">
      {GROUPS.map((group) => {
        const first = shown.findIndex((entry) => entry.task.group === group.id);
        if (first < 0) {
          return group.id === "waiting" ? (
            <p className="px-3 pt-1 text-13 text-muted-foreground" data-testid="tasks-nothing-waits" key={group.id}>
              {props.unreachable ? TASKS_OFFLINE : NOTHING_WAITS}
            </p>
          ) : null;
        }
        return (
          <section aria-label={group.title} data-group={group.id} data-testid={`tasks-${group.id}`} key={group.id}>
            <h2 className={LABEL}>
              {group.title}
              {group.id === "waiting" ? (
                <span className="font-normal text-faint tabular-nums" data-launcher-fed="" data-testid="tasks-waiting-count">
                  {props.waitingCount}
                </span>
              ) : null}
            </h2>
            {groupRows(group.id, first)}
          </section>
        );
      })}
      {props.next ? (
        <p className="px-3 pt-[22px] text-13 text-faint" data-testid="tasks-next">
          Next: {props.next.title} at {whenText(props.next.at, props.now, true)} · {botName(records.get(props.next.slug) ?? null, props.next.slug)}
        </p>
      ) : null}
    </div>
  );
}

/** What a row can do, in key order: its options, Allow once, Stop, Open. */
export function actionsOf(task: AnyTask, records: ReadonlyMap<string, BotRecord>): ReadonlyArray<TaskAction> {
  void records;
  const out: Array<TaskAction> = [];
  if (task.group === "waiting") {
    const question = task.kind === "question" ? answerInPlace(task.detail) : null;
    if (question) question.options.forEach((_option, index) => out.push({ kind: "answer", index }));
    if (task.kind === "approval" && allowInPlaceLines(task.detail) !== null) out.push({ kind: "allow" });
  }
  if (task.group === "working" && task.runId !== null) out.push({ kind: "stop" });
  out.push({ kind: "open" });
  return out;
}

/** Rows the launcher tells of, not the chat server: old for a moment in a tab shown again (styles/index.css). */
const LEDGER_KINDS: ReadonlySet<string> = new Set(["handoff", "answer", "held"]);

const STATUS: Readonly<Record<string, RosterStatus>> = { failed: "error", working: "working" };

function TaskRow(props: {
  readonly task: AnyTask;
  readonly records: ReadonlyMap<string, BotRecord>;
  readonly now: number;
  readonly focused: boolean;
  readonly busy: boolean;
  readonly leaving: false | "fade" | "collapse";
  readonly entering: boolean;
  readonly onFocus: () => void;
  readonly onAction: (action: TaskAction) => void;
}) {
  const { task, records } = props;
  // Finished while this page is open (a row that arrives in Done today): one quiet check that pops
  // in beside its time and stays while the page does. Never on a page load, never for a failure or
  // a quiet run (design-2's "a task done" moment).
  const [finishedHere] = useState(() => props.entering && task.group === "done" && task.outcome === "ok");
  const record = records.get(task.slug) ?? null;
  const name = botName(record, task.slug);
  const status: RosterStatus = task.group === "working" ? "working" : task.group === "done" ? "idle" : (STATUS[task.kind] ?? "needs-you");
  const face: Pick<RosterRow, "avatar" | "status" | "name" | "slug"> = { slug: task.slug, name, status, avatar: record?.spec ? { shape: record.spec.avatar.shape, color: record.spec.avatar.color, glyph: record.spec.avatar.glyph ?? null } : null };
  const question = task.group === "waiting" && task.kind === "question" ? answerInPlace(task.detail) : null;
  // Allow once only for exactly what the row shows, whole (bot-kit tasks `allowInPlaceLines`).
  const allowLines = task.group === "waiting" && task.kind === "approval" ? allowInPlaceLines(task.detail) : null;
  const allow = allowLines !== null;
  // Anything longer is a preview of its first line, and the chat's own card shows it all.
  const preview = !allow && task.group === "waiting" && task.kind === "approval" ? previewText(task) : null;
  const other = task.group === "waiting" && task.other ? botName(records.get(task.other) ?? null, task.other) : null;
  const where = task.room ? `in ${task.room.name}` : task.group === "waiting" && task.kind === "answer" && other ? `for ${other}` : null;
  // A question answered here is read whole: its own words, wrapped, never cut.
  const line = question ? question.question || question.header : lineOf(task);
  const time = task.at === null ? null : task.group === "done" ? whenText(task.at, props.now, true) : task.group === "working" ? workingFor(task.at, props.now) : whenText(task.at, props.now, false);
  // A failure says how to fix it: its chat's card has Try again.
  const retry = task.group === "waiting" && task.kind === "failed";
  // A refused sign-in: the chat card's Sign in, the same Settings row, and the way to its Try again.
  const signIn = task.group === "waiting" && task.kind === "signed-out";
  const press = (event: { preventDefault: () => void; stopPropagation: () => void }, action: TaskAction) => {
    event.preventDefault();
    event.stopPropagation();
    props.onAction(action);
  };
  const keys = props.focused;
  const live = (question !== null || allow) && !props.leaving ? chatIdOf(task, [...records.values()]) : null;
  const requestId = allow && task.group === "waiting" ? task.requestId : null;
  const cards = useHeldCards(useBotDirectory().environmentId as EnvironmentId, (live ?? "") as ThreadId);
  const held = live === null || requestId === null ? null : cards.of(requestId);
  const place = live === null || requestId === null ? null : cards.place(requestId);
  const waits = held?.note.kind === "waiting";
  return (
    <div
      aria-hidden={props.leaving ? true : undefined}
      className={cn("grid transition-[grid-template-rows,opacity] duration-(--duration-exit) ease-out motion-reduce:transition-opacity", props.leaving ? "pointer-events-none opacity-0" : "opacity-100", props.leaving === "collapse" ? "grid-rows-[0fr]" : "grid-rows-[1fr]")}
      data-launcher-fed={task.group === "waiting" && LEDGER_KINDS.has(task.kind) ? "" : undefined}
      data-leaving={props.leaving || undefined}
      data-task-slot={props.task.key}
    >
      <div className="min-h-0 overflow-hidden">
        <div
          aria-busy={props.busy || undefined}
          aria-label={`${name}: ${line}`}
          className={cn(
            "relative grid cursor-pointer grid-cols-[36px_minmax(0,1fr)_auto] items-start gap-x-3 rounded-row px-3 py-2.5 outline-none [--row-surface:var(--canvas)] hover:bg-row-hover hover:[--row-surface:var(--row-hover)] focus-visible:bg-row-hover focus-visible:inset-ring-2 focus-visible:inset-ring-ring focus-visible:[--row-surface:var(--row-hover)]",
            props.entering && "enter-rise",
            props.busy && !waits && "opacity-60",
          )}
          data-kind={task.group === "waiting" ? task.kind : task.group}
          data-slug={task.slug}
          data-task-key={task.key}
          data-testid="task-row"
          onClick={() => props.onAction({ kind: "open" })}
          onFocus={props.onFocus}
          role="listitem"
          tabIndex={props.focused ? 0 : -1}
        >
          {live !== null ? <LiveCard threadId={live} /> : null}
          <RosterAvatar badge="list" className="mt-px" row={face} size={36} />
          <div className="min-w-0">
            <div className="flex min-w-0 items-baseline gap-1.5 text-14 leading-4.5">
              <span className="min-w-0 truncate font-medium text-strong" title={name}>
                {name}
              </span>
              {where ? <span className="shrink-0 text-13 text-faint">{where}</span> : null}
              {task.group === "working" && time ? <span className="shrink-0 text-xs text-faint tabular-nums">{time}</span> : null}
            </div>
            <div
              className={cn("mt-px text-13 leading-4.5", question ? "whitespace-normal break-words" : "truncate", task.group === "done" && task.unread ? "text-foreground" : "text-muted-foreground")}
              // A row's detail is one line by design (calm-ui "Boxes grow with the words"), whatever its
              // ink (an unread reply's is brighter): the row's title and name hold it whole, a tap opens it.
              data-one-line={question ? undefined : ""}
              data-testid="task-line"
              title={line}
            >
              {task.group === "waiting" && task.kind === "failed" ? <span className="text-destructive-foreground">{line}</span> : line}
              {/* A row with no words of its own already says its outcome (lineOf): once, never "Stopped · Stopped". */}
              {task.group === "done" && task.line && task.outcome === "failed" ? <span className="text-destructive-foreground"> · didn't finish</span> : null}
              {task.group === "done" && task.line && task.outcome === "quiet" ? <span> · Nothing new</span> : null}
              {task.group === "done" && task.line && task.outcome === "stopped" ? <span> · Stopped</span> : null}
              {task.group === "done" && task.unread ? <span aria-label="unread" className="ms-1.5 inline-block size-2 rounded-full bg-strong align-[1px]" /> : null}
            </div>
          </div>
          {task.group === "working" && task.runId !== null ? (
            // 28px to the eye, 44px under a finger (QA d-08): an invisible ::after, so the desktop row stays light.
            <button aria-keyshortcuts={keys ? "S" : undefined} className={cn("press -mt-1 h-7 rounded-full bg-pill px-3 text-13 text-muted-foreground hover:bg-pill-hover hover:text-strong", COARSE_TAP)} data-testid="task-stop" onClick={(event) => press(event, { kind: "stop" })} type="button">
              {/* The key is said by aria-keyshortcuts, so the name stays "Stop", not "Stop S". */}
              Stop{keys ? <Kbd aria-hidden className="ms-1.5">S</Kbd> : null}
            </button>
          ) : time && task.group !== "working" ? (
            <span className="flex items-center gap-1 ps-2 text-xs leading-4.5 whitespace-nowrap text-faint tabular-nums">
              {finishedHere ? <CheckIcon aria-label="Just finished" className="enter-pop size-3.5 text-success" data-testid="task-done-check" strokeWidth={2.25} /> : null}
              {time}
            </span>
          ) : (
            <span />
          )}
          {allowLines ? (
            <AllowTarget lines={allowLines} />
          ) : preview ? (
            <div className="col-span-2 col-start-2 mt-1.5 flex min-w-0 items-baseline gap-1.5 text-xs text-faint" data-testid="task-preview">
              <span className="shrink-0">Preview</span>
              <code className="min-w-0 truncate font-mono">{preview}</code>
            </div>
          ) : null}
          {signIn ? (
            // Sign in first (the card's own); its Try again is in the chat, which the second chip opens.
            <div className="col-span-2 col-start-2 mt-2 flex flex-wrap gap-1.5">
              <Chip data-testid="task-sign-in" muted onPress={(event) => press(event, { kind: "sign-in" })}>
                Sign in
              </Chip>
              <Chip data-testid="task-retry" muted onPress={(event) => press(event, { kind: "open" })}>
                Open to try again
              </Chip>
            </div>
          ) : null}
          {retry ? (
            <div className="col-span-2 col-start-2 mt-2 flex">
              <Chip data-testid="task-retry" muted onPress={(event) => press(event, { kind: "open" })}>
                Open to try again
              </Chip>
            </div>
          ) : null}
          {preview !== null ? (
            <div className="col-span-2 col-start-2 mt-2 flex">
              <Chip data-testid="task-review" muted onPress={(event) => press(event, { kind: "open" })}>
                Open to review
              </Chip>
            </div>
          ) : null}
          {place !== null ? <LeadsTo className="col-span-2 col-start-2 mt-1.5" place={place} /> : null}
          {held !== null ? (
            // Its Stop is the row's to press, never a way into the chat.
            <div className="col-span-2 col-start-2 mt-1.5 text-xs text-muted-foreground max-md:text-13" onClick={(event) => event.stopPropagation()}>
              <HeldEditLine held={held} />
            </div>
          ) : null}
          {question || allow ? (
            <div className="col-span-2 col-start-2 mt-2 flex flex-wrap gap-1.5">
              {question?.options.map((option, index) => (
                <Chip data-testid="task-option" key={option.value + index} onPress={(event) => press(event, { kind: "answer", index })} wraps>
                  <span aria-hidden className="grid size-[18px] shrink-0 place-items-center rounded-md bg-control text-11 font-semibold text-muted-foreground dark:bg-row-active">{optionKey(index)}</span>
                  {/* Read whole before it is picked: the label and its description wrap, nothing is cut. */}
                  <span className="min-w-0 break-words whitespace-normal">
                    {option.label}
                    {option.description && option.description !== option.label ? <span className="text-muted-foreground"> · {option.description}</span> : null}
                  </span>
                </Chip>
              ))}
              {question ? (
                <Chip muted onPress={(event) => press(event, { kind: "open" })}>
                  Something else
                </Chip>
              ) : null}
              {allow && waits ? (
                <Chip data-testid="held-edit-take-back" muted onPress={(event) => (event.stopPropagation(), held?.takeBack?.())}>
                  Take it back
                </Chip>
              ) : null}
              {allow ? (
                <>
                  {waits ? null : (
                    <button aria-keyshortcuts={keys ? "Y" : undefined} className="press h-7 rounded-full bg-primary px-3 text-13 font-medium text-primary-foreground touch:h-11 max-md:px-4 max-md:text-15" data-testid="task-allow" onClick={(event) => press(event, { kind: "allow" })} type="button">
                      Allow once{keys ? <Kbd aria-hidden className="ms-1.5 bg-primary-foreground/15 text-primary-foreground">Y</Kbd> : null}
                    </button>
                  )}
                  <Chip muted onPress={(event) => press(event, { kind: "open" })}>
                    Open
                  </Chip>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Keeps a card's chat mounted while its row can answer it in place: the adapter's gates read the
 * live card (as the chat's own card does), and refuse when it isn't loaded. One bounded snapshot,
 * the same read a preview makes; nothing renders.
 */
function LiveCard(props: { readonly threadId: string }) {
  const environmentId = useBotDirectory().environmentId as EnvironmentId | null;
  useAtomValue(t3.thread.chatOutlineAtom(environmentId, props.threadId as ThreadId));
  return null;
}

function Chip(props: { readonly children: ReactNode; readonly muted?: boolean; readonly wraps?: boolean; readonly onPress: (event: React.MouseEvent) => void; readonly "data-testid"?: string }) {
  return (
    <button
      className={cn(
        "press inline-flex max-w-full min-w-0 items-center gap-1.5 bg-pill text-start text-13 hover:bg-pill-hover",
        // A phone's finger: 44px tall (calm-shots' phone audit found 28).
        props.wraps ? "min-h-7 rounded-[14px] py-[5px] leading-4.5 touch:min-h-11 max-md:rounded-[22px] max-md:py-2.5 max-md:text-15" : "h-7 rounded-full touch:h-11 max-md:text-15",
        props.muted ? "px-3 text-muted-foreground" : "ps-[5px] pe-3 text-foreground",
      )}
      data-testid={props["data-testid"]}
      onClick={props.onPress}
      tabIndex={-1}
      type="button"
    >
      {props.children}
    </button>
  );
}

/** How long a Bot has been at it: "just started", "for 4 min", "for 2 h". */
function workingFor(at: number, now: number): string {
  const said = whenText(at, now, false);
  return said === "now" ? "just started" : /min|h$/.test(said) ? `for ${said}` : said;
}

/** The row's one line: the task's own words, else what it is. */
function lineOf(task: AnyTask): string {
  if (task.line) return task.line;
  if (task.group === "working") return "Working…";
  if (task.group === "done") return task.outcome === "failed" ? "Didn't finish" : task.outcome === "stopped" ? "Stopped" : task.outcome === "quiet" ? "Nothing new" : "Replied";
  return "Waits for you";
}

/** A request too long to show whole: its first line, as a preview (the row then offers Open only). */
function previewText(task: WaitingTask): string | null {
  const tool = task.detail?.tool;
  const text = tool?.kind === "command" ? tool.command : tool?.kind === "file_change" ? (tool.paths.length > 0 ? tool.paths : [tool.fileName]).join(", ") : "";
  const first = text.split(/\r?\n|\r/)[0]?.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim() ?? "";
  return first === "" ? null : first;
}

// ---- a row that leaves -----------------------------------------------------------------------

interface Shown {
  readonly task: AnyTask;
  /** false, or "fade" while the pointer is over the list (its space stays), then "collapse". */
  readonly leaving: false | "fade" | "collapse";
  readonly entering: boolean;
}

/**
 * Rows that left stay where they were, faded, while the pointer is over the list, so the next row
 * never slides under a click; once the pointer leaves (or at once, with none over it) their space
 * closes over `--duration-exit`. Rows that arrive once the page has loaded (`settled`) rise in (`enter-rise`).
 */
function useLeaving(rows: ReadonlyArray<AnyTask>, list: React.RefObject<HTMLDivElement | null>, settled: boolean): ReadonlyArray<Shown> {
  const [ghosts, setGhosts] = useState<ReadonlyArray<{ readonly task: AnyTask; readonly index: number; readonly phase: "fade" | "collapse" }>>([]);
  const previous = useRef<ReadonlyArray<AnyTask>>(rows);
  const seen = useRef(new Set<string>());
  // Rows drawn before the page's sources had all answered, and in the draw where they had, were there all along.
  const armed = useRef(false);
  const hovered = useRef(false);
  useLayoutEffect(() => {
    const keys = new Set(rows.map((task) => task.key));
    const gone = previous.current.flatMap((task, index) => (keys.has(task.key) ? [] : [{ task, index, phase: (hovered.current ? "fade" : "collapse") as "fade" | "collapse" }]));
    previous.current = rows;
    if (gone.length > 0) setGhosts((before) => [...before.filter((ghost) => !keys.has(ghost.task.key)), ...gone]);
    else setGhosts((before) => (before.some((ghost) => keys.has(ghost.task.key)) ? before.filter((ghost) => !keys.has(ghost.task.key)) : before));
  }, [rows]);
  // Collapsed ghosts are dropped once their height has closed.
  useEffect(() => {
    if (!ghosts.some((ghost) => ghost.phase === "collapse")) return;
    const timer = setTimeout(() => setGhosts((before) => before.filter((ghost) => ghost.phase !== "collapse")), 220);
    return () => clearTimeout(timer);
  }, [ghosts]);
  useEffect(() => {
    const node = list.current;
    if (node === null) return;
    const enter = () => {
      hovered.current = true;
    };
    const leave = () => {
      hovered.current = false;
      setGhosts((before) => (before.some((ghost) => ghost.phase === "fade") ? before.map((ghost) => ({ ...ghost, phase: "collapse" as const })) : before));
    };
    node.addEventListener("pointerenter", enter);
    node.addEventListener("pointerleave", leave);
    return () => {
      node.removeEventListener("pointerenter", enter);
      node.removeEventListener("pointerleave", leave);
    };
  }, [list]);
  return useMemo(() => {
    const counting = armed.current;
    if (settled) armed.current = true;
    const out: Array<Shown> = rows.map((task) => {
      const entering = counting && !seen.current.has(task.key);
      seen.current.add(task.key);
      return { task, leaving: false, entering };
    });
    for (const ghost of ghosts.toSorted((a, b) => a.index - b.index)) out.splice(Math.min(ghost.index, out.length), 0, { task: ghost.task, leaving: ghost.phase, entering: false });
    return out;
  }, [rows, ghosts, settled]);
}

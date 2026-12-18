/**
 * Step-log lines ("Worked for 48s ›" contents) and the live pending label. Pure functions over
 * the adapter's ChatItem; lifted from T3 mobile's threadActivity.ts in slimmed form.
 */
import { realCommand } from "@open-bots/t3-adapter/policy";
import { UNREPORTED_STATUS, type ChatItem, type ChatItemOf, type ThreadChatView } from "@open-bots/t3-adapter/types";

import { COMPUTER_OFF_STEP, computerShotOf, computerStepText, computerToolOfItem, isComputerConfirmPrompt, type NavigateGate } from "./computer.ts";
import { connectorActionLabel, connectorTool, type ConnectorApp, type ConnectorCatalog } from "./connectors.ts";
import { bareLabel, baseName, epochOf, firstLine, liveThoughtLine } from "./format.ts";
import { liveSignInRetry } from "./providerErrors.ts";

export type StepIcon =
  | "thought"
  | "command"
  | "edit"
  | "search"
  | "web"
  /** The Bot's own browser (the `computer` server): T3's summary counts these as "Used browser". */
  | "browser"
  | "read"
  | "tool"
  | "app"
  | "t3"
  | "helper"
  | "approval"
  | "question"
  | "compaction"
  | "unknown";

export interface StepRow {
  readonly key: string;
  readonly itemId: string;
  readonly icon: StepIcon;
  /** Plain text, e.g. "Ran", "Listed messages", "Checking your calendar and inbox". */
  readonly label: string;
  /** A code-ish part shown after the label in mono (program, file, pattern). */
  readonly mono: string | null;
  /** Expandable detail (full command, reasoning text, prompt). */
  readonly detail: string | null;
  /** The detail is markdown (reasoning). */
  readonly markdown: boolean;
  readonly status: "ok" | "fail" | "running" | "neutral";
  readonly app: ConnectorApp | null;
  /** How long the step took (settled steps), for the expanded log. */
  readonly durationMs: number | null;
  /** A browser screenshot's file name (`GET …/computer/shots/<name>`), for the step's thumbnail; absent otherwise. */
  readonly shot?: string | null;
  /** An edit's files (as the item names them), each counted in the work summary ("changed 2 files", CP-06); absent otherwise. */
  readonly files?: ReadonlyArray<string>;
  /** The first step of a big finished group the server sent alone (#26240): "N more steps" loads the rest. */
  readonly deferred?: { readonly more: number; readonly anchorId: string };
  /** It never ran: the person declined it, or a Stop cancelled it while it asked (the work summary says so). */
  readonly declined?: "declined" | "stopped";
  /** It never ran: Claude Code refused it before it started (the item's `neverRan`); "Couldn't …", never "Ran". */
  readonly refused?: true;
}

export interface StepOptions {
  /** Labels resolved approvals ("Allowed", "Denied"). */
  readonly requestOutcome?: (requestId: string) => string;
  /** The user declined this tool call (or a Stop cancelled it while it asked): not a failure. */
  readonly declined?: "declined" | "stopped" | null;
  /** The Bot's manifest (labels from the backend's tool names, the real app). */
  readonly connectorCatalog?: ConnectorCatalog | null;
  /** A gated browser navigate's state (computer.ts computerNavigateGates): "Asked to open …" until allowed. */
  readonly navigateGate?: NavigateGate | null;
  /** How a command ended when T3 never said ("Exit code 1" and its output's end, codexCalls.ts): under the command. */
  readonly result?: string | null;
  /** A browser call that failed because the Bot's computer was off (computer.ts computerCallWhileOff). */
  readonly computerOff?: boolean;
  /** Its approval waits on you (the card is in the dock): "Waiting for you", not a spinner (FLOW-WALK A9). */
  readonly waiting?: boolean;
  /** Who the Bot runs on (providerErrors `signInName`: "Claude", "Codex"…): a retry's line names it. */
  readonly service?: string | null;
}

const LIVE_STATUSES: ReadonlySet<string> = new Set(["pending", "running", "waiting", "idle"]);
export const isLiveItem = (item: Pick<ChatItem, "status">) => LIVE_STATUSES.has(item.status);

// T3's "Ran command" placeholder is never shown as the command (one rule, shared with the gate).
export { isPlaceholderText, realCommand } from "@open-bots/t3-adapter/policy";

const stepStatus = (item: ChatItem, failed = false): StepRow["status"] =>
  failed || item.status === "failed" ? "fail" : isLiveItem(item) ? "running" : item.status === "completed" ? "ok" : "neutral";

const humanizeType = (type: string) => {
  const text = type.replace(/[_-]+/g, " ").trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : "Step";
};

type StepBody = Omit<StepRow, "key" | "itemId" | "durationMs">;

function toolStep(item: ChatItemOf<"tool">, declined: StepOptions["declined"], known?: ConnectorCatalog | null, navigateGate: NavigateGate | null = null, computerOff = false): StepBody {
  const live = isLiveItem(item);
  const connector = connectorTool(item.toolName, item.toolSource?.key ?? null, known);
  if (connector) {
    if (declined) {
      // "Declined: post to #team-ops", never "Posted message ✕".
      const verb = connectorActionLabel(connector, "present");
      const target = item.input.kind === "object" ? [item.input.value.channel, item.input.value.to, item.input.value.recipient].find((value): value is string => typeof value === "string") : undefined;
      const short = target ? `${verb.split(" ")[0]} to ${target.replace(/\s*<[^>]+>/g, "")}` : verb;
      // The arguments stay one tap away: once the card resolves, this line is all that says what was asked.
      const detail = item.input.kind === "object" ? JSON.stringify(item.input.value, null, 2) : item.input.kind === "truncated" ? item.input.preview : null;
      return { icon: "app", label: `${declined === "declined" ? "Declined" : "Not run"}: ${short}`, mono: null, detail, markdown: false, status: "neutral", app: connector.app };
    }
    return {
      icon: "app",
      // A Stop cut it short: it may have done its work in part, so never "Sent email" as if it finished.
      label: live ? capitalize(connectorActionLabel(connector, "present")) : item.status === "interrupted" || item.status === "cancelled" ? `Stopped: ${connectorActionLabel(connector, "present")}` : item.neverRan ? `Couldn't ${connectorActionLabel(connector, "present")}` : connectorActionLabel(connector, "past"),
      mono: null,
      detail: item.input.kind === "object" ? JSON.stringify(item.input.value, null, 2) : item.input.kind === "truncated" ? item.input.preview : null,
      markdown: false,
      status: stepStatus(item, item.outputFailed),
      app: connector.app,
    };
  }
  // The Bot's browser (docs/hld/computer-use.md): "Opened shop.example", "Clicked “Search”". Its
  // arguments never expand (typed text may be a password; a confirm carries its token): the address only.
  const browser = computerToolOfItem(item);
  if (browser !== null) {
    // Off when the Bot tried: say so, not "Checked the browser" failed (the owner turned it off; never red).
    if (computerOff && !declined) return { icon: "browser", label: COMPUTER_OFF_STEP, mono: null, detail: null, markdown: false, status: "neutral", app: null };
    const input = item.input.kind === "object" ? item.input.value : {};
    const text = computerStepText(browser, input, navigateGate) ?? (browser === "preview_status" ? "Checked the browser" : humanizeType(browser.replace(/^preview_/, "")));
    const shot = computerShotOf(item);
    return {
      icon: "browser",
      label: declined ? `${declined === "declined" ? "Declined" : "Not run"}: ${text}` : item.neverRan && !live ? "Couldn't use the browser" : text,
      mono: null,
      detail: browser !== "preview_confirm" && typeof input.url === "string" ? input.url : null,
      markdown: false,
      status: declined ? "neutral" : stepStatus(item, item.outputFailed),
      app: null,
      ...(shot !== null ? { shot } : {}),
    };
  }
  if (item.t3Tool) {
    const routine = item.t3Tool === "schedule_task" ? routineSaveLabel(item, live, declined) : null;
    const name = item.t3ToolLabel ?? humanizeType(item.t3Tool);
    return {
      icon: "t3",
      label: routine ?? (item.neverRan && !live ? `Couldn't use ${name}` : name),
      mono: null,
      detail: item.input.kind === "object" ? JSON.stringify(item.input.value, null, 2) : null,
      markdown: false,
      status: stepStatus(item, item.outputFailed),
      app: null,
    };
  }
  const path = item.input.kind === "object" && typeof item.input.value.path === "string" ? item.input.value.path : null;
  const filePath = path ?? (item.input.kind === "object" && typeof item.input.value.file_path === "string" ? item.input.value.file_path : null);
  // A Stop ends a call that was still going `interrupted` (T3 keeps Claude's "stopped during run"
  // as that): it didn't finish, so never "Read" (as an edit is "Stopped: edit to").
  const cut = item.status === "interrupted" || item.status === "cancelled";
  if ((item.toolName === "Read" || item.toolName === "read") && filePath) {
    return { icon: "read", label: live ? "Reading" : cut ? "Stopped: read" : item.neverRan ? "Couldn't read" : "Read", mono: baseName(filePath), detail: filePath, markdown: false, status: stepStatus(item, item.outputFailed), app: null };
  }
  // Claude's built-ins arrive as dynamic tools (fidelity gap 7), often titled just "Tool".
  const pattern = item.input.kind === "object" && typeof item.input.value.pattern === "string" ? item.input.value.pattern : null;
  if ((item.toolName === "Grep" || item.toolName === "Glob") && pattern) {
    return { icon: "search", label: live ? "Searching for" : cut ? "Stopped: search for" : item.neverRan ? "Couldn't search for" : "Searched for", mono: pattern, detail: filePath, markdown: false, status: stepStatus(item, item.outputFailed), app: null };
  }
  if (item.toolName === "LS" && filePath) {
    return { icon: "read", label: live ? "Listing" : cut ? "Stopped: list" : item.neverRan ? "Couldn't list" : "Listed", mono: baseName(filePath), detail: filePath, markdown: false, status: stepStatus(item, item.outputFailed), app: null };
  }
  const title = item.title && item.title !== "Tool" ? item.title : (item.toolName ?? "Tool");
  if (declined) {
    const detail = item.input.kind === "object" ? JSON.stringify(item.input.value, null, 2) : item.input.kind === "other" ? item.input.text : null;
    return { icon: "tool", label: `${declined === "declined" ? "Declined" : "Not run"}: ${title}`, mono: null, detail, markdown: false, status: "neutral", app: null };
  }
  return {
    icon: "tool",
    label: item.neverRan && !live ? `Couldn't use ${title}` : title,
    mono: null,
    detail: item.input.kind === "object" ? JSON.stringify(item.input.value, null, 2) : item.input.kind === "other" ? item.input.text : null,
    markdown: false,
    status: stepStatus(item, item.outputFailed),
    app: null,
  };
}

const capitalize = (text: string) => (text ? text[0]!.toUpperCase() + text.slice(1) : text);

/**
 * A Bot's own routine save (T3's schedule_task): "Saved routine “Inbox check”", "Paused a routine".
 * The name is the call's title, else its prompt's first line as T3 titles it.
 */
function routineSaveLabel(item: ChatItemOf<"tool">, live: boolean, declined: StepOptions["declined"]): string {
  const input: Readonly<Record<string, unknown>> = item.input.kind === "object" ? item.input.value : {};
  const given = typeof input.title === "string" && input.title.trim() !== "" ? input.title.trim() : typeof input.prompt === "string" ? (input.prompt.split("\n")[0]?.trim().slice(0, 80) ?? "") : "";
  const name = given === "" ? "a routine" : `routine “${given}”`;
  const keys = Object.keys(input).filter((key) => key !== "clientRequestId");
  const toggle = typeof input.scheduledTaskId === "string" && keys.length === 2 && typeof input.enabled === "boolean" ? input.enabled : null;
  const [verb, doing, done] = typeof input.scheduledTaskId !== "string" ? ["save", "Saving", "Saved"] : toggle === false ? ["pause", "Pausing", "Paused"] : toggle === true ? ["resume", "Resuming", "Resumed"] : ["change", "Changing", "Changed"];
  if (declined) return `${declined === "declined" ? "Declined" : "Not run"}: ${verb} ${name}`;
  if (item.neverRan && !live) return `Couldn't ${verb} ${name}`;
  return `${live ? doing : done} ${name}`;
}

/** An http(s) URL, or null. */
function httpUrl(text: string | null | undefined): URL | null {
  if (typeof text !== "string" || /\s/.test(text.trim())) return null;
  try {
    const url = new URL(text.trim());
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname !== "" ? url : null;
  } catch {
    return null;
  }
}

/**
 * A web item that opened a page rather than searched: its title says fetch ("Fetch <url>", "WebFetch")
 * or what it looked up is a URL alone. `shown` is the page without its scheme or query
 * ("example.com/lisbon-venues"); null when there is no URL to show.
 */
function webPageOf(item: ChatItemOf<"web_search">): { readonly shown: string | null; readonly href: string | null } | null {
  const titled = /^(?:web\s*)?fetch\b/i.test(item.title?.trim() ?? "");
  const url = httpUrl(item.patterns.find((value) => value.trim() !== "")) ?? (titled ? httpUrl(item.title!.trim().replace(/^(?:web\s*)?fetch:?\s*/i, "")) : null);
  if (url === null) return titled ? { shown: null, href: null } : null;
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
  return { shown: `${url.host}${path}`, href: url.href };
}

/** completedAt − startedAt of a settled item. */
function durationOf(item: ChatItem): number | null {
  const start = epochOf(item.startedAt);
  const end = epochOf(item.completedAt);
  return start !== null && end !== null && end >= start && !isLiveItem(item) ? end - start : null;
}

/** The log line for an item, or null when the item is not a step (messages, cards, chips). */
export function stepFor(item: ChatItem, options: StepOptions = {}): StepRow | null {
  const body = stepBody(item, options);
  // Waiting on you is not a step's work: approvals and questions carry no duration, and neither
  // does a call that never ran (declined, or stopped while it asked).
  const timed = item.kind !== "approval" && item.kind !== "question" && !options.declined;
  if (body === null) return null;
  const key = `step:${item.id}`;
  // Nothing runs while it asks: the card says what, the line says who it waits on.
  if (options.waiting && body.status === "running") return { key, itemId: item.id, icon: "approval", label: "Waiting for you", mono: null, detail: body.detail, markdown: body.markdown, status: "neutral", app: null, durationMs: null };
  // A no (or a Stop while it asked) is the user's choice, never a failure: never red.
  const status = options.declined ? "neutral" : body.status;
  const refused = !options.declined && !isLiveItem(item) && (item.kind === "command" || item.kind === "tool") && item.neverRan === true;
  return { key, itemId: item.id, ...body, status, durationMs: timed ? durationOf(item) : null, ...(item.deferredWork ? { deferred: item.deferredWork } : {}), ...(options.declined ? { declined: options.declined } : {}), ...(refused ? { refused: true as const } : {}) };
}

function stepBody(item: ChatItem, options: StepOptions): StepBody | null {
  const base = {};
  const live = isLiveItem(item);
  const { requestOutcome, declined } = options;
  switch (item.kind) {
    case "reasoning": {
      const line = bareLabel(liveThoughtLine(item.text));
      return { ...base, icon: "thought", label: line || "Thought", mono: null, detail: item.text.trim() || null, markdown: true, status: stepStatus(item), app: null };
    }
    case "command": {
      if (item.workspacePreparation) return null;
      const command = realCommand(item);
      // A Stop ends open calls `interrupted`: cut short, never "Ran".
      const cut = item.status === "interrupted" || item.status === "cancelled";
      // Its run ended and nothing ever said how the command did (t3-adapter itemEndedUnreported, RC3-03).
      const unreported = item.status === UNREPORTED_STATUS;
      // Refused before it started (a lock-down, a deny rule, the guard): it never ran, so never "Ran".
      const refused = item.neverRan === true;
      return {
        ...base,
        icon: "command",
        label: `${declined ? (declined === "declined" ? "Declined" : "Not run") : live ? "Running" : cut ? "Stopped" : unreported ? "No result from" : refused ? "Couldn't run" : "Ran"}${command === null ? " a command" : ""}`,
        // A declined command never ran, so the program name alone ("Declined rm") hides what was
        // refused once its card resolves: show the command line itself (QA-007).
        mono: command === null ? null : declined ? firstLine(command, 80) : (item.program ?? firstLine(item.command, 60)),
        // Expands only when the line shows less than the whole command.
        detail: options.result ? [command, options.result].filter(Boolean).join("\n\n") : declined && command !== null && firstLine(command, 80) === command ? null : command,
        markdown: false,
        status: declined ? "neutral" : stepStatus(item, item.failed),
        app: null,
      };
    }
    case "file_change": {
      const first = item.paths[0] ?? item.fileName;
      const more = item.paths.length > 1 ? ` +${item.paths.length - 1}` : "";
      // "Edited" only for an edit that completed (RC-05: a Stop ends the call `interrupted`).
      const label = declined
        ? declined === "declined"
          ? "Declined edit to"
          : "Not run: edit to"
        : live
          ? "Editing"
          : item.status === "completed"
            ? "Edited"
            : item.status === "failed"
              ? "Couldn't edit"
              : "Stopped: edit to";
      return { ...base, icon: "edit", label, mono: `${baseName(first)}${more}`, detail: item.paths.join("\n"), markdown: false, status: declined ? "neutral" : stepStatus(item), app: null, files: item.paths.length > 0 ? item.paths : [first] };
    }
    case "file_search":
      return item.pattern
        ? { ...base, icon: "search", label: live ? "Searching for" : "Searched for", mono: item.pattern, detail: null, markdown: false, status: stepStatus(item), app: null }
        : { ...base, icon: "search", label: item.title ?? "Searched files", mono: null, detail: null, markdown: false, status: stepStatus(item), app: null };
    case "web_search": {
      const results = item.results.map((result) => [result.title, result.url].filter(Boolean).join(" — ")).join("\n") || null;
      // T3 files a page the Bot opened (Claude's WebFetch, an ACP `fetch`) as a web search too; the
      // card already tells them apart (`webCallTitle`), so the line does: it read that page.
      const page = webPageOf(item);
      if (page !== null) {
        return { ...base, icon: "web", label: `${live ? "Opening" : "Opened"} ${page.shown ?? "a web page"}`, mono: null, detail: results ?? page.href, markdown: false, status: stepStatus(item), app: null };
      }
      const query = item.patterns[0] ?? (item.title && item.title !== "Tool" ? item.title.replace(/^web search:\s*/i, "") : null);
      return {
        ...base,
        icon: "web",
        label: query ? `${live ? "Searching" : "Searched"} the web for “${query}”` : live ? "Searching the web" : "Searched the web",
        mono: null,
        detail: results,
        markdown: false,
        status: stepStatus(item),
        app: null,
      };
    }
    case "tool":
      if (item.t3Tool === "request_secret") return null;
      return { ...base, ...toolStep(item, declined ?? null, options.connectorCatalog, options.navigateGate ?? null, options.computerOff === true) };
    case "subagent":
      return {
        ...base,
        icon: "helper",
        label: live ? "Helper is working" : "Asked a helper",
        mono: null,
        detail: [firstLine(item.prompt, 400), item.result].filter(Boolean).join("\n\n") || null,
        markdown: true,
        status: stepStatus(item),
        app: null,
      };
    case "approval": {
      const outcome = requestOutcome?.(item.requestId) ?? "Answered";
      // A no is the user's choice, not a failure: never painted red.
      // A computer confirm's prompt carries its token (Claude) or says "MCP" (Codex): never shown.
      return { ...base, icon: "approval", label: outcome, mono: null, detail: isComputerConfirmPrompt(item.prompt) ? null : item.prompt, markdown: false, status: "neutral", app: null };
    }
    case "question":
      return { ...base, icon: "question", label: item.answers ? "Answered a question" : "Question dismissed", mono: null, detail: null, markdown: false, status: "neutral", app: null };
    case "compaction":
      return live ? null : { ...base, icon: "compaction", label: "Tidied up", mono: null, detail: item.summary, markdown: true, status: "ok", app: null };
    case "error": {
      // Failed errors are cards and live retries the pending row ("Retrying"). A retry that got
      // through says nothing: the reply came, and "Worked for" already leaves its wait out.
      const service = serviceName(options.service);
      if (item.retry && item.status === "completed") return null;
      if (item.retry) {
        const retries = item.retry.attempt === 1 ? "1 retry" : `${item.retry.attempt} retries`;
        const said = `${service.charAt(0).toUpperCase()}${service.slice(1)} didn't answer after ${retries}. Send your message again to try once more.`;
        return { ...base, icon: "unknown", label: `Stopped trying to reach ${service}`, mono: null, detail: [said, item.message].filter(Boolean).join("\n\n"), markdown: false, status: "neutral", app: null };
      }
      return { ...base, icon: "unknown", label: item.title ?? `A note from ${service}`, mono: null, detail: item.message, markdown: false, status: "neutral", app: null };
    }
    case "unknown":
      return { ...base, icon: "unknown", label: item.title ?? humanizeType(item.type), mono: null, detail: null, markdown: false, status: stepStatus(item), app: null };
    default:
      return null;
  }
}

/** The model service a retry's line names: `signInName`'s generic fallback never reads "provider". */
function serviceName(service: string | null | undefined): string {
  return service && service !== "your provider" ? service : "the model";
}

/** The present-tense label of an in-progress step, for the pending row. */
function liveStepLabel(item: ChatItem): string | null {
  const step = stepFor(item);
  if (!step) return null;
  if (step.app) return `${step.app.label}: ${step.label.toLowerCase()}`;
  return [step.label, step.mono].filter(Boolean).join(" ");
}

export interface PendingStatus {
  readonly label: string;
  /**
   * What the timer counts from: the run's work start, so the live number becomes the fold's
   * "Worked for" (the feed subtracts time spent waiting on you, as the fold does).
   */
  readonly since: string | null;
}

/**
 * The pending row (research 14 §2.5): null when a card is the call to action, else the first of:
 * compacting, the latest live tool, the latest live thought, "Writing" (text streams, a thought
 * just ended, or the provider reported a block that showed nothing), the running todo step, a
 * retry, the run's start-up phase, "Working". "Thinking" only ever comes from a real thought.
 */
export function derivePendingStatus(chat: Pick<ThreadChatView, "items" | "activity" | "pending">, runId: string | null = chat.activity.activeRunId): PendingStatus | null {
  if (chat.pending.approvals.length > 0 || chat.pending.questions.length > 0) return null;
  const items = runId === null ? chat.items : chat.items.filter((item) => item.runId === runId);
  if (items.some((item) => item.kind === "secret" && item.secretStatus === "pending")) return null;
  const runStart = chat.activity.workStartedAt;
  const compaction = items.find((item) => item.kind === "compaction" && isLiveItem(item));
  if (compaction) return { label: "Tidying up", since: runStart };
  const last = items.findLast((item) => item.kind !== "todo" && item.kind !== "checkpoint");
  const tool = items.findLast(
    (item) => isLiveItem(item) && (item.kind === "tool" || item.kind === "command" || item.kind === "file_change" || item.kind === "file_search" || item.kind === "web_search" || item.kind === "subagent"),
  );
  if (tool) {
    const label = liveStepLabel(tool);
    if (label) return { label, since: runStart };
  }
  // A thought is live while it streams, or while it is the newest thing the run did (ACP
  // thoughts can stay "running" after later items: those are stale).
  if (last && last.kind === "reasoning" && (last.streaming || isLiveItem(last))) {
    const line = bareLabel(liveThoughtLine(last.text));
    if (line) return { label: line, since: runStart };
  }
  // The reply is being written: its text streams in, or a thought has just ended and nothing came
  // after it. T3's Claude adapter forwards thinking deltas only, so a Claude reply arrives whole
  // when each text block ends (FOUNDATION "Upstream asks"); "Thinking" would be a lie meanwhile.
  if (last && ((last.kind === "assistant" && last.streaming) || (last.kind === "reasoning" && !last.streaming && !isLiveItem(last)))) {
    return { label: "Writing", since: runStart };
  }
  // Bedrock sends Claude's thinking blocks empty, so T3 shows no thought at all (real-Claude QA
  // RC2-01: 11 of 11 blocks). What does arrive is the usage report T3 makes with every block the
  // model completes: one newer than everything the run shows means a block ended unseen (the
  // thought), and the next is being written (in the round-1 log: thought 0.6 s, then 5.4 s of text).
  // Both "Writing" rules outrank the running to-do step below on purpose: after an empty thought
  // the model is writing now, which is more current than the step its plan names.
  const reported = epochOf(chat.activity.providerReportedAt ?? null);
  if (reported !== null && reported > latestActivityAt(items)) return { label: "Writing", since: runStart };
  const todo = items.findLast((item): item is ChatItemOf<"todo"> => item.kind === "todo");
  const runningStep = todo?.steps.find((step) => step.status === "running");
  if (todo && runningStep) return { label: bareLabel(runningStep.text), since: runStart };
  const error = items.findLast((item): item is ChatItemOf<"error"> => item.kind === "error");
  if (error?.retry && isLiveItem(error)) {
    // A sign-in refusal won't pass on a retry: its card says what to do (feed.ts).
    if (liveSignInRetry(error, true)) return { label: "Sign-in needed", since: runStart };
    return { label: `Retrying (${error.retry.attempt}${error.retry.maxAttempts ? `/${error.retry.maxAttempts}` : ""})`, since: runStart };
  }
  switch (chat.activity.runStatus) {
    case "queued":
      return { label: START_UP.queued, since: runStart };
    case "preparing":
      return { label: START_UP.preparing, since: runStart };
    case "starting":
      return { label: START_UP.starting, since: runStart };
    default:
      // Nothing says whether it thinks or writes yet (a Claude turn shows nothing until its first
      // block ends): "Working" is true either way, "Thinking" only sometimes.
      return { label: WORKING, since: runStart };
  }
}

/** The pending row's label while nothing says more (a run's start-up, a reply not yet shown). */
export const WORKING = "Working";

/** The labels of a run's start-up phases, each true only until the work begins. */
const START_UP = { queued: "Queued", preparing: "Getting ready", starting: "Starting" } as const;
const PLACEHOLDERS: ReadonlySet<string> = new Set([...Object.values(START_UP), WORKING]);

/**
 * A pending label that names no step: a start-up phase ("Queued", "Getting ready", "Starting") or
 * "Working" (nothing says more yet). The row lets the next label replace it at once instead of
 * holding it to be read: held, "Starting 2s" stayed under the reply's first words, and "Working"
 * while the step under way was "Comparing offsite venues".
 */
export function isPlaceholderLabel(label: string): boolean {
  return PLACEHOLDERS.has(label);
}

/** The newest time anything of the run moved (epoch ms): an item's update, end or start. */
function latestActivityAt(items: ReadonlyArray<ChatItem>): number {
  let latest = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    const at = Math.max(epochOf(item.updatedAt) ?? Number.NEGATIVE_INFINITY, epochOf(item.completedAt) ?? Number.NEGATIVE_INFINITY, epochOf(item.startedAt) ?? Number.NEGATIVE_INFINITY);
    if (at > latest) latest = at;
  }
  return latest;
}

/** The pending row's label alone (see derivePendingStatus). */
export function derivePendingLabel(chat: Pick<ThreadChatView, "items" | "activity" | "pending">, runId: string | null = chat.activity.activeRunId): string | null {
  return derivePendingStatus(chat, runId)?.label ?? null;
}

/** "2/5" for a todo list with progress, else null. */
export function todoProgress(items: ReadonlyArray<ChatItem>, runId: string | null): string | null {
  const todo = items.findLast((item): item is ChatItemOf<"todo"> => item.kind === "todo" && (runId === null || item.runId === runId));
  if (!todo || todo.steps.length < 2) return null;
  const done = todo.steps.filter((step) => step.status === "completed").length;
  return done < todo.steps.length ? `${done}/${todo.steps.length}` : null;
}

/**
 * The computer's action log (mockup: "7:41 Opened portal.northwind.co"): what the Bot did in its
 * browser, from the thread's calls to the preview tools: OpenBots' own `computer` server
 * (`mcp__computer__preview_click` on Claude, `computer.preview_click` on Codex; docs/hld/computer-use.md)
 * and T3's (`preview_open`, …). Typed text is never repeated (it may be a password): "Typed into the
 * email field". A confirm's token never shows; its summary does. Pure.
 */
import type { ChatItem } from "@open-bots/t3-adapter/types";

import { epochOf, formatClock } from "./format.ts";

export interface ComputerStep {
  readonly id: string;
  readonly at: string | null;
  /** "7:41 AM" in the given zone. */
  readonly time: string | null;
  readonly text: string;
  readonly failed: boolean;
  readonly running: boolean;
}

/** "portal.northwind.co" or "portal.northwind.co/login" from a URL. */
export function siteOf(url: unknown): string | null {
  if (typeof url !== "string" || url.trim() === "") return null;
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)([^?#]*)/i.exec(url.trim());
  if (!match) return url.trim().slice(0, 80);
  const host = match[1]!.replace(/^www\./, "");
  const path = match[2]!.replace(/\/+$/, "");
  return path && path.length <= 24 ? `${host}${path}` : host;
}

function target(input: Readonly<Record<string, unknown>>): string | null {
  const locator = input.locator;
  if (locator && typeof locator === "object") {
    const record = locator as Record<string, unknown>;
    for (const key of ["name", "label", "text", "placeholder", "title", "role"]) {
      if (typeof record[key] === "string" && (record[key] as string).trim()) return `“${(record[key] as string).trim().slice(0, 40)}”`;
    }
  }
  if (typeof input.selector === "string" && input.selector.trim()) return input.selector.trim().slice(0, 40);
  return null;
}

/** OpenBots' own browser tools, as Claude (`mcp__computer__…`) and Codex (`computer.…`) name them. */
export const COMPUTER_TOOL_NAME = /^(?:mcp__computer__|computer\.)(preview_[a-z_]+)$/;
/** The owner's go-ahead for a gated act (CONTRACT M3), any spelling. */
export const COMPUTER_CONFIRM_TOOL = /^(?:mcp__computer__|computer\.)preview_confirm$/;

/** The bare tool (`preview_click`) of any spelling: T3's own (`preview_click`, `t3_preview_click`) or the `computer` server's; else null. */
export function computerToolOf(tool: string | null | undefined): string | null {
  if (typeof tool !== "string") return null;
  const ours = COMPUTER_TOOL_NAME.exec(tool);
  if (ours) return ours[1]!;
  return /^(?:t3_)?preview_[a-z_]+$/.test(tool) ? tool.replace(/^t3_/, "") : null;
}

/** Whether a tool is a browser step: T3's preview tools or the `computer` server's. */
export const isComputerTool = (tool: string | null | undefined): tool is string => computerToolOf(tool) !== null;

/** A chat tool item's browser tool: T3's resolved id first, else its raw name; null for any other tool. */
export function computerToolOfItem(item: { readonly t3Tool: string | null; readonly toolName: string | null }): string | null {
  return computerToolOf(item.t3Tool) ?? computerToolOf(item.toolName);
}

/** A tool call that is the computer's confirm: the `computer` server's source, or its name. */
export function isComputerConfirm(toolName: string | null | undefined, sourceKey: string | null | undefined): boolean {
  if (typeof toolName === "string" && COMPUTER_CONFIRM_TOOL.test(toolName)) return true;
  return sourceKey === "mcp:computer" && typeof toolName === "string" && /(?:^|[_.])preview_confirm$/.test(toolName);
}

/** The confirm's summary (the host's own sentence the Bot repeats), one line; never the token. */
export function computerConfirmSummary(input: Readonly<Record<string, unknown>> | null | undefined): string | null {
  const summary = input?.summary;
  if (typeof summary !== "string") return null;
  const line = summary.replace(/\s+/g, " ").trim();
  return line === "" ? null : line.slice(0, 300);
}

/** A provider prompt that is a computer confirm's (Claude's carries its token; Codex's says "MCP"): never shown. */
export function isComputerConfirmPrompt(prompt: string | null | undefined): boolean {
  return typeof prompt === "string" && (/^\s*(?:mcp__computer__|computer\.)preview_confirm\b/.test(prompt) || /\bcomputer MCP server to run tool "preview_confirm"/.test(prompt) || /"token"\s*:\s*"cu_/.test(prompt));
}

/**
 * Whether an approval asks the owner to let the Bot's browser go ahead (CONTRACT M3): its linked
 * call is the `computer` server's confirm, Codex's elicitation is that server's, or the prompt is a
 * confirm's.
 */
export function isComputerConfirmApproval(
  approval: { readonly requestKind: string; readonly prompt: string | null; readonly appName?: string | null; readonly nativeId?: string | null },
  tool: { readonly toolName: string | null; readonly sourceKey: string | null } | null,
): boolean {
  if (tool !== null && isComputerConfirm(tool.toolName, tool.sourceKey)) return true;
  if (approval.requestKind === "mcp-elicitation" && (approval.nativeId === "mcp-elicitation:computer" || approval.appName === "computer")) return true;
  return isComputerConfirmPrompt(approval.prompt);
}

/** The chat screenshot's file name for a tool item (CONTRACT M2: the call's native id, `.jpg`), or null. */
export function computerShotName(nativeId: string | null | undefined): string | null {
  return typeof nativeId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(nativeId) ? `${nativeId}.jpg` : null;
}

/**
 * A tool item's thumbnail (CONTRACT M2): only the `computer` server's `preview_snapshot` asked for
 * an image, named by its native id; null otherwise.
 */
export function computerShotOf(item: { readonly toolName: string | null; readonly nativeId: string | null; readonly input: { readonly kind: string; readonly value?: unknown } }): string | null {
  const match = typeof item.toolName === "string" ? COMPUTER_TOOL_NAME.exec(item.toolName) : null;
  if (match?.[1] !== "preview_snapshot" || item.input.kind !== "object") return null;
  const value = item.input.value as Readonly<Record<string, unknown>> | undefined;
  return value?.includeImage === true ? computerShotName(item.nativeId) : null;
}

/**
 * Where a gated navigate stands: "asked" while the owner's OK is pending, refused, or failed;
 * "allowed" once its confirm went through (the host replayed it). Absent: not gated.
 */
export type NavigateGate = "asked" | "allowed";

/** The acts a confirm can follow: the one it is for is the latest of these before it. */
const ACTS: ReadonlySet<string> = new Set(["preview_navigate", "preview_open", "preview_click", "preview_type", "preview_press", "preview_select"]);

/**
 * The gated navigates of a thread, by item id (computer-use phase 2): a `preview_navigate` whose
 * next act in its run is the computer's `preview_confirm` of an open ("Open <site>? <url>", the
 * host's navigateSummary). The navigate's own output is not in the chat (T3 keeps only ids of a
 * tool's output), so the confirm decides: "allowed" once it completed without an error (the owner
 * allowed it and the host replayed the navigate), else "asked" (waiting, denied, or refused).
 */
export function computerNavigateGates(items: ReadonlyArray<ChatItem>): ReadonlyMap<string, NavigateGate> {
  const gates = new Map<string, NavigateGate>();
  /** Per run: the latest act and whether it is a navigate. */
  const lastAct = new Map<string | null, { readonly id: string; readonly navigate: boolean }>();
  for (const item of items) {
    if (item.kind !== "tool") continue;
    const tool = computerToolOfItem(item);
    if (tool === null) continue;
    if (ACTS.has(tool)) {
      lastAct.set(item.runId, { id: item.id, navigate: tool === "preview_navigate" });
      continue;
    }
    if (tool !== "preview_confirm" || !isComputerConfirm(item.toolName, item.toolSource?.key ?? null)) continue;
    const act = lastAct.get(item.runId);
    const input = item.input.kind === "object" ? item.input.value : {};
    if (act === undefined || !act.navigate || !/^Open \S+\? /.test(computerConfirmSummary(input) ?? "")) continue;
    const allowed = item.status === "completed" && !item.outputFailed;
    gates.set(act.id, allowed ? "allowed" : "asked");
    // A later confirm (the Bot asked again) decides from here on; a newer act starts over.
    if (allowed) lastAct.delete(item.runId);
  }
  return gates;
}

/**
 * A preview tool → a sentence; null for status reads that change nothing. `gate`: a gated
 * navigate's state (computerNavigateGates): "Asked to open example.com" until it is allowed.
 */
export function computerStepText(tool: string, input: Readonly<Record<string, unknown>>, gate: NavigateGate | null = null): string | null {
  const name = computerToolOf(tool) ?? tool.replace(/^t3_/, "");
  const element = target(input);
  switch (name) {
    case "preview_open":
      return siteOf(input.url) ? `Opened ${siteOf(input.url)}` : "Opened a browser tab";
    case "preview_navigate":
      if (gate === "asked") return siteOf(input.url) ? `Asked to open ${siteOf(input.url)}` : "Asked to open a page";
      return siteOf(input.url) ? `Went to ${siteOf(input.url)}` : "Went to a page";
    case "preview_click":
      return element ? `Clicked ${element}` : "Clicked on the page";
    case "preview_type":
      return element ? `Typed into ${element}` : "Typed on the page";
    case "preview_press":
      return typeof input.key === "string" ? `Pressed ${input.key}` : "Pressed a key";
    case "preview_select":
      return element ? `Chose an option in ${element}` : "Chose an option";
    case "preview_hover":
      return element ? `Pointed at ${element}` : null;
    case "preview_drag":
      return "Dragged on the page";
    case "preview_scroll":
      return "Scrolled";
    case "preview_upload":
      return "Uploaded a file";
    case "preview_dialog":
      return "Answered a page dialog";
    case "preview_evaluate":
      return "Ran a script on the page";
    case "preview_wait_for":
      return "Waited for the page";
    case "preview_snapshot":
      return input.includeImage === true ? "Took a screenshot" : "Looked at the page";
    case "preview_confirm": {
      const summary = computerConfirmSummary(input);
      return summary ? `Asked you: ${summary}` : "Asked you before going ahead";
    }
    case "preview_recording_start":
      return "Started recording";
    case "preview_recording_stop":
      return "Stopped recording";
    case "preview_close":
      return "Closed the browser";
    default:
      return null;
  }
}

/** A browser call that failed because its Bot's computer was off: the step row's words. */
export const COMPUTER_OFF_STEP = "Tried to use its computer, which is off";

/**
 * Whether a chat item is a browser call that failed after its Bot's computer was turned off
 * (`offSince`: the launcher's `GET …/computer` `offSince`, null while it is on). Such a call fails
 * one of two ways, and T3 keeps neither text (only that it failed): some Claude versions keep a
 * running session's server, which answers "The computer is off for this Bot."; others (2.1.282,
 * 2.1.312) disconnect it, and the call answers "No such tool available". A call from before Off is not this.
 */
export function computerCallWhileOff(item: ChatItem, offSince: string | null | undefined): boolean {
  if (item.kind !== "tool" || computerToolOfItem(item) === null) return false;
  if (item.status !== "failed" && !item.outputFailed) return false;
  const off = epochOf(offSince);
  const started = epochOf(item.startedAt ?? item.updatedAt);
  return off !== null && started !== null && started >= off;
}

/** The thread's browser steps, oldest first (at most `limit`, the latest). */
export function computerSteps(items: ReadonlyArray<ChatItem>, options: { readonly locale?: string; readonly timeZone?: string; readonly limit?: number } = {}): ReadonlyArray<ComputerStep> {
  const steps: Array<ComputerStep> = [];
  const gates = computerNavigateGates(items);
  for (const item of items) {
    const tool = item.kind === "tool" ? computerToolOfItem(item) : null;
    if (item.kind !== "tool" || tool === null) continue;
    const input = item.input.kind === "object" ? item.input.value : {};
    const text = computerStepText(tool, input, gates.get(item.id) ?? null);
    if (text === null) continue;
    const at = item.startedAt ?? item.updatedAt;
    steps.push({
      id: item.id,
      at,
      time: formatClock(at, options.locale, options.timeZone),
      text,
      failed: item.status === "failed" || item.outputFailed,
      running: item.status === "running" || item.status === "pending",
    });
  }
  return steps.slice(-(options.limit ?? 50));
}

/** When the Bot last used its browser (ISO), or null. */
export function lastComputerActivity(items: ReadonlyArray<ChatItem>): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.kind === "tool" && computerToolOfItem(item) !== null) return item.completedAt ?? item.updatedAt ?? item.startedAt;
  }
  return null;
}

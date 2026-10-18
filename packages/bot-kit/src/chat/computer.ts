/**
 * The computer's action log (mockup: "7:41 Opened portal.northwind.co"): what the Bot did in its
 * browser, from the thread's calls to T3's own preview tools (`preview_open`, `preview_click`, …).
 * Typed text is never repeated (it may be a password): "Typed into the email field". Pure.
 */
import type { ChatItem } from "@open-bots/t3-adapter/types";

import { formatClock } from "./format.ts";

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

/** T3's preview tool → a sentence; null for status reads that change nothing. */
export function computerStepText(tool: string, input: Readonly<Record<string, unknown>>): string | null {
  const name = tool.replace(/^t3_/, "");
  const element = target(input);
  switch (name) {
    case "preview_open":
      return siteOf(input.url) ? `Opened ${siteOf(input.url)}` : "Opened a browser tab";
    case "preview_navigate":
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
      return "Looked at the page";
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

const isComputerTool = (tool: string | null): tool is string => tool !== null && /^(?:t3_)?preview_/.test(tool);

/** The thread's browser steps, oldest first (at most `limit`, the latest). */
export function computerSteps(items: ReadonlyArray<ChatItem>, options: { readonly locale?: string; readonly timeZone?: string; readonly limit?: number } = {}): ReadonlyArray<ComputerStep> {
  const steps: Array<ComputerStep> = [];
  for (const item of items) {
    if (item.kind !== "tool" || !isComputerTool(item.t3Tool)) continue;
    const input = item.input.kind === "object" ? item.input.value : {};
    const text = computerStepText(item.t3Tool, input);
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
    if (item.kind === "tool" && isComputerTool(item.t3Tool)) return item.completedAt ?? item.updatedAt ?? item.startedAt;
  }
  return null;
}

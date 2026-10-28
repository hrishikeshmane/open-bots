/**
 * The count of Bots that need you, everywhere the app can show it (docs/hld/phone-loop.md §5.5):
 * the tab title ("(2) OpenBots"), a dot on the favicon, and the installed app's icon badge
 * (`navigator.setAppBadge`, where the browser has it). The service worker sets the icon badge from
 * each push too; this keeps it right while the app is open.
 */
import { needsYouCount } from "@open-bots/bot-kit/notify";
import { needsYou } from "@open-bots/bot-kit/status";
import type { AttentionInput } from "@open-bots/t3-adapter/types";

import { APP_NAME } from "../../app/version";

/**
 * Bots that need you, one each, by bot-kit status `needsYou` (the launcher's badge, the push title
 * and the digest use the same rule): one of its chats waits on a request, a handoff or an answer
 * waits for your tap (`handoffWaiting`, from the ledger: bot-kit handoffs `botsWaitingOnOwner`), a
 * channel message is held for you (`held`, by Bot), or its last reply handed back within a day
 * (`handBackAt`).
 */
export function botsNeedingYou(
  records: ReadonlyArray<{ readonly slug: string; readonly project: { readonly id: string } | null; readonly homeThread: AttentionInput | null }>,
  threads: ReadonlyArray<AttentionInput & { readonly projectId: string }>,
  handoffWaiting: ReadonlySet<string> = new Set(),
  more: { readonly now?: number; readonly held?: ReadonlyMap<string, number>; readonly handBackAt?: (slug: string) => number | null } = {},
): number {
  const byProject = new Map<string, Array<AttentionInput>>();
  for (const thread of threads) byProject.set(thread.projectId, [...(byProject.get(thread.projectId) ?? []), thread]);
  const now = more.now ?? Date.now();
  return records.filter((record) => {
    const mine = record.project ? (byProject.get(record.project.id) ?? []) : [];
    const cards = needsYouCount(mine.length > 0 ? mine : record.homeThread ? [record.homeThread] : []);
    return needsYou({ cards, handoffs: handoffWaiting.has(record.slug) ? 1 : 0, heldMessages: more.held?.get(record.slug) ?? 0, handBackAt: more.handBackAt?.(record.slug) ?? null }, now);
  }).length;
}

/** "(2) OpenBots", or the plain name at zero. */
export function badgeTitle(count: number, base = APP_NAME): string {
  return count > 0 ? `(${count > 99 ? "99+" : count}) ${base}` : base;
}

// The favicon's own colours (public/favicon.svg): an image, not a style, so no theme tokens here.
const FACE = '<rect width="64" height="64" rx="18" fill="#7c6cf2"/><circle cx="24" cy="30" r="5" fill="#fff"/><circle cx="40" cy="30" r="5" fill="#fff"/><path d="M22 42c6 5 14 5 20 0" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/>';

/** The favicon (public/favicon.svg) with a dot in `color` at its corner, as a data URL. */
export function badgedFavicon(color: string): string {
  const safe = /^#[0-9a-f]{3,8}$|^rgba?\([\d.,\s%]+\)$/i.test(color.trim()) ? color.trim() : "#e08a00";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${FACE}<circle cx="52" cy="12" r="11" fill="${safe}" stroke="#fff" stroke-width="3"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

let plainIcon: string | null = null;

/** Applies the count to the title, the favicon and the app badge. */
export function applyBadge(count: number): void {
  if (typeof document === "undefined") return;
  document.title = badgeTitle(count);
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (link) {
    plainIcon ??= link.href;
    if (count > 0) {
      const warning = getComputedStyle(document.documentElement).getPropertyValue("--warning").trim();
      link.href = badgedFavicon(warning || "#e08a00");
    } else {
      link.href = plainIcon;
    }
  }
  const nav = navigator as Navigator & { setAppBadge?: (count?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  if (count > 0) void nav.setAppBadge?.(count).catch(() => undefined);
  else void nav.clearAppBadge?.().catch(() => undefined);
}

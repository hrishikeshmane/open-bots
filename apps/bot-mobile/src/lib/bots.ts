/**
 * The active host's Bots for the list (pure join + a small React hook). The data is bot-web's, read
 * the way a phone may: the launcher's listing (`GET /v1/bots`) and each Bot's bot.json through the
 * launcher (`GET /v1/bots/:id/spec`: a phone's server session can't read files), joined with the
 * server's live shell by bot-kit `joinBotRecords`; each row's status and line are bot-kit roster's
 * (`deriveAttention`, `rosterStatus`, `statusLine`, `statusWord`, `activityAt`), so the phone says
 * what bot-web's phone rows say.
 */
import { joinBotRecords, type BotRecord, type DirectoryListing } from "@open-bots/bot-kit/bots";
import type { ControlClient } from "@open-bots/bot-kit/control";
import type { BotAvatar } from "@open-bots/bot-kit/domain";
import { activityAt, deriveAttention, displayName, rosterStatus, statusLine, statusWord, type RosterStatus, type RosterThread } from "@open-bots/bot-kit/roster";
import type { ShellView, ThreadPreview } from "@open-bots/t3-adapter";

export interface BotRow {
  readonly slug: string;
  readonly name: string;
  readonly avatar: BotAvatar | null;
  readonly homeThreadId: string | null;
  readonly status: RosterStatus;
  /** "Working", "Approval", "Question", "Failed", or null (the row shows its time). */
  readonly word: string | null;
  readonly line: string;
  /** Last activity (epoch ms), for the order and the row's time. */
  readonly at: number | null;
}

const byRecency = (a: BotRow, b: BotRow) => (b.at ?? 0) - (a.at ?? 0) || a.name.localeCompare(b.name);

/**
 * The revision a home chat's preview is good for (bot-web roster/previews.ts `previewRevision`):
 * its latest finished run and the request it waits on.
 */
export const previewRevision = (thread: { readonly latestRunCompletedAt: string | null; readonly pendingRuntimeRequest: { readonly id: string } | null }) =>
  `${thread.latestRunCompletedAt ?? "none"}|${thread.pendingRuntimeRequest?.id ?? ""}`;

/**
 * One row per listed Bot with a T3 project (deleted or hidden ones are left out), newest first.
 * `previews`: each home chat's newest message (`t3.thread.fetchPreview`, by thread id), which the
 * shell rows don't carry; a row without one yet says what the shell knows.
 */
export function botRows(records: ReadonlyArray<BotRecord>, previews: ReadonlyMap<string, ThreadPreview | null> = new Map()): ReadonlyArray<BotRow> {
  return records
    .filter((record) => record.project !== null && record.state?.placement?.hidden !== true)
    .map((record) => {
      const home = record.homeThread;
      const preview = home === null ? undefined : previews.get(home.id);
      // As bot-web's roster model: the preview's message and what the pending request is about.
      const thread = (home === null
        ? null
        : {
            ...home,
            ...(preview === undefined ? {} : { lastMessage: preview === null ? null : { messageId: preview.messageId, role: preview.role, text: preview.text, fromUser: preview.fromUser } }),
            pendingDetail: preview?.pending ?? null,
          }) as unknown as RosterThread | null;
      const attention = deriveAttention(thread);
      const status = rosterStatus(attention);
      return {
        slug: record.slug,
        name: displayName(record.spec?.name ?? "") || record.slug,
        avatar: record.spec?.avatar ?? null,
        homeThreadId: record.homeThread?.id ?? null,
        status,
        word: statusWord(status, thread?.pendingRuntimeRequest?.kind ?? null),
        line: statusLine(thread, attention),
        at: activityAt(thread),
      };
    })
    .toSorted(byRecency);
}

/** The join (bot-kit), with bot.json contents from `specs` (slug → contents). */
export function joinBots(listing: DirectoryListing, shell: Pick<ShellView, "projects" | "threads">, specs: ReadonlyMap<string, string>): ReadonlyArray<BotRecord> {
  return joinBotRecords({ listing, projects: shell.projects, threads: shell.threads, specFor: ({ slug }) => specs.get(slug) ?? null });
}

/** Every listed Bot's bot.json (`GET /v1/bots/:id/spec`), read once per Bot and bot.json digest. */
export async function readSpecs(
  control: ControlClient,
  listing: DirectoryListing,
  cache: Map<string, { readonly digest: string | null; readonly contents: string }>,
): Promise<ReadonlyMap<string, string>> {
  await Promise.all(
    listing.bots.map(async (entry) => {
      const digest = ((entry.state as { generated?: Record<string, string> } | null)?.generated?.["bot.json"] ?? null) as string | null;
      const known = cache.get(entry.botId);
      if (known !== undefined && known.digest === digest) return;
      const spec = await control.botSpec(entry.botId);
      if (spec.ok) cache.set(entry.botId, { digest, contents: spec.value.contents });
    }),
  );
  return new Map([...cache].map(([slug, entry]) => [slug, entry.contents]));
}

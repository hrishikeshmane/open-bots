/**
 * The active host's Bots for the list, as bot-web's roster (features/roster/useRoster.ts and model.ts
 * `toRosterInput`, smaller: no handoffs, run blockers or sign-in names). The data is read the way a
 * phone may: the launcher's listing (`GET /v1/bots`) and each Bot's bot.json through the launcher
 * (`GET /v1/bots/:id/spec`: a phone's server session can't read files), joined with the server's
 * live shell by bot-kit `joinBotRecords`, then bot-kit roster's `buildRosterView`: the same rows,
 * sections, status, words and lines bot-web's phone home shows.
 */
import { joinBotRecords, type BotRecord, type DirectoryListing } from "@open-bots/bot-kit/bots";
import type { ControlClient } from "@open-bots/bot-kit/control";
import { buildRosterView, phoneSections, showsSectionHeadings, type RosterBotInput, type RosterRow, type RosterSectionView, type RosterThread, type RosterView } from "@open-bots/bot-kit/roster";
import type { ShellView, ThreadPreview } from "@open-bots/t3-adapter";

export type BotRow = RosterRow;

/**
 * The revision a home chat's preview is good for (bot-web roster/previews.ts `previewRevision`):
 * its latest finished run and the request it waits on.
 */
export const previewRevision = (thread: { readonly latestRunCompletedAt: string | null; readonly pendingRuntimeRequest: { readonly id: string } | null }) =>
  `${thread.latestRunCompletedAt ?? "none"}|${thread.pendingRuntimeRequest?.id ?? ""}`;

/** A record as the roster takes it (bot-web model.ts `toRosterInput`, without first-run lines or Codex failures). */
function toRosterInput(record: BotRecord, preview: ThreadPreview | null | undefined): RosterBotInput {
  const placement = record.state?.placement;
  const home = record.homeThread;
  const thread =
    home === null
      ? null
      : ({
          ...home,
          ...(preview === undefined ? {} : { lastMessage: preview === null ? null : { messageId: preview.messageId, role: preview.role, text: preview.text, fromUser: preview.fromUser } }),
          pendingDetail: preview?.pending ?? null,
        } as unknown as RosterThread);
  return {
    slug: record.slug,
    name: record.spec?.name ?? record.slug,
    label: placement?.label ?? null,
    avatar: record.spec ? { shape: record.spec.avatar.shape, color: record.spec.avatar.color, glyph: record.spec.avatar.glyph ?? null } : null,
    placement: { section: placement?.section ?? null, pinned: placement?.pinned ?? false, hidden: placement?.hidden ?? false },
    thread,
    primary: record.state?.primary === true,
  };
}

/** The roster: every listed Bot with a T3 project (deleted ones are left out), in bot-web's sections and order. */
export function botRoster(records: ReadonlyArray<BotRecord>, previews: ReadonlyMap<string, ThreadPreview | null> = new Map()): RosterView {
  return buildRosterView(records.filter((record) => record.project !== null).map((record) => toRosterInput(record, record.homeThread === null ? undefined : previews.get(record.homeThread.id))));
}

/** The phone home's list: its sections, with headings only when the owner made sections. */
export function botSections(view: RosterView): { readonly sections: ReadonlyArray<RosterSectionView>; readonly headings: boolean } {
  return { sections: phoneSections(view), headings: showsSectionHeadings(view) };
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

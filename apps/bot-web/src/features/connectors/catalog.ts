/**
 * The Connect apps catalog as sections (Grok's Connect Apps): what the grid shows for a search and a
 * category pill. Every app shows under one heading only.
 *
 *   all, no search   "Recommended for you", then one section per category (4 apps, "View all");
 *                    a catalog of 8 apps or fewer is a single "All apps" list instead. `pinned`:
 *                    the Recommended the grid opened with, so an app you connect there stays
 *                    where you clicked it (it would otherwise leave Recommended at once)
 *   a category       that category, every app
 *   a search         the matches in the chosen category, best first
 *
 * And the Manage view's installed list, and the skills a search finds.
 */
import { APP_GROUPS, cardLine, connectedCards, filterCards, groupLabel, MORE_GROUPS, recommendedCards, type AppCard, type AppGroupId } from "@open-bots/bot-kit/connectors";

export type CatalogSectionId = "recommended" | "all" | "results" | AppGroupId;

export interface CatalogSection {
  readonly id: CatalogSectionId;
  readonly title: string;
  readonly cards: ReadonlyArray<AppCard>;
  /** "View all" picks this category's pill (null: the section already shows every app it has). */
  readonly viewAll: AppGroupId | null;
}

/** Apps a category section shows before "View all". */
export const SECTION_CAP = 4;
/** Up to this many apps, the catalog is one list (sections would only repeat it). */
export const ONE_LIST_MAX = 8;

const GROUP_ORDER: ReadonlyArray<AppGroupId> = [...APP_GROUPS, ...MORE_GROUPS].map((group) => group.id);

export function catalogSections(cards: ReadonlyArray<AppCard>, { query = "", group = "all", pinned }: { readonly query?: string; readonly group?: AppGroupId | "all"; readonly pinned?: ReadonlyArray<string> | null } = {}): ReadonlyArray<CatalogSection> {
  if (query.trim().length > 0) {
    const found = filterCards(cards, { query, group });
    // None found: no "0 apps" heading over the line that says so.
    return [{ id: "results", title: found.length === 0 ? "" : `${found.length} ${found.length === 1 ? "app" : "apps"}`, cards: found, viewAll: null }];
  }
  if (group !== "all") return [{ id: group, title: groupLabel(group), cards: filterCards(cards, { group }), viewAll: null }];
  if (cards.length <= ONE_LIST_MAX) return cards.length === 0 ? [] : [{ id: "all", title: "All apps", cards: filterCards(cards), viewAll: null }];
  const recommended = pinned ? pinned.flatMap((key) => cards.filter((card) => card.key === key)) : recommendedCards(cards);
  const picked = new Set(recommended.map((card) => card.key));
  const rest = filterCards(cards.filter((card) => !picked.has(card.key)));
  const sections: Array<CatalogSection> = recommended.length > 0 ? [{ id: "recommended", title: "Recommended for you", cards: recommended, viewAll: null }] : [];
  for (const id of GROUP_ORDER) {
    const inGroup = rest.filter((card) => card.group === id);
    if (inGroup.length === 0) continue;
    sections.push({ id, title: groupLabel(id), cards: inGroup.slice(0, SECTION_CAP), viewAll: inGroup.length > SECTION_CAP ? id : null });
  }
  return sections;
}

/** The categories that have apps, in pill order: a pill never leads to an empty list. */
export function groupsWithApps(cards: ReadonlyArray<AppCard>): ReadonlySet<AppGroupId> {
  return new Set(cards.map((card) => card.group));
}

/** Manage: the installed apps (signed out first) and the line under each ("alex@example.com · 12 actions"). */
export function installedApps(cards: ReadonlyArray<AppCard>): ReadonlyArray<AppCard> {
  return connectedCards(cards);
}

export function installedLine(card: AppCard): string {
  if (card.state !== "connected" && card.state !== "no_sign_in") return cardLine(card);
  const accounts = card.app?.accounts ?? [];
  const tools = card.app?.tools.length ?? 0;
  const who = accounts.length === 0 ? null : accounts.length === 1 ? (accounts[0]?.label ?? null) : `${accounts.length} accounts`;
  const actions = tools === 0 ? null : `${tools} ${tools === 1 ? "action" : "actions"}`;
  const parts = [who, actions].filter((part): part is string => part !== null && part !== "");
  return parts.length > 0 ? parts.join(" · ") : cardLine(card);
}

/** Installed apps Manage shows before "Show all". */
export const INSTALLED_CAP = 6;

export interface SkillView {
  readonly name: string;
  readonly description: string | null;
}

/** OpenBots' own skills (every Bot has them): never listed as the owner's. */
const OWN_SKILL = /^openbots-/;

/** The owner's skills from every provider, once each, A–Z. */
export function ownerSkills(lists: ReadonlyArray<ReadonlyArray<SkillView> | undefined>): ReadonlyArray<SkillView> {
  const byName = new Map<string, SkillView>();
  for (const list of lists) for (const skill of list ?? []) if (!OWN_SKILL.test(skill.name) && !byName.has(skill.name)) byName.set(skill.name, skill);
  return [...byName.values()].toSorted((a, b) => a.name.localeCompare(b.name));
}

const fold = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Skills a search finds by name or description (none for an empty search). */
export function searchSkills(skills: ReadonlyArray<SkillView>, query: string): ReadonlyArray<SkillView> {
  const needle = fold(query.trim());
  if (needle.length === 0) return [];
  return skills.filter((skill) => fold(skill.name).includes(needle) || fold(skill.description ?? "").includes(needle));
}

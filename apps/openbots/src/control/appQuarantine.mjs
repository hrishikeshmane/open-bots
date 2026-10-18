// App slugs held back from every Bot (review r-m10 finding 1): an app Executor made under a slug a
// Bot's saved grant already names, that OpenBots then failed to delete again. Grants name apps by
// slug, so until the owner removes it in Executor, that slug reaches no Bot:
//   - grants.mjs installs each Bot's grant without it (its saved allowlist keeps it, so clearing
//     the quarantine gives it back unchanged);
//   - every ensure pauses a Bot whose installed entry still carries it (botsSettings.mjs, like an
//     imported Bot above its cap: no pin, no rules), so a refresh that failed still fails closed.
// <state>/control/app-quarantine.json (0600, in the control dir Bots are denied):
//   { version: 1, slugs: { <slug>: { appId, name, known, at } } }  (`known`: apps on the slug before it)
import { readManaged, removeManaged, writeManaged } from "./fsguard.mjs";

export const QUARANTINE_FILE = "app-quarantine.json";
const SLUG = /^[a-z0-9][a-z0-9_-]{0,127}$/;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The quarantined slugs, `{ <slug>: { appId, name, at } }`. A file that can't be read or parsed is
 * an error (never "none"): the callers fail closed on it.
 */
export function readQuarantine(paths) {
  const raw = readManaged(paths.controlDir, [QUARANTINE_FILE], { maxBytes: 256 * 1024 });
  if (raw === null) return {};
  const value = JSON.parse(raw.toString("utf8"));
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.slugs)) throw new Error(`${QUARANTINE_FILE} is not { version: 1, slugs }`);
  return value.slugs;
}

/** The quarantine as a Set of slugs; an unreadable file holds back every slug (`null`: all). */
export function quarantinedSlugs(paths) {
  try {
    return new Set(Object.keys(readQuarantine(paths)));
  } catch {
    return null;
  }
}

export function quarantineSlug(paths, slug, { appId, name, known = [] }) {
  if (!SLUG.test(slug)) throw new Error(`not an app slug: ${slug}`);
  // An unreadable file already holds back every slug: never overwrite it with this one (round 2).
  const slugs = readQuarantine(paths);
  slugs[slug] = { appId: String(appId), name: String(name).slice(0, 120), known: known.map(String).slice(0, 20), at: new Date().toISOString() };
  writeManaged(paths.controlDir, [QUARANTINE_FILE], `${JSON.stringify({ version: 1, slugs }, null, 2)}\n`);
  return slugs[slug];
}

export function releaseSlug(paths, slug) {
  const slugs = readQuarantine(paths);
  if (!(slug in slugs)) return false;
  delete slugs[slug];
  if (Object.keys(slugs).length === 0) removeManaged(paths.controlDir, [QUARANTINE_FILE]);
  else writeManaged(paths.controlDir, [QUARANTINE_FILE], `${JSON.stringify({ version: 1, slugs }, null, 2)}\n`);
  return true;
}

/** A grant's apps without the quarantined ones (all of them, while the file can't be read). */
export function withoutQuarantined(paths, apps) {
  const held = quarantinedSlugs(paths);
  return held === null ? [] : apps.filter((app) => !held.has(app.slug));
}

/** Why an installed grant is paused for the quarantine, or null (botsSettings.mjs' ensure). */
export function quarantineViolation(paths, installedApps) {
  const held = quarantinedSlugs(paths);
  if (held === null) return installedApps.length > 0 ? `${QUARANTINE_FILE} can't be read` : null;
  const hit = installedApps.filter((app) => held.has(app.slug)).map((app) => app.slug);
  return hit.length > 0 ? `${hit.join(", ")} is held back: another app took its name in Executor and OpenBots couldn't remove it` : null;
}

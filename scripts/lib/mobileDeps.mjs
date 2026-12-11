// apps/bot-mobile uses the versions T3's mobile app pins, for every library both use
// (apps/bot-mobile/SYNC.md). Two of them are T3's own patched tarballs, named by file: T3 renames
// them whenever it re-patches, and pnpm resolves every workspace manifest, installed or not, so one
// stale name fails every install at the new commit. `npm run t3:bump` calls this after it moves
// vendor/t3code, and scripts/test/toolchain.test.mjs checks the committed manifest against the pin.
const SECTIONS = ["dependencies", "devDependencies"];

/** T3's `file:deps/<tarball>` as bot-mobile reads it, through the overlay mount beside apps/mobile. */
const ours = (version) => (version.startsWith("file:deps/") ? `file:../mobile/${version.slice("file:".length)}` : version);

/** `[{ name, from, to }]`: bot-mobile's libraries whose version is not the one T3's mobile app pins. */
export function mobileVersionDrift(manifest, theirs) {
  const pinned = { ...theirs.devDependencies, ...theirs.dependencies };
  return SECTIONS.flatMap((section) =>
    Object.entries(manifest[section] ?? {})
      .filter(([name, version]) => pinned[name] !== undefined && ours(pinned[name]) !== version)
      .map(([name, version]) => ({ name, from: version, to: ours(pinned[name]) })),
  );
}

/**
 * bot-mobile's package.json text with each drifted version replaced, the rest of the file as it is
 * (its layout is hand-kept). Throws when a `"name": "version"` pair is not there exactly once.
 */
export function followMobileVersions(text, theirs) {
  const changes = mobileVersionDrift(JSON.parse(text), theirs);
  let next = text;
  for (const { name, from, to } of changes) {
    const pair = `${JSON.stringify(name)}: ${JSON.stringify(from)}`;
    if (next.split(pair).length !== 2) throw new Error(`apps/bot-mobile/package.json: expected ${pair} exactly once`);
    next = next.replace(pair, `${JSON.stringify(name)}: ${JSON.stringify(to)}`);
  }
  return { text: next, changes };
}

// The TypeScript the launcher shares with bot-web (bot-kit, the adapter, connectors-mcp), one name
// each. In a checkout every one loads from its source under Node's type stripping; in
// the release package (scripts/pack.mjs) from dist/kit/<name>.mjs, each bundled on its own with
// everything it imports. One list, so the package bundles exactly what the launcher loads
// (test/kit.test.mjs checks no loader names a source path of its own).
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { APP_DIR, REPO_ROOT } from "./paths.mjs";

/** Kit name -> its source, relative to the checkout. */
export const KIT_ENTRIES = Object.freeze({
  "bot-kit/limits": "packages/bot-kit/src/limits/index.ts",
  "bot-kit/routines/outcome": "packages/bot-kit/src/routines/outcome.ts",
  "bot-kit/routines/clock": "packages/bot-kit/src/routines/clock.ts",
  "bot-kit/routines/catchUp": "packages/bot-kit/src/routines/catchUp.ts",
  "bot-kit/routines/waits": "packages/bot-kit/src/routines/waits.ts",
  // Cards declined while nobody was there (control/awayDecline.mjs): the note, its id, what a card asks.
  "bot-kit/routines/away": "packages/bot-kit/src/routines/away.ts",
  "bot-kit/bots/refresh": "packages/bot-kit/src/bots/refresh.ts",
  "bot-kit/handoffs": "packages/bot-kit/src/handoffs/index.ts",
  // The fallback switch (limits/fallbackWorker.mjs): the plan, candidates, going back, the note.
  "bot-kit/fallback": "packages/bot-kit/src/fallback/index.ts",
  "bot-kit/rooms": "packages/bot-kit/src/rooms/index.ts",
  "bot-kit/domain/room": "packages/bot-kit/src/domain/room.ts",
  "bot-kit/bots/directory": "packages/bot-kit/src/bots/directory.ts",
  // "Describe a Bot" (control/draftsApi.mjs): the prompt and the text's limits.
  "bot-kit/bots/describe": "packages/bot-kit/src/bots/describe.ts",
  // `openbots sign` (signCli.mjs): the canonical spec and the SSHSIG check.
  "bot-kit/bots/signature": "packages/bot-kit/src/bots/signature.ts",
  "bot-kit/notify": "packages/bot-kit/src/notify/index.ts",
  // Per-Bot permission levels (control/permissions.mjs, the answerer's level path): the table.
  "bot-kit/permissions": "packages/bot-kit/src/permissions/index.ts",
  // `openbots status --bots` (control/statusDigest.mjs): the digest and its words.
  "bot-kit/status": "packages/bot-kit/src/status/index.ts",
  "bot-kit/chat/waiting": "packages/bot-kit/src/chat/waiting.ts",
  "bot-kit/chat/connectors": "packages/bot-kit/src/chat/connectors.ts",
  "bot-kit/chat/drafts": "packages/bot-kit/src/chat/drafts.ts",
  "bot-kit/chat/destination": "packages/bot-kit/src/chat/destination.ts",
  "bot-kit/connectors/access": "packages/bot-kit/src/connectors/access.ts",
  // Event triggers (events/): the read allowlist, the matchers, the cursor and the words.
  "bot-kit/events": "packages/bot-kit/src/events/index.ts",
  // The morning brief and check-ins (proactive/): the owner's day, the facts, the silence rule, the words.
  "bot-kit/proactive": "packages/bot-kit/src/proactive/index.ts",
  // Channels (channels/): the envelope, the frame, the reply's render, pairing, the session clock, the manifests.
  "bot-kit/channels": "packages/bot-kit/src/channels/index.ts",
  // Every credential pattern (the one list): the token checks and redaction in channels/ and logRedact.mjs.
  "bot-kit/secrets": "packages/bot-kit/src/secrets/index.ts",
  // Bring in from Claude Code and Codex (control/importReader.mjs, importApi.mjs): the scan, the role files, the caps.
  "bot-kit/importer/read": "packages/bot-kit/src/importer/read.ts",
  "bot-kit/importer/types": "packages/bot-kit/src/importer/types.ts",
  // The MEMORY.md lines a note adds and Undo takes back (control/importApi.mjs).
  "bot-kit/importer/plan": "packages/bot-kit/src/importer/plan.ts",
  "t3-adapter/script": "packages/t3-adapter/src/script.ts",
  "t3-adapter/policy": "packages/t3-adapter/src/policy.ts",
  // "Allow edits this session" kept by the launcher (control/handAllows.mjs): what a grant is and when it ends.
  "t3-adapter/editGrant": "packages/t3-adapter/src/editGrant.ts",
  "t3-adapter/delivery": "packages/t3-adapter/src/delivery.ts",
  "t3-adapter/botsInstance": "packages/t3-adapter/src/botsInstance.ts",
  // The codex-bots instance's hardened entry (control/providerPickup.mjs registers it once Codex is found).
  "t3-adapter/codexBots": "packages/t3-adapter/src/codexBots.ts",
  // What T3 starts a provider's CLI with (control/codexBotsConfig.mjs codexEnvironment runs the same `codex`).
  "t3-adapter/providerEnv": "packages/t3-adapter/src/providerEnv.ts",
  // T3's QR encoder through the adapter (remote/qr.mjs: `openbots url`'s terminal QR code).
  "t3-adapter/shared/qrCode": "packages/t3-adapter/src/shared/qrCode.ts",
  // Run as its own process (Executor's connectors adapter), never imported by the launcher.
  "connectors-mcp/cli": "packages/connectors-mcp/src/cli.ts",
  // Drafts edited in place (control/draftEdits.mjs): the record, its key and the editable fields, as the adapter reads them.
  "connectors-mcp/edits": "packages/connectors-mcp/src/edits.ts",
});

/** Data files the launcher reads from the same sources (copied as they are into dist/kit/<name>). */
export const KIT_ASSETS = Object.freeze({
  "bot-kit/domain/limits.json": "packages/bot-kit/src/domain/limits.json",
});

/** Where the release package keeps the bundles, and their manifest (names, sha256, sources). */
export const KIT_DIR = path.join(APP_DIR, "dist", "kit");
export const KIT_MANIFEST = "manifest.json";

/**
 * Whether this launcher is the release package (its bundled kits are there) rather than a
 * checkout. Decided once, by the manifest scripts/pack.mjs writes last.
 */
export const PACKAGED = fs.existsSync(path.join(KIT_DIR, KIT_MANIFEST));

/** The bundle's file for `name` (inside `kitDir`). */
export const bundledKitFile = (name, kitDir = KIT_DIR) => path.join(kitDir, ...`${name}.mjs`.split("/"));

/** The file the launcher loads (or runs) for kit `name`: its bundle in the package, its source in a checkout. */
export function kitFile(name, { packaged = PACKAGED, kitDir = KIT_DIR, repoRoot = REPO_ROOT } = {}) {
  const source = KIT_ENTRIES[name];
  if (source === undefined) throw new Error(`internal: no kit named ${JSON.stringify(name)} (kit.mjs KIT_ENTRIES)`);
  return packaged ? bundledKitFile(name, kitDir) : path.join(repoRoot, ...source.split("/"));
}

/** The file of data asset `name` (KIT_ASSETS): its copy in the package, its source in a checkout. */
export function kitAssetFile(name, { packaged = PACKAGED, kitDir = KIT_DIR, repoRoot = REPO_ROOT } = {}) {
  const source = KIT_ASSETS[name];
  if (source === undefined) throw new Error(`internal: no kit asset named ${JSON.stringify(name)} (kit.mjs KIT_ASSETS)`);
  return packaged ? path.join(kitDir, ...name.split("/")) : path.join(repoRoot, ...source.split("/"));
}

/** `import()` of kit `name`, cached by the module system. */
export const importKit = (name) => import(pathToFileURL(kitFile(name)).href);

const require = createRequire(import.meta.url);
/**
 * Kit `name` at once, for a caller that can't wait: the same module `importKit` gives. Only for a
 * small one without a top-level await. Call it where the kit is used, never as a file loads: a
 * checkout's adapter kits need its installed packages, and `openbots stop`, `status` and `--help`
 * work without them.
 */
export const requireKit = (name) => require(kitFile(name));

/** The web app the launcher serves by default: the package's `web/`, or the checkout's built bot-web. */
export const DEFAULT_WEB_ROOT = PACKAGED ? path.join(APP_DIR, "web") : path.join(REPO_ROOT, "apps", "bot-web", "dist");

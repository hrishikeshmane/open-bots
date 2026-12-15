// The desktop app's copy of bot-kit's reserved Bot addresses (apps/desktop/src/botPath.mjs) stays
// equal to bot-kit's (packages/bot-kit/src/domain/slug.ts): the app is installed in its own folder
// and imports nothing of the repo's, so a word added to one list must be added to the other.
import assert from "node:assert/strict";
import { test } from "node:test";

import { RESERVED_SEGMENTS as desktopReserved, botPath } from "../../apps/desktop/src/botPath.mjs";
import { RESERVED_SEGMENTS, slugSegmentOf } from "../../packages/bot-kit/src/domain/slug.ts";

test("the desktop app reserves the same page names as bot-kit, and spells every address the same way", () => {
  assert.deepEqual([...desktopReserved].sort(), [...RESERVED_SEGMENTS].sort());
  for (const slug of [...RESERVED_SEGMENTS, "ana", "news", "New", "SETTINGS", "chief-of-staff", "a1"]) {
    assert.equal(botPath(slug), `/bots/${encodeURIComponent(slugSegmentOf(slug))}`, slug);
  }
});

// scripts/qa/fixtures/allowCard.ts: a card somebody else answered first is "already settled" only
// for the server's own words about that card, and only when the launcher's records name who did it.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { recordTerminalAnswer } from "../../apps/openbots/src/control/closers.mjs";
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { recordLevelUse } from "../../apps/openbots/src/control/permissions.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { allowCard, settledBy } from "../qa/fixtures/allowCard.ts";

describe("allowCard", () => {
  let state;
  let paths;
  const card = (requestId) => ({ state, botId: "scout", threadId: "thread-1", requestId });
  const refused = (message) => () => Promise.reject(new Error(message));
  before(() => {
    state = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-allow-card-")));
    paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { env: {} });
    fs.mkdirSync(paths.controlDir, { recursive: true, mode: 0o700 });
    recordLevelUse(paths, { botId: "scout", level: "important", action: "shell", threadId: "thread-1", requestId: "req-level", summary: null });
    recordTerminalAnswer(paths, { botId: "scout", threadId: "thread-1", requestId: "req-terminal", decision: "accept", sent: true });
  });
  after(() => fs.rmSync(state, { recursive: true, force: true }));

  it("says the script did it when its answer was taken", async () => {
    assert.equal(await allowCard(card("req-level"), async () => {}), "script");
  });

  it("names who the launcher's records say was first", async () => {
    assert.equal(await allowCard(card("req-level"), refused("Runtime request req-level is resolved.")), "level:important, just before this script");
    assert.equal(await allowCard(card("req-terminal"), refused("Runtime request req-terminal is resolved.")), "terminal, just before this script");
    assert.equal(settledBy(card("req-none")), null);
    assert.equal(settledBy({ ...card("req-level"), botId: "another" }), null);
  });

  it("throws when the records name nobody", async () => {
    await assert.rejects(allowCard(card("req-none"), refused("Runtime request req-none is resolved.")), /answered by nobody the launcher knows of/);
  });

  it("throws every other refusal, word for word", async () => {
    for (const message of ["Runtime request req-level is expired.", "Runtime request req-level is cancelled.", "Runtime request req-level was not found.", "Runtime request req-other is resolved.", "It said: Runtime request req-level is resolved.", "socket closed"]) {
      await assert.rejects(allowCard(card("req-level"), refused(message)), { message });
    }
  });
});

// The launcher's own server session (limits/t3.mjs launcherSession, behind serverGuard.mjs
// guardedSession): minted and revoked with the server's CLI without holding the launcher's thread,
// one mint for every caller waiting at once, and a session withdrawn while it was being made is
// revoked and handed to nobody.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { cachedSession, launcherSession } from "../src/limits/t3.mjs";
import { guardedSession, ServerNotOurs } from "../src/serverGuard.mjs";
import { scratchDir } from "./scratch.mjs";

const root = fs.realpathSync(scratchDir("openbots-launcher-session-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

let rigs = 0;
/**
 * A stand-in for the server's CLI that waits for a mark this process writes from a timer: a run
 * that holds the launcher's thread never sees it, gives up after 5 s and fails. Each run is logged
 * with its first three words; an issue prints a session numbered by the runs so far.
 */
function standInCli() {
  const dir = path.join(root, `rig-${(rigs += 1)}`);
  const t3Home = path.join(dir, "t3home");
  fs.mkdirSync(t3Home, { recursive: true });
  const mark = path.join(dir, "mark");
  const calls = path.join(dir, "calls");
  const command = path.join(dir, "t3");
  fs.writeFileSync(
    command,
    `#!/bin/sh
echo "$1 $2 $3 $4" >> '${calls}'
i=0
while [ ! -f '${mark}' ]; do i=$((i+1)); [ $i -gt 500 ] && { echo "no mark: the launcher's thread was held" >&2; exit 1; }; sleep 0.01; done
n=$(wc -l < '${calls}' | tr -d ' ')
[ "$3" = issue ] && echo "{\\"token\\":\\"tok-$n\\",\\"sessionId\\":\\"sess-$n\\",\\"expiresAt\\":\\"2099-01-01T00:00:00.000Z\\"}"
exit 0
`,
    { mode: 0o700 },
  );
  let timer = null;
  return {
    t3: { command, env: { PATH: process.env.PATH }, t3Home },
    file: path.join(dir, "launcher-t3-session.json"),
    calls: () => (fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n") : []),
    /** The launcher's thread is free: the mark appears 20 ms after a timer can run. */
    free() {
      timer = setInterval(() => {
        if (!fs.existsSync(mark)) fs.writeFileSync(mark, "");
      }, 20);
    },
    stop: () => clearInterval(timer),
  };
}

/** Waits for `test()` by polling with timers (the thread stays free), failing by name after 10 s. */
async function until(what, test) {
  const end = Date.now() + 10_000;
  while (!test()) {
    if (Date.now() > end) throw new Error(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("the launcher's server session", () => {
  it("mints with the server's CLI off the launcher's thread, and callers waiting at once share that one mint", async () => {
    const cli = standInCli();
    cli.free();
    try {
      const session = launcherSession(cli.t3, { file: cli.file });
      const tokens = await Promise.all([session.token(), session.token(), session.token()]);
      assert.deepEqual(tokens, ["tok-1", "tok-1", "tok-1"]);
      assert.deepEqual(cli.calls(), ["auth session issue --json"], "one run of the CLI");
      assert.equal(JSON.parse(fs.readFileSync(cli.file, "utf8")).sessionId, "sess-1");
      assert.equal(fs.statSync(cli.file).mode & 0o777, 0o600);
      assert.equal(await session.token(), "tok-1", "cached");
    } finally {
      cli.stop();
    }
  });

  it("revokes the session it drops off the launcher's thread, and the current one before close() returns", async () => {
    const cli = standInCli();
    cli.free();
    try {
      const session = launcherSession(cli.t3, { file: cli.file });
      assert.equal(await session.token(), "tok-1");
      session.invalidate();
      await until("the dropped session is revoked", () => cli.calls().length === 2);
      assert.equal(cli.calls()[1], "auth session revoke sess-1");
      assert.equal(fs.existsSync(cli.file), false, "the withdrawn session is not left in the file");
      assert.equal(await session.token(), "tok-3");
    } finally {
      cli.stop();
    }
    // At the launcher's stop the revoke is synchronous: nothing else runs on the thread then, and
    // the process exits right after.
    const revoked = [];
    const session = cachedSession({ mint: () => ({ token: "t", sessionId: "s", expiresAt: "2099-01-01T00:00:00.000Z" }), revoke: () => assert.fail("close() uses revokeNow"), revokeNow: (id) => revoked.push(id) });
    await session.token();
    session.close();
    assert.deepEqual(revoked, ["s"], "revoked before close() returned");
    assert.equal(session.issued(), false);
  });

  it("a session withdrawn while it is being made is revoked when it comes back and given to nobody", async () => {
    let finish;
    const revoked = [];
    const session = cachedSession({
      mint: () => new Promise((resolve) => (finish = () => resolve({ token: "late", sessionId: "s-late", expiresAt: "2099-01-01T00:00:00.000Z" }))),
      revoke: async (id) => revoked.push(id),
    });
    const waiting = session.token();
    await until("the mint starts", () => finish !== undefined);
    session.close();
    finish();
    await assert.rejects(waiting, /withdrawn while a new one was being made/);
    assert.deepEqual(revoked, ["s-late"]);
    assert.equal(session.issued(), false);
  });

  it("checks the port again once the session is in hand: a squatter that came during the mint gets nothing", async () => {
    let verdict = { ok: true, exposed: false, reason: null };
    let finish;
    const revoked = [];
    const inner = cachedSession({
      mint: () => new Promise((resolve) => (finish = () => resolve({ token: "bearer", sessionId: "s1", expiresAt: "2099-01-01T00:00:00.000Z" }))),
      revoke: async (id) => revoked.push(id),
    });
    const session = guardedSession(inner, { check: () => verdict });
    const waiting = session.token();
    await until("the mint starts", () => finish !== undefined);
    verdict = { ok: false, exposed: true, reason: "a process of another user (uid 4242) listens on 127.0.0.1:4773" };
    finish();
    await assert.rejects(waiting, (error) => error instanceof ServerNotOurs && error.verdict === verdict);
    await until("the exposed session is revoked", () => revoked.length === 1);
    assert.deepEqual(revoked, ["s1"]);
    assert.equal(inner.issued(), false);
  });

  it("a failed mint gives every waiting caller the CLI's own words, and the next call tries again", async () => {
    const dir = path.join(root, "fails");
    fs.mkdirSync(dir, { recursive: true });
    const command = path.join(dir, "t3");
    fs.writeFileSync(command, "#!/bin/sh\necho 'Error: the database is locked' >&2\nexit 3\n", { mode: 0o700 });
    const session = launcherSession({ command, env: { PATH: process.env.PATH }, t3Home: dir });
    const words = /the server's `auth session issue` failed: Error: the database is locked/;
    await Promise.all([assert.rejects(session.token(), words), assert.rejects(session.token(), words)]);
    await assert.rejects(session.token(), words);
    assert.equal(session.issued(), false);
  });
});

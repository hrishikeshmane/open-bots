// A phone's and a browser's server credentials (remote/deviceSessions.mjs): made, listed and
// revoked with the server's CLI without holding the launcher's thread, one call at a time in the
// order asked, and an approved browser's pairing handed out only while this install's server holds
// its port, checked again once the pairing is in hand.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { createDeviceSessions, guardedBrowserPairing } from "../src/remote/deviceSessions.mjs";
import { scratchDir } from "./scratch.mjs";

const root = fs.realpathSync(scratchDir("openbots-device-sessions-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const DEVICE = "dev_0123456789abcdef";

describe("a phone's server credentials, off the launcher's thread", () => {
  it("runs the server's CLI without holding the thread: a reconcile's two lists and its revokes", async () => {
    // The stand-in waits for a mark this process writes from a timer: a run that holds the
    // launcher's thread never sees it, gives up after 5 s and fails, so the reconcile rejects.
    const t3Home = path.join(root, "t3home");
    fs.mkdirSync(t3Home, { recursive: true });
    const mark = path.join(root, "mark");
    const calls = path.join(root, "calls");
    const command = path.join(root, "t3");
    fs.writeFileSync(
      command,
      `#!/bin/sh
echo "$1 $2 $3 $4" >> '${calls}'
i=0
while [ ! -f '${mark}' ]; do i=$((i+1)); [ $i -gt 500 ] && { echo "no mark: the launcher's thread was held" >&2; exit 1; }; sleep 0.01; done
rm -f '${mark}'
[ "$2 $3" = "session list" ] && echo '[{"sessionId":"s-orphan","client":{"label":"openbots-device:dev_ffffffffffffffff"}}]'
[ "$2 $3" = "pairing list" ] && echo '[]'
exit 0
`,
      { mode: 0o700 },
    );
    const sessions = createDeviceSessions({ command, env: { PATH: process.env.PATH }, t3Home });
    const timer = setInterval(() => {
      if (!fs.existsSync(mark)) fs.writeFileSync(mark, "");
    }, 20);
    try {
      assert.equal(await sessions.reconcile([DEVICE]), 1);
    } finally {
      clearInterval(timer);
    }
    assert.deepEqual(fs.readFileSync(calls, "utf8").trim().split("\n"), ["auth session list --json", "auth pairing list --json", "auth session revoke s-orphan"]);
  });

  it("runs one call at a time in the order asked: a revoke asked while a pairing is made lists that pairing", async () => {
    const pairings = [];
    const log = [];
    let release;
    const minting = new Promise((resolve) => (release = resolve));
    const runCli = async (_t3, args) => {
      const words = args.slice(0, 3).join(" ");
      log.push(`start ${words}`);
      if (words === "auth pairing create") {
        await minting;
        pairings.push({ id: "p-new", label: `openbots-device:${DEVICE}` });
        log.push(`end ${words}`);
        return { status: 0, stdout: '{"credential":"PAIR-1"}' };
      }
      if (words === "auth session list") return { status: 0, stdout: "[]" };
      if (words === "auth pairing list") return { status: 0, stdout: JSON.stringify(pairings) };
      return { status: 0, stdout: "" };
    };
    const sessions = createDeviceSessions({ command: "t3", t3Home: "/x" }, { runCli });
    const pairing = sessions.mintPairing(DEVICE);
    const revoking = sessions.revokeSessions(DEVICE);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(log, ["start auth pairing create"], "the revoke waits for the pairing under way");
    release();
    assert.deepEqual(await pairing, { credential: "PAIR-1" });
    assert.equal(await revoking, 0);
    assert.deepEqual(log, ["start auth pairing create", "end auth pairing create", "start auth session list", "start auth pairing list", "start auth pairing revoke"], "and then takes the pairing just made");
  });

  it("a failed run is the same error as before, and the next call still runs", async () => {
    let fail = true;
    const runCli = async (_t3, args) => (fail && args[1] === "pairing" ? { status: 3, stderr: "Error: the database is locked\n" } : { status: 0, stdout: '{"credential":"PAIR-2"}' });
    const sessions = createDeviceSessions({ command: "t3", t3Home: "/x" }, { runCli });
    await assert.rejects(sessions.mintPairing(DEVICE), /the server's `auth pairing create` failed: Error: the database is locked/);
    fail = false;
    assert.deepEqual(await sessions.mintPairing(DEVICE), { credential: "PAIR-2" });
  });
});

describe("an approved browser's pairing", () => {
  it("is made only while this install's server holds its port, and handed out only if it still does once made", async () => {
    let verdict = { ok: false, reason: "nothing listens on 127.0.0.1:4773" };
    let made = 0;
    let finish;
    const sessions = { mintBrowserPairing: () => ((made += 1), new Promise((resolve) => (finish = () => resolve({ credential: "BROWSER-1" })))) };
    const mint = guardedBrowserPairing(sessions, { check: () => verdict });
    await assert.rejects(mint("brw_1"), /no pairing for a browser: nothing listens/);
    assert.equal(made, 0, "nothing made while the port is not ours");
    verdict = { ok: true };
    const first = mint("brw_1");
    finish();
    assert.equal(await first, "BROWSER-1");
    const second = mint("brw_2");
    verdict = { ok: false, reason: "another process of yours (pid 4242) listens on 127.0.0.1:4773" };
    finish();
    await assert.rejects(second, /no pairing for a browser: another process/);
  });
});

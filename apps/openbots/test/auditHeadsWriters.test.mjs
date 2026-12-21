// Two processes writing the connectors audit's recorded chain heads (control/auditChain.mjs,
// <state>/control/audit-heads.json): every ensure records them (the launcher, and the CLI's
// `executor setup`, `executor off` and `executor start` in their own process), GET …/audit records
// them, and a revoke moves a Bot's heads to its archive's name. Each reads the whole file, changes
// it and writes it. A writer that read before another's change and wrote after it put back what was
// true before: no audit line is lost (connectors-mcp appends them), but a recorded head is. Then an
// archived audit's cut end, or a live one's cut back to an older head, verifies when it should show
// "altered", and a stale live head left for a Bot makes that Bot's next audit show "altered" for
// lines it never had. One lock orders them; the chain verifies after both writers.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { auditChainStatus, HEADS_FILE, HEADS_LOCK, lineHash, LIVE_AUDIT, moveHeadsToArchive, readHeads, recordAuditHeads } from "../src/control/auditChain.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
const BOT = "chief";
/** How long a held writer waits for `go` before it writes anyway (this process, blocked on the lock, can't send it). */
const HOLD_MS = 1_500;
/** This process's wait for the lock in these tests: longer than any hold. */
const WAIT = { lockWaitMs: 30_000 };

const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function stateRoot(name) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `openbots-${name}-`)));
  roots.push(root);
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "opne-bots-dev") } });
  const paths = controlPaths(layout, { home, env: {} });
  fs.mkdirSync(path.join(paths.connectorsDir, BOT), { recursive: true, mode: 0o700 });
  fs.mkdirSync(paths.controlDir, { recursive: true, mode: 0o700 });
  return { root, home, paths };
}

/** Lines the way connectors-mcp's FileAuditSink writes them, from `start` on. */
function chain(seg, count, start = { seq: 0, prev: null }) {
  const lines = [];
  let prev = start.prev;
  for (let index = 0; index < count; index += 1) {
    const line = JSON.stringify({ ts: "2026-10-14T12:00:00.000Z", bot: BOT, tool: `t${start.seq + index}`, decision: "auto", result: "ok", seg, seq: start.seq + index, prev });
    lines.push(line);
    prev = lineHash(line);
  }
  return lines;
}
const liveFile = (paths) => path.join(paths.connectorsDir, BOT, LIVE_AUDIT);
const writeLines = (file, lines) => fs.writeFileSync(file, lines.map((line) => `${line}\n`).join(""), { mode: 0o600 });
const appendLines = (file, lines) => fs.appendFileSync(file, lines.map((line) => `${line}\n`).join(""));

/**
 * Another process on the same state: `recordAuditHeads` held after its reads (`beforeWrite`) until
 * `go` (at most HOLD_MS), as the CLI's ensure records the heads.
 */
function heldRecord(home, job) {
  const code = `
    import * as fs from "node:fs";
    import * as path from "node:path";
    const chain = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "control/auditChain.mjs")).href)});
    const { controlPaths } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "control/config.mjs")).href)});
    const { resolveLayout } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "paths.mjs")).href)});
    const home = ${JSON.stringify(home)};
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "opne-bots-dev") } });
    const paths = controlPaths(layout, { home, env: {} });
    const nap = new Int32Array(new SharedArrayBuffer(4));
    const hold = () => {
      fs.writeFileSync(${JSON.stringify(job.ready)}, String(process.pid));
      const until = Date.now() + ${HOLD_MS};
      while (!fs.existsSync(${JSON.stringify(job.go)}) && Date.now() < until) Atomics.wait(nap, 0, 0, 20);
    };
    chain.recordAuditHeads(paths, { beforeWrite: hold });
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  const exited = new Promise((resolve) => child.once("close", (exitCode) => resolve({ exitCode, stderr })));
  return { child, exited };
}

async function until(what, check, deadlineMs = 30_000) {
  const deadline = Date.now() + deadlineMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`${what} never happened in ${deadlineMs} ms`);
    await sleep(10);
  }
}

const signals = (root, name) => ({ ready: path.join(root, `${name}.ready`), go: path.join(root, `${name}.go`) });

describe("the audit's chain heads with two writers", () => {
  it("a revoke that moves the heads while another process records them: the archive keeps its heads and the Bot's next audit verifies", async () => {
    const { root, home, paths } = stateRoot("heads-move");
    const first = chain("aaaaaaaaaaaa", 3);
    writeLines(liveFile(paths), first.slice(0, 1));
    recordAuditHeads(paths);
    appendLines(liveFile(paths), first.slice(1));
    const name = "2026-10-14T12-00-00-000Z--0123456789ab.jsonl";
    const archive = path.join(root, "archive", BOT, name);
    // The CLI's ensure has read the heads and the live audit (two calls newer than its head) and is
    // about to record them.
    const cli = signals(root, "cli");
    const recorder = heldRecord(home, cli);
    await until("the other process read the heads", () => fs.existsSync(cli.ready));
    // The app revokes the Bot's apps meanwhile: the heads go to the archive's name, then the file
    // moves (grants.mjs archiveAudit, in this process).
    moveHeadsToArchive(paths, BOT, name, WAIT);
    fs.mkdirSync(path.dirname(archive), { recursive: true });
    fs.renameSync(liveFile(paths), archive);
    fs.writeFileSync(cli.go, "1");
    const recorded = await recorder.exited;
    assert.equal(recorded.exitCode, 0, recorded.stderr);

    const heads = readHeads(paths).bots[BOT];
    assert.deepEqual(heads?.[name], { aaaaaaaaaaaa: { seq: 2, hash: lineHash(first[2]) } }, `the archive's heads are kept: ${JSON.stringify(heads)}`);
    assert.equal(heads?.[LIVE_AUDIT], undefined, `no live head is left for the archived lines: ${JSON.stringify(heads)}`);
    // The archive verifies as it is, and its cut end shows.
    assert.equal(auditChainStatus(paths, BOT, archive).status, "verified");
    writeLines(archive, first.slice(0, 2));
    assert.equal(auditChainStatus(paths, BOT, archive).status, "altered", "the archive's cut end shows");
    // The Bot's apps come back: its new audit (a new adapter, a new segment) verifies.
    writeLines(liveFile(paths), chain("bbbbbbbbbbbb", 2));
    recordAuditHeads(paths);
    const live = auditChainStatus(paths, BOT, liveFile(paths));
    assert.equal(live.status, "verified", live.breaks.join("; "));
  });

  it("two processes recording: a head recorded meanwhile is never put back to an older one", async () => {
    const { root, home, paths } = stateRoot("heads-record");
    const lines = chain("aaaaaaaaaaaa", 6);
    writeLines(liveFile(paths), lines.slice(0, 1));
    recordAuditHeads(paths);
    appendLines(liveFile(paths), lines.slice(1, 3));
    // The CLI's ensure has read the audit with three lines and is about to record #2.
    const cli = signals(root, "cli");
    const recorder = heldRecord(home, cli);
    await until("the other process read the heads", () => fs.existsSync(cli.ready));
    // Three more calls are logged and the app records #5 (GET …/audit's record, in this process).
    appendLines(liveFile(paths), lines.slice(3));
    recordAuditHeads(paths, WAIT);
    fs.writeFileSync(cli.go, "1");
    const recorded = await recorder.exited;
    assert.equal(recorded.exitCode, 0, recorded.stderr);

    assert.deepEqual(readHeads(paths).bots[BOT]?.[LIVE_AUDIT], { aaaaaaaaaaaa: { seq: 5, hash: lineHash(lines[5]) } });
    assert.equal(auditChainStatus(paths, BOT, liveFile(paths)).status, "verified");
    // The three newest lines cut: it shows.
    writeLines(liveFile(paths), lines.slice(0, 3));
    assert.equal(auditChainStatus(paths, BOT, liveFile(paths)).status, "altered", "lines cut back to the older head show");
  });

  it("a record whose audits were read before another recorded newer heads keeps the newer ones", () => {
    const { paths } = stateRoot("heads-forward");
    const lines = chain("aaaaaaaaaaaa", 6);
    writeLines(liveFile(paths), lines.slice(0, 1));
    recordAuditHeads(paths);
    appendLines(liveFile(paths), lines.slice(1, 3));
    // This record read three lines; before it takes the lock, three more are logged and recorded.
    const recorded = recordAuditHeads(paths, {
      afterRead: () => {
        appendLines(liveFile(paths), lines.slice(3));
        recordAuditHeads(paths);
      },
    });
    assert.equal(recorded, true);
    assert.deepEqual(readHeads(paths).bots[BOT]?.[LIVE_AUDIT], { aaaaaaaaaaaa: { seq: 5, hash: lineHash(lines[5]) } });
    writeLines(liveFile(paths), lines.slice(0, 3));
    assert.equal(auditChainStatus(paths, BOT, liveFile(paths)).status, "altered", "lines cut back to the older head show");
  });

  it("a record between a revoke's move and its rename does not give the archived lines a live head", () => {
    const { root, paths } = stateRoot("heads-gap");
    const first = chain("aaaaaaaaaaaa", 3);
    writeLines(liveFile(paths), first);
    recordAuditHeads(paths);
    const name = "2026-10-14T12-00-00-000Z--0123456789ab.jsonl";
    moveHeadsToArchive(paths, BOT, name);
    // Another process's ensure, after the move and before the rename: the live file is still there.
    recordAuditHeads(paths);
    const archive = path.join(root, "archive", BOT, name);
    fs.mkdirSync(path.dirname(archive), { recursive: true });
    fs.renameSync(liveFile(paths), archive);
    assert.equal(readHeads(paths).bots[BOT]?.[LIVE_AUDIT], undefined);
    writeLines(liveFile(paths), chain("bbbbbbbbbbbb", 2));
    recordAuditHeads(paths);
    const live = auditChainStatus(paths, BOT, liveFile(paths));
    assert.equal(live.status, "verified", live.breaks.join("; "));
    assert.equal(auditChainStatus(paths, BOT, archive).status, "verified");
  });

  it("a busy lock never stops a revoke's move and never writes an older record; the record comes on the next try", async () => {
    const { paths } = stateRoot("heads-busy");
    const lines = chain("aaaaaaaaaaaa", 4);
    writeLines(liveFile(paths), lines.slice(0, 2));
    recordAuditHeads(paths);
    appendLines(liveFile(paths), lines.slice(2));
    // A live process holds the lock and never lets go (a paused CLI).
    const lock = path.join(paths.controlDir, HEADS_LOCK);
    const holder = spawn(process.execPath, ["-e", `require("fs").writeFileSync(${JSON.stringify(lock)}, process.pid + " held " + new Date().toISOString() + "\\n"); setInterval(() => {}, 1000);`], { stdio: "ignore" });
    try {
      await until("the holder took the lock", () => fs.existsSync(lock) && fs.readFileSync(lock, "utf8").startsWith(`${holder.pid} `));
      const before = fs.readFileSync(path.join(paths.controlDir, HEADS_FILE), "utf8");
      const started = Date.now();
      assert.equal(recordAuditHeads(paths, { lockWaitMs: 200 }), false, "not recorded while another holds the lock");
      assert.ok(Date.now() - started < 2_000, `gave up in ${Date.now() - started} ms`);
      assert.equal(fs.readFileSync(path.join(paths.controlDir, HEADS_FILE), "utf8"), before, "nothing written");
      // A revoke still moves the heads (it is never failed by the lock).
      moveHeadsToArchive(paths, BOT, "2026-10-14T12-00-00-000Z--0123456789ab.jsonl", { lockWaitMs: 200 });
      assert.deepEqual(readHeads(paths).bots[BOT]?.["2026-10-14T12-00-00-000Z--0123456789ab.jsonl"], { aaaaaaaaaaaa: { seq: 3, hash: lineHash(lines[3]) } });
    } finally {
      holder.kill();
    }
    await new Promise((resolve) => (holder.exitCode !== null || holder.signalCode !== null ? resolve() : holder.once("exit", resolve)));
  });
});

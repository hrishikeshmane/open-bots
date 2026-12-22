// `openbots url` (src/remoteCli.mjs `url`, `phoneUrl`; v0.4 M4): the phone URL, a terminal QR code of
// a one-use pairing link (T3's renderer over T3's encoder, src/remote/qr.mjs) and the code. Turning
// remote access on (the Serve line, the self-test) is the remote e2e's (scripts/qa/remote-e2e.ts);
// here the URL is on already, against a real launcher API.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { controlPaths } from "../src/control/config.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { updateRemote } from "../src/remote/config.mjs";
import { loadQrEncoder, terminalQr, terminalQrRenderer } from "../src/remote/qr.mjs";
import { createRemoteCli, parseHttpsPort, phoneUrl, serveFailure } from "../src/remoteCli.mjs";

const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const VENDOR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../vendor/t3code");

/** The modules a half-block QR drawing shows (margin cells included), as rows of booleans. */
function modulesOf(drawing, margin) {
  const rows = drawing.split("\n");
  const width = [...rows[0]].length;
  const grid = [];
  for (const row of rows) {
    const cells = [...row];
    assert.equal(cells.length, width, "every row as wide");
    grid.push(cells.map((cell) => cell === "█" || cell === "▀"));
    grid.push(cells.map((cell) => cell === "█" || cell === "▄"));
  }
  return { grid, size: width - 2 * margin };
}

describe("the terminal QR code (T3's renderer, copied)", () => {
  it("is T3's renderTerminalQrCode, its types dropped and nothing else changed", () => {
    const ours = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/remote/qr.mjs"), "utf8");
    const theirs = fs.readFileSync(path.join(VENDOR, "apps/server/src/startupAccess.ts"), "utf8");
    const body = (text, start) => {
      const from = text.indexOf(start);
      assert.ok(from !== -1, start);
      return text.slice(from, text.indexOf('return rows.join("\\n");', from));
    };
    const normalize = (text) =>
      text
        .replace(/^export /, "")
        .replace(/: (?:string|number|boolean|Array<string>)(?=[\s,)=;])/g, "")
        .replace(/\s+/g, "");
    assert.equal(normalize(body(ours, "const renderTerminalQrCode = (")), normalize(body(theirs, "export const renderTerminalQrCode = (")));
  });

  it("draws exactly the encoder's modules, two rows a line, with a light margin", async () => {
    const link = `https://${HOST}/pair/phone#code=ABCD-EFGH-JKLM`;
    const drawing = await terminalQr(link);
    assert.match(drawing, /^[█▀▄ \n]+$/u);
    const { QrCode } = await loadQrEncoder();
    const code = QrCode.encodeText(link, QrCode.Ecc.MEDIUM);
    const { grid, size } = modulesOf(drawing, 2);
    assert.equal(size, code.size);
    for (let y = -2; y < code.size + 2; y += 1) {
      for (let x = -2; x < code.size + 2; x += 1) {
        const inside = x >= 0 && y >= 0 && x < code.size && y < code.size;
        assert.equal(grid[y + 2][x + 2], inside && code.getModule(x, y), `module ${x},${y}`);
      }
    }
    assert.equal(terminalQrRenderer(QrCode)(link, 1).split("\n")[0].length, code.size + 2);
  });
});

describe("openbots url", () => {
  let root;
  let layout;
  let server;
  let port;
  const minted = [];

  before(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-url-")));
    const state = path.join(root, "opne-bots-dev");
    fs.mkdirSync(state, { recursive: true });
    layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
    const paths = controlPaths(layout, { home: root });
    ensureControlToken(paths.controlDir);
    updateRemote(paths.controlDir, () => ({
      version: 1,
      provider: "tailscale-serve",
      layout: "one-origin",
      state: "on",
      host: HOST,
      ports: { web: 443, server: 443, launcher: 443 },
      targets: { web: 5174, server: 4776, launcher: 4779, router: 4778 },
      owner: { login: OWNER },
      hostHeader: "preserved",
      enabledAt: new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
    }));
    const deviceSessions = { mintPairing: (id) => (minted.push(id), { credential: `pairing-for-${id}` }), revokeSessions: () => 1 };
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, deviceSessions });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** The CLI's context against this launcher API; what it says, what it writes raw, how it dies. */
  function context(values = {}) {
    const said = [];
    const raw = [];
    const ctx = {
      layout,
      ports: { t3: 4773, web: 5174, control: port },
      values,
      say: (line) => said.push(line),
      die: (message) => {
        throw new Error(message);
      },
      running: () => true,
      ownEnvironmentId: () => null,
      // The QR code and --plain go to stdout as they are.
      write: (text) => raw.push(String(text)),
    };
    return { ctx, said, raw };
  }
  const capturing = (_raw, fn) => fn();

  it("prints the URL, a QR code of a one-use pairing link and the code", async () => {
    const { ctx, said, raw } = context({ label: "Pixel" });
    const result = await capturing(raw, () => createRemoteCli(ctx).url());
    assert.equal(result.url, `https://${HOST}`);
    assert.match(result.link, new RegExp(`^https://${HOST.replace(/\./g, "\\.")}/pair/phone#code=${result.code}$`));
    assert.match(result.code, /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    assert.equal(result.owner, OWNER);
    assert.match(said[0], new RegExp(`^Your phone URL: https://${HOST.replace(/\./g, "\\.")} \\(private to your tailnet; checked just now\\)$`));
    assert.match(said.join("\n"), /pairs one phone, once, until \d{1,2}:\d{2}/);
    assert.ok(said.some((line) => line.includes(`signed in as ${OWNER}`)));
    assert.ok(said.some((line) => line.endsWith(`enter the code: ${result.code}`)));
    // The QR code is of the link, drawn by T3's renderer.
    assert.equal(raw.length, 1);
    assert.equal(raw[0].trim(), (await terminalQr(result.link)).trim());
    // The code is a real one: the launcher holds it open (one use, 10 minutes).
    assert.equal(server.devices.openCodes(), 1);
    assert.ok(!/\bT3\b|\bthread/i.test([...said, ...raw].join("\n")), "no product name, no threads");
  });

  it("--plain prints only the URL, mints nothing, changes nothing", async () => {
    const { ctx, said, raw } = context({ plain: true });
    const before = server.devices.openCodes();
    await capturing(raw, () => createRemoteCli(ctx).url());
    assert.deepEqual(raw, [`https://${HOST}\n`]);
    assert.deepEqual(said, []);
    assert.equal(server.devices.openCodes(), before);
  });

  it("--no-qr leaves the drawing out; phoneUrl is the same, for openbots setup", async () => {
    const { ctx, said, raw } = context();
    const result = await capturing(raw, () => phoneUrl(ctx, { qr: false, label: "Setup phone" }));
    assert.deepEqual(raw, []);
    assert.match(result.code, /^[0-9A-Z]{4}-/);
    assert.ok(said.some((line) => line.includes(result.code)));
  });

  it("pair --phone never turns anything on: while off it says how", async () => {
    updateRemote(controlPaths(layout).controlDir, (current) => ({ ...current, state: "off", off: { at: new Date().toISOString(), reason: "test" } }));
    const { ctx } = context();
    await assert.rejects(() => createRemoteCli(ctx).pairPhone(), /remote access is off: `npm run openbots -- url` turns it on/);
    await assert.rejects(() => createRemoteCli(context({ plain: true }).ctx).url(), /the phone URL is off/);
  });

  describe("devices --revoke and --revoke-all, from the server's answer", () => {
    /** The server's CLI for one test: what it still has, what it was told, what it can't do. */
    function serverCli({ sessions = [], pairings = [], stuck = [], failing = null, onList = () => {} } = {}) {
      const label = (id) => `openbots-device:${id}`;
      const box = { calls: [], sessions: sessions.map(([sessionId, id]) => ({ sessionId, client: { label: label(id) } })), pairings: pairings.map(([id, device]) => ({ id, label: label(device) })) };
      box.run = (args) => {
        const words = args.filter((word) => word !== "--json").slice(1).join(" ");
        box.calls.push(words);
        if (words === failing) throw Object.assign(new Error("the database is locked"), { word: "SERVER_COMMAND_FAILED" });
        if (args[2] === "list") {
          const answer = JSON.stringify(args[1] === "session" ? box.sessions : box.pairings);
          onList(box, args[1]);
          return answer;
        }
        if (stuck.includes(args[3])) return "";
        box.sessions = box.sessions.filter((one) => one.sessionId !== args[3]);
        box.pairings = box.pairings.filter((one) => one.id !== args[3]);
        return "";
      };
      return box;
    }
    const claimOne = () => server.devices.claim({ code: server.devices.mintCode().code, label: "Pixel", origin: `https://${HOST}` }).device.id;
    const revoke = async (values, box) => {
      const { ctx, said } = context(values);
      ctx.serverCli = box.run;
      const died = [];
      ctx.die = (message, word) => {
        died.push([message, word]);
        throw new Error(message);
      };
      await createRemoteCli(ctx).devices().catch((error) => {
        if (died.length === 0) throw error;
      });
      return { said, died };
    };

    it("says signed out of the server once it names nothing of the phone's", async () => {
      const [one, two] = [claimOne(), claimOne()];
      const single = await revoke({ revoke: one }, serverCli({ sessions: [["s-two", two]] }));
      assert.deepEqual(single, { said: [`revoked ${one}: signed out of the launcher and the server, its pushes stopped`], died: [] });
      const all = await revoke({ "revoke-all": true }, serverCli());
      assert.deepEqual(all, { said: ["revoked 1 phone(s): signed out of the launcher and the server, their pushes stopped"], died: [] });
    });

    it("ends what the server still has, a link used meanwhile included, and asks again", async () => {
      const id = claimOne();
      const other = "dev_ffffffffffffffff";
      let used = false;
      const box = serverCli({
        sessions: [["s-left", id], ["s-other", other]],
        pairings: [["p-left", id]],
        // The link is used after the first list of links, before the sessions are read again.
        onList: (at, kind) => {
          if (kind !== "session" || used) return;
          used = true;
          at.pairings = [];
          at.sessions.push({ sessionId: "s-late", client: { label: `openbots-device:${id}` } });
        },
      });
      const { said, died } = await revoke({ revoke: id }, box);
      assert.deepEqual(died, []);
      assert.match(said[0], /and the server/);
      assert.deepEqual(box.sessions.map((one) => one.sessionId), ["s-other"], "every sign-in of that phone, nobody else's");
    });

    it("a sign-in the server keeps is named, never said to be signed out", async () => {
      for (const flag of ["revoke", "revoke-all"]) {
        const id = claimOne();
        const box = serverCli({ sessions: [["s-stuck", id]], stuck: ["s-stuck"] });
        const { said, died } = await revoke(flag === "revoke" ? { revoke: id } : { "revoke-all": true }, box);
        assert.deepEqual(said, [], flag);
        assert.equal(box.calls.filter((call) => call === "session list").length, 3, "asked three times at most");
        assert.match(died[0][0], new RegExp(`signed out of the launcher, but the server still has a sign-in of ${id}\\..*sessions --revoke <id>`), flag);
        assert.equal(died[0][1], "SERVER_COMMAND_FAILED");
      }
    });

    it("no answer from the server is said as not known", async () => {
      const id = claimOne();
      const { said, died } = await revoke({ revoke: id }, serverCli({ failing: "session list" }));
      assert.deepEqual(said, []);
      assert.match(died[0][0], /signed out of the launcher, but maybe not of the server: the database is locked/);
    });
  });

  it("devices --revoke with an id no phone has says so with the CLI's next step, not the app's", async () => {
    const { ctx } = context({ revoke: "nope" });
    const died = [];
    ctx.die = (message, word) => {
      died.push([message, word]);
      throw new Error(message);
    };
    await assert.rejects(() => createRemoteCli(ctx).devices());
    assert.deepEqual(died, [['no paired phone has the id "nope": `npm run openbots -- devices` lists them', "NO_SUCH_SESSION"]]);
  });

  it("parses --https-port and names a failed serve call by its label, never its stderr", () => {
    assert.equal(parseHttpsPort(undefined), null);
    assert.equal(parseHttpsPort("8443"), 8443);
    assert.throws(() => parseHttpsPort("443,8443"), /--https-port takes a port number/);
    assert.throws(() => parseHttpsPort("0"), /port number/);
    assert.match(serveFailure("Access denied: serve config denied", "openbots"), /sudo tailscale set --operator=\$USER/);
    const unknown = serveFailure("boom tskey-auth-k1234 node box", "openbots");
    assert.ok(!unknown.includes("tskey") && unknown.includes("(unknown)"));
  });
});

describe("this install's own Serve mapping: url off and stop remove it (security review of M4)", () => {
  let root;
  let layout;
  let controlDir;
  let statePath;
  let saved;
  const said = [];
  const FAKE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../scripts/qa/fake-tailscale.mjs");
  const status = { BackendState: "Running", Self: { DNSName: `${HOST}.`, UserID: 1 }, User: { 1: { LoginName: OWNER } }, CertDomains: [HOST] };
  const serveOf = (entries) => ({
    TCP: Object.fromEntries(entries.map(([port]) => [String(port), { HTTPS: true }])),
    Web: Object.fromEntries(entries.map(([port, target]) => [`${HOST}:${port}`, { Handlers: { "/": { Proxy: `http://127.0.0.1:${target}` } } }])),
  });
  const setServe = (entries) => fs.writeFileSync(statePath, JSON.stringify({ status, serve: serveOf(entries) }));
  const mappedPorts = () => Object.keys(JSON.parse(fs.readFileSync(statePath, "utf8")).serve.Web ?? {}).map((key) => Number(key.split(":").at(-1))).sort();
  const targetOf = (port) => JSON.parse(fs.readFileSync(statePath, "utf8")).serve.Web?.[`${HOST}:${port}`]?.Handlers["/"].Proxy ?? null;
  const ONE = { layout: "one-origin", ports: { web: 443, server: 443, launcher: 443 }, targets: { web: 5174, server: 4776, launcher: 4779, router: 4778 } };
  const onRecord = (extra = {}) => updateRemote(controlDir, () => ({ version: 1, provider: "tailscale-serve", state: "on", host: HOST, ...ONE, owner: { login: OWNER }, hostHeader: "preserved", enabledAt: new Date().toISOString(), verifiedAt: new Date().toISOString(), managed: true, ...extra }));
  const read = () => JSON.parse(fs.readFileSync(path.join(controlDir, "remote.json"), "utf8"));
  const cli = () =>
    createRemoteCli({
      layout,
      ports: { t3: 4773, web: 5174, control: 4779 },
      values: {},
      say: (line) => said.push(line),
      die: (message) => {
        throw new Error(message);
      },
      running: () => false,
      ownEnvironmentId: () => null,
      write: () => {},
    });

  before(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-url-own-")));
    const state = path.join(root, "opne-bots-dev");
    fs.mkdirSync(state, { recursive: true });
    layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
    controlDir = controlPaths(layout, { home: root }).controlDir;
    statePath = path.join(root, "tailscale.json");
    const wrapper = path.join(root, "tailscale");
    fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} ${JSON.stringify(statePath)} "$@"\n`, { mode: 0o755 });
    saved = process.env.OPEN_BOTS_TAILSCALE;
    process.env.OPEN_BOTS_TAILSCALE = wrapper;
  });
  after(() => {
    if (saved === undefined) delete process.env.OPEN_BOTS_TAILSCALE;
    else process.env.OPEN_BOTS_TAILSCALE = saved;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("url off turns it off, then removes the mapping it made; the user's own server's beside it stays", async () => {
    said.length = 0;
    setServe([[443, 4778], [8443, 3773]]);
    onRecord();
    await cli().off();
    assert.deepEqual(mappedPorts(), [8443]);
    assert.equal(targetOf(8443), "http://127.0.0.1:3773");
    const record = read();
    assert.deepEqual([record.state, record.managed, record.resumeOnStart], ["off", false, false]);
    assert.ok(said.some((line) => line === "removed this install's Tailscale Serve mapping on port 443"), said.join("\n"));
  });

  it("a mapping someone else changed since is left alone", async () => {
    said.length = 0;
    setServe([[443, 3773]]);
    onRecord();
    await cli().off();
    assert.equal(targetOf(443), "http://127.0.0.1:3773");
    assert.ok(said.some((line) => /port 443: it changed: Tailscale Serve sends it to another app on this computer \(127\.0\.0\.1:3773.*left alone/.test(line)), said.join("\n"));
    assert.equal(read().managed, false, "nothing of ours is left there");
  });

  it("a mapping the user made (--no-apply) is theirs: url off prints the line and removes nothing", async () => {
    said.length = 0;
    setServe([[443, 4778]]);
    onRecord({ managed: false });
    await cli().off();
    assert.deepEqual(mappedPorts(), [443]);
    assert.ok(said.some((line) => line.includes("serve --https=443 off")), said.join("\n"));
  });

  it("stop removes it and marks the record to come back at the next start; a stop with nothing of ours changes nothing", async () => {
    said.length = 0;
    setServe([[443, 4778], [8443, 3773]]);
    onRecord();
    await cli().releaseForStop();
    assert.deepEqual(mappedPorts(), [8443]);
    const record = read();
    assert.deepEqual([record.state, record.managed, record.resumeOnStart], ["off", false, true]);
    assert.match(record.off.reason, /^Turned off while OpenBots is stopped/, "a person's doing: no remote-off push");
    setServe([[443, 4778]]);
    onRecord({ managed: false });
    await cli().releaseForStop();
    assert.deepEqual(mappedPorts(), [443]);
    assert.equal(read().state, "on");
  });

  it("removes an old mapping only if Tailscale still shows it as this install's, read right before", async () => {
    const previous = { host: HOST, layout: "three-origin", ports: { web: 443, server: 8443, launcher: 9443 }, targets: { web: 5174, server: 4776, launcher: 4779 } };
    setServe([[8443, 3773]]);
    const changed = await cli().removeOwnMapping(previous, { port: 8443, target: 4776 });
    assert.deepEqual([changed.removed, mappedPorts()], [false, [8443]]);
    setServe([[8443, 4776]]);
    const ours = await cli().removeOwnMapping(previous, { port: 8443, target: 4776 });
    assert.deepEqual([ours.removed, mappedPorts()], [true, []]);
    assert.equal((await cli().removeOwnMapping(previous, { port: 8443, target: 4776 })).why, "it's gone already");
  });
});

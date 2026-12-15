// Files in and out (docs/hld/files.md): uploads land only in the Bot's inbox/ under a name the
// server makes, downloads are attachments, and no link (planted at any level, before or during a
// request), hard link, FIFO or protected name gets a write or a read out of the Bot folder.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fsDefault, * as fs from "node:fs";
import * as http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { FILE_ROUTE_SCOPES, INBOX_QUOTA_BYTES, INBOX_QUOTA_FILES, MAX_UPLOAD_BYTES, WALK_DIRS, WALK_ENTRIES, attachmentHeaders, listFiles, readableName, sniffMime, uploadFile, uploadName } from "../src/control/files.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    // A fresh connection each time: a test that makes 100k folders holds this process (and the server in it) long enough for a kept-alive socket to close.
    const req = http.request({ host: "127.0.0.1", port, method, path: url, agent: false, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const type = String(res.headers["content-type"] ?? "");
        resolve({ status: res.statusCode, headers: res.headers, raw, json: type.includes("json") && raw.length ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

describe("upload names", () => {
  it("are made by the server: no path, no dots first, no hidden characters, no protected names", () => {
    assert.equal(uploadName("report.pdf"), "report.pdf");
    assert.equal(uploadName("../../etc/passwd"), "etc-passwd");
    assert.equal(uploadName("..."), "file");
    assert.equal(uploadName(".env"), "env");
    assert.equal(uploadName("a\\b:c*?.txt"), "a-b-c.txt");
    assert.equal(uploadName("invoice\u202efdp.exe"), "invoicefdp.exe", "a bidi override goes");
    assert.equal(uploadName("a\u0000b\u200bc\u0007.txt"), "abc.txt", "controls and zero-width characters go");
    assert.equal(uploadName("   "), "file");
    assert.equal(uploadName("Résumé (final) v2+.docx"), "Résumé (final) v2+.docx");
    assert.equal(uploadName("ﬁle.txt"), "file.txt", "NFKC");
    assert.equal(uploadName("नमस्ते.txt"), "नमस्ते.txt", "marks in other scripts stay");
    assert.equal(uploadName(`z${"\u0301".repeat(40)}.txt`), "\u017a\u0301\u0301.txt", "at most two marks on a letter");
    for (const name of ["CLAUDE.md", "claude.MD", "AGENTS.md", "bot.json", "SOUL.md", "settings.json", "config.toml", "MEMORY.md", "x.mcp.json"]) {
      assert.equal(uploadName(name), `upload-${name}`, name);
    }
    assert.equal(uploadName(".claude"), "claude", "a protected folder name loses its dot");
    const long = uploadName(`${"a".repeat(300)}.pdf`);
    assert.ok(long.endsWith(".pdf") && [...long].length <= 120, long);
    const wide = uploadName(`${"漢".repeat(200)}.txt`);
    assert.ok(wide.endsWith(".txt") && Buffer.byteLength(wide) <= 200, wide);
  });

  it("names read back must be plain and visible", () => {
    assert.equal(readableName("a.txt"), true);
    for (const bad of ["", ".hidden", "a/b", "a\\b", "a\u202eb", "a\u0000b", "x".repeat(256), "a\u2800b", "report.pdf\u2003\u2003.exe", "a\u3000b", "a\u200ab"]) assert.equal(readableName(bad), false, JSON.stringify(bad));
    assert.equal(uploadName("report.pdf\u2003\u2003\u3000.exe"), "report.pdf.exe", "wide spaces are NFKC spaces in an upload's name, and never pad one");
    assert.equal(uploadName("a\u2800\u2800b.txt"), "ab.txt", "the Braille blank is hidden");
  });
});

describe("sniffMime", () => {
  it("goes by the bytes, never the name", () => {
    assert.equal(sniffMime(Buffer.from("%PDF-1.7\n"), "x.txt"), "application/pdf");
    assert.equal(sniffMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), "x.pdf"), "image/png");
    assert.equal(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "x"), "image/jpeg");
    assert.equal(sniffMime(Buffer.from("GIF89a...."), "x"), "image/gif");
    assert.equal(sniffMime(Buffer.from("RIFF\0\0\0\0WEBPVP8 "), "x"), "image/webp");
    assert.equal(sniffMime(Buffer.from("<html><script>alert(1)</script>"), "page.html"), "text/plain", "HTML is text");
    assert.equal(sniffMime(Buffer.from("<svg onload=alert(1)>"), "x.svg"), "text/plain", "SVG is text");
    assert.equal(sniffMime(Buffer.from("# Hi"), "notes.md"), "text/markdown");
    assert.equal(sniffMime(Buffer.from("a,b\n1,2"), "t.csv"), "text/csv");
    assert.equal(sniffMime(Buffer.from([0x61, 0, 0x62]), "t.csv"), "application/octet-stream", "a NUL: binary");
    assert.equal(sniffMime(Buffer.from([0xc3, 0x28]), "t.txt"), "application/octet-stream", "not UTF-8: binary");
    // A head that ends inside a character (1, 2 or 3 bytes of it) is still text; a whole file isn't.
    const han = Buffer.from("x漢漢", "utf8");
    for (const cut of [1, 2]) assert.equal(sniffMime(han.subarray(0, han.length - cut), "t.txt", { complete: false }), "text/plain", `cut ${cut}`);
    const emoji = Buffer.from("ok🙂", "utf8");
    for (const cut of [1, 2, 3]) assert.equal(sniffMime(emoji.subarray(0, emoji.length - cut), "t.md", { complete: false }), "text/markdown", `emoji cut ${cut}`);
    assert.equal(sniffMime(han.subarray(0, han.length - 1), "t.txt"), "application/octet-stream", "a whole file cut short is not UTF-8");
  });

  it("knows mp4, mov and webm video by their headers (not HEIC, AVIF, M4A or Matroska)", () => {
    const ftyp = (brand) => Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from(`ftyp${brand}\0\0\x02\0isomiso2`, "latin1")]);
    for (const brand of ["isom", "mp42", "avc1", "iso5", "M4V "]) assert.equal(sniffMime(ftyp(brand), "x.bin"), "video/mp4", brand);
    assert.equal(sniffMime(ftyp("qt  "), "x"), "video/quicktime");
    for (const brand of ["heic", "mif1", "avif", "M4A "]) assert.equal(sniffMime(ftyp(brand), "x.mp4"), "application/octet-stream", brand);
    const ebml = (docType) => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84]), Buffer.from(docType, "latin1"), Buffer.from([0x42, 0x87, 0x81, 0x04])]);
    assert.equal(sniffMime(ebml("webm"), "x"), "video/webm");
    assert.equal(sniffMime(ebml("matr"), "x.webm"), "application/octet-stream", "Matroska is not webm");
    assert.equal(sniffMime(Buffer.from("not a video at all"), "clip.mp4"), "text/plain", "the name never makes a video");
  });

  it("download headers make an attachment that is never rendered", () => {
    const headers = attachmentHeaders(`naïve "q" (1)'s.pdf`, "application/pdf");
    assert.equal(headers["content-type"], "application/octet-stream");
    assert.equal(headers["x-content-type-options"], "nosniff");
    assert.equal(headers["content-security-policy"], "sandbox; default-src 'none'");
    assert.equal(headers["content-disposition"], `attachment; filename="na_ve _q_ (1)'s.pdf"; filename*=UTF-8''na%C3%AFve%20%22q%22%20%281%29%27s.pdf`);
  });
});

describe("files API", () => {
  let root;
  let paths;
  let server;
  let port;
  let token;
  let bot;
  let outside;
  const auth = () => ({ authorization: `Bearer ${token}` });
  const upload = (name, bytes, headers = {}) =>
    request(port, { method: "PUT", url: `/v1/bots/chief/files/inbox/${encodeURIComponent(name)}`, headers: { ...auth(), "content-type": "application/octet-stream", ...headers }, body: bytes });
  const get = (url) => request(port, { url, headers: auth() });
  const list = async (area) => (await get(`/v1/bots/chief/files/${area}`)).json;
  const outsideFiles = () => fs.readdirSync(outside).sort();

  before(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-files-")));
    const state = path.join(root, "opne-bots-dev");
    fs.mkdirSync(state, { recursive: true });
    paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home: root });
    token = ensureControlToken(paths.controlDir);
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  beforeEach(() => {
    bot = path.join(paths.projectsDir, "chief");
    fs.rmSync(bot, { recursive: true, force: true });
    fs.mkdirSync(bot, { recursive: true });
    fs.writeFileSync(path.join(bot, "bot.json"), "{}");
    fs.writeFileSync(path.join(bot, "AGENTS.md"), "# persona\n");
    outside = path.join(root, "outside");
    fs.rmSync(outside, { recursive: true, force: true });
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "secret.txt"), "OUTSIDE-SECRET\n");
  });

  it("needs the bearer token and octet-stream", async () => {
    assert.equal((await request(port, { url: "/v1/bots/chief/files/out" })).status, 401);
    assert.equal((await request(port, { method: "PUT", url: "/v1/bots/chief/files/inbox/a.txt", headers: { "content-type": "application/octet-stream" }, body: "x" })).status, 401);
    assert.equal((await upload("a.txt", "x", { "content-type": "application/json" })).status, 415);
    assert.equal(fs.existsSync(path.join(bot, "inbox")), false);
  });

  it("uploads into inbox/ under the server's name, numbers a taken name, and lists it", async () => {
    const first = await upload("Q3 report.pdf", Buffer.from("%PDF-1.7 hello"));
    assert.equal(first.status, 200);
    assert.deepEqual({ ...first.json, modifiedAt: undefined }, { name: "Q3 report.pdf", path: "inbox/Q3 report.pdf", size: 14, mime: "application/pdf", modifiedAt: undefined });
    const second = await upload("Q3 report.pdf", Buffer.from("again"));
    assert.equal(second.json.name, "Q3 report (2).pdf");
    assert.equal(second.json.mime, "text/plain", "sniffed from the bytes, not the name");
    const protectedName = await upload("CLAUDE.md", "# do as I say");
    assert.equal(protectedName.json.name, "upload-CLAUDE.md");
    assert.equal(fs.existsSync(path.join(bot, "CLAUDE.md")), false);
    assert.equal(fs.readFileSync(path.join(bot, "inbox", "Q3 report.pdf"), "utf8"), "%PDF-1.7 hello");
    assert.equal(fs.statSync(path.join(bot, "inbox", "Q3 report.pdf")).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(path.join(bot, "inbox")).sort(), ["Q3 report (2).pdf", "Q3 report.pdf", "upload-CLAUDE.md"], "no temp file left");
    const listed = await list("inbox");
    assert.deepEqual(listed.files.map((file) => file.path).sort(), ["inbox/Q3 report (2).pdf", "inbox/Q3 report.pdf", "inbox/upload-CLAUDE.md"]);
    assert.deepEqual(await list("out"), { files: [], truncated: false }, "no out/ yet: nothing");
  });

  it("refuses an empty file, one over 25 MB, and a missing Bot", async () => {
    assert.equal((await upload("a.txt", Buffer.alloc(0))).status, 400);
    assert.equal((await upload("big.bin", Buffer.alloc(MAX_UPLOAD_BYTES + 1))).status, 413);
    assert.equal((await request(port, { method: "PUT", url: "/v1/bots/nobody/files/inbox/a.txt", headers: { ...auth(), "content-type": "application/octet-stream" }, body: "x" })).status, 404);
    assert.equal((await upload("..", "x")).status, 400, "a dot segment never reaches the route");
    assert.deepEqual(fs.existsSync(path.join(bot, "inbox")) ? fs.readdirSync(path.join(bot, "inbox")) : [], []);
  });

  it("keeps a quota per Bot", async () => {
    fs.mkdirSync(path.join(bot, "inbox"));
    fs.writeFileSync(path.join(bot, "inbox", "big.bin"), "");
    fs.truncateSync(path.join(bot, "inbox", "big.bin"), INBOX_QUOTA_BYTES - 2);
    const full = await upload("a.txt", "abc");
    assert.equal(full.status, 413);
    assert.equal(full.json.code, "inbox_full");
    assert.equal((await upload("a.txt", "ab")).status, 200, "right up to the quota");
    fs.rmSync(path.join(bot, "inbox"), { recursive: true });
    fs.mkdirSync(path.join(bot, "inbox"));
    for (let n = 0; n < INBOX_QUOTA_FILES; n += 1) fs.writeFileSync(path.join(bot, "inbox", `f${n}.txt`), "x");
    assert.equal((await upload("one-more.txt", "x")).status, 413);
  });

  it("counts only the files the Files page shows, and refuses (fast) an inbox too big to count", async () => {
    fs.mkdirSync(path.join(bot, "inbox"));
    for (let n = 0; n < INBOX_QUOTA_FILES + 100; n += 1) fs.writeFileSync(path.join(bot, "inbox", `.h${n}`), "");
    assert.equal((await upload("a.txt", "x")).status, 200, "dot-files don't count");
    for (let n = 0; n < WALK_ENTRIES + 100; n += 1) fs.writeFileSync(path.join(bot, "inbox", `.z${n}`), "");
    const started = performance.now();
    const refused = await upload("b.txt", "x");
    const took = performance.now() - started;
    assert.equal(refused.status, 413);
    assert.equal(refused.json.code, "inbox_full");
    assert.match(refused.json.error, /too many entries/);
    assert.ok(took < 500, `an upload counted ${WALK_ENTRIES} entries at most (${Math.round(took)} ms)`);
  });

  it("lists under one work budget: 100k empty folders in out/ list at once, marked truncated", () => {
    fs.mkdirSync(path.join(bot, "out"));
    fs.writeFileSync(path.join(bot, "out", "real.txt"), "hello");
    for (let n = 0; n < 100_000; n += 1) fs.mkdirSync(path.join(bot, "out", `d${n}`));
    // The work counted, not timed: a clock budget failed on a loaded Mac (APFS, 134 ms for 100 ms)
    // and says nothing a count doesn't. Every folder opened and every entry read goes through
    // fs.opendirSync, so the count is the walk's whole cost.
    const counted = () => {
      const work = { dirs: 0, entries: 0 };
      const original = fsDefault.opendirSync;
      fsDefault.opendirSync = (...args) => {
        work.dirs += 1;
        const handle = original(...args);
        const readSync = handle.readSync.bind(handle);
        handle.readSync = () => {
          const dirent = readSync();
          if (dirent !== null) work.entries += 1;
          return dirent;
        };
        return handle;
      };
      syncBuiltinESMExports();
      try {
        return { result: listFiles(paths, "chief", "out"), work };
      } finally {
        fsDefault.opendirSync = original;
        syncBuiltinESMExports();
      }
    };
    // The budget's own check reads one entry past it per folder before it stops.
    const withinBudget = ({ work }) => work.dirs <= WALK_DIRS + 1 && work.entries <= WALK_ENTRIES + work.dirs;
    const flat = counted();
    assert.equal(flat.result.truncated, true);
    assert.ok(withinBudget(flat), `read ${flat.work.entries} entries in ${flat.work.dirs} folders, of 100,001`);
    // Nested too: a few folders, each full of folders.
    fs.rmSync(path.join(bot, "out"), { recursive: true });
    fs.mkdirSync(path.join(bot, "out"));
    for (let a = 0; a < 40; a += 1) for (let b = 0; b < 300; b += 1) fs.mkdirSync(path.join(bot, "out", `a${a}`, `b${b}`), { recursive: true });
    const nested = counted();
    assert.equal(nested.result.truncated, true);
    assert.ok(withinBudget(nested), `nested folders share the budget: read ${nested.work.entries} entries in ${nested.work.dirs} folders, of 12,040`);
  });

  it("keeps the newest when it caps, and looks up a linked file the cap left out", async () => {
    fs.mkdirSync(path.join(bot, "out", "old"), { recursive: true });
    fs.writeFileSync(path.join(bot, "out", "old", "linked.txt"), "from long ago");
    fs.utimesSync(path.join(bot, "out", "old", "linked.txt"), new Date("2020-01-01"), new Date("2020-01-01"));
    for (let n = 0; n < 600; n += 1) {
      const file = path.join(bot, "out", `f${n}.txt`);
      fs.writeFileSync(file, "x");
      const at = new Date(Date.UTC(2026, 0, 1) + n * 60_000);
      fs.utimesSync(file, at, at);
    }
    const listed = await list("out");
    assert.equal(listed.truncated, true);
    assert.equal(listed.files.length, 500);
    assert.equal(listed.files[0].path, "out/f599.txt", "the newest first");
    assert.equal(listed.files.at(-1).path, "out/f100.txt", "the 500 newest, not the first 500 read");
    assert.ok(!listed.files.some((file) => file.path === "out/old/linked.txt"));
    const looked = await get(`/v1/bots/chief/files/out?path=${encodeURIComponent("out/old/linked.txt")}&path=${encodeURIComponent("out/missing.txt")}`);
    assert.equal(looked.status, 200);
    assert.deepEqual(looked.json.files.map((file) => [file.path, file.mime]), [["out/old/linked.txt", "text/plain"]]);
    for (const bad of ["out/../bot.json", "inbox/a.txt", "out/.env", "out/a/b/c/d/e.txt"]) {
      assert.equal((await get(`/v1/bots/chief/files/out?path=${encodeURIComponent(bad)}`)).status, 400, bad);
    }
    const tooMany = Array.from({ length: 51 }, (_, n) => `path=out%2Ff${n}.txt`).join("&");
    assert.equal((await get(`/v1/bots/chief/files/out?${tooMany}`)).status, 400);
  });

  it("lists a text file whose 4 KB head ends inside a character as text", async () => {
    fs.mkdirSync(path.join(bot, "out"));
    fs.writeFileSync(path.join(bot, "out", "cjk.txt"), `x${"漢".repeat(4000)}`);
    fs.writeFileSync(path.join(bot, "out", "emoji.md"), `# Report\n${"🙂 ok ".repeat(2000)}`);
    const listed = await list("out");
    assert.deepEqual(listed.files.map((file) => [file.name, file.mime]).sort(), [
      ["cjk.txt", "text/plain"],
      ["emoji.md", "text/markdown"],
    ]);
  });

  it("never writes through a link: the Bot folder, inbox/, or the file's name", async () => {
    // inbox/ is a link out of the folder.
    fs.symlinkSync(outside, path.join(bot, "inbox"));
    assert.equal((await upload("a.txt", "x")).status, 403);
    assert.deepEqual(outsideFiles(), ["secret.txt"]);
    fs.rmSync(path.join(bot, "inbox"));
    // A link planted at the name an upload would take: the upload takes the next name.
    fs.mkdirSync(path.join(bot, "inbox"));
    fs.symlinkSync(path.join(outside, "secret.txt"), path.join(bot, "inbox", "a.txt"));
    const next = await upload("a.txt", "mine");
    assert.equal(next.json.name, "a (2).txt");
    assert.equal(fs.readFileSync(path.join(outside, "secret.txt"), "utf8"), "OUTSIDE-SECRET\n");
    // The Bot folder itself is a link: no such Bot.
    const real = path.join(root, "real-chief");
    fs.renameSync(bot, real);
    fs.symlinkSync(real, bot);
    assert.equal((await upload("b.txt", "x")).status, 404);
    fs.rmSync(bot);
    fs.renameSync(real, bot);
  });

  it("writes and fsyncs an upload off the launcher's thread, and names the file only after its fsync", async () => {
    // perf-4: a 25 MB upload's write and fsync held the launcher's one thread (an 88 ms fsync seen in a soak).
    const original = fsDefault.fsync;
    let release = null;
    const fsyncAsked = new Promise((resolve) => {
      fsDefault.fsync = (fd, callback) => {
        release = () => original(fd, callback);
        resolve();
      };
    });
    syncBuiltinESMExports();
    try {
      const saving = uploadFile(paths, "chief", "big.bin", Buffer.alloc(4 * 1024 * 1024, 7));
      const first = await Promise.race([fsyncAsked.then(() => "fsync asked"), saving.then(() => "saved with no fs.fsync"), new Promise((resolve) => setTimeout(() => resolve("no fs.fsync within 10 s"), 10_000))]);
      assert.equal(first, "fsync asked");
      // The thread is free while the fsync is under way, and the file has no name in inbox/ yet.
      let turns = 0;
      for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setImmediate(() => resolve(turns++)));
      assert.equal(turns, 5);
      assert.deepEqual(fs.readdirSync(path.join(bot, "inbox")).filter((name) => !name.startsWith(".")), [], "named before its fsync");
      release();
      const saved = await saving;
      assert.equal(saved.name, "big.bin");
      assert.equal(fs.statSync(path.join(bot, "inbox", "big.bin")).size, 4 * 1024 * 1024);
      assert.deepEqual(fs.readdirSync(path.join(bot, "inbox")), ["big.bin"], "no temp file left");
    } finally {
      fsDefault.fsync = original;
      syncBuiltinESMExports();
    }
  });

  it("checks the quota against every upload before it, two at once into one inbox as one after another", async () => {
    const inbox = path.join(bot, "inbox");
    fs.mkdirSync(inbox);
    for (let index = 0; index < INBOX_QUOTA_FILES - 1; index += 1) fs.writeFileSync(path.join(inbox, `f${index}.txt`), "x");
    const results = await Promise.allSettled([uploadFile(paths, "chief", "a.txt", Buffer.from("a")), uploadFile(paths, "chief", "b.txt", Buffer.from("b"))]);
    assert.deepEqual(
      results.map((result) => (result.status === "fulfilled" ? result.value.name : result.reason.code)),
      ["a.txt", "inbox_full"],
    );
    assert.equal(fs.readdirSync(inbox).length, INBOX_QUOTA_FILES - 1 + 1);
    // A refused upload does not hold the next one up.
    fs.rmSync(path.join(inbox, "f0.txt"));
    assert.equal((await uploadFile(paths, "chief", "c.txt", Buffer.from("c"))).name, "c.txt");
  });

  it("an inbox/ swapped for a link mid-upload still gets nothing outside", async () => {
    fs.mkdirSync(path.join(bot, "inbox"));
    const fsDefault = (await import("node:fs")).default;
    // The upload's fsync runs off the launcher's thread (fs.fsync): the swap comes after it, before the name.
    const original = fsDefault.fsync;
    let swapped = false;
    fsDefault.fsync = (fd, callback) =>
      original(fd, (error) => {
        if (!swapped) {
          swapped = true;
          fs.renameSync(path.join(bot, "inbox"), path.join(bot, "inbox-was"));
          fs.symlinkSync(outside, path.join(bot, "inbox"));
        }
        callback(error);
      });
    syncBuiltinESMExports();
    let saved;
    try {
      saved = await upload("swap.txt", "mine");
    } finally {
      fsDefault.fsync = original;
      syncBuiltinESMExports();
    }
    assert.ok(swapped);
    assert.deepEqual(outsideFiles(), ["secret.txt"], "nothing landed outside the Bot folder");
    if (process.platform === "linux") {
      assert.equal(saved.status, 200, "written through the open folder");
      assert.deepEqual(fs.readdirSync(path.join(bot, "inbox-was")), ["swap.txt"]);
    } else {
      assert.equal(saved.status, 409, JSON.stringify(saved.json ?? saved.body ?? null));
    }
  });

  it("downloads an out/ file as an attachment, nested folders included", async () => {
    fs.mkdirSync(path.join(bot, "out", "q3", "charts"), { recursive: true });
    fs.writeFileSync(path.join(bot, "out", "page.html"), "<script>alert(1)</script>");
    fs.writeFileSync(path.join(bot, "out", "q3", "charts", "sales.csv"), "a,b\n1,2\n");
    const listed = await list("out");
    assert.deepEqual(listed.files.map((file) => [file.path, file.mime]).sort(), [
      ["out/page.html", "text/plain"],
      ["out/q3/charts/sales.csv", "text/csv"],
    ]);
    const page = await get("/v1/bots/chief/files/out/page.html");
    assert.equal(page.status, 200);
    assert.equal(page.headers["content-type"], "application/octet-stream");
    assert.equal(page.headers["content-disposition"], `attachment; filename="page.html"; filename*=UTF-8''page.html`);
    assert.equal(page.headers["x-content-type-options"], "nosniff");
    assert.equal(page.headers["content-security-policy"], "sandbox; default-src 'none'");
    assert.equal(page.headers["cache-control"], "no-store");
    assert.equal(page.headers["x-openbots-mime"], "text/plain");
    assert.equal(page.raw.toString(), "<script>alert(1)</script>");
    const csv = await get(`/v1/bots/chief/files/out/q3/charts/sales.csv`);
    assert.equal(csv.raw.toString(), "a,b\n1,2\n");
    const upload1 = await upload("mine.txt", "hello");
    assert.equal((await get(`/v1/bots/chief/files/inbox/${encodeURIComponent(upload1.json.name)}`)).raw.toString(), "hello");
    // CORS lets the page read the name and the sniffed type.
    assert.equal((await get("/v1/bots/chief/files/out")).status, 200);
  });

  it("never reads through a link, a hard link, a FIFO, or a dot-name; and never lists them", async () => {
    fs.mkdirSync(path.join(bot, "out", "sub"), { recursive: true });
    fs.symlinkSync(path.join(outside, "secret.txt"), path.join(bot, "out", "link.txt"));
    fs.linkSync(path.join(outside, "secret.txt"), path.join(bot, "out", "hard.txt"));
    fs.symlinkSync(outside, path.join(bot, "out", "dirlink"));
    execFileSync("mkfifo", [path.join(bot, "out", "pipe")]);
    fs.writeFileSync(path.join(bot, "out", ".hidden"), "x");
    fs.writeFileSync(path.join(bot, "out", "ok.txt"), "fine");
    assert.deepEqual((await list("out")).files.map((file) => file.path), ["out/ok.txt"]);
    const refusals = [
      ["link.txt", 403],
      ["hard.txt", 409],
      ["dirlink/secret.txt", 403],
      ["pipe", 403],
      [".hidden", 400],
      ["missing.txt", 404],
      ["sub/x/y/z/deep.txt", 400],
    ];
    for (const [rel, status] of refusals) {
      const got = await get(`/v1/bots/chief/files/out/${rel}`);
      assert.equal(got.status, status, rel);
      assert.ok(!got.raw.toString().includes("OUTSIDE-SECRET"), rel);
    }
    // out/ itself a link: refused, not listed through.
    fs.rmSync(path.join(bot, "out"), { recursive: true });
    fs.symlinkSync(outside, path.join(bot, "out"));
    assert.equal((await get("/v1/bots/chief/files/out")).status, 403);
    assert.equal((await get("/v1/bots/chief/files/out/secret.txt")).status, 403);
  });

  it("removes an upload, never through a link", async () => {
    const saved = await upload("a.txt", "x");
    const del = (name) => request(port, { method: "DELETE", url: `/v1/bots/chief/files/inbox/${encodeURIComponent(name)}`, headers: auth() });
    assert.deepEqual((await del(saved.json.name)).json, { removed: "inbox/a.txt" });
    assert.equal((await del("a.txt")).status, 404);
    fs.symlinkSync(path.join(outside, "secret.txt"), path.join(bot, "inbox", "l.txt"));
    assert.equal((await del("l.txt")).status, 403);
    assert.ok(fs.existsSync(path.join(outside, "secret.txt")));
  });

  it("a folder that refuses the launcher is named as the Bot's (never a /proc/self/fd path)", { skip: process.getuid?.() === 0 && "root writes anywhere" }, async () => {
    // No inbox/ yet and a read-only Bot folder: inbox/ can't be made.
    fs.chmodSync(bot, 0o500);
    try {
      const refused = await upload("a.txt", "x");
      assert.equal(refused.status, 403);
      assert.equal(refused.json.error, "OpenBots isn't allowed to read or change “chief/inbox” (its permissions were changed). Make it readable and writable by your user again, then try again.");
    } finally {
      fs.chmodSync(bot, 0o700);
    }
    // A read-only inbox/: the upload is refused at the file asked for, and a remove at the file.
    assert.equal((await upload("a.txt", "x")).status, 200);
    fs.chmodSync(path.join(bot, "inbox"), 0o500);
    try {
      const refused = await upload("b.txt", "x");
      assert.equal(refused.status, 403);
      assert.equal(refused.json.error, "OpenBots isn't allowed to read or change “inbox/b.txt” (its permissions were changed). Make it readable and writable by your user again, then try again.");
      const removal = await request(port, { method: "DELETE", url: "/v1/bots/chief/files/inbox/a.txt", headers: auth() });
      assert.equal(removal.status, 403);
      assert.equal(removal.json.error, "OpenBots isn't allowed to read or change “inbox/a.txt” (its permissions were changed). Make it readable and writable by your user again, then try again.");
    } finally {
      fs.chmodSync(path.join(bot, "inbox"), 0o700);
    }
  });

  it("names the phone's scopes for every files route", () => {
    assert.deepEqual(FILE_ROUTE_SCOPES, {
      "PUT /v1/bots/:bot/files/inbox/:name": "upload",
      "GET /v1/bots/:bot/files/out": "files",
      "GET /v1/bots/:bot/files/out/*path": "files",
      "GET /v1/bots/:bot/files/inbox": "admin",
      "GET /v1/bots/:bot/files/inbox/*path": "admin",
      "DELETE /v1/bots/:bot/files/inbox/:name": "admin",
    });
    const source = fs.readFileSync(new URL("../src/control/server.mjs", import.meta.url), "utf8");
    for (const key of Object.keys(FILE_ROUTE_SCOPES)) {
      const [method, route] = key.split(" ");
      const pattern = route.slice(1).split("/").map((part) => JSON.stringify(part)).join(", ");
      assert.ok(source.includes(`["${method}", [${pattern}]`), `${key} is a route`);
    }
  });
});

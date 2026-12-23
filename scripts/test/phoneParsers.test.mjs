import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { PNPM_ENV, pnpmArgs, sanitizedEnv } from "../lib/common.mjs";
import { LIBRARY, parserUrls, PINS_FILE, placeParsers, vendoredManifest } from "../lib/phoneParsers.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-parsers-")));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const tarball = () => {
  const { dependencies } = JSON.parse(fs.readFileSync(path.join(root, "vendor/t3code/apps/mobile/package.json"), "utf8"));
  return path.join(root, "vendor/t3code/apps/mobile", dependencies[LIBRARY].slice("file:".length));
};

/** A gzipped tarball of `files` under `top`, as bytes. */
function pack(top, files) {
  const work = fs.mkdtempSync(path.join(dir, "pack-"));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(work, top, name)), { recursive: true });
    fs.writeFileSync(path.join(work, top, name), text);
  }
  assert.equal(spawnSync("tar", ["-czf", path.join(work, "out.tgz"), "-C", work, top]).status, 0);
  return fs.readFileSync(path.join(work, "out.tgz"));
}

/** The library with its real copy step and two made-up parsers; what npm and GitHub serve; the pins. */
function world() {
  const library = fs.mkdtempSync(path.join(dir, "library-"));
  assert.equal(spawnSync("tar", ["-xzf", tarball(), "-C", library, "--strip-components=1", "package/vendor-grammars.mjs"]).status, 0);
  const parser = (id) => pack("package", { "src/parser.c": `/* ${id} */`, "src/tree_sitter/parser.h": "", "queries/highlights.scm": "; q" });
  const runtime = pack("tree-sitter-9", { "lib/src/lib.c": "/* runtime */", "lib/include/tree_sitter/api.h": "" });
  const manifest = {
    runtime: { ref: "v9", tarball: "https://github.com/x/tree-sitter.tar.gz", sha256: sha256(runtime) },
    grammars: { json: { package: "tree-sitter-json", version: "1.0.0" }, md: { package: "@scope/tree-sitter-md", version: "2.0.0" } },
  };
  const highlight = path.join(library, "cpp", "highlight");
  fs.mkdirSync(path.join(highlight, "vendor"), { recursive: true });
  fs.writeFileSync(path.join(highlight, "grammar-versions.json"), JSON.stringify(manifest));
  const [runtimeUrl, jsonUrl, mdUrl] = parserUrls(manifest);
  const served = { [runtimeUrl]: runtime, [jsonUrl]: parser("json"), [mdUrl]: parser("md") };
  const pins = Object.fromEntries(Object.entries(served).map(([url, bytes]) => [url, sha256(bytes)]));
  const asked = [];
  const fetchImpl = async (url) => (asked.push(url), new Response(served[url]));
  const cache = fs.mkdtempSync(path.join(dir, "cache-"));
  const parserFile = path.join(highlight, "vendor", "grammars", "json", "parser.c");
  return { library, served, pins, asked, jsonUrl, mdUrl, cache, parserFile, place: (over = {}) => placeParsers(library, { pins, cache, fetchImpl, say: () => {}, ...over }) };
}

describe("the phone's code parsers come only from files with a committed digest", () => {
  it("every file the vendored library asks for has a digest, and nothing else does", () => {
    const manifest = vendoredManifest();
    const pins = JSON.parse(fs.readFileSync(PINS_FILE, "utf8"));
    assert.deepEqual(Object.keys(pins), parserUrls(manifest), "the pin moved them: `node scripts/lib/phoneParsers.mjs --record`, then read the diff");
    for (const [url, digest] of Object.entries(pins)) assert.match(digest, /^[0-9a-f]{64}$/, url);
    assert.equal(pins[parserUrls(manifest)[0]], manifest.runtime.sha256, "the runtime's is the library's own");
  });

  it("puts them in place once, and again when a file there is changed or gone", async () => {
    const w = world();
    assert.equal(await w.place(), true);
    assert.equal(fs.readFileSync(w.parserFile, "utf8"), "/* json */");
    assert.deepEqual(w.asked, Object.keys(w.pins));
    assert.equal(await w.place(), false, "nothing to do");
    fs.writeFileSync(w.parserFile, "/* changed */");
    assert.equal(await w.place(), true);
    assert.equal(fs.readFileSync(w.parserFile, "utf8"), "/* json */");
    assert.equal(w.asked.length, 3, "from the checked downloads, not the network again");
  });

  it("replaces what the library's own install script left (it writes no record of ours)", async () => {
    const w = world();
    fs.mkdirSync(path.dirname(w.parserFile), { recursive: true });
    fs.writeFileSync(w.parserFile, "/* unchecked */");
    assert.equal(await w.place(), true);
    assert.equal(fs.readFileSync(w.parserFile, "utf8"), "/* json */");
  });

  it("one changed byte is refused, and no parser is left in place", async () => {
    const w = world();
    const bytes = Buffer.from(w.served[w.mdUrl]);
    bytes[bytes.length >> 1] ^= 1;
    w.served[w.mdUrl] = bytes;
    fs.mkdirSync(path.dirname(w.parserFile), { recursive: true });
    fs.writeFileSync(w.parserFile, "/* unchecked, from before */");
    await assert.rejects(w.place(), /is not the pinned/);
    assert.equal(fs.existsSync(path.dirname(path.dirname(w.parserFile))), false);
    assert.ok(!fs.existsSync(path.join(w.cache, `${w.pins[w.mdUrl]}.tgz`)), "nor kept for later under the pinned name");
  });

  it("a file with no digest is not downloaded", async () => {
    const w = world();
    const { [w.mdUrl]: _gone, ...pins } = w.pins;
    await assert.rejects(w.place({ pins }), /has no digest/);
    assert.ok(!w.asked.includes(w.mdUrl));
  });

  it("the copy step's fetch hands over only checked files, each checked again", () => {
    const file = path.join(dir, "one.tgz");
    fs.writeFileSync(file, "right");
    const files = { "https://a.test/one.tgz": { file, sha256: sha256("right") } };
    const ask = (url) =>
      spawnSync(process.execPath, ["--import", pathToFileURL(path.join(root, "scripts/phone-parsers/pinned-fetch.mjs")).href, "-e", `fetch(${JSON.stringify(url)}).then((r) => r.text()).then(console.log)`], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, OPENBOTS_PHONE_PARSERS: JSON.stringify(files) },
      });
    assert.equal(ask("https://a.test/one.tgz").stdout, "right\n");
    assert.match(ask("https://a.test/two.tgz").stderr, /has no digest/);
    fs.writeFileSync(file, "wrong");
    assert.match(ask("https://a.test/one.tgz").stderr, /is not the pinned/);
  });
});

describe("the library's own install script never runs", () => {
  it("pnpm is told so for every version of it, and for nothing else", () => {
    const { hooks } = createRequire(import.meta.url)(PNPM_ENV.pnpm_config_global_pnpmfile);
    const { allowBuilds } = hooks.updateConfig({ allowBuilds: { esbuild: true, [`${LIBRARY}@file:apps/mobile/deps/x.tgz`]: true } });
    assert.deepEqual(allowBuilds, { esbuild: true, [`${LIBRARY}@file:apps/mobile/deps/x.tgz`]: false, [LIBRARY]: false });
    assert.equal(hooks.updateConfig({ allowBuilds: { esbuild: true }, other: 1 }).other, 1);
  });

  it("the pinned pnpm obeys it, in a workspace that allows the script (a renamed setting would not)", { timeout: 120_000 }, () => {
    const at = path.join(dir, "workspace");
    fs.mkdirSync(at);
    for (const name of [LIBRARY, "other"]) {
      fs.writeFileSync(path.join(at, `${name}.tgz`), pack("package", { "package.json": JSON.stringify({ name, version: "1.0.0", scripts: { postinstall: "node -e \"fs.writeFileSync('ran','')\"" } }) }));
    }
    fs.writeFileSync(path.join(at, "package.json"), JSON.stringify({ name: "w", private: true, dependencies: { [LIBRARY]: `file:${LIBRARY}.tgz`, other: "file:other.tgz" } }));
    fs.writeFileSync(path.join(at, "pnpm-workspace.yaml"), `packages: ["."]\nallowBuilds:\n  "${LIBRARY}@file:${LIBRARY}.tgz": true\n  "other@file:other.tgz": true\n`);
    const { command, args } = pnpmArgs(["install", "--offline", "--store-dir", path.join(dir, "store")]);
    // Corepack reads the pnpm version from the nearest manifest: T3's, whose pnpm is already here.
    const { packageManager } = JSON.parse(fs.readFileSync(path.join(root, "vendor/t3code/package.json"), "utf8"));
    const run = spawnSync(command, [packageManager, ...args.slice(1)], { cwd: at, encoding: "utf8", env: sanitizedEnv(PNPM_ENV) });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const ran = (name) => fs.existsSync(path.join(at, "node_modules", name, "ran"));
    assert.deepEqual([ran(LIBRARY), ran("other")], [false, true]);
  });
});

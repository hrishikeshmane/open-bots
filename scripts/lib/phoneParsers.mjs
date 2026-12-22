// The phone app's markdown library (react-native-enriched-markdown, T3's tarball) colours code with
// tree-sitter: a native build compiles its runtime and 19 grammars from C sources that are not in the
// tarball. Its install script downloads them from npm by version, with no digest. That script never
// runs here (phone-parsers/skip-install-script.cjs): the same files are fetched against the sha256
// digests in phone-parsers/pins.json, then put in place by the library's own copy step, whose `fetch`
// hands out only those checked files (phone-parsers/pinned-fetch.mjs). Only a native build needs them.
//
//   node scripts/lib/phoneParsers.mjs            put them in place (npm run setup:mobile does)
//   node scripts/lib/phoneParsers.mjs --record   write pins.json anew for the library vendor/ names
//                                                (npm run t3:bump does; read the diff)
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { cacheDir, fetchHttps, fetchPinned } from "../../apps/openbots/src/compatFetch.mjs";
import { fail, isDirectory, log, repoRoot, t3Root } from "./common.mjs";

export const LIBRARY = "react-native-enriched-markdown";
export const PINS_FILE = path.join(repoRoot, "scripts", "phone-parsers", "pins.json");
const HERE = path.join(repoRoot, "scripts", "phone-parsers");
const MANIFEST = path.join("cpp", "highlight", "grammar-versions.json");
const VENDOR = path.join("cpp", "highlight", "vendor");
/** What the copy step writes under VENDOR (`generated` and `guarded` come with the tarball). */
const WRITTEN = ["tree-sitter", "grammars"];
const STAMP = ".openbots-pinned";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const readPins = (file = PINS_FILE) => JSON.parse(fs.readFileSync(file, "utf8"));

/** Every address the library's copy step asks for, from its own list of versions (vendor-grammars.mjs builds them so). */
export function parserUrls(manifest) {
  const { ref, tarball } = manifest.runtime;
  const grammars = Object.values(manifest.grammars).map(({ package: name, version }) => `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`);
  return [...new Set([tarball ?? `https://github.com/tree-sitter/tree-sitter/archive/refs/tags/${ref}.tar.gz`, ...grammars])];
}

/** The library's list of versions, from the tarball vendor/ pins (nothing installed). */
export function vendoredManifest() {
  const { dependencies } = JSON.parse(fs.readFileSync(path.join(t3Root, "apps", "mobile", "package.json"), "utf8"));
  const tarball = path.join(t3Root, "apps", "mobile", dependencies[LIBRARY].slice("file:".length));
  const out = spawnSync("tar", ["-xzOf", tarball, `package/${MANIFEST}`], { encoding: "utf8", maxBuffer: 1024 * 1024 });
  if (out.status !== 0) throw new Error(`no ${MANIFEST} in ${tarball}: ${out.stderr}`);
  return JSON.parse(out.stdout);
}

/** The installed library's folder, or null in a checkout without the phone's toolchain. */
export function installedLibrary(app = path.join(t3Root, "apps", "bot-mobile")) {
  const dir = path.join(app, "node_modules", LIBRARY);
  return isDirectory(dir) ? fs.realpathSync(dir) : null;
}

/** One digest over every file the copy step wrote: its path and its bytes. */
function treeDigest(vendor) {
  const hash = crypto.createHash("sha256");
  for (const top of WRITTEN) {
    const root = path.join(vendor, top);
    if (!isDirectory(root)) return null;
    for (const file of fs.readdirSync(root, { recursive: true }).map(String).sort()) {
      if (fs.statSync(path.join(root, file)).isFile()) hash.update(`${top}/${file}\0${sha256(fs.readFileSync(path.join(root, file)))}\n`);
    }
  }
  return hash.digest("hex");
}

/**
 * The parser sources in `library`, from checked files alone. Whatever is there that this did not
 * write from today's pins (the install script's, an earlier pin's, a changed file) is replaced.
 * Returns whether it wrote them; throws, leaving none, when a file is not the pinned one or has no pin.
 */
export async function placeParsers(library, { pins = readPins(), cache = path.join(cacheDir(), "phone-parsers"), fetchImpl, say = log } = {}) {
  const vendor = path.join(library, VENDOR);
  const manifestFile = path.join(library, MANIFEST);
  const urls = parserUrls(JSON.parse(fs.readFileSync(manifestFile, "utf8")));
  const stamp = path.join(vendor, STAMP);
  const want = sha256(JSON.stringify(urls.map((url) => [url, pins[url] ?? null])));
  const recorded = fs.existsSync(stamp) ? fs.readFileSync(stamp, "utf8").trim() : null;
  if (recorded !== null && recorded === `${want} ${treeDigest(vendor)}`) return false;
  for (const name of [...WRITTEN, STAMP]) fs.rmSync(path.join(vendor, name), { recursive: true, force: true });
  const files = {};
  for (const url of urls) {
    if (!Object.hasOwn(pins, url)) throw new Error(`${url} has no digest in ${path.relative(repoRoot, PINS_FILE)}: not downloaded (\`node scripts/lib/phoneParsers.mjs --record\` writes it)`);
    const file = path.join(cache, `${pins[url]}.tgz`);
    await fetchPinned([url], pins[url], file, { fetchImpl, log: say });
    files[url] = { file, sha256: pins[url] };
  }
  const copy = spawnSync(process.execPath, ["--import", pathToFileURL(path.join(HERE, "pinned-fetch.mjs")).href, path.join(library, "vendor-grammars.mjs"), "--from-npm", "--force", "--vendor-dir", vendor, "--manifest", manifestFile], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, TMPDIR: os.tmpdir(), OPENBOTS_PHONE_PARSERS: JSON.stringify(files) },
  });
  const digest = copy.status === 0 ? treeDigest(vendor) : null;
  if (digest === null) {
    for (const name of WRITTEN) fs.rmSync(path.join(vendor, name), { recursive: true, force: true });
    throw new Error(`${LIBRARY}'s copy step failed:\n${copy.stdout}${copy.stderr}`);
  }
  fs.writeFileSync(stamp, `${want} ${digest}\n`);
  return true;
}

/** `placeParsers` for this checkout; nothing where the phone app is not installed. */
export async function restorePhoneParsers() {
  const library = installedLibrary();
  if (library === null) return;
  try {
    if (await placeParsers(library)) log("the phone's code parsers: in place, each file checked against scripts/phone-parsers/pins.json");
  } catch (error) {
    fail(`the phone's code parsers are not in place: ${error.message}\nThe phone app's typecheck and tests run without them; a native build would have no colours in code.`);
  }
}

/**
 * pins.json for the library vendor/ names: what each address serves today, refused when one no longer
 * serves what was pinned before. Its diff is what a person reads.
 */
export async function recordPins() {
  const manifest = vendoredManifest();
  const before = readPins();
  const pins = {};
  for (const url of parserUrls(manifest)) {
    const { status, buffer } = await fetchHttps(url);
    if (buffer === null) fail(`${url}: HTTP ${status}`);
    pins[url] = sha256(buffer);
    if (Object.hasOwn(before, url) && before[url] !== pins[url]) fail(`${url} no longer serves what was pinned (${before[url]}): not recorded`);
  }
  const runtime = parserUrls(manifest)[0];
  if (pins[runtime] !== manifest.runtime.sha256) fail(`${runtime} is not the one the library itself pins`);
  fs.writeFileSync(PINS_FILE, `${JSON.stringify(pins, null, 2)}\n`);
  log(`recorded ${Object.keys(pins).length} digests in ${path.relative(repoRoot, PINS_FILE)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) await (process.argv.includes("--record") ? recordPins() : restorePhoneParsers());

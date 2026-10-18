#!/usr/bin/env node
// Builds OpenBots' prebuilt sandbox tools: bubblewrap (`bwrap`) and `socat`, static-pie against
// musl, so they run on any x86_64 Linux whatever its C library (docs/guide/sandbox-without-root.md).
//
//   node scripts/sandbox-tools/build.mjs [--out DIR] [--work DIR] [--runtime docker|podman]
//                                        [--jobs N] [--cpus N] [--twice] [--keep-work]
//
// 1. Downloads the pinned source tarballs (sources.json) over https into the work dir and checks
//    each sha256 (the launcher's own fetchPinned, compatFetch.mjs) before anything reads them.
// 2. Runs build-in-container.sh in the pinned Alpine image (by digest), the tarballs mounted
//    read-only, SOURCE_DATE_EPOCH fixed. The packages are named, not versioned: Alpine replaces a
//    release's packages when it patches them, so the versions installed are recorded instead.
//    Nothing is installed on this machine: the container is removed when it ends (--rm).
// 3. Checks the binaries here (static ELF x86-64, no interpreter, no shared library; their
//    versions), and writes DIR/{bwrap,socat}, DIR/sandbox-tools-build.json (sha256s, sizes,
//    versions, the sources with their URLs and hashes, the builder image and every package in
//    it, the flags, this checkout's commit, the host, the timings) and DIR/SHA256SUMS.
//    `--twice` builds again in a fresh container and fails unless both builds are byte-identical.
//    Then it says whether the bytes are the ones this checkout's launcher pins.
//
// sandbox-tools-build.json is SELF-REPORTED: it says what this script did, and nothing checks it
// but this script. The trust root is the launcher's pin of the output bytes
// (apps/openbots/src/prebuiltTools.mjs PREBUILT_SANDBOX_TOOLS): `openbots tools install --from DIR`
// takes only bytes that hash to it. When the bytes change (a new Alpine package, a source bump),
// the maintainer step is: rebuild with --twice, compare (why did they change? the manifests'
// packagesInstalled say), then update the pin (sha256, size, version) in the same commit as
// sources.json. Without a container runtime this stops and points at the by-hand build (exit 2).
//
// Heavy work stays gentle: the container gets --cpus 2 and a low CPU weight, this script runs
// its own processes under nice/ionice (AGENTS.md "Don't disrupt the user's T3").
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { fetchPinned } from "../../apps/openbots/src/compatFetch.mjs";
import { PREBUILT_SANDBOX_TOOLS } from "../../apps/openbots/src/prebuiltTools.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const SOURCES = path.join(here, "sources.json");
const CONTAINER_SCRIPT = path.join(here, "build-in-container.sh");
export const BUILD_MANIFEST = "sandbox-tools-build.json";
const TOOLS = ["bwrap", "socat"];

const say = (message) => process.stdout.write(`[sandbox-tools] ${message}\n`);
const fail = (message, code = 1) => {
  process.stderr.write(`[sandbox-tools] error: ${message}\n`);
  process.exit(code);
};
const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

/** `nice -n 10 ionice -c3` where they exist (scripts/lib/common.mjs gentlePrefix, without its env scrub). */
function gentle(command, args) {
  const prefix = [];
  if (process.env.OPEN_BOTS_GENTLE !== "0") {
    if (fs.existsSync("/usr/bin/nice") || fs.existsSync("/bin/nice")) prefix.push("nice", "-n", "10");
    if (fs.existsSync("/usr/bin/ionice")) prefix.push("ionice", "-c3");
  }
  return prefix.length > 0 ? [prefix[0], [...prefix.slice(1), command, ...args]] : [command, args];
}

function capture(command, args, options = {}) {
  const [cmd, full] = options.gentle ? gentle(command, args) : [command, args];
  const result = spawnSync(cmd, full, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: options.timeout ?? 60_000, cwd: options.cwd ?? repoRoot });
  return { ok: result.status === 0, status: result.status, stdout: (result.stdout ?? "").trim(), stderr: (result.stderr ?? "").trim(), error: result.error };
}

/**
 * What an ELF file is: `{ machine, type, interpreter, needed }` (x86-64 only: `machine` 62).
 * Static-pie is `type: "DYN"` with no interpreter and nothing needed; a dynamic binary names its
 * loader and libraries.
 */
export function elfInfo(buffer) {
  if (buffer.length < 64 || buffer.readUInt32BE(0) !== 0x7f454c46) throw new Error("not an ELF file");
  if (buffer[4] !== 2 || buffer[5] !== 1) throw new Error("not a 64-bit little-endian ELF file");
  const type = { 2: "EXEC", 3: "DYN" }[buffer.readUInt16LE(16)] ?? `type ${buffer.readUInt16LE(16)}`;
  const machine = buffer.readUInt16LE(18);
  const phoff = Number(buffer.readBigUInt64LE(32));
  const phentsize = buffer.readUInt16LE(54);
  const phnum = buffer.readUInt16LE(56);
  let interpreter = null;
  let dynamic = null;
  for (let index = 0; index < phnum; index += 1) {
    const at = phoff + index * phentsize;
    const kind = buffer.readUInt32LE(at);
    const offset = Number(buffer.readBigUInt64LE(at + 8));
    const size = Number(buffer.readBigUInt64LE(at + 32));
    if (kind === 3) interpreter = buffer.subarray(offset, offset + size).toString("latin1").replace(/\0+$/, "");
    if (kind === 2) dynamic = { offset, size };
  }
  let needed = 0;
  if (dynamic) {
    for (let at = dynamic.offset; at + 16 <= dynamic.offset + dynamic.size; at += 16) {
      const tag = buffer.readBigInt64LE(at);
      if (tag === 0n) break;
      if (tag === 1n) needed += 1;
    }
  }
  return { machine, type, interpreter, needed };
}

/** Which container runtime answers here: `{ name, version }`, or null. */
function containerRuntime(wanted) {
  for (const name of wanted ? [wanted] : ["docker", "podman"]) {
    const probe = capture(name, ["version", "--format", name === "podman" ? "{{.Server.Version}}" : "{{.Server.Version}}"], { timeout: 20_000 });
    if (probe.ok && probe.stdout !== "") return { name, version: probe.stdout.split("\n")[0] };
  }
  return null;
}

function hostDescription() {
  let pretty = null;
  try {
    pretty = /^PRETTY_NAME="?([^"\n]*)"?/m.exec(fs.readFileSync("/etc/os-release", "utf8"))?.[1] ?? null;
  } catch {
    // no os-release
  }
  const glibc = capture("ldd", ["--version"]).stdout.split("\n")[0] || null;
  // No kernel release: it names the build machine, not the build (the manifest ships in the package).
  return { os: pretty, kernel: `${os.type()} ${os.machine()}`, glibc, cpus: os.cpus().length };
}

function checkout() {
  const head = capture("git", ["rev-parse", "HEAD"]);
  const dirty = capture("git", ["status", "--porcelain", "--", "scripts/sandbox-tools"]);
  return { commit: head.ok ? head.stdout : null, scriptsChanged: dirty.ok ? dirty.stdout !== "" : null };
}

/** One container build into `out`: the binaries and builder.json. */
function buildOnce({ runtime, pins, srcDir, out, jobs, cpus }) {
  fs.mkdirSync(out, { recursive: true });
  const bwrap = pins.sources.find((source) => source.name === "bubblewrap");
  const socat = pins.sources.find((source) => source.name === "socat");
  const rootless = runtime.name === "podman";
  const env = {
    BWRAP_TARBALL: bwrap.file,
    BWRAP_VERSION: bwrap.version,
    SOCAT_TARBALL: socat.file,
    SOCAT_VERSION: socat.version,
    APK_PACKAGES: pins.builder.packages.join(" "),
    PIN_CFLAGS: pins.builder.cflags,
    PIN_LDFLAGS: pins.builder.ldflags,
    BWRAP_MESON: pins.builder.bubblewrap,
    SOCAT_CONFIGURE: pins.builder.socat,
    SOURCE_DATE_EPOCH: String(pins.sourceDateEpoch),
    // Rootless podman maps the container's root to this user already.
    HOST_UID: String(rootless ? 0 : process.getuid()),
    HOST_GID: String(rootless ? 0 : process.getgid()),
    JOBS: String(jobs),
  };
  const args = [
    "run",
    "--rm",
    "--pull=never",
    `--cpus=${cpus}`,
    "--cpu-shares=256",
    "--security-opt=no-new-privileges",
    "-v",
    `${srcDir}:/src:ro`,
    "-v",
    `${CONTAINER_SCRIPT}:/in/build.sh:ro`,
    "-v",
    `${out}:/out`,
    ...Object.entries(env).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
    pins.builder.image,
    "/bin/sh",
    "/in/build.sh",
  ];
  const [cmd, full] = gentle(runtime.name, args);
  const started = Date.now();
  const result = spawnSync(cmd, full, { stdio: ["ignore", "inherit", "inherit"], timeout: 30 * 60_000 });
  if (result.status !== 0) fail(`the container build failed (${runtime.name} exit ${result.status ?? result.signal ?? result.error?.message})`);
  return { seconds: (Date.now() - started) / 1000, builder: JSON.parse(fs.readFileSync(path.join(out, "builder.json"), "utf8")) };
}

function toolVersion(name, file) {
  const result = capture(file, name === "socat" ? ["-V"] : ["--version"], { timeout: 10_000 });
  const lines = `${result.stdout}\n${result.stderr}`.split("\n");
  return (lines.find((line) => (name === "socat" ? /socat version/i.test(line) : /bubblewrap/i.test(line))) ?? "").trim() || null;
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      work: { type: "string" },
      runtime: { type: "string" },
      jobs: { type: "string", default: "2" },
      cpus: { type: "string", default: "2" },
      twice: { type: "boolean", default: false },
      "keep-work": { type: "boolean", default: false },
    },
  });
  if (process.platform !== "linux") fail("builds Linux binaries in a Linux container: run it on Linux");
  const pins = JSON.parse(fs.readFileSync(SOURCES, "utf8"));
  if (pins.arch !== "x64" || process.arch !== "x64") fail(`the pins are for ${pins.arch}; this machine is ${process.arch}`);
  const out = path.resolve(values.out ?? fs.mkdtempSync(path.join(os.tmpdir(), "openbots-sandbox-tools-")));
  const work = path.resolve(values.work ?? fs.mkdtempSync(path.join(os.tmpdir(), "openbots-sandbox-tools-work-")));
  for (const tool of TOOLS) if (fs.existsSync(path.join(out, tool))) fail(`${out} already holds a ${tool}: pass an empty --out`);
  fs.mkdirSync(out, { recursive: true });
  const started = new Date();

  const runtime = containerRuntime(values.runtime);
  if (!runtime) {
    fail("no container runtime answers here (docker or podman). Build by hand instead: docs/guide/sandbox-without-root.md, \"Build them by hand\"", 2);
  }
  say(`builder: ${runtime.name} ${runtime.version}, ${pins.builder.image}`);

  // 1. The sources, by sha256, before anything reads them.
  const srcDir = path.join(work, "src");
  fs.mkdirSync(srcDir, { recursive: true });
  for (const source of pins.sources) {
    const file = path.join(srcDir, source.file);
    const buffer = await fetchPinned([source.download ?? source.url], source.sha256, file, { log: (line) => say(line) });
    if (buffer.length !== source.size) fail(`${source.file} is ${buffer.length} bytes, not the pinned ${source.size}`);
    say(`${source.file}: sha256 ${source.sha256} (pinned; cross-checked: ${source.crossChecks.length} other records)`);
  }

  // 2. The image, by digest.
  const pull = capture(runtime.name, ["pull", "--quiet", pins.builder.image], { gentle: true, timeout: 10 * 60_000 });
  if (!pull.ok) fail(`could not pull ${pins.builder.image}: ${pull.stderr || pull.error?.message}`);
  const imageId = capture(runtime.name, ["image", "inspect", "--format", "{{.Id}}", pins.builder.image]).stdout || null;

  const first = buildOnce({ runtime, pins, srcDir, out, jobs: Number(values.jobs), cpus: values.cpus });
  let second = null;
  if (values.twice) {
    const again = fs.mkdtempSync(path.join(work, "again-"));
    second = buildOnce({ runtime, pins, srcDir, out: again, jobs: Number(values.jobs), cpus: values.cpus });
    for (const tool of TOOLS) {
      const a = sha256(fs.readFileSync(path.join(out, tool)));
      const b = sha256(fs.readFileSync(path.join(again, tool)));
      if (a !== b) fail(`not reproducible: ${tool} built twice hashes ${a.slice(0, 16)}… and ${b.slice(0, 16)}…`);
    }
    say("reproducible: a second build in a fresh container gave the same bytes");
  }

  // 3. The binaries, checked here.
  const tools = {};
  for (const tool of TOOLS) {
    const file = path.join(out, tool);
    const buffer = fs.readFileSync(file);
    const elf = elfInfo(buffer);
    if (elf.machine !== 62) fail(`${tool} is not an x86-64 binary (machine ${elf.machine})`);
    if (elf.interpreter !== null || elf.needed > 0) fail(`${tool} is not static (interpreter ${elf.interpreter}, ${elf.needed} shared libraries)`);
    const version = toolVersion(tool, file);
    if (!version) fail(`${tool} did not say its version here`);
    tools[tool] = { file: tool, sha256: sha256(buffer), size: buffer.length, version, linkage: elf.type === "DYN" ? "static-pie" : "static", libc: "musl (static)" };
  }
  fs.rmSync(path.join(out, "builder.json"));

  const finished = new Date();
  const manifest = {
    schema: 1,
    purpose: "bwrap and socat for Claude Code's Bash sandbox on Linux hosts that have none (OpenBots, docs/guide/sandbox-without-root.md). Static: no C library needed on the host. Self-reported by scripts/sandbox-tools/build.mjs: provenance to read, not proof; what OpenBots trusts is its own pin of these sha256s (apps/openbots/src/prebuiltTools.mjs).",
    arch: pins.arch,
    tools,
    sources: pins.sources.map(({ name, version, url, download, file, size, sha256: hash, crossChecks }) => ({ name, version, url, downloadedFrom: download ?? url, file, size, sha256: hash, crossChecks })),
    build: {
      script: "scripts/sandbox-tools/build.mjs",
      ...checkout(),
      scriptSha256: {
        "build.mjs": sha256(fs.readFileSync(fileURLToPath(import.meta.url))),
        "build-in-container.sh": sha256(fs.readFileSync(CONTAINER_SCRIPT)),
        "sources.json": sha256(fs.readFileSync(SOURCES)),
      },
      runtime: `${runtime.name} ${runtime.version}`,
      image: pins.builder.image,
      imageId,
      alpine: first.builder.alpine,
      gcc: first.builder.gcc,
      musl: first.builder.musl,
      meson: first.builder.meson,
      packagesRequested: pins.builder.packages,
      packagesInstalled: first.builder.installed,
      cflags: pins.builder.cflags,
      ldflags: pins.builder.ldflags,
      bubblewrap: pins.builder.bubblewrap,
      socat: pins.builder.socat,
      sourceDateEpoch: pins.sourceDateEpoch,
      reproducible: second ? "checked: a second build in a fresh container gave the same bytes" : "not checked in this run (--twice)",
      host: hostDescription(),
      startedAt: started.toISOString(),
      finishedAt: finished.toISOString(),
      seconds: { total: Math.round((finished - started) / 100) / 10, containerBuild: Math.round(first.seconds * 10) / 10, ...(second ? { secondBuild: Math.round(second.seconds * 10) / 10 } : {}) },
    },
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  fs.writeFileSync(path.join(out, BUILD_MANIFEST), manifestText);
  fs.writeFileSync(
    path.join(out, "SHA256SUMS"),
    [...TOOLS.map((tool) => `${tools[tool].sha256}  ${tool}`), `${sha256(Buffer.from(manifestText))}  ${BUILD_MANIFEST}`].join("\n") + "\n",
  );
  if (!values["keep-work"] && !values.work) fs.rmSync(work, { recursive: true, force: true });

  for (const tool of TOOLS) say(`${tool}: ${tools[tool].version}, ${tools[tool].size} bytes, ${tools[tool].linkage}, sha256 ${tools[tool].sha256}`);
  say(`took ${manifest.build.seconds.total} s (container build ${manifest.build.seconds.containerBuild} s)`);
  say(`wrote ${out}/{bwrap,socat,${BUILD_MANIFEST},SHA256SUMS}`);
  const differ = pinDifferences(tools, PREBUILT_SANDBOX_TOOLS[pins.arch]);
  if (differ.length === 0) {
    say(`these are the bytes this checkout's launcher pins: openbots tools install --from ${out}`);
  } else {
    say(`these are NOT the bytes this checkout's launcher pins (${differ.join("; ")}), so \`openbots tools install\` refuses them.`);
    say("If that is meant (a new Alpine package or source): rebuild with --twice, compare the two manifests' packagesInstalled, then update PREBUILT_SANDBOX_TOOLS in apps/openbots/src/prebuiltTools.mjs");
    process.exitCode = 3;
  }
}

/** Where `tools` (this build's) and `pin` (the launcher's) disagree, in words; empty when they agree. */
export function pinDifferences(tools, pin) {
  if (!pin) return ["the launcher pins nothing for this architecture"];
  return TOOLS.filter((tool) => pin.tools[tool]?.sha256 !== tools[tool].sha256).map((tool) => `${tool} sha256 ${tools[tool].sha256.slice(0, 16)}…, pinned ${String(pin.tools[tool]?.sha256).slice(0, 16)}…`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => fail(error.stack ?? error.message));
}

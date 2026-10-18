import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { elfInfo, pinDifferences } from "../sandbox-tools/build.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

/** A minimal 64-bit little-endian x86-64 ELF: a header, program headers, and a dynamic section when asked. */
function elf({ type = 3, interpreter = null, needed = 0 } = {}) {
  const phnum = (interpreter ? 1 : 0) + 1;
  const phoff = 64;
  const dataAt = phoff + phnum * 56;
  const interp = interpreter ? Buffer.from(`${interpreter}\0`, "latin1") : Buffer.alloc(0);
  const dynamic = Buffer.alloc((needed + 1) * 16);
  for (let index = 0; index < needed; index += 1) dynamic.writeBigInt64LE(1n, index * 16);
  const buffer = Buffer.alloc(dataAt + interp.length + dynamic.length);
  buffer.writeUInt32BE(0x7f454c46, 0);
  buffer[4] = 2;
  buffer[5] = 1;
  buffer.writeUInt16LE(type, 16);
  buffer.writeUInt16LE(62, 18);
  buffer.writeBigUInt64LE(BigInt(phoff), 32);
  buffer.writeUInt16LE(56, 54);
  buffer.writeUInt16LE(phnum, 56);
  let at = phoff;
  if (interpreter) {
    buffer.writeUInt32LE(3, at);
    buffer.writeBigUInt64LE(BigInt(dataAt), at + 8);
    buffer.writeBigUInt64LE(BigInt(interp.length), at + 32);
    interp.copy(buffer, dataAt);
    at += 56;
  }
  buffer.writeUInt32LE(2, at);
  buffer.writeBigUInt64LE(BigInt(dataAt + interp.length), at + 8);
  buffer.writeBigUInt64LE(BigInt(dynamic.length), at + 32);
  dynamic.copy(buffer, dataAt + interp.length);
  return buffer;
}

describe("scripts/sandbox-tools: the build's static check (elfInfo)", () => {
  it("reads a static-pie binary as DYN with no interpreter and no shared library", () => {
    assert.deepEqual(elfInfo(elf()), { machine: 62, type: "DYN", interpreter: null, needed: 0 });
  });

  it("reads a dynamic one's loader and libraries, and refuses what is not a 64-bit ELF", () => {
    assert.deepEqual(elfInfo(elf({ interpreter: "/lib64/ld-linux-x86-64.so.2", needed: 2 })), { machine: 62, type: "DYN", interpreter: "/lib64/ld-linux-x86-64.so.2", needed: 2 });
    assert.equal(elfInfo(elf({ type: 2 })).type, "EXEC");
    assert.throws(() => elfInfo(Buffer.from("#!/bin/sh\necho hi\n".padEnd(80))), /not an ELF file/);
    const thirtyTwo = elf();
    thirtyTwo[4] = 1;
    assert.throws(() => elfInfo(thirtyTwo), /not a 64-bit little-endian ELF/);
  });
});

describe("scripts/sandbox-tools/sources.json: the sources and the image pinned by hash", () => {
  const pins = JSON.parse(fs.readFileSync(path.join(here, "..", "sandbox-tools", "sources.json"), "utf8"));

  it("pins each source by URL, size and sha256 with a second record, and the builder image by digest", () => {
    assert.deepEqual(pins.sources.map((source) => source.name), ["bubblewrap", "socat"]);
    for (const source of pins.sources) {
      assert.match(source.sha256, /^[0-9a-f]{64}$/, source.name);
      assert.ok(Number.isInteger(source.size) && source.size > 0, source.name);
      assert.ok(source.url.endsWith(`/${source.file}`), source.name);
      assert.ok((source.download ?? source.url).startsWith("https://"), `${source.name}: downloaded over https`);
      assert.ok((source.download ?? source.url).endsWith(`/${source.file}`), source.name);
      assert.ok(source.crossChecks.length >= 2, `${source.name}: at least two other records of the same bytes`);
    }
    assert.match(pins.builder.image, /@sha256:[0-9a-f]{64}$/);
    // Names only: an exact version breaks on Alpine's next patch; the build records what it got.
    for (const pkg of pins.builder.packages) assert.match(pkg, /^[a-z0-9+_.-]+$/, `${pkg}: a package name`);
    assert.ok(Number.isInteger(pins.sourceDateEpoch));
  });

  it("says whether a build's bytes are the launcher's pin (pinDifferences)", () => {
    const pin = { tools: { bwrap: { sha256: "a".repeat(64) }, socat: { sha256: "b".repeat(64) } } };
    assert.deepEqual(pinDifferences({ bwrap: { sha256: "a".repeat(64) }, socat: { sha256: "b".repeat(64) } }, pin), []);
    assert.deepEqual(pinDifferences({ bwrap: { sha256: "c".repeat(64) }, socat: { sha256: "b".repeat(64) } }, pin), [`bwrap sha256 ${"c".repeat(16)}…, pinned ${"a".repeat(16)}…`]);
    assert.deepEqual(pinDifferences({ bwrap: { sha256: "a".repeat(64) }, socat: { sha256: "b".repeat(64) } }, undefined), ["the launcher pins nothing for this architecture"]);
  });

  it("builds a bubblewrap with the CVE-2026-87766 fix (0.12.0 or newer)", () => {
    const [major, minor] = pins.sources.find((source) => source.name === "bubblewrap").version.split(".").map(Number);
    assert.ok(major > 0 || minor >= 12, "bubblewrap before 0.12.0 can create files outside the sandbox through a planted symlink");
  });
});

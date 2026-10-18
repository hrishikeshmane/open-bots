// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createHash } from "node:crypto";

import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { base64, canonicalJson, integrityOf, sha256, specIntegrity, utf8 } from "./digest.ts";
import { Integrity } from "./primitives.ts";

const nodeSha = (text: string) => createHash("sha256").update(text, "utf8").digest();
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

describe("sha256 and base64", () => {
  it("match node:crypto on known vectors, multi-block input and non-ASCII text", () => {
    const inputs = [
      "",
      "abc",
      "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
      "a".repeat(55),
      "a".repeat(56),
      "a".repeat(64),
      "x".repeat(100_003),
      "Ünïcödé 🦉 \u{E0041}",
    ];
    for (const input of inputs) {
      const expected = nodeSha(input);
      expect(Buffer.from(sha256(utf8(input))).toString("hex"), input.slice(0, 20)).toBe(expected.toString("hex"));
      expect(integrityOf(input)).toBe(`sha256-${expected.toString("base64")}`);
    }
    expect(Buffer.from(sha256(new Uint8Array())).toString("hex")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("encodes UTF-8 like Buffer, lone surrogates as U+FFFD", () => {
    for (const text of ["", "a", "é", "€", "🦉", "a\ud800b", "\udc00"]) {
      expect([...utf8(text)], JSON.stringify(text)).toEqual([...Buffer.from(text, "utf8")]);
    }
  });

  it("writes padded base64 like Buffer for every remainder", () => {
    for (const length of [0, 1, 2, 3, 4, 5, 32]) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 37 + 11) & 255);
      expect(base64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    }
  });

  it("produces digests the Integrity schema accepts; a non-canonical spelling of the same bytes is refused", () => {
    const isIntegrity = Schema.is(Integrity);
    for (let index = 0; index < 64; index += 1) expect(isIntegrity(integrityOf(`file ${index}`))).toBe(true);
    const digest = integrityOf("hello");
    const last = digest.at(-2)!;
    // Set one of the two unused low bits of the 43rd character: same bytes, another string.
    const nonCanonical = `${digest.slice(0, -2)}${BASE64[BASE64.indexOf(last) + 1]!}=`;
    expect(Buffer.from(nonCanonical.slice(7), "base64").equals(Buffer.from(digest.slice(7), "base64"))).toBe(true);
    expect(isIntegrity(nonCanonical)).toBe(false);
  });
});

describe("canonicalJson (RFC 8785)", () => {
  it("sorts keys by UTF-16 code units and drops whitespace (RFC 8785 §3.2.3's example keys)", () => {
    expect(canonicalJson({ b: 1, a: [true, null, "x"], "דּ": 3, "€": 1, "\u{1F600}": 2 })).toBe(
      '{"a":[true,null,"x"],"b":1,"€":1,"\u{1F600}":2,"דּ":3}',
    );
  });

  it("serializes numbers and strings like ECMAScript", () => {
    expect(canonicalJson([0, -0, 1e21, 1.5e-7, 333333333.3333333, "\u0007\n\"\\/"])).toBe(
      '[0,0,1e+21,1.5e-7,333333333.3333333,"\\u0007\\n\\"\\\\/"]',
    );
  });

  it("is independent of key order, and refuses values JSON can't carry", () => {
    expect(specIntegrity({ a: 1, b: { d: 2, c: 3 } })).toBe(specIntegrity({ b: { c: 3, d: 2 }, a: 1 }));
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, [undefined], () => 1, 1n]) {
      expect(() => canonicalJson(bad), String(bad)).toThrow(TypeError);
    }
  });
});

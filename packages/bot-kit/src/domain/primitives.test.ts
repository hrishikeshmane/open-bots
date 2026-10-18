import { describe, expect, it } from "vite-plus/test";

import { hasVisibleText, isIsoDateTime, isSafeLine, jsonValueProblem, relativePathProblem, urlProblem } from "./primitives.ts";

const limits = { maxDepth: 16, maxChars: 64 * 1024 };

describe("jsonValueProblem", () => {
  it("accepts small plain JSON and measures it like JSON.stringify", () => {
    const value = { a: [1, true, null, "x\ny"], b: { c: "é" } };
    expect(jsonValueProblem(value, limits)).toBeUndefined();
    const exact = JSON.stringify(value).length;
    expect(jsonValueProblem(value, { maxDepth: 16, maxChars: exact })).toBeUndefined();
    expect(jsonValueProblem(value, { maxDepth: 16, maxChars: exact - 1 })).toMatch(/larger than/);
  });

  it("stops at the depth limit without recursing", () => {
    let deep: unknown = 0;
    for (let level = 0; level < 1_000_000; level += 1) deep = [deep];
    expect(jsonValueProblem(deep, limits)).toBe("nests deeper than 16 levels");
  });

  it("rejects cycles and values JSON can't carry", () => {
    const cycle: Record<string, unknown> = {};
    cycle["self"] = cycle;
    expect(jsonValueProblem(cycle, { maxDepth: 1_000, maxChars: 1_000_000 })).toBe("refers to itself");
    for (const value of [undefined, () => 1, Symbol("x"), 1n, [undefined], Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(jsonValueProblem(value, limits), String(value)).toBeDefined();
    }
  });
});

describe("isIsoDateTime", () => {
  it("checks the calendar, the clock and the offset", () => {
    for (const value of ["2026-10-14T07:30:00Z", "2026-10-14T07:30Z", "2024-02-29T23:59:59.999999999-12:00", "2000-02-29T00:00:00+14:00"]) {
      expect(isIsoDateTime(value), value).toBe(true);
    }
    for (const value of ["2026-10-14", "2026-13-01T00:00Z", "2026-00-10T00:00Z", "1900-02-29T00:00Z", "2026-06-31T00:00Z", "2026-10-14T23:59:60Z", "2026-10-14T07:30:00+05:60", "2026-10-14 07:30:00Z"]) {
      expect(isIsoDateTime(value), value).toBe(false);
    }
  });
});

describe("text rules", () => {
  it("finds visible text and single lines", () => {
    expect(hasVisibleText("a")).toBe(true);
    expect(hasVisibleText("\u{1F469}\u200d\u{1F4BB}")).toBe(true);
    expect(hasVisibleText("\u200b\u200c\u200d\u2060\ufeff \u00a0\u3000\u3164\u2800\u0301")).toBe(false);
    expect(isSafeLine("Ana \u{1F989}")).toBe(true);
    for (const value of ["a\nb", "a\u0085b", "a\u2028b", "a\u2029b", "a\u202eb", "a\u2067b", "a\u200fb", "a\u061cb"]) {
      expect(isSafeLine(value), JSON.stringify(value)).toBe(false);
    }
  });
});

describe("urlProblem", () => {
  const link = { schemes: ["http", "https"], queryAndFragment: true } as const;
  const git = { schemes: ["https"], publicHost: true } as const;

  it("accepts plain links and public git hosts", () => {
    expect(urlProblem("http://example.com/a?b#c", link)).toBeUndefined();
    expect(urlProblem("https://10.0.0.1/", link)).toBeUndefined();
    expect(urlProblem("https://github.com/ana/skills.git", git)).toBeUndefined();
  });

  it("requires the host to read back exactly as written", () => {
    for (const url of ["https://evil.com\\github.com/x", "https://github.com:443/x", "https://2130706433/", "https://0x7f.1/", "https://xn--bcher-kva.de%2f/", "https://bücher.de/"]) {
      expect(urlProblem(url, link), url).toBeDefined();
    }
  });

  it("keeps git off private hosts and away from queries and fragments", () => {
    for (const url of ["https://localhost/x", "https://foo.localhost/x", "https://nas.lan/x", "https://router.home.arpa/x", "https://192.168.1.10/x", "https://100.64.0.1/x", "https://[fe80::1]/x", "https://github.com/a?x", "https://github.com/a#x", "http://github.com/a"]) {
      expect(urlProblem(url, git), url).toBeDefined();
    }
  });
});

describe("relativePathProblem", () => {
  it("rejects traversal, hidden names, option-like names and trailing dots", () => {
    expect(relativePathProblem("researcher/brief.md")).toBeUndefined();
    for (const path of ["", "/a", "a//b", "../a", "a/..", ".git/config", "a/.env", "-rf", "a/b.", "a\\b", "a b"]) {
      expect(relativePathProblem(path), path).toBeDefined();
    }
  });
});

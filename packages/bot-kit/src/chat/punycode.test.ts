import { describe, expect, it } from "vite-plus/test";

import { decodeLabel, domainToAscii, domainToUnicode, encodeLabel, idnBeside } from "./punycode.ts";

describe("punycode (RFC 3492)", () => {
  it("matches known labels both ways", () => {
    const vectors: ReadonlyArray<readonly [string, string]> = [
      ["bücher", "bcher-kva"],
      ["münchen", "mnchen-3ya"],
      ["exämple", "exmple-cua"],
      ["例え", "r8jz45g"],
      ["テスト", "zckzah"],
      ["ü", "tda"],
    ];
    for (const [unicode, puny] of vectors) {
      expect(encodeLabel(unicode), unicode).toBe(puny);
      expect(decodeLabel(puny), puny).toBe(unicode);
    }
  });

  it("converts whole domains, leaving ASCII labels as they are", () => {
    expect(domainToAscii("bücher.example")).toBe("xn--bcher-kva.example");
    expect(domainToAscii("Bücher.Example")).toBe("xn--bcher-kva.example");
    expect(domainToAscii("例え.テスト")).toBe("xn--r8jz45g.xn--zckzah");
    expect(domainToUnicode("xn--r8jz45g.xn--zckzah")).toBe("例え.テスト");
    expect(domainToUnicode("XN--BCHER-KVA.example")).toBe("bücher.example");
    expect(domainToAscii("example.com")).toBe("example.com");
  });

  it("refuses what isn't Punycode instead of guessing", () => {
    expect(decodeLabel("bcher-kv!")).toBeNull();
    expect(decodeLabel("bcher-")).toBe("bcher");
    expect(domainToUnicode("xn--!!.example")).toBe("xn--!!.example");
  });

  it("gives an address's other spelling, or nothing for plain ASCII", () => {
    expect(idnBeside("lilet@bücher.example")).toBe("xn--bcher-kva.example");
    expect(idnBeside("lilet@xn--bcher-kva.example")).toBe("bücher.example");
    expect(idnBeside("lilet@northwind.example")).toBeNull();
    expect(idnBeside("no-at-sign")).toBeNull();
  });
});

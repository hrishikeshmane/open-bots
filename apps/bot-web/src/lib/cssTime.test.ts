import { describe, expect, it } from "vite-plus/test";

import { parseCssTime, readCssDuration } from "./cssTime";

describe("parseCssTime", () => {
  it("reads milliseconds and seconds, dev and minified spellings alike (B1)", () => {
    expect(parseCssTime("480ms", 0)).toBe(480);
    expect(parseCssTime(".48s", 0)).toBe(480);
    expect(parseCssTime("0.48s", 0)).toBe(480);
    expect(parseCssTime("1s", 0)).toBe(1000);
    expect(parseCssTime("1.2s", 0)).toBe(1200);
    expect(parseCssTime(".2s", 0)).toBe(200);
    expect(parseCssTime("4.8e2ms", 0)).toBe(480);
    expect(parseCssTime("+.5s", 0)).toBe(500);
    expect(parseCssTime("480MS", 0)).toBe(480);
    expect(parseCssTime("0.48S", 0)).toBe(480);
  });

  it("ignores the whitespace a custom property keeps", () => {
    expect(parseCssTime(" 480ms", 0)).toBe(480);
    expect(parseCssTime(" .48s ", 0)).toBe(480);
    expect(parseCssTime("\n\t1s\n", 0)).toBe(1000);
  });

  it("takes zero, with or without a unit", () => {
    expect(parseCssTime("0", 480)).toBe(0);
    expect(parseCssTime("0s", 480)).toBe(0);
    expect(parseCssTime("0ms", 480)).toBe(0);
  });

  it("falls back on an empty, unset or invalid value", () => {
    for (const value of ["", "   ", null, undefined, "480", ".48", "abc", "ms", "s", "480px", "480 ms", "1s 2s", "var(--x)", "calc(1s * 2)", "-480ms", "-.48s", "NaNms", "Infinitys", "1e999s"]) {
      expect(parseCssTime(value, 480), String(value)).toBe(480);
    }
  });
});

describe("readCssDuration", () => {
  const styles = (values: Record<string, string>) => ({ getPropertyValue: (name: string) => values[name] ?? "" });

  it("reads a token from the styles it is given", () => {
    expect(readCssDuration("--duration-enter", 0, styles({ "--duration-enter": ".2s" }))).toBe(200);
    expect(readCssDuration("--duration-enter", 0, styles({ "--duration-enter": "200ms" }))).toBe(200);
  });

  it("falls back when the token is missing, and outside a browser", () => {
    expect(readCssDuration("--duration-enter", 200, styles({}))).toBe(200);
    expect(readCssDuration("--duration-enter", 200)).toBe(200);
  });
});

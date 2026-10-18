import { describe, expect, it } from "vite-plus/test";

import { fileKindLabel, fileLocation, fileTrailer, formatFileSize, outFileRefs, outPathSegments, parseCsv, previewKind, splitFileTrailers, withFileTrailers } from "./index.ts";

describe("file lines", () => {
  const pdf = { name: "Q3 report.pdf", mime: "application/pdf", size: 245_760 };
  const csv = { name: "sales (2).csv", mime: "text/csv", size: 812 };

  it("names each upload on its own line after the text", () => {
    expect(fileTrailer(pdf)).toBe("[file] inbox/Q3 report.pdf · PDF · 240 KB");
    expect(withFileTrailers("Can you summarize these?", [pdf, csv])).toBe(
      "Can you summarize these?\n\n[file] inbox/Q3 report.pdf · PDF · 240 KB\n[file] inbox/sales (2).csv · CSV · 812 B",
    );
    expect(withFileTrailers("  ", [csv])).toBe("[file] inbox/sales (2).csv · CSV · 812 B");
    expect(withFileTrailers("hi", [])).toBe("hi");
  });

  it("splits them back off for the bubble's cards", () => {
    const sent = withFileTrailers("Can you summarize these?\n", [pdf, csv]);
    expect(splitFileTrailers(sent)).toEqual({
      text: "Can you summarize these?",
      files: [
        { path: "inbox/Q3 report.pdf", name: "Q3 report.pdf", kind: "PDF", size: "240 KB" },
        { path: "inbox/sales (2).csv", name: "sales (2).csv", kind: "CSV", size: "812 B" },
      ],
    });
    expect(splitFileTrailers(withFileTrailers("", [csv])).text).toBe("");
  });

  it("only reads well-formed lines at the end, never a path out of inbox/", () => {
    const middle = "[file] inbox/a.txt · Text · 1 B\nand then more words";
    expect(splitFileTrailers(middle)).toEqual({ text: middle, files: [] });
    for (const bad of ["[file] inbox/../bot.json · Text · 1 B", "[file] inbox/.env · Text · 1 B", "[file] inbox/a/b.txt · Text · 1 B", "[file] out/a.txt · Text · 1 B", "[file] inbox/a.txt"]) {
      expect(splitFileTrailers(`hi\n\n${bad}`).files).toEqual([]);
    }
  });
});

describe("out/ links", () => {
  it("finds the files a reply links in out/, once each, outside code", () => {
    const reply = [
      "Here is the [Q3 report](out/q3-report.pdf) and the [**chart**](./out/charts/sales%20q3.png).",
      "Same again: [report](out/q3-report.pdf). With brackets: [notes](<out/my notes.md>).",
      "Not these: [site](https://example.com/out/x.pdf), [up](../out/x.pdf), [hidden](out/.env), `[code](out/code.txt)`",
      "```",
      "[fenced](out/fenced.txt)",
      "```",
    ].join("\n");
    expect(outFileRefs(reply)).toEqual([
      { path: "out/q3-report.pdf", name: "q3-report.pdf", label: "Q3 report" },
      { path: "out/charts/sales q3.png", name: "sales q3.png", label: "chart" },
      { path: "out/my notes.md", name: "my notes.md", label: "notes" },
    ]);
  });

  it("checks every segment", () => {
    expect(outPathSegments("out/a/b/c/d.txt")).toEqual(["a", "b", "c", "d.txt"]);
    expect(outPathSegments("out/a/b/c/d/e.txt")).toBeNull();
    expect(outPathSegments("out/")).toBeNull();
    expect(outPathSegments("out/a/../../x")).toBeNull();
    expect(outPathSegments("out/%2e%2e/x")).toBeNull();
    expect(outPathSegments("out/a%2Fb")).toBeNull();
    expect(outPathSegments("out/a%0Ab")).toBeNull();
    expect(outPathSegments("out/a.txt?x=1")).toBeNull();
    expect(outPathSegments("out/invoice%E2%80%AEfdp.exe")).toBeNull();
    expect(outPathSegments("out/report.pdf%E2%80%83%E2%80%83.exe")).toBeNull();
    expect(outPathSegments("out/a%E2%A0%80b.txt")).toBeNull();
    expect(outPathSegments("out/a%E3%80%80b.txt")).toBeNull();
    expect(outPathSegments("/out/a.txt")).toBeNull();
    expect(fileLocation("inbox/a b.pdf")).toEqual({ area: "inbox", segments: ["a b.pdf"] });
    expect(fileLocation("inbox/a/b")).toBeNull();
    expect(fileLocation("out/x/y.csv")).toEqual({ area: "out", segments: ["x", "y.csv"] });
    expect(fileLocation("bot.json")).toBeNull();
  });
});

describe("previews", () => {
  it("previews raster images, PDF, text, Markdown and CSV; never SVG or HTML", () => {
    expect(previewKind("image/png")).toBe("image");
    expect(previewKind("image/svg+xml")).toBeNull();
    expect(previewKind("text/html")).toBeNull();
    expect(previewKind("application/pdf")).toBe("pdf");
    expect(previewKind("text/markdown")).toBe("markdown");
    expect(previewKind("text/csv")).toBe("csv");
    expect(previewKind("text/plain")).toBe("text");
    expect(previewKind("application/octet-stream")).toBeNull();
    expect(fileKindLabel("text/plain", "page.html")).toBe("HTML");
    expect(fileKindLabel("text/plain", "notes.txt")).toBe("Text");
    expect(fileKindLabel("application/zip", "a.docx")).toBe("DOCX");
    expect(fileKindLabel("application/octet-stream", "blob")).toBe("File");
    expect(formatFileSize(3_565_158)).toBe("3.4 MB");
    expect(formatFileSize(2 * 1024 * 1024)).toBe("2 MB");
    expect(formatFileSize(10)).toBe("10 B");
  });

  it("reads CSV with quotes, CRLF and caps", () => {
    expect(parseCsv('name,note\r\n"Smith, J","said ""hi"""\r\nLee,\n')).toEqual({
      rows: [
        ["name", "note"],
        ["Smith, J", 'said "hi"'],
        ["Lee", ""],
      ],
      truncated: false,
    });
    expect(parseCsv("a\tb\n1\t2", { delimiter: "\t" }).rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    const many = parseCsv(Array.from({ length: 10 }, (_, index) => `${index}`).join("\n"), { maxRows: 3 });
    expect(many.rows).toHaveLength(3);
    expect(many.truncated).toBe(true);
    expect(parseCsv("a,b,c,d", { maxColumns: 2 })).toEqual({ rows: [["a", "b"]], truncated: true });
    expect(parseCsv('\ufeffa,"multi\nline"').rows).toEqual([["a", "multi\nline"]]);
  });
});

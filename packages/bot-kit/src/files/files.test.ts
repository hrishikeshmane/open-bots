import { T3_MAX_ATTACHMENTS_PER_TURN, T3_MAX_IMAGE_BYTES, T3_SUPPORTED_IMAGE_MIME_TYPES, t3AttachmentLimitError } from "@open-bots/t3-adapter/checks";
import { describe, expect, it } from "vite-plus/test";

import {
  attachmentRoute,
  MODEL_IMAGE_ACCEPT,
  fileKindLabel,
  fileLocation,
  fileTrailer,
  formatFileSize,
  isRasterImage,
  isVideoFile,
  MAX_FILES_PER_MESSAGE,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_TOTAL_BYTES,
  MAX_UPLOAD_BYTES,
  outFileRefs,
  outPathSegments,
  parseCsv,
  previewKind,
  splitFileTrailers,
  VIDEO_MIME_TYPES,
  withFileTrailers,
  withinFileCap,
} from "./index.ts";

const MB = 1024 * 1024;

describe("attachments a message carries (T3's limits are the ceiling)", () => {
  it("takes 20 a message, at or under T3's per-turn cap", () => {
    expect(MAX_FILES_PER_MESSAGE).toBe(20);
    expect(MAX_FILES_PER_MESSAGE).toBeLessThanOrEqual(T3_MAX_ATTACHMENTS_PER_TURN);
    expect(t3AttachmentLimitError(Array.from({ length: MAX_FILES_PER_MESSAGE }, () => ({ type: "file", mimeType: "video/mp4", sizeBytes: MAX_UPLOAD_BYTES })))).toBeUndefined();
  });

  it("keeps images within T3's per-image and per-message limits", () => {
    expect(MAX_IMAGE_BYTES).toBe(T3_MAX_IMAGE_BYTES);
    const image = (sizeBytes: number) => ({ type: "image", mimeType: "image/png", sizeBytes });
    expect(t3AttachmentLimitError([image(MAX_IMAGE_TOTAL_BYTES / 2), image(MAX_IMAGE_TOTAL_BYTES / 2)])).toBeUndefined();
    expect(t3AttachmentLimitError([image(MAX_IMAGE_TOTAL_BYTES / 2), image(MAX_IMAGE_TOTAL_BYTES / 2 + 1)])).toBeDefined();
    for (const type of T3_SUPPORTED_IMAGE_MIME_TYPES) expect(isRasterImage(type)).toBe(true);
  });

  it("keeps the first ones under the cap and counts the rest", () => {
    const picked = Array.from({ length: 21 }, (_, index) => index);
    expect(withinFileCap(0, picked)).toEqual({ kept: picked.slice(0, 20), dropped: 1 });
    expect(withinFileCap(18, [1, 2, 3])).toEqual({ kept: [1, 2], dropped: 1 });
    expect(withinFileCap(20, [1])).toEqual({ kept: [], dropped: 1 });
    expect(withinFileCap(25, [])).toEqual({ kept: [], dropped: 0 });
  });
});

describe("which attachment goes where", () => {
  const bot = { canAttachImages: true, canUpload: true, imageBytesHeld: 0 };
  const file = (name: string, type: string, size = 2_000) => ({ name, type, size });

  it("sends an image the model takes as an image", () => {
    expect(attachmentRoute(file("a.png", "image/png"), bot)).toEqual({ kind: "image", mimeType: "image/png" });
  });

  it("puts an image the model can't take, or a large one, in the inbox with a thumbnail", () => {
    expect(attachmentRoute(file("a.png", "image/png"), { ...bot, canAttachImages: false })).toEqual({ kind: "inbox", thumbnail: "image" });
    expect(attachmentRoute(file("a.jpg", "image/jpeg", 12 * MB), bot)).toEqual({ kind: "inbox", thumbnail: "image" });
    expect(attachmentRoute(file("a.jpg", "image/jpeg", 5 * MB), { ...bot, imageBytesHeld: 78 * MB })).toEqual({ kind: "inbox", thumbnail: "image" });
    expect(attachmentRoute(file("a.svg", "image/svg+xml"), { ...bot, canAttachImages: false })).toEqual({ kind: "inbox", thumbnail: null });
  });

  it("always puts a video in the inbox (T3 uploads images only), with a poster", () => {
    expect(attachmentRoute(file("clip.mp4", "video/mp4"), bot)).toEqual({ kind: "inbox", thumbnail: "video" });
    expect(attachmentRoute(file("clip.mov", ""), bot)).toEqual({ kind: "inbox", thumbnail: "video" });
    expect(attachmentRoute(file("clip.mp4", "video/mp4", 26 * MB), bot)).toEqual({ kind: "refused", reason: "clip.mp4 is over 25 MB." });
  });

  it("puts any other file in the inbox as a chip", () => {
    expect(attachmentRoute(file("Q3.pdf", "application/pdf"), bot)).toEqual({ kind: "inbox", thumbnail: null });
    expect(attachmentRoute(file("empty.txt", "text/plain", 0), bot)).toEqual({ kind: "refused", reason: "empty.txt is empty." });
  });

  it("sends only T3's image types as images, by name when the browser gave no type (T3 classifyComposerAttachmentFile)", () => {
    expect(attachmentRoute(file("drag.PNG", ""), bot)).toEqual({ kind: "image", mimeType: "image/png" });
    expect(attachmentRoute(file("photo.jpg", "application/octet-stream"), bot)).toEqual({ kind: "image", mimeType: "image/jpeg" });
    expect(attachmentRoute(file("a.webp", "image/webp; charset=binary"), bot)).toEqual({ kind: "image", mimeType: "image/webp" });
    // An SVG, HEIC or BMP is a file, never an image the provider would refuse.
    for (const [name, type] of [["logo.svg", "image/svg+xml"], ["IMG_1.heic", "image/heic"], ["scan.bmp", "image/bmp"], ["raw.dng", "image/x-adobe-dng"]] as const) {
      expect(attachmentRoute(file(name, type), bot), name).toEqual({ kind: "inbox", thumbnail: null });
    }
    expect(MODEL_IMAGE_ACCEPT.split(",").toSorted()).toEqual([...T3_SUPPORTED_IMAGE_MIME_TYPES].toSorted());
  });

  it("takes a PDF into the Bot's inbox (T3 #21358 allows PDFs) and refuses what T3 refuses", () => {
    expect(attachmentRoute(file("Q3 report.pdf", "application/pdf", 24 * MB), bot)).toEqual({ kind: "inbox", thumbnail: null });
    expect(attachmentRoute(file("Q3 report.pdf", "", 3 * MB), bot)).toEqual({ kind: "inbox", thumbnail: null });
    expect(attachmentRoute(file("big.pdf", "application/pdf", 26 * MB), bot)).toEqual({ kind: "refused", reason: "big.pdf is over 25 MB." });
    // Empty: T3 refuses it too ("is empty or could not be read"), an image as well.
    expect(attachmentRoute(file("blank.pdf", "application/pdf", 0), bot)).toEqual({ kind: "refused", reason: "blank.pdf is empty." });
    expect(attachmentRoute(file("blank.png", "image/png", 0), bot)).toEqual({ kind: "refused", reason: "blank.png is empty." });
  });

  it("keeps a Bot's PDF in its inbox where the server keeps files too (docs/hld/files.md: its own folder, every provider, the Library)", () => {
    const kept = { ...bot, fileAttachmentBytes: 50 * MB };
    expect(attachmentRoute(file("Q3 report.pdf", "application/pdf", 3 * MB), kept)).toEqual({ kind: "inbox", thumbnail: null });
    expect(attachmentRoute(file("Q3 report.pdf", "", 3 * MB), kept)).toEqual({ kind: "inbox", thumbnail: null });
    expect(attachmentRoute(file("big.pdf", "application/pdf", 26 * MB), kept)).toEqual({ kind: "refused", reason: "big.pdf is over 25 MB." });
    expect(attachmentRoute(file("rows.csv", "text/csv"), kept)).toEqual({ kind: "inbox", thumbnail: null });
    expect(attachmentRoute(file("a.png", "image/png"), kept)).toEqual({ kind: "image", mimeType: "image/png" });
  });

  it("outside a Bot's chat hands a PDF to T3 with the message (Claude reads it as a document)", () => {
    const raw = { canAttachImages: true, canUpload: false, imageBytesHeld: 0, fileAttachmentBytes: 50 * MB };
    expect(attachmentRoute(file("Q3 report.pdf", "application/pdf", 40 * MB), raw)).toEqual({ kind: "attachment", thumbnail: null });
    expect(attachmentRoute(file("huge.pdf", "application/pdf", 51 * MB), raw)).toEqual({ kind: "refused", reason: "huge.pdf is over 50 MB." });
  });

  it("outside a Bot's chat hands any file to T3 when the server keeps files", () => {
    const raw = { canAttachImages: true, canUpload: false, imageBytesHeld: 0, fileAttachmentBytes: 50 * MB };
    expect(attachmentRoute(file("rows.csv", "text/csv", 30 * MB), raw)).toEqual({ kind: "attachment", thumbnail: null });
    expect(attachmentRoute(file("clip.mp4", "video/mp4"), raw)).toEqual({ kind: "attachment", thumbnail: "video" });
    // An image too big for the model goes as a file, with its thumbnail.
    expect(attachmentRoute(file("a.jpg", "image/jpeg", 12 * MB), raw)).toEqual({ kind: "attachment", thumbnail: "image" });
  });

  it("outside a Bot's chat takes images only", () => {
    const raw = { canAttachImages: true, canUpload: false, imageBytesHeld: 0 };
    expect(attachmentRoute(file("a.png", "image/png"), raw)).toEqual({ kind: "image", mimeType: "image/png" });
    expect(attachmentRoute(file("a.png", "image/png", 11 * MB), raw)).toEqual({ kind: "refused", reason: "a.png is over 10 MB." });
    expect(attachmentRoute(file("a.png", "image/png", 5 * MB), { ...raw, imageBytesHeld: 76 * MB })).toEqual({ kind: "refused", reason: "Images can total 80 MB a message." });
    expect(attachmentRoute(file("clip.mp4", "video/mp4"), raw)).toEqual({ kind: "refused", reason: "Only images can be attached here." });
    expect(attachmentRoute(file("logo.svg", "image/svg+xml"), raw)).toEqual({ kind: "refused", reason: "logo.svg can't be attached here: attach GIF, JPEG, PNG or WebP images." });
  });
});

describe("video files", () => {
  it("are known by type", () => {
    for (const type of [...VIDEO_MIME_TYPES, "video/x-m4v", "VIDEO/MP4", "video/webm;codecs=vp9"]) expect(isVideoFile({ type, name: "x" })).toBe(true);
    expect(isVideoFile({ type: "video/x-matroska", name: "a.mkv" })).toBe(false);
  });

  it("are known by extension when the browser gave no type", () => {
    for (const name of ["a.mp4", "A.MOV", "clip.m4v", "x.webm"]) {
      expect(isVideoFile({ type: "", name })).toBe(true);
      expect(isVideoFile({ type: "application/octet-stream", name })).toBe(true);
    }
    expect(isVideoFile({ type: "", name: "mp4" })).toBe(false);
    expect(isVideoFile({ type: "", name: ".mp4" })).toBe(false);
    expect(isVideoFile({ type: "", name: "notes.txt" })).toBe(false);
  });

  it("a type that says otherwise wins over the name", () => {
    expect(isVideoFile({ type: "text/plain", name: "notes.mp4" })).toBe(false);
  });

  it("preview as a video, labelled by kind", () => {
    expect(previewKind("video/mp4")).toBe("video");
    expect(previewKind("video/quicktime")).toBe("video");
    expect(previewKind("video/webm")).toBe("video");
    expect(previewKind("video/x-matroska")).toBeNull();
    expect(fileKindLabel("video/mp4", "clip.mp4")).toBe("MP4 video");
    expect(fileKindLabel("video/quicktime", "clip.mov")).toBe("MOV video");
    expect(fileKindLabel("video/webm", "clip.webm")).toBe("WebM video");
    expect(splitFileTrailers(withFileTrailers("", [{ name: "clip.mp4", mime: "video/mp4", size: 2_992 }])).files).toEqual([{ path: "inbox/clip.mp4", name: "clip.mp4", kind: "MP4 video", size: "3 KB" }]);
  });
});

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

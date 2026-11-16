/**
 * Photo prep before a send (T3's imageCompression, copied in lib/): what the composer relies on.
 * A phone photo comes out at most 2000 px on its long edge and under the per-image limit, a small
 * image is sent as it is, and an iPhone HEIC becomes a JPEG. The browser's decoder and canvas are
 * stand-ins that record the sizes asked of them.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { prepareImageForAttachment } from "../lib/imageCompression";

const mocks = vi.hoisted(() => ({ heicTo: vi.fn() }));
vi.mock("heic-to/csp", () => ({ heicTo: mocks.heicTo }));

const MB = 1024 * 1024;
const u16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const jpeg = (width: number, height: number, size: number, name = "IMG_0001.jpg") => {
  const header = [0xff, 0xd8, 0xff, 0xc0, ...u16(17), 8, ...u16(height), ...u16(width)];
  const bytes = new Uint8Array(size).fill(7);
  bytes.set(header);
  return new File([bytes], name, { type: "image/jpeg" });
};
const png = (width: number, height: number, size: number) => {
  const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32(13), 0x49, 0x48, 0x44, 0x52, ...u32(width), ...u32(height), 8, 6, 0, 0, 0];
  const bytes = new Uint8Array(size).fill(7);
  bytes.set(header);
  return new File([bytes], "small.png", { type: "image/png" });
};

/** A decoder of `bitmap` and a canvas whose encodes weigh `encoded(quality)` bytes. */
function stubBrowser(bitmap: { width: number; height: number }, encoded: (quality: number) => number) {
  const canvases: Array<{ width: number; height: number }> = [];
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ ...bitmap, close: vi.fn() })));
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(width: number, height: number) {
        canvases.push({ width, height });
      }
      getContext() {
        return { fillRect: vi.fn(), drawImage: vi.fn(), fillStyle: "" };
      }
      async convertToBlob(options: { type: string; quality: number }) {
        return new Blob([new Uint8Array(encoded(options.quality))], { type: options.type });
      }
    },
  );
  return canvases;
}

afterEach(() => {
  mocks.heicTo.mockReset();
  vi.unstubAllGlobals();
});

describe("photo prep", () => {
  it("fits a 12 MP phone photo to 2000 px and under 10 MB", async () => {
    const canvases = stubBrowser({ width: 4032, height: 3024 }, () => 1.8 * MB);
    const result = await prepareImageForAttachment(jpeg(4032, 3024, 12 * MB), 10 * MB);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.imageSize).toEqual({ width: 2000, height: 1500 });
    expect(Math.max(...canvases.map((canvas) => Math.max(canvas.width, canvas.height)))).toBeLessThanOrEqual(2000);
    expect(result.file.size).toBeLessThanOrEqual(10 * MB);
    expect(result.file.type).toBe("image/jpeg");
  });

  it("steps the quality down until a heavy photo fits the limit", async () => {
    // Each quality step weighs less; only the last ones fit 1 MB.
    stubBrowser({ width: 4032, height: 3024 }, (quality) => (quality > 0.7 ? 3 * MB : 0.9 * MB));
    const result = await prepareImageForAttachment(jpeg(4032, 3024, 12 * MB), 1 * MB);
    expect(result.ok && result.file.size).toBeLessThanOrEqual(1 * MB);
  });

  it("sends a small image as it is, without decoding it", async () => {
    stubBrowser({ width: 640, height: 480 }, () => 1);
    const original = png(640, 480, 40_000);
    const result = await prepareImageForAttachment(original, 10 * MB);
    expect(result.ok && result.file).toBe(original);
    expect(result.ok && result.recompressed).toBe(false);
  });

  it("makes an iPhone HEIC a JPEG named like it, decoded by heic-to where the browser can't", async () => {
    // An `ispe` box (4032 × 3024) inside meta/iprp/ipco, as an iPhone writes it.
    const box = (name: string, ...contents: Uint8Array[]) => {
      const bytes = new Uint8Array(8 + contents.reduce((size, content) => size + content.length, 0));
      new DataView(bytes.buffer).setUint32(0, bytes.length);
      bytes.set(new TextEncoder().encode(name), 4);
      let offset = 8;
      for (const content of contents) {
        bytes.set(content, offset);
        offset += content.length;
      }
      return bytes;
    };
    const dimensions = new Uint8Array(12);
    new DataView(dimensions.buffer).setUint32(4, 4032);
    new DataView(dimensions.buffer).setUint32(8, 3024);
    const heic = new File([box("ftyp", new TextEncoder().encode("heic"), new Uint8Array(4)), box("meta", new Uint8Array(4), box("iprp", box("ipco", box("ispe", dimensions))))], "IMG_0002.HEIC", { type: "" });
    stubBrowser({ width: 4032, height: 3024 }, () => 2048);
    vi.stubGlobal("createImageBitmap", vi.fn(async () => Promise.reject(new Error("no HEIC decoder"))));
    mocks.heicTo.mockResolvedValueOnce({ width: 4032, height: 3024, close: vi.fn() });
    const result = await prepareImageForAttachment(heic, 10 * MB);
    expect(mocks.heicTo).toHaveBeenCalledWith(expect.objectContaining({ type: "bitmap" }));
    expect(result.ok && result.file.name).toBe("IMG_0002.jpg");
    expect(result.ok && result.file.type).toBe("image/jpeg");
  });
});

import { describe, expect, it } from "vite-plus/test";

import { dictationOffered, resolveDictationRoute, type DictationRouteInput } from "./route.ts";

const base: DictationRouteInput = { server: { kind: "ready", locale: "en" }, canCapture: true, browserSpeech: true, setupDeclined: false };

describe("resolveDictationRoute", () => {
  it("sends audio to the server whenever it can transcribe, even where the browser has its own speech", () => {
    expect(resolveDictationRoute(base)).toEqual({ kind: "server", locale: "en" });
    expect(resolveDictationRoute({ ...base, browserSpeech: false })).toEqual({ kind: "server", locale: "en" });
  });

  it("offers the model download first, and falls back to the browser once that was put off", () => {
    const needsModel = { ...base, server: { kind: "needs-model" } } as const;
    expect(resolveDictationRoute(needsModel)).toEqual({ kind: "setup" });
    expect(resolveDictationRoute({ ...needsModel, setupDeclined: true })).toEqual({ kind: "browser" });
    // No browser speech to fall back on: the download stays the only way.
    expect(resolveDictationRoute({ ...needsModel, setupDeclined: true, browserSpeech: false })).toEqual({ kind: "setup" });
  });

  it("uses the browser's speech when the server can't help", () => {
    expect(resolveDictationRoute({ ...base, server: "unreachable" })).toEqual({ kind: "browser" });
    expect(resolveDictationRoute({ ...base, server: { kind: "unavailable", reason: "No speech on Linux arm" } })).toEqual({ kind: "browser" });
    // A browser that can't record PCM never reaches the server's route.
    expect(resolveDictationRoute({ ...base, canCapture: false })).toEqual({ kind: "browser" });
  });

  it("says why when nothing can dictate", () => {
    const none = { ...base, browserSpeech: false };
    expect(resolveDictationRoute({ ...none, server: { kind: "unavailable", reason: "No speech on Linux arm" } })).toEqual({ kind: "none", reason: "No speech on Linux arm" });
    expect(resolveDictationRoute({ ...none, server: "unreachable" }).kind).toBe("none");
    expect(resolveDictationRoute({ ...none, canCapture: false }).kind).toBe("none");
  });
});

describe("dictationOffered", () => {
  it("shows the mic before the server answers wherever a route could exist", () => {
    expect(dictationOffered({ ...base, server: "unknown", browserSpeech: false })).toBe(true);
    expect(dictationOffered({ ...base, server: "unknown", canCapture: false })).toBe(true);
    expect(dictationOffered({ ...base, server: "unknown", canCapture: false, browserSpeech: false })).toBe(false);
  });

  it("hides it once the server answered and no route is left", () => {
    expect(dictationOffered({ ...base, server: { kind: "unavailable", reason: "x" }, browserSpeech: false })).toBe(false);
    expect(dictationOffered({ ...base, server: { kind: "needs-model" }, browserSpeech: false })).toBe(true);
  });
});

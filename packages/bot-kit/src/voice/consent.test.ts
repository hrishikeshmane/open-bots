import { describe, expect, it } from "vite-plus/test";

import { cloudVendorOf, consentCopy, decodeVoiceConsent, encodeVoiceConsent, hasConsent, speechRouteLabel, VOICE_CONSENT_KEY, withConsent, withoutConsent } from "./consent.ts";

const CHROME_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const SAFARI_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const CHROME_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0 Mobile/15E148 Safari/604.1";
const CHROME_ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";
const EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0";

describe("speech routes", () => {
  it("labels where audio goes", () => {
    expect(speechRouteLabel("on-device")).toBe("On this device");
    expect(speechRouteLabel("google")).toBe("Sent to Google");
    expect(speechRouteLabel("apple")).toBe("Sent to Apple");
  });
  it("tells Apple's browsers from Google's", () => {
    expect(cloudVendorOf(CHROME_MAC, "Google Inc.")).toBe("google");
    expect(cloudVendorOf(CHROME_ANDROID, "Google Inc.")).toBe("google");
    expect(cloudVendorOf(EDGE, "Google Inc.")).toBe("google");
    expect(cloudVendorOf(SAFARI_MAC, "Apple Computer, Inc.")).toBe("apple");
    expect(cloudVendorOf(SAFARI_MAC, "")).toBe("apple");
    expect(cloudVendorOf(CHROME_IOS, "")).toBe("apple");
  });
});

describe("the consent document", () => {
  it("has its key", () => {
    expect(VOICE_CONSENT_KEY).toBe("openbots.voice.v1");
  });
  it("decodes junk as empty", () => {
    for (const raw of [null, undefined, "", "{", "[]", 3, { v: 2, allowed: [] }, { v: 1, allowed: "x" }]) {
      expect(decodeVoiceConsent(raw)).toEqual({ v: 1, allowed: [] });
    }
  });
  it("keeps valid entries only, one per kind", () => {
    const doc = decodeVoiceConsent({
      v: 1,
      allowed: [{ kind: "cloud-google", at: "2026-10-21T00:00:00.000Z" }, { kind: "on-device", at: "x" }, { kind: "cloud-google", at: "later" }, { kind: "pack-google" }, "junk"],
    });
    expect(doc).toEqual({ v: 1, allowed: [{ kind: "cloud-google", at: "2026-10-21T00:00:00.000Z" }] });
  });
  it("round-trips, allows and withdraws", () => {
    const empty = decodeVoiceConsent(null);
    expect(hasConsent(empty, "cloud-google")).toBe(false);
    const allowed = withConsent(withConsent(empty, "cloud-google", "a"), "cloud-google", "b");
    expect(allowed.allowed).toEqual([{ kind: "cloud-google", at: "b" }]);
    expect(hasConsent(allowed, "cloud-google")).toBe(true);
    expect(hasConsent(allowed, "cloud-apple")).toBe(false);
    expect(decodeVoiceConsent(encodeVoiceConsent(allowed))).toEqual(allowed);
    expect(hasConsent(withoutConsent(allowed, "cloud-google"), "cloud-google")).toBe(false);
  });
  it("words each consent", () => {
    expect(consentCopy("cloud-google")).toEqual({
      title: "Dictate with Google",
      body: "This browser sends your voice to Google to turn it into text. Sent to Google.",
      allow: "Allow on this device",
    });
    expect(consentCopy("cloud-apple").body).toContain("Sent to Apple.");
    expect(consentCopy("pack-google")).toEqual({
      title: "Download speech for English",
      body: "This browser downloads its speech pack from Google once. After that, your voice stays on this device.",
      allow: "Download",
    });
    expect(consentCopy("pack-google", "French").title).toBe("Download speech for French");
  });
});

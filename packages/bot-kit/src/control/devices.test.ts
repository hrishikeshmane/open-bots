import { describe, expect, it } from "vite-plus/test";

import { claimDevice, cleanClaimCode, phoneLabel } from "./devices.ts";

describe("phone pairing helpers", () => {
  it("cleans a typed code into ABCD-EFGH-JKLM, or refuses it", () => {
    expect(cleanClaimCode(" abcd efgh-jkl1 ")).toBe("ABCD-EFGH-JKL1");
    expect(cleanClaimCode("ABCDEFGHJKLM")).toBe("ABCD-EFGH-JKLM");
    expect(cleanClaimCode("ABCD-EFGH")).toBeNull();
    expect(cleanClaimCode("ABCD-EFGH-JKL!")).toBeNull();
  });

  it("labels a phone from its browser, without asking", () => {
    expect(phoneLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone");
    expect(phoneLabel("Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari")).toBe("Android phone");
    expect(phoneLabel("Mozilla/5.0 (X11; Linux x86_64)")).toBe("Phone");
  });

  it("claims on the remote launcher with JSON and no bearer, and reads a refusal", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const ok = await claimDevice("https://box.tail1234.ts.net:9443/", { code: "ABCD-EFGH-JKLM", label: "iPhone" }, async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ controlToken: "obd_x", server: { url: "https://box.tail1234.ts.net:8443", pairingCode: "p" } }), { status: 200, headers: { "content-type": "application/json" } });
    });
    expect(ok.ok).toBe(true);
    expect(calls[0]?.url).toBe("https://box.tail1234.ts.net:9443/v1/devices/claim");
    expect(calls[0]?.init?.headers).toEqual({ "content-type": "application/json" });
    const refused = await claimDevice("https://box.tail1234.ts.net:9443", { code: "AAAA-AAAA-AAAA", label: "iPhone" }, async () => new Response(JSON.stringify({ error: "That code is wrong or has run out.", code: "bad_code" }), { status: 401 }));
    expect(refused).toEqual({ ok: false, status: 401, error: "That code is wrong or has run out.", code: "bad_code" });
  });
});

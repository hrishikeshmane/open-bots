import { describe, expect, it } from "vite-plus/test";

import { askToConnectBrowser, claimDevice, cleanClaimCode, collectBrowserLink, isOwnBrowserToken, phoneLabel, redeemPairingTicket, upgradeBrowserToken, withdrawBrowserRequest } from "./devices.ts";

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

  it("redeems a pairing ticket on the loopback launcher with JSON and no bearer, and reads a refusal", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const ok = await redeemPairingTicket("http://127.0.0.1:4779/", "obt_x", async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ controlToken: "master" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    expect(ok).toEqual({ ok: true, token: "master" });
    expect(calls[0]?.url).toBe("http://127.0.0.1:4779/v1/pairing/redeem");
    expect(calls[0]?.init?.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ ticket: "obt_x" });
    const used = await redeemPairingTicket("http://127.0.0.1:4779", "obt_x", async () => new Response(JSON.stringify({ error: "This pairing link was already used.", code: "ticket_used" }), { status: 410 }));
    expect(used).toEqual({ ok: false, status: 410, error: "This pairing link was already used.", code: "ticket_used" });
    const down = await redeemPairingTicket("http://127.0.0.1:4779", "obt_x", async () => {
      throw new TypeError("fetch failed");
    });
    expect(down).toMatchObject({ ok: false, status: 0 });
  });

  it("swaps a token from before per-browser tokens for this browser's own, with the old one as the bearer", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const ok = await upgradeBrowserToken("http://127.0.0.1:4779/", "old-shared", async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ controlToken: "obb_brw_0123456789abcdef.secret" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    expect(ok).toEqual({ ok: true, token: "obb_brw_0123456789abcdef.secret" });
    expect(calls[0]?.url).toBe("http://127.0.0.1:4779/v1/browsers/upgrade");
    expect(calls[0]?.init?.headers).toEqual({ authorization: "Bearer old-shared", "content-type": "application/json" });
    const ended = await upgradeBrowserToken("http://127.0.0.1:4779", "old-shared", async () => new Response(JSON.stringify({ code: "upgrade_refused" }), { status: 401 }));
    expect(ended).toEqual({ ok: false, status: 401, code: "upgrade_refused" });
    // A launcher must answer with a browser's own token, or nothing is swapped.
    expect(await upgradeBrowserToken("http://127.0.0.1:4779", "old", async () => new Response(JSON.stringify({ controlToken: "master" }), { status: 200 }))).toMatchObject({ ok: false });
    expect(isOwnBrowserToken("obb_brw_0123456789abcdef.x")).toBe(true);
    expect(isOwnBrowserToken("obd_dev_0123456789abcdef.x")).toBe(false);
  });

  it("asks to connect this browser and collects its link with JSON and no bearer, and reads a refusal", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const answer = (status: number, body: unknown) => async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    };
    const asked = await askToConnectBrowser("http://127.0.0.1:4779/", answer(200, { id: "opr_1", secret: "oprs_x", code: "K7Q-2M4", expiresAt: "2026-11-14T12:05:00Z" }));
    expect(asked).toEqual({ ok: true, value: { id: "opr_1", secret: "oprs_x", code: "K7Q-2M4", expiresAt: "2026-11-14T12:05:00Z" } });
    expect(calls[0]?.url).toBe("http://127.0.0.1:4779/v1/pairing/browser-requests");
    expect(calls[0]?.init?.headers).toEqual({ "content-type": "application/json" });
    const waiting = await collectBrowserLink("http://127.0.0.1:4779", { id: "opr_1", secret: "oprs_x" }, answer(202, { state: "waiting", expiresAt: "x" }));
    expect(waiting).toEqual({ ok: true, value: { state: "waiting", expiresAt: "x" } });
    expect(calls[1]?.url).toBe("http://127.0.0.1:4779/v1/pairing/browser-requests/collect");
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ id: "opr_1", secret: "oprs_x" });
    const declined = await collectBrowserLink("http://127.0.0.1:4779", { id: "opr_1", secret: "oprs_x" }, answer(403, { error: "OpenBots on this computer said no to this browser.", code: "request_declined" }));
    expect(declined).toEqual({ ok: false, status: 403, error: "OpenBots on this computer said no to this browser.", code: "request_declined" });
    const withdrawn = await withdrawBrowserRequest("http://127.0.0.1:4779/", { id: "opr_1", secret: "oprs_x" }, answer(200, { withdrawn: true }));
    expect(withdrawn).toEqual({ ok: true, value: { withdrawn: true } });
    expect(calls[3]?.url).toBe("http://127.0.0.1:4779/v1/pairing/browser-requests/withdraw");
    expect(calls[3]?.init?.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.parse(String(calls[3]?.init?.body))).toEqual({ id: "opr_1", secret: "oprs_x" });
    const down = await askToConnectBrowser("http://127.0.0.1:4779", async () => {
      throw new TypeError("fetch failed");
    });
    expect(down.ok === false && down.status).toBe(0);
  });

  it("says nothing answered in plain words, never the fetch's own (qa-4 words)", async () => {
    const offline = async (): Promise<Response> => {
      throw new TypeError("Failed to fetch");
    };
    const answers = [
      await redeemPairingTicket("http://127.0.0.1:4779", "obt_x", offline),
      await askToConnectBrowser("http://127.0.0.1:4779", offline),
      await claimDevice("https://box.tail1234.ts.net:9443", { code: "ABCD-EFGH-JKLM", label: "iPhone" }, offline),
    ];
    for (const answer of answers) {
      expect(answer.ok).toBe(false);
      const error = answer.ok ? "" : (answer.error ?? "");
      expect(error).not.toMatch(/TypeError|fetch/i);
      expect(error).toMatch(/didn't answer\. Check that .* running.*, then try again\.$/);
    }
    // A refusal with no words of its own (a proxy's page in front of a stopped launcher) still says what to do.
    const proxied = await claimDevice("https://box.tail1234.ts.net:9443", { code: "ABCD-EFGH-JKLM", label: "iPhone" }, async () => new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } }));
    expect(proxied).toEqual({ ok: false, status: 502, error: "Your computer didn't take the code (502). Try again in a moment." });
  });
});

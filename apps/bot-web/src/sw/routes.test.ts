import { RESERVED_SEGMENTS } from "@open-bots/bot-kit/domain";
import { isPushPath } from "@open-bots/bot-kit/notify";
import { describe, expect, it } from "vite-plus/test";

import { notificationFromPayload, pushPath, swStrategy } from "./routes";

const ORIGIN = "https://app.example";
const get = (url: string, mode = "cors") => swStrategy({ url, method: "GET", mode }, ORIGIN);

describe("swStrategy", () => {
  it("never touches another origin, a non-GET, or a source map", () => {
    for (const url of ["http://127.0.0.1:4773/api/orchestration/shell", "http://127.0.0.1:4779/v1/bots", "https://other.example/assets/a.js", "http://127.0.0.1:4773/api/assets/tok/a.png"]) expect(get(url)).toBe("pass");
    expect(get("http://127.0.0.1:4773/", "navigate")).toBe("pass");
    expect(swStrategy({ url: `${ORIGIN}/assets/a.js`, method: "POST", mode: "cors" }, ORIGIN)).toBe("pass");
    expect(get(`${ORIGIN}/assets/a.js.map`)).toBe("pass");
    expect(get("not a url")).toBe("pass");
  });

  it("pages are navigations, hashed files assets, the config and its probe their own", () => {
    expect(get(`${ORIGIN}/bots/chief?card=1`, "navigate")).toBe("navigate");
    expect(get(`${ORIGIN}/`, "navigate")).toBe("navigate");
    expect(get(`${ORIGIN}/assets/index-abc.js`)).toBe("asset");
    expect(get(`${ORIGIN}/openbots.json`)).toBe("config");
    expect(get(`${ORIGIN}/openbots.json?probe=123`)).toBe("probe");
    for (const path of ["/sw.js", "/manifest.webmanifest", "/icons/icon-192.png", "/favicon.svg"]) expect(get(`${ORIGIN}${path}`)).toBe("pass");
  });

  it("one origin: the server's and the launcher's paths on this origin are never the worker's, a page or not", () => {
    for (const path of ["/api/assets/tok/page.html", "/api/orchestration/shell", "/api/attachments/upload/tok", "/oauth/token", "/.well-known/t3/environment", "/ws", "/mcp", "/v1/devices/self", "/v1/bots", "/API/assets/tok/x.html", "/%61pi/assets/tok/x.html", "/%2561pi/x", "/api./x", "/V1/health"]) {
      expect(get(`${ORIGIN}${path}`), path).toBe("pass");
      expect(get(`${ORIGIN}${path}`, "navigate"), `${path} as a page`).toBe("pass");
    }
    for (const path of ["/apix", "/v10", "/wss", "/assets/api.js", "/bots/api"]) expect(get(`${ORIGIN}${path}`, "navigate"), path).toBe("navigate");
  });
});

describe("pushPath (the SW's copy of bot-kit isPushPath)", () => {
  const cases = ["/", "/settings", "/bots/chief-of-staff", "/bots/a?card=req-1", "/bots/a?card=a%3Ab", "/bots/a/chats/thread-1", "/bots/a/chats/t%3A1?card=r1", "/bots/a/chats/~project~4f3a0c1e-0000-4000-8000-000000000001~9b1c0d2e-0000-4000-8000-000000000002", "/bots/a/chats/~project~p1~t1?card=r1", "/bots/a/chats/../edit", "/bots/a/chats/", "/bots/a/chats/x/y", "/bots/a/chats/..", "/bots/a/chats/%2e%2e", "/bots/a/chats/%2E", "/bots/a/chats/x%2e%2e?card=r", "", "//evil.example", "https://evil.example/", "/bots/../settings", "/bots/A", "/bots/a/edit", "/bots/a?card=x&next=//evil", "/bots/a#x", "javascript:alert(1)", "/settings?x", 42, null];
  it("agrees with bot-kit on every case, and sends anything else home", () => {
    for (const value of cases) expect(pushPath(value) === value, String(value)).toBe(isPushPath(value));
    expect(pushPath("//evil.example")).toBe("/");
    // A clean chat segment (bot-kit chatPathSegment; review of fix/qa-2-ui) is a push path in both.
    expect(pushPath("/bots/a/chats/~project~p1~t1?card=r1")).toBe("/bots/a/chats/~project~p1~t1?card=r1");
    expect(isPushPath("/bots/a/chats/~project~p1~t1?card=r1")).toBe(true);
  });

  it("opens a Bot whose hand-made folder is named like a page at its ~ address, in both, and nothing else with a ~", () => {
    for (const word of RESERVED_SEGMENTS) {
      for (const path of [`/bots/~${word}`, `/bots/~${word}/chats/t1?card=r1`]) {
        expect(pushPath(path), path).toBe(path);
        expect(isPushPath(path), path).toBe(true);
      }
    }
    for (const path of ["/bots/~a", "/bots/~newx", "/bots/~new-2", "/bots/~", "/bots/~~new", "/bots/~NEW", "/bots/~new/edit", "/bots/%7Enew"]) {
      expect(pushPath(path), path).toBe("/");
      expect(isPushPath(path), path).toBe(false);
    }
  });
});

describe("notificationFromPayload", () => {
  it("shows a valid payload as composed, with the checked path", () => {
    const shown = notificationFromPayload({ v: 1, kind: "needs-you", title: "Chief of Staff needs you", body: "Wants to send an email", tag: "bot:chief-of-staff", path: "/bots/chief-of-staff?card=r1", badge: 2, at: "2026-10-16T09:14:03.000Z", renotify: true, name: "Chief of Staff" });
    expect(shown.title).toBe("Chief of Staff needs you");
    expect(shown.options).toMatchObject({ body: "Wants to send an email", tag: "bot:chief-of-staff", renotify: true, badge: "/icons/badge-96.png", data: { path: "/bots/chief-of-staff?card=r1", name: "Chief of Staff", kind: "needs-you" } });
    expect(shown.options.timestamp).toBe(Date.parse("2026-10-16T09:14:03.000Z"));
    expect(shown.badge).toBe(2);
  });

  it("anything malformed still shows a plain notification that opens home", () => {
    for (const data of [null, "text", { v: 2, title: "x" }, { v: 1, title: "", body: 5, path: "https://evil.example", tag: "<script>", badge: -1 }]) {
      const shown = notificationFromPayload(data);
      expect(shown.title.length).toBeGreaterThan(0);
      expect(shown.options.data.path).toBe("/");
      expect(shown.options.tag).toBe("openbots");
      expect(shown.badge).toBeNull();
    }
    const long = notificationFromPayload({ v: 1, title: "t".repeat(500), body: "b\u0000".repeat(500), tag: "bots", path: "/", badge: 1, at: "x", renotify: false, name: null });
    expect(Array.from(long.title).length).toBe(120);
    expect(long.options.body.includes("\u0000")).toBe(false);
    expect(long.options.timestamp).toBeUndefined();
  });
});

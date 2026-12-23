import { describe, expect, it } from "vite-plus/test";

import { makeControlClient, OLDER_LAUNCHER } from "./index.ts";
import { allowEditAnswer, normalizeEditGrant } from "./rules.ts";

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
function client(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ readonly url: string; readonly init: RequestInit }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer(url, init);
  }) as typeof globalThis.fetch;
  return { calls, control: makeControlClient({ url: "http://127.0.0.1:4779", token: "k", fetch }) };
}
const card = { threadId: "t1", requestId: "r1" };
const input = { place: "/real/a.md", session: true, waitMs: 2_000 };

describe("a person's Allow of an edit, asked of the launcher", () => {
  it("names the card, where it said the file goes, and carries the hang-up", async () => {
    const { calls, control } = client(() => json({ state: "sent", session: true }));
    const signal = new AbortController().signal;
    expect(await control.allowEdit("scout", card, input, signal)).toEqual({ state: "sent", session: true });
    expect(calls[0]!.url).toBe("http://127.0.0.1:4779/v1/bots/scout/allow-edit");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ ...card, ...input });
    expect(calls[0]!.init.signal).toBe(signal);
  });

  it("no answer, a broken one and an error of the launcher's own are not known; a refusal is one", async () => {
    const answers: ReadonlyArray<readonly [() => Response, unknown]> = [
      [() => { throw new Error("cut"); }, { state: "unknown" }],
      [() => new Response("{", { headers: { "content-type": "application/json" } }), { state: "unknown" }],
      [() => json({ error: "broke" }, 500), { state: "unknown" }],
      [() => json({ error: "Not for this device." }, 403), { state: "refused", why: "Not for this device." }],
      [() => json({ error: "no such route" }, 404), { state: "refused", why: OLDER_LAUNCHER }],
    ];
    for (const [answer, expected] of answers) expect(await client(answer).control.allowEdit("scout", card, input)).toEqual(expected);
  });

  it("reads each of the launcher's states, and nothing else as sent", () => {
    expect(allowEditAnswer({ state: "waiting", command: { command: "make", threadId: "t2" } })).toEqual({ state: "waiting", command: { command: "make", threadId: "t2" } });
    expect(allowEditAnswer({ state: "waiting", command: null })).toEqual({ state: "waiting", command: null });
    expect(allowEditAnswer({ state: "changed", place: null })).toEqual({ state: "changed", place: null });
    expect(allowEditAnswer({ state: "gone", reason: "the card is not open" })).toEqual({ state: "gone" });
    expect(allowEditAnswer({ state: "gone", reason: "not a chat of this Bot" }).state).toBe("refused");
    expect(allowEditAnswer({ state: "direct" })).toEqual({ state: "direct" });
    for (const state of ["unavailable", "failed"]) expect(allowEditAnswer({ state }).state).toBe("refused");
    for (const odd of [{ state: "unknown" }, { state: "new-one" }, {}, null]) expect(allowEditAnswer(odd)).toEqual({ state: "unknown" });
  });

  it("Always allow says the place of an edit's card, and hears how its Allow went", async () => {
    const { calls, control } = client(() => json({ rule: null, answered: false, summary: null, allowed: { state: "waiting", command: null } }));
    const made = await control.rules.create("scout", card, "/a.md", { place: null });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ ...card, exact: "/a.md", place: null });
    expect(made.ok && made.value.allowed).toEqual({ state: "waiting", command: null });
    await control.rules.create("scout", card, "/a.md");
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ ...card, exact: "/a.md" });
  });

  it("reads the session's grant, and takes it back", async () => {
    const { calls, control } = client((_url, init) => json(init.method === "DELETE" ? { ended: true } : { granted: { at: "2026-10-16T12:00:00Z" }, allowed: { r1: ["/a.md", 3] }, waiting: { r2: { command: "make", threadId: "t2" } } }));
    expect(await control.editGrant("scout", "t 1")).toEqual({ ok: true, value: { grantedAt: "2026-10-16T12:00:00Z", allowed: { r1: ["/a.md"] }, waiting: { r2: { command: "make", threadId: "t2" } } } });
    expect((await control.revokeEditGrant("scout", "t 1")).ok).toBe(true);
    expect(calls.map((call) => `${call.init.method} ${call.url}`)).toEqual(["GET http://127.0.0.1:4779/v1/bots/scout/edit-grant?thread=t%201", "DELETE http://127.0.0.1:4779/v1/bots/scout/edit-grant?thread=t%201"]);
    expect(normalizeEditGrant(null)).toEqual({ grantedAt: null, allowed: {}, waiting: {} });
  });
});

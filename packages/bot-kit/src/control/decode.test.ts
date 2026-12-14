import { describe, expect, it } from "vite-plus/test";

import { arrayOf, bool, bytes, int, literal, nullable, num, optional, recordOf, shape, str } from "./decode.ts";
import { makeTransport, UNREADABLE } from "./transport.ts";

interface Sample {
  readonly name: string;
  readonly count: number;
  readonly kind: "a" | "b";
  readonly note: string | null;
  readonly tags: ReadonlyArray<string>;
  readonly extra?: boolean;
  readonly since?: string | null;
}

const isSample = shape<Sample>()({
  name: str,
  count: int,
  kind: literal("a", "b"),
  note: nullable(str),
  tags: arrayOf(str),
  extra: optional(bool),
  since: optional(nullable(str)),
});

const good = { name: "n", count: 2, kind: "a", note: null, tags: ["x"] };

describe("control decode guards", () => {
  it("passes a shape with every required field of the right type, optional ones absent or right", () => {
    expect(isSample(good)).toBe(true);
    expect(isSample({ ...good, extra: true, since: null, unknownField: 1 })).toBe(true);
    expect(isSample({ ...good, since: "2026-12-14T00:00:00Z" })).toBe(true);
  });

  it("refuses a missing required field, a wrong type, a wrong literal or a wrong optional one", () => {
    const { name: _name, ...noName } = good;
    expect(isSample(noName)).toBe(false);
    expect(isSample({ ...good, count: "2" })).toBe(false);
    expect(isSample({ ...good, count: 1.5 })).toBe(false);
    expect(isSample({ ...good, kind: "c" })).toBe(false);
    expect(isSample({ ...good, note: undefined })).toBe(false);
    expect(isSample({ ...good, tags: ["x", 1] })).toBe(false);
    expect(isSample({ ...good, extra: "yes" })).toBe(false);
    expect(isSample({ ...good, extra: null })).toBe(false);
    expect(isSample(null)).toBe(false);
    expect(isSample([good])).toBe(false);
    expect(isSample("text")).toBe(false);
  });

  it("reads numbers, records and bytes", () => {
    expect(num(Number.NaN)).toBe(false);
    expect(num(1.5)).toBe(true);
    expect(recordOf(arrayOf(str))({ gmail: ["a"], slack: [] })).toBe(true);
    expect(recordOf(arrayOf(str))({ gmail: [1] })).toBe(false);
    expect(recordOf(str)([])).toBe(false);
    expect(bytes(new Uint8Array([1]))).toEqual(new Uint8Array([1]));
    expect(bytes({ 0: 1 })).toBeNull();
  });
});

const json = (body: string, headers: Record<string, string> = {}) =>
  async () => new Response(body, { status: 200, headers: { "content-type": "application/json", ...headers } });

describe("transport.decoded", () => {
  it("keeps the value, its etag and its mime when the shape passes", async () => {
    const transport = makeTransport({ url: "http://127.0.0.1:4779", token: "t" }, json(JSON.stringify(good), { etag: '"r1"' }));
    expect(await transport.decoded(transport.call("GET", "/v1/x"), (raw) => (isSample(raw) ? raw : null))).toEqual({ ok: true, value: good, etag: '"r1"' });
    const download = makeTransport({ url: "http://127.0.0.1:4779", token: "t" }, async () => new Response(new Uint8Array([7]), { status: 200, headers: { "x-openbots-mime": "image/png" } }));
    expect(await download.decoded(download.call("GET", "/v1/y"), bytes)).toEqual({ ok: true, value: new Uint8Array([7]), mime: "image/png" });
  });

  it("answers the plain refusal for a wrong shape, a body that is not JSON, and JSON where bytes were due", async () => {
    const wrong = makeTransport({ url: "http://127.0.0.1:4779", token: "t" }, json(JSON.stringify({ ...good, count: "2" })));
    expect(await wrong.decoded(wrong.call("GET", "/v1/x"), (raw) => (isSample(raw) ? raw : null))).toEqual({ ok: false, status: 502, error: "Couldn't read what your computer sent." });
    const cut = makeTransport({ url: "http://127.0.0.1:4779", token: "t" }, json('{"name": "n", "cou'));
    expect(await cut.call("GET", "/v1/x")).toEqual(UNREADABLE);
    expect(await cut.decoded(cut.call("GET", "/v1/x"), (raw) => raw)).toEqual(UNREADABLE);
    const notBytes = makeTransport({ url: "http://127.0.0.1:4779", token: "t" }, json("{}"));
    expect(await notBytes.decoded(notBytes.call("GET", "/v1/y"), bytes)).toEqual(UNREADABLE);
  });

  it("passes a refusal through untouched, never decoding it", async () => {
    const refused = makeTransport({ url: "http://127.0.0.1:4779", token: "t" }, async () => new Response(JSON.stringify({ error: "no", code: "x" }), { status: 409, headers: { "content-type": "application/json" } }));
    expect(await refused.decoded(refused.call("GET", "/v1/x"), () => null)).toEqual({ ok: false, status: 409, error: "no", code: "x" });
  });
});

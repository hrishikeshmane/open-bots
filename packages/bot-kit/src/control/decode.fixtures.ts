/**
 * Test fixture (no test runs here): a route's decode cases. Each case calls one client route against
 * an injected fetch that answers `good` (it must come back as it was), then each of `bad` (a
 * missing field, a wrong type: each must come back as the plain 502 refusal, never a throw).
 */
import { expect } from "vite-plus/test";

import { type ControlClient, makeControlClient } from "./index.ts";
import type { ControlResult } from "./transport.ts";

export interface DecodeCase {
  readonly route: string;
  readonly run: (client: ControlClient) => Promise<ControlResult<unknown>>;
  readonly good: unknown;
  readonly bad: ReadonlyArray<unknown>;
}

const answer = (body: unknown) =>
  body instanceof Uint8Array ? new Response(body, { status: 200, headers: { "content-type": "application/octet-stream" } }) : new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

export const clientAnswering = (body: unknown) =>
  makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch: (async () => answer(body)) as unknown as typeof globalThis.fetch });

export const REFUSAL = { ok: false, status: 502, error: "Couldn't read what your computer sent." };

/** `value` without `key` (a field an older or newer launcher left out). */
export const without = <T extends object>(value: T, key: keyof T): Partial<T> => {
  const { [key]: _gone, ...rest } = value;
  return rest as Partial<T>;
};

export async function checkDecodeCase(c: DecodeCase) {
  const good = await c.run(clientAnswering(c.good));
  expect(good.ok ? good.value : good, `${c.route}: a good answer`).toEqual(c.good);
  for (const [index, body] of c.bad.entries()) {
    expect(await c.run(clientAnswering(body)), `${c.route}: bad answer #${index}`).toEqual(REFUSAL);
  }
}

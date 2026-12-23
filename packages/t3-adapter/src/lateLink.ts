/** Throwaway: one kept session that sends, and one that notes when another client of the server had each message. */
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { withT3Script, type ScriptOptions } from "./script.ts";

export async function openLink(options: ScriptOptions, threadId: string) {
  const seen = new Map<string, number>();
  void withT3Script(options, (client) =>
    client.recordThread(threadId).pipe(
      Stream.runForEach((item) =>
        Effect.sync(() => {
          const text = JSON.stringify(item.raw);
          for (const token of new Set(text.match(/late-[a-z]+-[0-9]+z/g) ?? [])) {
            for (const key of new RegExp(`You said[^]{0,6}Are you there ${token}`).test(text) ? [token, `reply ${token}`] : [token]) if (!seen.has(key)) seen.set(key, Date.now());
          }
        }),
      ),
    ),
  ).catch((error) => console.log("the watching client ended", String(error)));
  const send = await new Promise<(text: string) => Promise<unknown>>((resolve, reject) => {
    withT3Script(options, (client) => Effect.promise(() => new Promise<void>(() => resolve((text) => Effect.runPromise(client.send(threadId, text)))))).catch(reject);
  });
  return { send, seen: (key: string) => seen.get(key) ?? null };
}

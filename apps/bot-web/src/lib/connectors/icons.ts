/**
 * App icons from OpenBots' own origin (research 22 §8): the launcher serves the catalog's icons on
 * `/v1/executor/icons/<hash>` behind the same bearer as every route, so a page never loads a
 * remote image. An `<img>` can't send the bearer: the bytes are read once per icon (they never
 * change: the name is their hash) and shown from a blob URL. An installed app's own `data:` icon is
 * shown as it is. SVGs only ever go into an `<img>` (no script runs there), never inline.
 */
import { useEffect, useState } from "react";

import { launcherControlClient } from "../../connection/control";

const urls = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();

function load(url: string): Promise<string | null> {
  const known = pending.get(url);
  if (known) return known;
  const control = launcherControlClient();
  const promise = (async () => {
    if (control === null) return null;
    const result = await control.executorIcon(url);
    if (!result.ok || !(result.value instanceof Uint8Array)) return null;
    const mime = result.mime && /^image\/(svg\+xml|png|webp)$/.test(result.mime) ? result.mime : "image/svg+xml";
    const blob = URL.createObjectURL(new Blob([result.value as BlobPart], { type: mime }));
    urls.set(url, blob);
    return blob;
  })().catch(() => null);
  pending.set(url, promise);
  // A failed read (offline) is tried again on the next mount.
  void promise.then((value) => {
    if (value === null) pending.delete(url);
  });
  return promise;
}

/** The URL an `<img>` can show for an app icon (`data:` as is, ours from a blob), or null while it loads or when it can't. */
export function useAppIconSrc(url: string | null | undefined): string | null {
  const direct = typeof url === "string" && url.startsWith("data:image/") ? url : null;
  const [src, setSrc] = useState<string | null>(() => (direct ?? (url ? (urls.get(url) ?? null) : null)));
  useEffect(() => {
    if (direct !== null) return setSrc(direct);
    if (!url || !url.startsWith("/v1/executor/icons/")) return setSrc(null);
    const cached = urls.get(url);
    if (cached !== undefined) return setSrc(cached);
    let live = true;
    setSrc(null);
    void load(url).then((value) => {
      if (live) setSrc(value);
    });
    return () => {
      live = false;
    };
  }, [url, direct]);
  return src;
}

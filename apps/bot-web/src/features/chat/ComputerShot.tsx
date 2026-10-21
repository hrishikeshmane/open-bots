/**
 * A browser step's screenshot in the chat (docs/hld/computer-use.md, CONTRACT M2): the launcher's
 * `GET …/computer/shots/<item native id>.jpg`, fetched with this browser's control bearer into a
 * blob URL (an <img src> can't carry it). Nothing shows while it loads, and nothing when there is
 * none (404) or the launcher can't be reached.
 */
import { useEffect, useState } from "react";

import { launcherControlClient, readLauncherControl } from "../../connection/control";

/** Blob URLs by `<launcher> <bot>/<name>`, for this page's life (a screenshot never changes). */
const urls = new Map<string, Promise<string | null>>();
const MAX_CACHED = 60;

function shotUrl(botSlug: string, name: string): Promise<string | null> {
  const key = `${readLauncherControl()?.url ?? ""} ${botSlug}/${name}`;
  const cached = urls.get(key);
  if (cached) return cached;
  const client = launcherControlClient();
  if (client === null) return Promise.resolve(null);
  const pending = client.computer.shot(botSlug, name).then((result) => {
    if (!result.ok) {
      // A 404 stays "none"; anything else is asked again next time.
      if (result.status !== 404) urls.delete(key);
      return null;
    }
    return URL.createObjectURL(new Blob([result.value as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }));
  });
  urls.set(key, pending);
  while (urls.size > MAX_CACHED) {
    const [oldest] = urls.keys();
    const gone = urls.get(oldest!);
    urls.delete(oldest!);
    void gone?.then((url) => (url ? URL.revokeObjectURL(url) : undefined));
  }
  return pending;
}

export function ComputerShot(props: { readonly botSlug: string; readonly name: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    void shotUrl(props.botSlug, props.name).then((next) => {
      if (live) setUrl(next);
    });
    return () => {
      live = false;
    };
  }, [props.botSlug, props.name]);
  if (url === null) return null;
  return (
    <a className="ms-7 inline-block" data-testid="computer-shot" href={url} rel="noreferrer" target="_blank">
      <img alt="What the Bot saw" className="h-24 w-auto max-w-full rounded-md border border-border-soft object-cover object-top" src={url} />
    </a>
  );
}

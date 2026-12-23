/**
 * The pictures a chat has shown, each as an address of this page's own: a row that scrolls out and back
 * in shows its picture at once, as one with the server's own address did from the browser's memory. In
 * this page's memory only; past either bound the oldest that no row shows goes. All of a server's go
 * with the rest of what is kept of it (keptData.ts: signed out, or removed from this browser).
 */
const PICTURES_KEPT = 120;
const BYTES_KEPT = 64 * 1024 * 1024;

interface Picture {
  readonly url: string;
  readonly bytes: number;
  shown: number;
}
const pictures = new Map<string, Picture>();
/** How often a server's pictures were let go: one that was still loading then is not kept. */
const drops = new Map<string, number>();
const keyOf = (environmentId: string, attachmentId: string) => `${environmentId} ${attachmentId}`;

function letGo(key: string, picture: Picture): void {
  pictures.delete(key);
  URL.revokeObjectURL(picture.url);
}

export const keptPicture = (environmentId: string, attachmentId: string): string | null => pictures.get(keyOf(environmentId, attachmentId))?.url ?? null;

/** Loads a picture and keeps it; rejects when the server's pictures were let go meanwhile. */
export async function keepPicture(environmentId: string, attachmentId: string, load: () => Promise<Blob>): Promise<string> {
  const key = keyOf(environmentId, attachmentId);
  const before = drops.get(environmentId);
  const blob = await load();
  if (drops.get(environmentId) !== before) throw new Error("signed out while the picture loaded");
  // Two rows may load it together: one copy stays.
  if (!pictures.has(key)) pictures.set(key, { url: URL.createObjectURL(blob), bytes: blob.size, shown: 0 });
  let bytes = [...pictures.values()].reduce((total, picture) => total + picture.bytes, 0);
  for (const [old, picture] of pictures) {
    if (pictures.size <= PICTURES_KEPT && bytes <= BYTES_KEPT) break;
    if (picture.shown > 0 || old === key) continue;
    bytes -= picture.bytes;
    letGo(old, picture);
  }
  return pictures.get(key)!.url;
}

/** A row shows the picture until it calls what this returns. */
export function showPicture(environmentId: string, attachmentId: string): () => void {
  const picture = pictures.get(keyOf(environmentId, attachmentId));
  if (picture === undefined) return () => undefined;
  picture.shown += 1;
  return () => void (picture.shown -= 1);
}

export function dropPictures(environmentId: string): void {
  drops.set(environmentId, (drops.get(environmentId) ?? 0) + 1);
  for (const [key, picture] of pictures) if (key.startsWith(`${environmentId} `)) letGo(key, picture);
}

/** The composer's T3 file attachments in flight: start one, remove one (aborting it), drop them all when the composer goes. */
import type { ChatFileAttachmentRef, CommandResult } from "@open-bots/t3-adapter";
import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";

import type { ComposerExtras } from "./composerExtras";
import { leaveTile } from "./composerTiles";
import type { PendingFile } from "./composerTypes";

export function useComposerUploads(attachFiles: ComposerExtras["attachFiles"], setDocs: Dispatch<SetStateAction<ReadonlyArray<PendingFile>>>) {
  // T3 file attachments in flight, by tile: Remove aborts one, a send waits for them.
  const uploads = useRef(new Map<number, { readonly done: Promise<CommandResult<ChatFileAttachmentRef>>; abort: (() => void) | null }>());
  const startUpload = (doc: PendingFile & { readonly route: "attachment" }) => {
    if (attachFiles === undefined) return;
    const update = (upload: (PendingFile & { readonly route: "attachment" })["upload"]) =>
      setDocs((current) => current.map((item) => (item.id === doc.id && item.route === "attachment" ? { ...item, upload } : item)));
    const entry: { readonly done: Promise<CommandResult<ChatFileAttachmentRef>>; abort: (() => void) | null } = {
      abort: null,
      done: attachFiles
        .upload(doc.file, { onProgress: (progress) => update({ status: "uploading", progress }), onAbortable: (abort) => (entry.abort = abort) })
        .then((result) => {
          if (!uploads.current.has(doc.id)) {
            // Removed while it went up: T3 drops the pending file.
            if (result.ok) attachFiles.discard(result.value.id);
            return result;
          }
          uploads.current.delete(doc.id);
          update(result.ok ? { status: "ready", ref: result.value } : { status: "failed", error: result.error });
          return result;
        }),
    };
    uploads.current.set(doc.id, entry);
  };
  const removeDoc = (doc: PendingFile, element: Element | null) => {
    const upload = uploads.current.get(doc.id);
    uploads.current.delete(doc.id);
    upload?.abort?.();
    if (doc.route === "attachment" && doc.upload.status === "ready") attachFiles?.discard(doc.upload.ref.id);
    leaveTile(element, () => setDocs((current) => current.filter((item) => item.id !== doc.id)));
  };
  // Leaving the chat drops what is still going up.
  useEffect(
    () => () => {
      for (const upload of uploads.current.values()) upload.abort?.();
      uploads.current.clear();
    },
    [],
  );
  return { uploads, startUpload, removeDoc };
}

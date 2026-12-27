/**
 * File attachments, as T3's web and mobile apps send them: `attachments.createUploadUrl` mints a
 * signed one-time URL for the file's name, type and size, the bytes go there in one POST (T3's
 * `uploadBytes`: an XHR, so it reports progress), and the message then names the file by id
 * (`ChatSendInput.files`). T3's client-runtime runs the cycle (`runAttachmentUploadCycle`).
 *
 *   t3.attachments.upload    one file → its ref (or why not)
 *   t3.attachments.discard   a pending upload the message no longer carries (best effort)
 *
 * The server keeps a file up to its advertised size, clamped to what a turn may carry (50 MB,
 * `ServerInfo.fileAttachments`). A PDF reaches Claude as a document; any other file as its path.
 */
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { createAttachmentEnvironmentAtoms, deletePendingAttachmentUpload, fileAttachmentTooLargeMessage, runAttachmentUploadCycle } from "@t3tools/client-runtime/state/attachments";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { failure, type T3Command } from "./commands.ts";
import type { T3Runtime } from "./runtime.ts";
import type { ChatFileAttachmentRef } from "./types.ts";

/** The bytes did not arrive: refused, failed, timed out or cancelled (`message` says which). */
class AttachmentTransferError extends Schema.TaggedError<AttachmentTransferError>()("AttachmentTransferError", { message: Schema.String }) {}

/** T3 web's attachmentUploadQueue timeout. */
const UPLOAD_TIMEOUT_MS = 5 * 60_000;

export interface AttachmentUploadInput {
  readonly environmentId: EnvironmentId;
  readonly file: Blob & { readonly name: string };
  /** 0..1 as the bytes go. */
  readonly onProgress?: (progress: number) => void;
  /** Called once the transfer starts: aborting it fails the upload as cancelled. */
  readonly onAbortable?: (abort: () => void) => void;
}

/** T3's type for a file the browser gave none: the bytes as they are. */
const mimeTypeOf = (file: Blob) => file.type.trim() || "application/octet-stream";

function uploadBytes(url: string, file: Blob, mimeType: string, onProgress?: (progress: number) => void): { readonly done: Promise<void>; readonly abort: () => void } {
  const xhr = new XMLHttpRequest();
  const done = new Promise<void>((resolve, reject) => {
    xhr.open("POST", url, true);
    xhr.timeout = UPLOAD_TIMEOUT_MS;
    xhr.setRequestHeader("Content-Type", mimeType);
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
    });
    xhr.addEventListener("load", () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`The upload was refused (${xhr.status}).`))));
    xhr.addEventListener("error", () => reject(new Error("The upload failed.")));
    xhr.addEventListener("timeout", () => reject(new Error("The upload timed out.")));
    xhr.addEventListener("abort", () => reject(new Error("The upload was cancelled.")));
    xhr.send(file);
  });
  return { done, abort: () => xhr.abort() };
}

export function makeAttachments(rt: T3Runtime) {
  const { atomRuntime, catalog, gate } = rt.core;
  const commands = createAttachmentEnvironmentAtoms(atomRuntime);

  const upload: T3Command<AttachmentUploadInput, ChatFileAttachmentRef> = {
    label: commands.createUploadUrl.label,
    run: async (registry, input) => {
      const { file } = input;
      const mimeType = mimeTypeOf(file);
      if (file.size === 0) return failure(new Error(`${file.name} is empty.`));
      if (file.size > PROVIDER_SEND_TURN_MAX_FILE_BYTES) return failure(new Error(fileAttachmentTooLargeMessage(file.name, PROVIDER_SEND_TURN_MAX_FILE_BYTES)));
      const entry = registry.get(catalog.catalogValueAtom).entries.get(input.environmentId);
      const profile = entry ? Option.getOrNull(entry.profile) : null;
      const httpBaseUrl = profile && "httpBaseUrl" in profile ? String(profile.httpBaseUrl) : null;
      const result = await Effect.runPromise(runAttachmentUploadCycle({
        registry,
        createUploadUrl: commands.createUploadUrl,
        remove: commands.remove,
        environmentId: input.environmentId,
        upload: { type: "file", name: file.name.slice(0, 255) || "file", mimeType: mimeType.slice(0, 100), sizeBytes: file.size },
        resolveUploadUrl: (relativeUrl) => (httpBaseUrl === null ? null : resolveAssetUrl(httpBaseUrl, relativeUrl)),
        // T3's cycle takes the transfer as an Effect (#37743): its interruption aborts the bytes, as the caller's abort does.
        transport: (url) =>
          Effect.tryPromise({
            try: async (signal) => {
              const address = await gate.before(url);
              signal.throwIfAborted();
              const transfer = uploadBytes(address, file, mimeType, input.onProgress);
              signal.addEventListener("abort", transfer.abort, { once: true });
              input.onAbortable?.(transfer.abort);
              return transfer.done;
            },
            catch: (cause) => new AttachmentTransferError({ message: cause instanceof Error ? cause.message : String(cause) }),
          }),
      }));
      if (result.status === "uploaded") return { ok: true, value: { id: result.attachmentId, name: file.name.slice(0, 255) || "file", mimeType: mimeType.slice(0, 100), sizeBytes: file.size } };
      // A minted upload whose bytes never arrived is the caller's to drop; it goes now.
      if (result.attachmentId !== null) deletePendingAttachmentUpload({ registry, remove: commands.remove, environmentId: input.environmentId, attachmentId: result.attachmentId });
      return failure(result.error);
    },
  };

  const discard: T3Command<{ readonly environmentId: EnvironmentId; readonly id: string }, void> = {
    label: commands.remove.label,
    run: async (registry, input) => {
      deletePendingAttachmentUpload({ registry, remove: commands.remove, environmentId: input.environmentId, attachmentId: input.id });
      return { ok: true, value: undefined };
    },
  };

  return { upload, discard };
}

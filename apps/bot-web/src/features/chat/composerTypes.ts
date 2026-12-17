/** The composer's types: its handle, a model choice, the approval modes' labels, and what it holds (images, files). */
import type { FileEntry } from "@open-bots/bot-kit/files";
import type { ChatFileAttachmentRef } from "@open-bots/t3-adapter";

export interface ComposerHandle {
  readonly focus: () => void;
  readonly setText: (text: string) => void;
  /** What the field holds now (Edit doesn't write over it). */
  readonly getText: () => string;
  /**
   * Words that didn't go (a failed send) come back to the field: before what is typed there, which
   * stays (`givenBackText`), and saved as the draft at once, so a reload right away keeps them.
   */
  readonly giveBack: (text: string) => void;
  /**
   * The px of the composer's height that are its field's own lines beyond the first (0 for one
   * line), current as of the last layout: a change of the composer's height by exactly the change
   * of this is your own typing, which the feed can leave alone instead of re-anchoring.
   */
  readonly fieldGrowth: () => number;
}

export interface ModelChoice {
  readonly instanceId: string;
  readonly slug: string;
  readonly name: string;
}

export const RUNTIME_MODE_LABELS: Readonly<Record<string, string>> = {
  "approval-required": "Asks first",
  "auto-accept-edits": "Auto-accept edits",
  auto: "Auto",
  "full-access": "Full access",
};

export interface Image {
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly dataUrl: string;
}

/**
 * An image for the model: shown at once from its source (T3's preparing placeholder) while it is
 * fitted and encoded, then ready with what is sent.
 */
export type ImageDraft =
  | { readonly id: number; readonly status: "preparing"; readonly source: File }
  | ({ readonly id: number; readonly status: "ready"; readonly file: File } & Image);

/**
 * A file that is not a model image. `inbox`: the Bot's inbox/, uploaded when the message is sent
 * (`entry` once it is: a retry skips it). `attachment`: T3 keeps it for the message, uploaded as
 * soon as it is attached (`upload` says how far).
 */
export type PendingFile = {
  readonly id: number;
  readonly file: File;
  /** Its face in the composer: an image's thumbnail, a video's poster frame, or a chip. */
  readonly thumbnail: "image" | "video" | null;
} & (
  | { readonly route: "inbox"; readonly entry: FileEntry | null }
  | {
      readonly route: "attachment";
      readonly upload: { readonly status: "uploading"; readonly progress: number } | { readonly status: "ready"; readonly ref: ChatFileAttachmentRef } | { readonly status: "failed"; readonly error: string };
    }
);
export const fileName = (doc: PendingFile) => (doc.route === "inbox" ? (doc.entry?.name ?? doc.file.name) : doc.file.name);
export const docBusy = (doc: PendingFile, uploadingInbox: boolean) => (doc.route === "inbox" ? uploadingInbox && doc.entry === null : doc.upload.status === "uploading");

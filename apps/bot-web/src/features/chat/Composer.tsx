/**
 * The composer (mockup `.composer` / `.composer-m`): a rounded box on desktop and tablet with
 * attach, model chip (and a raw chat's approval mode) and send; a single 56px pill on phones.
 * While a run is active the send steers (or queues) and Stop sits beside it.
 *
 * Keys (bot-kit composerKeyAction): ↵ send · ⇧↵ newline (in a Markdown list, the next item: T3's
 * list continuation; ⇥ / ⇧⇥ indent and outdent an item) · ⌘↵ the other dispatch · ⌘. stop · Esc
 * blur · ↑ in an empty composer walks back through what you sent, ↓ forward (T3's prompt history).
 * `/` at the start opens T3's command menu (the chat's actions, the model's commands and skills:
 * `commands`), `@` in a room its members; ↑↓ move, ↵ or ⇥ pick, Esc closes. On a phone with the keyboard up
 * (bot-ui useSoftwareKeyboardOpen, T3 #21763): ↵ new line, the send arrow or ⌘↵ sends, and a send
 * that starts a run folds the keyboard so the reply shows (a steer or queue keeps it up).
 *
 * Attach (button, paste, drop anywhere on the chat; the same rules for all three, bot-kit files
 * `attachmentRoute`): GIF, JPEG, PNG and WebP images (and an iPhone's HEIC, made a JPEG) go to the
 * model as images when its provider takes them, a big photo first fitted to 2000 px and 10 MB (T3's
 * imageCompression); in a Bot's chat any other file (25 MB: a PDF, an SVG, a video, a CSV) is
 * uploaded into the Bot's inbox/ when you send, and the message names each one on its own line
 * (bot-kit files `withFileTrailers`); elsewhere, where the server keeps files (`attachFiles`, T3's
 * file attachments, 50 MB), it goes with the message (Claude reads a PDF as a document), uploaded as
 * soon as it is attached. Up to 20 a message (`MAX_FILES_PER_MESSAGE`, under T3's
 * 100): past it a quiet toast, the first 20 kept. Each shows as a thumbnail (an image: tap it to see
 * it large), a poster frame (a video) or a chip, each removable.
 *
 * Dictate (features/voice, where the browser has speech recognition): the mic beside Send. While it
 * listens the field is read-only (T3's voiceInputFreezesEditor), Send is hidden, and Cancel, the
 * status line and Done take the controls' row (T3's VoiceInputPill); in the pill that row is the
 * field's own, so they lie over it (a draft waits under them). An error that stops it takes the same
 * place until Esc, × or typing. The composer never changes height. Esc ends it. Dictation only writes the draft.
 *
 * The controls at the end of the row sit in two fixed slots (`composerSlots`), so nothing beside
 * them ever moves: the primary slot is Send with a draft, Stop while the Bot works, and otherwise
 * Grok's accent circle (OpenBots has no voice chat, so it dictates); the slot before it is the
 * ghost mic, or Stop once you type while the Bot works. A change of state crossfades the slot in
 * place (opacity and scale 0.9 → 1, --duration-swap); typing on never moves anything again.
 *
 * Height (for the chat's feed, WAVE-2 P1): the field grows at once with its text, up to 40% of
 * the window. `fieldGrowth()` on the handle says how many px of the composer's height are the
 * field's own lines beyond the first, so the feed can tell your typing from a card docking.
 */
import { composerKeyAction, composerPlaceholder, dispatchLabel, PHONE_PLACEHOLDER_CHARS, REDIRECT_SEND_LABEL, redirectDeniesLine, redirectPlaceholder, type RedirectTargets, resolveDispatch, splitQuote, withQuote } from "@open-bots/bot-kit/chat";
import { attachmentRoute, formatFileSize, MAX_FILES_PER_MESSAGE, MAX_IMAGE_BYTES, MODEL_IMAGE_ACCEPT, modelImageType, withFileTrailers, withinFileCap, type FileEntry } from "@open-bots/bot-kit/files";
import { ComposerCommandMenu } from "@open-bots/bot-ui/chat/ComposerCommandMenu";
import { ComposerImageThumbnail } from "@open-bots/bot-ui/chat/ComposerImageThumbnail";
import { ExpandedImageDialog } from "@open-bots/bot-ui/media/ExpandedImageDialog";
import { resolveComposerMenuActiveItemId } from "@open-bots/bot-ui/composer/composerMenuHighlight";
import { listContinuationForEnter, listIndentForTab, listOutdentForTab, type ComposerListEdit } from "@open-bots/bot-ui/composer/composerListContinuation";
import { buildComposerPromptHistoryEntries, stepComposerPromptHistory, type ComposerPromptHistoryPosition } from "@open-bots/bot-ui/composer/composerPromptHistory";
import { applyComposerMenuItem, detectComposerTrigger, searchComposerMenuItems, type ComposerMenuItem } from "@open-bots/bot-ui/composer/composerSlashCommandSearch";
import { isHeicImageFile, prepareImageForAttachment, readFileAsDataUrl } from "@open-bots/bot-ui/lib/imageCompression";
import { ComposerControl, ComposerControlIcon } from "@open-bots/bot-ui/chat/ComposerControl";
import { ComposerSendButton, ComposerStopButton } from "@open-bots/bot-ui/chat/ComposerPrimaryActions";
import { FailureAction } from "@open-bots/bot-ui/chat/FailureAction";
import { FileName } from "@open-bots/bot-ui/chat/FileName";
import { ComposerSurface, composerMainSurfaceClassName } from "@open-bots/bot-ui/chat/ComposerSurface";
import { QuoteCard } from "@open-bots/bot-ui/chat/MessageActions";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { useSoftwareKeyboardOpen } from "@open-bots/bot-ui/hooks/useSoftwareKeyboardOpen";
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { Menu, MenuGroup, MenuGroupLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { textDirection } from "@open-bots/bot-ui/lib/textDirection";
import { prefersReducedMotion } from "@open-bots/bot-ui/lib/reducedMotion";
import { cn, isMacPlatform } from "@open-bots/bot-ui/lib/utils";
import { FileIcon, FileVideoIcon, PlayIcon, PlusIcon, ShieldAlertIcon, ShieldCheckIcon, SparklesIcon, XIcon } from "lucide-react";
import { forwardRef, memo, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ChatFileAttachmentRef, CommandResult } from "@open-bots/t3-adapter";

import { readCssDuration } from "../../lib/cssTime";
import type { UploadOutcome } from "../../lib/files";
import { toast } from "../../lib/toast";
import { ConsentSheet } from "../voice/ConsentSheet";
import { DictateError, DictateMic, DictateToolbar, useDictateToolbar } from "../voice/DictateControl";
import { useDictation } from "../voice/useDictation";
import { givenBackText, readDraft, takeComposerFocus, writeDraft } from "./composerDraft";
import type { ComposerExtras } from "./composerExtras";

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

interface Image {
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly dataUrl: string;
}

/**
 * An image for the model: shown at once from its source (T3's preparing placeholder) while it is
 * fitted and encoded, then ready with what is sent.
 */
type ImageDraft =
  | { readonly id: number; readonly status: "preparing"; readonly source: File }
  | ({ readonly id: number; readonly status: "ready"; readonly file: File } & Image);

/**
 * A file that is not a model image. `inbox`: the Bot's inbox/, uploaded when the message is sent
 * (`entry` once it is: a retry skips it). `attachment`: T3 keeps it for the message, uploaded as
 * soon as it is attached (`upload` says how far).
 */
type PendingFile = {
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
let nextFileId = 1;
const fileName = (doc: PendingFile) => (doc.route === "inbox" ? (doc.entry?.name ?? doc.file.name) : doc.file.name);
const docBusy = (doc: PendingFile, uploadingInbox: boolean) => (doc.route === "inbox" ? uploadingInbox && doc.entry === null : doc.upload.status === "uploading");

/** The caret's line is the field's first (↑ walks history only from there) or last (↓). */
const caretOnFirstLine = (element: HTMLTextAreaElement) => element.selectionStart === element.selectionEnd && !element.value.slice(0, element.selectionStart).includes("\n");
const caretOnLastLine = (element: HTMLTextAreaElement) => element.selectionStart === element.selectionEnd && !element.value.slice(element.selectionEnd).includes("\n");

/**
 * The two fixed slots at the end of the composer's row. `primary` (the far end, where Send always
 * is): Send with a draft, Stop while the Bot works, else the accent dictate circle. `lead` (just
 * before it): the ghost mic, or Stop when a draft takes the primary slot during a run. With no
 * dictation, the lead slot only exists for that Stop.
 */
export interface ComposerSlots {
  readonly lead: "mic" | "stop" | null;
  readonly primary: "send" | "stop" | "dictate" | null;
}
export function composerSlots(state: { readonly running: boolean; readonly draft: boolean; readonly canDictate: boolean }): ComposerSlots {
  const mic = state.canDictate ? "mic" : null;
  if (state.running) return state.draft ? { lead: "stop", primary: "send" } : { lead: mic, primary: "stop" };
  return state.draft ? { lead: mic, primary: "send" } : { lead: null, primary: state.canDictate ? "dictate" : null };
}

/** A slot's candidates share one grid cell; the shown one crossfades in (--duration-swap), the rest are inert. */
const SWAP_CELL =
  "col-start-1 row-start-1 grid place-items-center transition-[opacity,scale] duration-(--duration-swap) ease-out motion-reduce:transition-opacity data-hidden:pointer-events-none data-hidden:opacity-0 motion-safe:data-hidden:scale-90";
function Slot(props: { readonly shown: string | null; readonly className: string; readonly items: ReadonlyArray<readonly [key: string, render: (shown: boolean) => ReactNode]> }) {
  return (
    <span className={cn("grid shrink-0", props.className)} data-slot-shown={props.shown ?? undefined}>
      {props.items.map(([key, render]) => {
        const shown = key === props.shown;
        return (
          <span className={SWAP_CELL} data-hidden={shown ? undefined : ""} inert={!shown || undefined} key={key}>
            {render(shown)}
          </span>
        );
      })}
    </span>
  );
}

/**
 * A thumbnail or chip leaving (Emil: exits quicker and smaller than entrances; choreograph: what
 * leaves stops taking space at once). It is lifted out of the row where it stands and fades and
 * shrinks to 0.9 over --duration-exit, while the tiles after it slide into its place over the same
 * time (a FLIP on `translate`, --ease-out), so the row never jumps. The last tile fades in place
 * first: the row then closes and the chat glides with it. Reduced motion: the fade, no travel.
 */
function leaveTile(element: Element | null, done: () => void): void {
  const row = element?.parentElement ?? null;
  if (!(element instanceof HTMLElement) || row === null || typeof element.animate !== "function") {
    done();
    return;
  }
  const reduce = prefersReducedMotion();
  const styles = getComputedStyle(document.documentElement);
  const timing = { duration: readCssDuration("--duration-exit", 150, styles), easing: styles.getPropertyValue("--ease-out").trim() || "cubic-bezier(0.23, 1, 0.32, 1)" };
  const others = [...row.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child !== element);
  if (!reduce && others.some((child) => child.matches(TILE))) {
    const before = others.map((child) => child.getBoundingClientRect());
    const box = element.getBoundingClientRect();
    const frame = row.getBoundingClientRect();
    Object.assign(element.style, { position: "absolute", left: `${box.left - frame.left}px`, top: `${box.top - frame.top}px`, pointerEvents: "none" });
    others.forEach((child, index) => {
      const after = child.getBoundingClientRect();
      const dx = before[index]!.left - after.left;
      const dy = before[index]!.top - after.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) child.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], timing);
    });
  }
  const animation = element.animate(reduce ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, scale: "1" }, { opacity: 0, scale: "0.9" }], { ...timing, fill: "forwards" });
  animation.onfinish = done;
  animation.oncancel = done;
}
const TILE = "[data-testid=composer-file], [data-testid=composer-image]";
/**
 * A tile arriving: it rises 4px and grows from 0.95 as it fades in, once, when it mounts
 * (@starting-style; --duration-enter, --ease-out); never again as the row changes. Reduced motion: the fade.
 */
const CHIP_ENTER =
  "transition-[opacity,scale,translate] duration-(--duration-enter) ease-out starting:opacity-0 motion-safe:starting:translate-y-(--motion-rise) motion-safe:starting:scale-95";

function IconButton(props: { readonly label: string; readonly className?: string | undefined; readonly children?: ReactNode } & React.ComponentProps<"button">) {
  const { label, className, children, ...rest } = props;
  return (
    <button
      {...rest}
      aria-label={label}
      className={cn(
        // `press`: a pointer press sinks it (--motion-press, --duration-press); its colours ease too.
        "press grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-row-hover hover:text-foreground disabled:opacity-50 disabled:hover:bg-transparent [&_svg]:size-4",
        className,
      )}
      title={label}
      type="button"
    >
      {children}
    </button>
  );
}

/** A picked file's object URL while it is shown (revoked when it goes); null where there is none (tests). */
function useObjectUrl(file: File, wanted: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted || typeof URL.createObjectURL !== "function") return;
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => {
      URL.revokeObjectURL(next);
      setUrl(null);
    };
  }, [file, wanted]);
  return url;
}

const REMOVE_BADGE = "press absolute -end-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-strong text-canvas shadow-float disabled:opacity-40";

/**
 * A file for the inbox/ in the composer: an image's thumbnail (tap it to see it large, as a model
 * image's), a video's poster frame (its first frame from the local file, `preload="metadata"`,
 * never played; a chip when the browser can't read it), or a chip with its name and size. Each
 * has its Remove.
 */
function PendingFileTile(props: {
  readonly doc: PendingFile;
  readonly busy: boolean;
  readonly locked: boolean;
  readonly onRemove: (element: Element | null) => void;
  readonly onView: (image: { readonly src: string; readonly name: string; readonly mimeType: string }, origin: DOMRect) => void;
}) {
  const { doc } = props;
  const [unreadable, setUnreadable] = useState(false);
  const visual = doc.thumbnail !== null && !unreadable;
  const url = useObjectUrl(doc.file, visual);
  const name = fileName(doc);
  const upload = doc.route === "attachment" ? doc.upload : null;
  // An upload in progress says how far; a failed one says why (Remove, then attach it again).
  const status = upload?.status === "uploading" ? `${Math.round(upload.progress * 100)}%` : upload?.status === "failed" ? "Didn't upload" : formatFileSize(doc.file.size);
  const remove = (event: React.MouseEvent<HTMLButtonElement>) => props.onRemove(event.currentTarget.closest("[data-testid=composer-file]"));
  if (visual) {
    return (
      <span className={cn("group/thumb relative", CHIP_ENTER)} data-kind={doc.thumbnail} data-route={doc.route} data-testid="composer-file" title={`${name} · ${upload?.status === "failed" ? upload.error : formatFileSize(doc.file.size)}`}>
        {url === null ? (
          // The object URL comes after the first paint: the tile's place, not a chip that jumps.
          <span aria-label={name} className="block size-12 rounded-lg border border-border-soft bg-control" role="img" />
        ) : doc.thumbnail === "image" ? (
          <button
            aria-label={`View ${name}`}
            className="block rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={(event) => props.onView({ src: url, name, mimeType: doc.file.type }, event.currentTarget.getBoundingClientRect())}
            type="button"
          >
            <img alt={name} className="size-12 rounded-lg border border-border-soft object-cover" onError={() => setUnreadable(true)} src={url} />
          </button>
        ) : (
          <>
            <video
              aria-label={name}
              className="size-12 rounded-lg border border-border-soft bg-control object-cover"
              data-testid="composer-video"
              muted
              onError={() => setUnreadable(true)}
              playsInline
              preload="metadata"
              src={`${url}#t=0.1`}
            />
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center">
              <span className="grid size-5 place-items-center rounded-full bg-strong/70 text-canvas">
                <PlayIcon className="size-2.5 fill-current" />
              </span>
            </span>
          </>
        )}
        {props.busy ? (
          <span className="absolute inset-0 grid place-items-center rounded-lg bg-canvas/60">
            <Spinner className="size-3.5" />
          </span>
        ) : null}
        <button aria-label={`Remove ${doc.file.name}`} className={REMOVE_BADGE} disabled={props.locked} onClick={remove} type="button">
          <XIcon className="size-3" />
        </button>
      </span>
    );
  }
  const Icon = doc.thumbnail === "video" ? FileVideoIcon : FileIcon;
  return (
    <span
      className={cn("inline-flex h-12 max-w-56 items-center gap-2 rounded-lg border border-border-soft bg-surface ps-2.5 pe-1 text-12.5", upload?.status === "failed" && "border-destructive/40", CHIP_ENTER)}
      data-kind={doc.thumbnail === "video" ? "video" : "file"}
      data-route={doc.route}
      data-testid="composer-file"
      data-upload={upload?.status}
      title={upload?.status === "failed" ? `${doc.file.name}: ${upload.error}` : doc.file.name}
    >
      {props.busy ? <Spinner className="size-3.5 shrink-0" /> : <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
      <span className="grid min-w-0">
        <FileName className="text-foreground" name={name} />
        <span className={cn("text-11 tabular-nums", upload?.status === "failed" ? "text-destructive-foreground" : "text-faint")}>{status}</span>
      </span>
      <button
        aria-label={`Remove ${doc.file.name}`}
        className="press grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-row-hover hover:text-foreground disabled:opacity-40 touch:size-11"
        disabled={props.locked}
        onClick={remove}
        type="button"
      >
        <XIcon className="size-3" />
      </button>
    </span>
  );
}

// Memoized: the chat re-renders on every streamed frame, the composer only when its props change.
/**
 * Where the decisions dock attaches: T3's composer variables, so its banners (ComposerBanner) sit on
 * the composer's top edge, inset from its corners, in our surface and border.
 */
/**
 * The composer pill (shell design §3; grok-visual-gap.md §4): 52px tall with a 26px radius, so one
 * line reads as a pill and more lines grow into a box; our surface; the composer shadow.
 */
const PILL_SHELL = "before:rounded-[26px] [--chat-composer-glass-surface:var(--surface)]";
/**
 * No hairline in dark, where the surface step is the edge (grok-visual-gap.md §0); kept for
 * prefers-contrast: more. While you type, the edge is the focus ring's colour, light and dark.
 */
const NO_DARK_EDGE =
  "dark:not-contrast-more:after:border-transparent has-[textarea:focus-visible]:after:border-ring/50 dark:not-contrast-more:has-[textarea:focus-visible]:after:border-ring/50";
const PILL_HOST = `rounded-[26px] ${NO_DARK_EDGE}`;
// What sits above the composer (the dock's card, the / menu, notices) takes its width: one edge (FLOW-WALK A10).
// `--appearance-contrast-border-boost`: T3's outline mixes in the text colour by it; our theme has no
// such setting, and unset the mix fails and the edge took the text colour (a dark line in light).
// 0% is the hairline (shell design §3), a little more under prefers-contrast: more.
const DOCK_FRAME =
  "[--appearance-contrast-border-boost:0%] contrast-more:[--appearance-contrast-border-boost:45%] flex flex-col [--chat-composer-drawer-inset:0px] [--chat-composer-glass-surface:var(--surface)] [--chat-composer-outline:var(--border)] dark:not-contrast-more:[--chat-composer-outline:transparent] [--glass-opacity:100%]";

export const Composer = memo(forwardRef<
  ComposerHandle,
  {
    readonly botName: string;
    readonly phone: boolean;
    readonly running: boolean;
    /**
     * A card above holds the turn (a question, an approval): the Bot waits on you, so the hint reads
     * "Message {name}" and Stop stands down (the card has Deny or Skip; ⌘. still stops).
     */
    readonly held?: boolean | undefined;
    readonly canSteer: boolean;
    /** The provider takes images (else images go to the inbox, or no attach button: a turn with one would fail). */
    readonly canAttachImages: boolean;
    /** A Bot's chat: uploads a file into its inbox/ (any file, 25 MB). Without it, images only. */
    readonly onUploadFile?: ((file: File) => Promise<UploadOutcome>) | undefined;
    /** A quote-reply: sent above the text as Markdown quote lines (bot-kit withQuote), then cleared. */
    readonly quote?: { readonly text: string; readonly author: string | null } | null | undefined;
    readonly onQuoteRemove?: (() => void) | undefined;
    readonly disabled?: boolean | undefined;
    readonly disabledReason?: string | null | undefined;
    readonly userTexts: ReadonlyArray<string>;
    readonly onSend: (text: string, options: { readonly alternate: boolean; readonly images: ReadonlyArray<Image>; readonly files?: ReadonlyArray<ChatFileAttachmentRef> }) => Promise<boolean>;
    /** What `/` offers (composerExtras): the chat's actions, the model's commands and skills. */
    readonly commands?: ReadonlyArray<ComposerMenuItem> | undefined;
    /** The server keeps files a message references (T3's file attachments): a PDF goes with the message. */
    readonly attachFiles?: ComposerExtras["attachFiles"];
    readonly onStop: () => void;
    /** The model chip; none (a room: each member keeps its own Bot's model). */
    readonly model?: { readonly label: string; readonly provider: string | null; readonly choices: ReadonlyArray<ModelChoice>; readonly current: string } | undefined;
    readonly onModel?: ((choice: ModelChoice) => void) | undefined;
    readonly runtimeMode: string;
    /** A Bot's permission level (Settings › Permissions) decides what asks: no approval-mode menu (the chat header says it). */
    readonly runtimeLocked: boolean;
    readonly onRuntimeMode?: ((mode: string) => void) | undefined;
    /** Replaces the placeholder and the dispatch hint (e.g. while editing a draft). */
    readonly placeholder?: string | undefined;
    /**
     * Only approvals hold the turn: Enter denies them and steers the message in (research 29 WP7).
     * The hint, the send button's label and its steer glyph say so; ⌘↵ still queues.
     */
    readonly redirecting?: boolean | undefined;
    /** What a redirect's send denies and leaves waiting (bot-kit `RedirectTargets`): the hint's words. */
    readonly redirectTargets?: RedirectTargets | undefined;
    /** Shown above the input (editing a draft, queued messages). */
    readonly above?: ReactNode | undefined;
    /**
     * The decisions dock (DecisionDock), attached to the composer's top edge like T3's banners; the
     * field below stays usable while a decision waits.
     */
    readonly dock?: ReactNode | undefined;
    /** Where unsent text is kept (`composerDraft.draftKey`): survives switching Bots and reloads. */
    readonly draftKey?: string | undefined;
    /** A room's members: `@` offers their mention names (rooms phase 1, R8). */
    readonly mentions?: ReadonlyArray<{ readonly mention: string; readonly name: string; readonly face?: ReactNode }> | undefined;
    /** Left of Send, as T3 puts its context meter (the context ring). */
    readonly beforeSend?: ReactNode | undefined;
    /** Talk with the Bot (voice mode): the accent circle where Send sits while the field is empty. */
    readonly voiceChat?: { readonly onStart: () => void; readonly label?: string } | undefined;
    /** The text as it is typed (a room's cost line says who it would wake). */
    readonly onTextChange?: ((text: string) => void) | undefined;
  }
>(function Composer(props, ref) {
  const [text, setText] = useState(() => (props.draftKey ? readDraft(props.draftKey) : ""));
  const onTextChange = props.onTextChange;
  useEffect(() => onTextChange?.(text), [text, onTextChange]);
  // Keep unsent text a moment after typing stops, and when the composer goes away (switching Bots).
  const latest = useRef({ key: props.draftKey, text });
  latest.current = { key: props.draftKey, text };
  useEffect(() => {
    if (!props.draftKey) return;
    const key = props.draftKey;
    const id = window.setTimeout(() => writeDraft(key, text), 300);
    return () => window.clearTimeout(id);
  }, [props.draftKey, text]);
  // And when the page goes (a reload, a closed or discarded tab) before that moment passed.
  useEffect(() => {
    const keep = () => {
      if (latest.current.key) writeDraft(latest.current.key, latest.current.text);
    };
    window.addEventListener("pagehide", keep);
    return () => {
      window.removeEventListener("pagehide", keep);
      keep();
    };
  }, []);
  const [images, setImages] = useState<ReadonlyArray<ImageDraft>>([]);
  const [docs, setDocs] = useState<ReadonlyArray<PendingFile>>([]);
  const [uploading, setUploading] = useState<{ readonly done: number; readonly total: number } | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  // A send the computer didn't answer mid-upload: the line offers Retry, the failed
  // message's own, which sends it again as the person sent it. Never by itself (D135 q7).
  const [retry, setRetry] = useState<{ readonly alternate: boolean } | null>(null);
  const attachFiles = props.attachFiles;
  const canAttach = props.canAttachImages || props.onUploadFile !== undefined || attachFiles !== undefined;
  const [sending, setSending] = useState(false);
  // A send that starts a run: Send holds its slot until the run shows, then turns into Stop (2 s at
  // most, should none come), so the slot never passes through the dictate circle in between.
  const [startingRun, setStartingRun] = useState(false);
  if (startingRun && props.running) setStartingRun(false);
  useEffect(() => {
    if (!startingRun) return;
    const timer = window.setTimeout(() => setStartingRun(false), 2000);
    return () => window.clearTimeout(timer);
  }, [startingRun]);
  const field = useRef<HTMLTextAreaElement>(null);
  // The field is not React-controlled: typing already put the text there, and a controlled
  // textarea has React rewrite its default value (its text child) on every key, which restyles
  // the whole composer under T3's `:has()` surface rules. Only text written from here (a send
  // clearing it, a menu pick, a draft, dictation) is copied in, before the sizing and caret below.
  // While the person is in the field the text goes in as the browser's own edit, so ⌘Z/Ctrl+Z steps
  // back over it whole: a plain `value` write is not on the browser's undo history, and undoing past
  // one spliced older, deleted words into the new text (a mention picked, then Ctrl+Z).
  useLayoutEffect(() => {
    const element = field.current;
    if (element === null || element.value === text) return;
    if (element === document.activeElement && typeof document.execCommand === "function") {
      element.select();
      document.execCommand(text === "" ? "delete" : "insertText", false, text);
    }
    if (element.value !== text) element.value = text;
  }, [text]);
  // A new field (the layout changed: a raw chat's two rows become a phone's pill) starts empty: it
  // takes the text the old one held.
  const attachField = useCallback((element: HTMLTextAreaElement | null) => {
    field.current = element;
    if (element !== null && element.value !== latest.current.text) element.value = latest.current.text;
  }, []);
  const files = useRef<HTMLInputElement>(null);
  const softKeyboardOpen = useSoftwareKeyboardOpen();
  // T3's composerBlurFrameRef: the keyboard folds a frame after a send that starts a run.
  const blurFrame = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (blurFrame.current !== null) cancelAnimationFrame(blurFrame.current);
    },
    [],
  );
  const mod = isMacPlatform(typeof navigator === "undefined" ? "" : navigator.platform) ? "⌘" : "Ctrl+";

  // The field's own lines beyond the first, in px, as of its last sizing (the handle's fieldGrowth).
  const growth = useRef(0);
  useImperativeHandle(
    ref,
    () => ({
      focus: () => field.current?.focus(),
      setText: (value) => setText(value),
      getText: () => field.current?.value ?? "",
      giveBack: (given) => {
        const merged = givenBackText(field.current?.value ?? latest.current.text, given);
        latest.current = { ...latest.current, text: merged };
        setText(merged);
        if (latest.current.key) writeDraft(latest.current.key, merged);
      },
      fieldGrowth: () => growth.current,
    }),
    [],
  );

  // A model chip that can't switch says why (its title and label; QA pass 2 design notes): a Bot's
  // model is its own (Edit moves every chat of it), or there is no other model to pick.
  const modelLocked = !props.onModel ? `${props.botName}'s model is changed in Edit, for all its chats.` : (props.model?.choices.length ?? 0) <= 1 ? "The only model here." : null;

  // T3's command menu: `/` at the start lists `commands`, `@` in a room the members whose mention
  // name starts with what follows it, before the caret. Esc closes it for that token (T3's
  // dismissed trigger: its kind and where it starts); once the token is gone, typing it opens it again.
  const [caret, setCaret] = useState(0);
  const [menuClosed, setMenuClosed] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ readonly id: string | null; readonly key: string | null }>({ id: null, key: null });
  const listId = useId();
  const mentionItems = useMemo<ReadonlyArray<ComposerMenuItem>>(
    () =>
      (props.mentions ?? []).map((member) => ({
        id: `mention:${member.mention}`,
        type: "mention",
        mention: member.mention,
        label: member.name,
        // The mention only when it reads differently from the name ("ChiefOfStaff").
        description: member.name.replace(/\s+/gu, "").toLowerCase() === member.mention.toLowerCase() ? "" : `@${member.mention}`,
        icon: member.face,
      })),
    [props.mentions],
  );
  const phrases = useMemo(() => (props.commands ?? []).flatMap((item) => (item.type === "action" ? [item.label] : [])), [props.commands]);
  const trigger = detectComposerTrigger(text, caret, { mentions: props.mentions !== undefined, phrases });
  const menuKey = trigger === null ? null : `${trigger.kind}:${trigger.start}:${trigger.query}`;
  const triggerKey = trigger === null ? null : `${trigger.kind}:${trigger.start}`;
  if (menuClosed !== null && triggerKey !== menuClosed) setMenuClosed(null);
  const menuSource = trigger === null ? [] : trigger.kind === "mention" ? mentionItems : (props.commands ?? []);
  const menuItems = useMemo(
    () => (trigger === null ? [] : trigger.kind === "mention" ? menuSource.filter((item) => item.type === "mention" && item.mention.toLowerCase().startsWith(trigger.query.toLowerCase())).slice(0, 8) : searchComposerMenuItems(menuSource, trigger.query)),
    [trigger?.kind, trigger?.query, menuSource],
  );
  // A room's `@` with no one by that name, or a `/` with nothing on offer here: no menu at all.
  const menuOpen = trigger !== null && triggerKey !== menuClosed && menuSource.length > 0 && (menuItems.length > 0 || trigger.kind === "slash");
  const activeItemId = menuOpen ? resolveComposerMenuActiveItemId({ items: menuItems, highlightedItemId: highlight.id, currentSearchKey: menuKey, highlightedSearchKey: highlight.key }) : null;
  const moveHighlight = (step: 1 | -1) => {
    if (menuItems.length === 0) return;
    const index = menuItems.findIndex((item) => item.id === activeItemId);
    const next = menuItems[(index + step + menuItems.length) % menuItems.length]!;
    setHighlight({ id: next.id, key: menuKey });
  };
  const caretAfterCommit = useRef<{ readonly start: number; readonly end: number } | null>(null);
  /** Writes the field and puts the caret where it belongs once React has (dictation, menu picks, list edits). */
  const commitText = (next: string, at: number) => {
    caretAfterCommit.current = { start: at, end: at };
    setText(next);
    setCaret(at);
  };
  const pickMenuItem = (item: ComposerMenuItem) => {
    if (trigger === null) return;
    const applied = applyComposerMenuItem(text, trigger, item);
    commitText(applied.text, applied.caret);
    setHighlight({ id: null, key: null });
    if (item.type === "action") item.run();
  };

  // ↑/↓ through what you sent (T3's prompt history): from an empty field, then on along a recall.
  const historyPosition = useRef<ComposerPromptHistoryPosition | null>(null);
  const userTexts = props.userTexts;
  const historyEntries = useCallback(() => buildComposerPromptHistoryEntries(userTexts, (sent) => splitQuote(sent).text || sent), [userTexts]);

  // A chat just made here (a new side chat) asked for its composer: focus it once it takes text.
  useEffect(() => {
    if (props.draftKey && !props.disabled && takeComposerFocus(props.draftKey)) field.current?.focus({ preventScroll: true });
  }, [props.draftKey, props.disabled]);

  // Auto-grow up to 40% of the viewport (T3's surface keeps its radius as it grows).
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    // Empty (a send just cleared it, a fresh chat): one row (rows={1}), no layout read at all.
    if (text === "") {
      element.style.height = "";
      element.style.overflowY = "hidden";
      growth.current = 0;
      return;
    }
    element.style.height = "auto";
    const max = Math.round(window.innerHeight * 0.4);
    // One layout read per keystroke (a second read after the write laid the page out again).
    const natural = element.scrollHeight;
    const height = Math.min(natural, max);
    element.style.height = `${height}px`;
    element.style.overflowY = natural > max ? "auto" : "hidden";
    const box = getComputedStyle(element);
    const oneLine = (Number.parseFloat(box.lineHeight) || 24) + (Number.parseFloat(box.paddingTop) || 0) + (Number.parseFloat(box.paddingBottom) || 0);
    growth.current = Math.max(0, Math.round(height - Math.max(oneLine, Number.parseFloat(box.minHeight) || 0)));
  }, [text, props.phone]);

  const dispatch = resolveDispatch({ running: props.running, alternate: false, canSteer: props.canSteer });
  // A redirect only while a run waits on its approvals; the other dispatch (⌘↵) stays the queue.
  const redirecting = props.redirecting === true && props.running;
  const alternate = resolveDispatch({ running: props.running, alternate: true, canSteer: props.canSteer });
  // The Bot is at work (not waiting on a card): only then do Stop and the steer or queue hint show.
  const working = props.running && props.held !== true;
  // Dictation writes the draft at the caret (and puts the caret after what it added); nothing
  // sends while it listens.
  useLayoutEffect(() => {
    const caret = caretAfterCommit.current;
    const element = field.current;
    if (caret === null || element === null || element.value !== text) return;
    caretAfterCommit.current = null;
    element.focus({ preventScroll: true });
    element.setSelectionRange(caret.start, caret.end);
  }, [text]);
  const dictation = useDictation({
    ownerKey: props.draftKey ?? `composer:${props.botName}`,
    text,
    readSelection: () => {
      const element = field.current;
      return element ? { start: element.selectionStart ?? element.value.length, end: element.selectionEnd ?? element.value.length } : null;
    },
    commit: (next, selection) => {
      caretAfterCommit.current = selection;
      setText(next);
    },
    disabled: props.disabled,
    field,
    onReleaseSend: () => void send(false),
  });
  const dictating = dictation.freezesEditor;
  const toolbar = useDictateToolbar(dictating ? dictation.state : null);
  const listening = toolbar !== null && !toolbar.leaving;
  // What stopped it (no microphone, a draft that changed): one line in the toolbar's place until Esc, × or typing.
  const dictationError = dictation.presentation.statusKind === "error" ? dictation.presentation.statusLabel : null;
  // The controls' row is the listening toolbar's, or its error's, while either is up.
  const barUp = listening || dictationError !== null;
  const preparing = images.some((image) => image.status === "preparing");
  const held = images.length > 0 || docs.length > 0;
  // Nothing but writing (a Bot's chat, a room, every phone): Grok's pill (see the return below).
  const pill = props.phone || (!(props.model && props.onModel) && props.runtimeLocked);
  const canSend = !props.disabled && !sending && !preparing && !dictation.blocksSubmission && (text.trim().length > 0 || held);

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

  const send = useCallback(
    async (useAlternate: boolean) => {
      if (!canSend) return;
      if (softKeyboardOpen && resolveDispatch({ running: props.running, alternate: useAlternate, canSteer: props.canSteer }) === "start") {
        if (blurFrame.current !== null) cancelAnimationFrame(blurFrame.current);
        blurFrame.current = requestAnimationFrame(() => {
          blurFrame.current = null;
          field.current?.blur();
        });
      }
      const attached = images.flatMap((image): Array<Image & { readonly file: File; readonly id: number }> => (image.status === "ready" ? [image] : []));
      setSending(true);
      setImageError(null);
      setRetry(null);
      // T3's file attachments first: what is still going up is waited for; one that failed keeps
      // everything here (Remove it, or attach it again).
      const current = docs;
      const outcomes = await Promise.all(
        current.map(async (doc): Promise<{ readonly doc: PendingFile; readonly result: CommandResult<ChatFileAttachmentRef> } | null> => {
          if (doc.route !== "attachment") return null;
          if (doc.upload.status === "ready") return { doc, result: { ok: true, value: doc.upload.ref } };
          if (doc.upload.status === "failed") return { doc, result: { ok: false, error: doc.upload.error, cause: null } };
          return { doc, result: (await uploads.current.get(doc.id)?.done) ?? { ok: false, error: "The upload stopped.", cause: null } };
        }),
      );
      const failedUpload = outcomes.find((outcome) => outcome !== null && !outcome.result.ok);
      if (failedUpload && !failedUpload.result.ok) {
        setImageError(`${failedUpload.doc.file.name} didn't upload: ${failedUpload.result.error}`);
        setSending(false);
        return;
      }
      const refs = outcomes.flatMap((outcome) => (outcome?.result.ok ? [outcome.result.value] : []));
      // Then the Bot's inbox/: a failed one keeps everything here (the ones already up are not sent again).
      const quoted = props.quote ?? null;
      let value = withQuote(text, quoted?.text ?? null);
      const inbox = current.filter((doc): doc is PendingFile & { readonly route: "inbox" } => doc.route === "inbox");
      if (inbox.length > 0 && props.onUploadFile) {
        const done: Array<PendingFile & { readonly route: "inbox" }> = [];
        const withDone = (latest: ReadonlyArray<PendingFile>) => latest.map((doc) => done.find((item) => item.id === doc.id) ?? doc);
        setUploading({ done: 0, total: inbox.length });
        for (const doc of inbox) {
          if (doc.entry !== null) {
            done.push(doc);
            continue;
          }
          const outcome = await props.onUploadFile(doc.file);
          if (!outcome.ok) {
            setDocs(withDone);
            setImageError(outcome.error);
            if (outcome.retry === true) setRetry({ alternate: useAlternate });
            setUploading(null);
            setSending(false);
            return;
          }
          done.push({ ...doc, entry: outcome.entry });
          setDocs(withDone);
          setUploading({ done: done.length, total: inbox.length });
        }
        setUploading(null);
        value = withFileTrailers(value, done.flatMap((doc) => (doc.entry ? [doc.entry] : [])));
      }
      // What comes back on a failed steer: T3's files as uploaded (their ids stay good).
      const sentDocs = current.map((doc) => {
        const outcome = outcomes.find((item) => item?.doc.id === doc.id);
        return outcome?.result.ok && doc.route === "attachment" ? { ...doc, upload: { status: "ready" as const, ref: outcome.result.value } } : doc;
      });
      setText("");
      setImages([]);
      setDocs([]);
      historyPosition.current = null;
      // Sent: the draft goes now, not after the debounce (a reload right away must not bring it back).
      if (props.draftKey) writeDraft(props.draftKey, "");
      if (!props.running) setStartingRun(true);
      const ok = await props.onSend(value, {
        alternate: useAlternate,
        images: attached.map(({ name, mimeType, sizeBytes, dataUrl }) => ({ name, mimeType, sizeBytes, dataUrl })),
        ...(refs.length > 0 ? { files: refs } : {}),
      });
      setSending(false);
      if (!ok) setStartingRun(false);
      // Sent, or a new message that failed (its Retry row holds the quote): the quote leaves the composer.
      if (quoted && (ok || !props.running)) props.onQuoteRemove?.();
      if (!ok && !props.running) return;
      if (!ok) {
        // A steer or queue that failed: give the text back (with its file lines: the files are in
        // the inbox), without the quote, which stays above the field. Words typed while it was on
        // its way (a redirect stops when the draft changes) stay, below the given-back text. The
        // images and T3's files come back as they were.
        const given = quoted ? value.slice(withQuote("", quoted.text).length).replace(/^\n+/u, "") : value;
        setText((latest) => (latest.trim() === "" ? given : `${given}\n${latest}`));
        setImages(attached.map((image) => ({ ...image, status: "ready" as const })));
        setDocs(sentDocs.filter((doc) => doc.route === "attachment"));
      }
    },
    [canSend, softKeyboardOpen, text, images, docs, props],
  );

  /** Applies a T3 list edit (list continuation, ⇥ indent) to the field. */
  const applyListEdit = (event: React.KeyboardEvent<HTMLTextAreaElement>, edit: ComposerListEdit | null) => {
    if (edit === null) return false;
    event.preventDefault();
    const value = event.currentTarget.value;
    commitText(`${value.slice(0, edit.start)}${edit.replacement}${value.slice(edit.end)}`, edit.cursorAfter);
    return true;
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const element = event.currentTarget;
    const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
    // While it listens the field is read-only: Esc cancels, Enter sends nothing (⌘. still stops the Bot).
    if (dictating && !composing) {
      if (event.key === "Escape") {
        event.preventDefault();
        dictation.cancel();
        return;
      }
      if (event.key === "Enter" || event.key === "ArrowUp") {
        event.preventDefault();
        return;
      }
    }
    if (dictationError !== null && event.key === "Escape" && !composing) {
      event.preventDefault();
      dictation.cancel();
      return;
    }
    if (menuOpen && !composing) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        moveHighlight(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      const active = menuItems.find((item) => item.id === activeItemId) ?? null;
      if (active !== null && ((event.key === "Enter" && !event.shiftKey && !event.metaKey && !event.ctrlKey) || (event.key === "Tab" && !event.shiftKey))) {
        event.preventDefault();
        pickMenuItem(active);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuClosed(triggerKey);
        return;
      }
    }
    const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && !composing;
    if ((event.key === "ArrowUp" || event.key === "ArrowDown") && plain && !held && (event.key === "ArrowUp" ? caretOnFirstLine(element) : caretOnLastLine(element))) {
      const step = stepComposerPromptHistory({ direction: event.key === "ArrowUp" ? "backward" : "forward", entries: historyEntries(), position: historyPosition.current, currentPrompt: element.value });
      if (step !== null) {
        event.preventDefault();
        historyPosition.current = step.position;
        commitText(step.prompt, step.prompt.length);
        return;
      }
    }
    if (event.key === "Tab" && !event.altKey && !event.metaKey && !event.ctrlKey && !composing) {
      const value = element.value;
      if (applyListEdit(event, event.shiftKey ? listOutdentForTab(value, element.selectionStart, element.selectionEnd) : listIndentForTab(value, element.selectionStart, element.selectionEnd))) return;
    }
    const action = composerKeyAction(
      { key: event.key, shiftKey: event.shiftKey, altKey: event.altKey, mod: event.metaKey || event.ctrlKey, isComposing: event.nativeEvent.isComposing, keyCode: event.nativeEvent.keyCode, repeat: event.repeat },
      { empty: element.value.length === 0, running: props.running, caretAtStart: element.selectionStart === 0 && element.selectionEnd === 0, softKeyboardOpen },
    );
    switch (action) {
      case "send":
      case "send-alternate":
        event.preventDefault();
        void send(action === "send-alternate");
        return;
      case "stop":
        // The chat's window listener would stop it again; one interrupt per key press.
        event.preventDefault();
        event.stopPropagation();
        props.onStop();
        return;
      case "blur":
        element.blur();
        return;
      case "newline":
        // In a Markdown list, the next item (or out of the list from an empty one): T3's list continuation.
        if (element.selectionStart === element.selectionEnd) applyListEdit(event, listContinuationForEnter(element.value, element.selectionStart));
        return;
      default:
        return;
    }
  };

  const attach = async (list: FileList | ReadonlyArray<File> | null) => {
    setImageError(null);
    setRetry(null);
    const picked = [...(list ?? [])];
    if (files.current) files.current.value = "";
    const fileAttachmentBytes = attachFiles?.maxBytes ?? null;
    const options = { canAttachImages: props.canAttachImages, canUpload: props.onUploadFile !== undefined, fileAttachmentBytes };
    // A photo that may go to the model (one of its types, or an iPhone's HEIC) is fitted first
    // (T3's prepareImageForAttachment), so where it goes is decided on what would be sent.
    const modelCandidate = (file: File) => props.canAttachImages && (modelImageType(file) !== null || isHeicImageFile(file));
    const routable = picked.filter((file) => modelCandidate(file) || attachmentRoute(file, { ...options, imageBytesHeld: 0 }).kind !== "refused" || file.size === 0);
    const refusedUpFront = picked.filter((file) => !routable.includes(file));
    const { kept, dropped } = withinFileCap(images.length + docs.length, routable);
    if (dropped > 0) toast({ title: `Up to ${MAX_FILES_PER_MESSAGE} files a message`, description: `Kept the first ${MAX_FILES_PER_MESSAGE}.` });
    let refusal: string | null = refusedUpFront.length > 0 ? (attachmentRoute(refusedUpFront.at(-1)!, { ...options, imageBytesHeld: 0 }) as { readonly reason: string }).reason : null;
    // The photos show at once from their source while they are prepared.
    const placeholders = new Map<File, number>();
    const preparingDrafts: Array<ImageDraft> = [];
    for (const file of kept) {
      if (!modelCandidate(file) || file.size === 0) continue;
      const id = nextFileId++;
      placeholders.set(file, id);
      preparingDrafts.push({ id, status: "preparing", source: file });
    }
    if (preparingDrafts.length > 0) setImages((current) => [...current, ...preparingDrafts]);
    let imageBytesHeld = images.reduce((total, image) => total + (image.status === "ready" ? image.sizeBytes : 0), 0);
    const nextDocs: PendingFile[] = [];
    for (const original of kept) {
      const placeholder = placeholders.get(original);
      let file = original;
      if (placeholder !== undefined) {
        // T3's type for an untyped image (a drag from another app), so its data URL says it too.
        const typed = modelImageType(original);
        const source = typed !== null && typed !== original.type ? new File([original], original.name, { type: typed, lastModified: original.lastModified }) : original;
        const prepared = await prepareImageForAttachment(source, MAX_IMAGE_BYTES);
        file = prepared.ok ? prepared.file : source;
      }
      const route = attachmentRoute(file, { ...options, imageBytesHeld });
      if (route.kind === "image") {
        imageBytesHeld += file.size;
        const typedFile = route.mimeType === file.type ? file : new File([file], file.name, { type: route.mimeType, lastModified: file.lastModified });
        const ready: ImageDraft = { id: placeholder ?? nextFileId++, status: "ready", file: typedFile, name: file.name, mimeType: route.mimeType, sizeBytes: file.size, dataUrl: await readFileAsDataUrl(typedFile) };
        setImages((current) => (placeholder === undefined ? [...current, ready] : current.map((image) => (image.id === placeholder ? ready : image))));
        continue;
      }
      if (placeholder !== undefined) setImages((current) => current.filter((image) => image.id !== placeholder));
      if (route.kind === "refused") {
        refusal = route.reason;
        continue;
      }
      // An image the model can't take goes as the file it was given (its HEIC, not our JPEG).
      const sent = route.kind === "attachment" && placeholder !== undefined ? original : file;
      nextDocs.push(route.kind === "inbox" ? { id: nextFileId++, file: sent, thumbnail: route.thumbnail, route: "inbox", entry: null } : { id: nextFileId++, file: sent, thumbnail: route.thumbnail, route: "attachment", upload: { status: "uploading", progress: 0 } });
    }
    if (refusal !== null) setImageError(refusal);
    if (nextDocs.length > 0) setDocs((current) => [...current, ...nextDocs]);
    for (const doc of nextDocs) if (doc.route === "attachment") startUpload(doc);
  };

  // Files dropped anywhere on the chat, or pasted while nothing editable has the focus, attach
  // as picked ones (T3's paste-to-focus: a paste after a click into the feed would be lost).
  const [dragging, setDragging] = useState(false);
  const attachRef = useRef(attach);
  attachRef.current = attach;
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The whole chat takes the drop; outside one (a test, a page of its own), the composer.
    const chat = rootRef.current?.closest<HTMLElement>("[data-testid=chat-view]") ?? rootRef.current;
    if (chat === null || !canAttach) return;
    let depth = 0;
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth += 1;
      setDragging(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDragOver = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!event.dataTransfer || event.dataTransfer.files.length === 0) return;
      event.preventDefault();
      void attachRef.current(event.dataTransfer.files);
      field.current?.focus({ preventScroll: true });
    };
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select") !== null)) return;
      if (!event.clipboardData || event.clipboardData.files.length === 0) return;
      event.preventDefault();
      void attachRef.current(event.clipboardData.files);
      field.current?.focus({ preventScroll: true });
    };
    chat.addEventListener("dragenter", onDragEnter);
    chat.addEventListener("dragleave", onDragLeave);
    chat.addEventListener("dragover", onDragOver);
    chat.addEventListener("drop", onDrop);
    document.addEventListener("paste", onPaste);
    return () => {
      chat.removeEventListener("dragenter", onDragEnter);
      chat.removeEventListener("dragleave", onDragLeave);
      chat.removeEventListener("dragover", onDragOver);
      chat.removeEventListener("drop", onDrop);
      document.removeEventListener("paste", onPaste);
    };
  }, [canAttach]);

  // Phones: a short name keeps the hint on one line in the pill (QA-040). One trailing ellipsis:
  // a shortened name already ends in one ("Steer Chief of St…", never "St……").
  const placeholder = props.disabled
    ? (props.disabledReason ?? "Offline")
    : listening || (pill && dictationError !== null)
      ? ""
      : dragging && canAttach
        ? props.onUploadFile || attachFiles ? "Drop files to attach" : "Drop images to attach"
    : (props.placeholder ?? (redirecting ? redirectPlaceholder(props.botName, props.phone ? 12 : 48, props.redirectTargets, props.phone ? PHONE_PLACEHOLDER_CHARS : undefined) : composerPlaceholder(props.botName, working ? dispatch : "start", props.phone ? 12 : 48, props.phone ? PHONE_PLACEHOLDER_CHARS : undefined).replace(/…{2,}$/u, "…")));
  const showStop = working;
  const sendLabel = redirecting ? REDIRECT_SEND_LABEL : dispatchLabel(dispatch);
  // ⌘↵ is named only where it does something else (a held turn queues either way).
  const alternateLabel = props.running && (redirecting || alternate !== dispatch) ? dispatchLabel(alternate) : null;
  const sendTitle = props.running ? `${sendLabel} (↵)${alternateLabel ? ` · ${alternateLabel} (${mod}↵)` : ""}` : "Send (↵)";

  const fileInput = (
    <input
      // A Bot's chat takes any file (a PDF, a video…: into its inbox/); elsewhere only T3's image types.
      accept={props.onUploadFile || attachFiles ? undefined : MODEL_IMAGE_ACCEPT}
      className="hidden"
      data-testid="composer-file-input"
      multiple
      onChange={(event) => void attach(event.currentTarget.files)}
      ref={files}
      tabIndex={-1}
      type="file"
    />
  );
  // A held image, large (bot-ui's lightbox, grown from its thumbnail).
  // The model's images as a set (← → between them); a file for the inbox/ on its own.
  type Viewable = { readonly src: string; readonly name: string; readonly mimeType: string };
  const [lightbox, setLightbox] = useState<{ readonly index: number; readonly origin: DOMRect; readonly single?: Viewable } | null>(null);
  const readyImages = images.flatMap((image) => (image.status === "ready" ? [{ src: image.dataUrl, name: image.name, mimeType: image.mimeType }] : []));
  const lightboxImages = lightbox?.single ? [lightbox.single] : readyImages;
  const lightboxDialog =
    lightbox !== null && lightboxImages.length > 0 ? (
      <ExpandedImageDialog images={lightboxImages} index={Math.min(lightbox.index, lightboxImages.length - 1)} onClose={() => setLightbox(null)} origin={lightbox.origin} />
    ) : null;
  const quoteCard = props.quote ? (
    <div className={props.phone ? "px-1" : "pb-2"}>
      <QuoteCard author={props.quote.author ? `Quoting ${props.quote.author}` : "Quoting"} onRemove={props.onQuoteRemove} text={props.quote.text} variant="composer" />
    </div>
  ) : null;
  const thumbnails =
    images.length > 0 || docs.length > 0 || imageError ? (
      <div className={cn("relative flex flex-wrap items-center gap-2", props.phone ? "px-1 pb-2" : "pb-2")} data-testid="composer-attachments">
        {images.map((image) => {
          const name = image.status === "ready" ? image.name : image.source.name;
          return (
            <span className={cn("group/thumb relative", CHIP_ENTER)} data-status={image.status} data-testid="composer-image" key={image.id} title={name}>
              {/* T3's ComposerImageThumbnail: a small decoded copy, not the full photo, and a tap opens it large. */}
              <button
                aria-label={`View ${name}`}
                className="block rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
                disabled={image.status !== "ready"}
                onClick={(event) => {
                  const ready = images.filter((item) => item.status === "ready");
                  setLightbox({ index: Math.max(0, ready.findIndex((item) => item.id === image.id)), origin: event.currentTarget.querySelector("img")?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect() });
                }}
                type="button"
              >
                <ComposerImageThumbnail
                  alt={name}
                  className="size-12 rounded-lg border border-border-soft object-cover"
                  fallback={<span aria-label={name} className="block size-12 rounded-lg border border-border-soft bg-control" role="img" />}
                  file={image.status === "ready" ? image.file : image.source}
                />
              </button>
              {image.status === "preparing" ? (
                <span className="pointer-events-none absolute inset-0 grid place-items-center rounded-lg bg-canvas/50">
                  <Spinner className="size-3.5" />
                </span>
              ) : null}
              <button
                aria-label={`Remove ${name}`}
                className={REMOVE_BADGE}
                onClick={(event) => {
                  const tile = event.currentTarget.closest("[data-testid=composer-image]");
                  leaveTile(tile, () => setImages((current) => current.filter((item) => item.id !== image.id)));
                }}
                type="button"
              >
                <XIcon className="size-3" />
              </button>
            </span>
          );
        })}
        {docs.map((doc) => (
          <PendingFileTile
            busy={docBusy(doc, uploading !== null)}
            doc={doc}
            key={doc.id}
            locked={uploading !== null}
            onRemove={(element) => removeDoc(doc, element)}
            onView={(image, origin) => setLightbox({ index: 0, origin, single: image })}
          />
        ))}
        {uploading !== null ? (
          <span className="text-xs text-muted-foreground" data-testid="composer-uploading">
            Uploading {Math.min(uploading.done + 1, uploading.total)} of {uploading.total}…
          </span>
        ) : null}
        {imageError ? (
          <span className="text-xs text-destructive-foreground" data-testid="composer-attach-error">
            {imageError}
            {retry ? (
              <>
                {" "}
                <FailureAction onClick={() => void send(retry.alternate)} testId="composer-attach-retry">
                  Retry
                </FailureAction>
              </>
            ) : null}
          </span>
        ) : null}
      </div>
    ) : null;

  const textarea = (
    <textarea
      aria-label={`Message ${props.botName}`}
      className={cn(
        // One line of placeholder, cut with an ellipsis (a long Bot name wrapped and was clipped,
        // QA-040). Chrome takes text-overflow from the textarea; typed text still wraps.
        "block w-full resize-none bg-transparent text-ellipsis text-foreground outline-none placeholder:overflow-hidden placeholder:whitespace-nowrap placeholder:text-faint placeholder:[text-overflow:inherit] disabled:cursor-not-allowed",
        // 16px on touch screens too (a landscape phone or an iPad gets this branch): iOS zooms into smaller fields.
        props.phone ? "min-h-6 py-0.5 text-base leading-6" : pill ? "min-h-6 text-15 leading-6 pointer-coarse:text-base" : "min-h-6 text-sm leading-6 pointer-coarse:text-base",
      )}
      data-testid="composer-input"
      // Typed text runs in the direction of most of its words (Arabic right-to-left even when it
      // opens with an English term, T3 #22777; B7); no letters yet: the browser's own guess.
      dir={textDirection(text) ?? "auto"}
      disabled={props.disabled}
      readOnly={dictating}
      aria-busy={dictating || undefined}
      onChange={(event) => {
        if (dictationError !== null) dictation.cancel();
        setText(event.currentTarget.value);
        setCaret(event.currentTarget.selectionStart ?? event.currentTarget.value.length);
      }}
      onKeyDown={onKeyDown}
      onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
      onPaste={(event) => {
        if (canAttach && event.clipboardData.files.length > 0) {
          event.preventDefault();
          void attach(event.clipboardData.files);
        }
      }}
      placeholder={placeholder}
      ref={attachField}
      rows={1}
    />
  );

  // On the composer's top edge, as T3 attaches it: the `/` commands or a room's members (the field keeps the focus).
  const commandMenu =
    menuOpen && trigger !== null ? (
      <ComposerCommandMenu
        activeItemId={activeItemId}
        itemTestId={trigger.kind === "mention" ? "mention-choice" : undefined}
        items={menuItems}
        listId={listId}
        onHighlightedItemChange={(id) => setHighlight({ id, key: menuKey })}
        onSelect={pickMenuItem}
        testId={trigger.kind === "mention" ? "mention-list" : undefined}
        triggerKind={trigger.kind}
      />
    ) : null;
  /**
   * The surface, with what floats on its top edge: the `/` and `@` menu (out of the flow, so
   * opening it never changes the composer's height and the chat above never moves; over a docked
   * card, which it covers while open) and the drop ring while a file is dragged over the chat (the
   * accent, 2px, faded on --duration-color).
   */
  const withEdge = (surface: ReactNode, radius: string) => (
    <div className="relative">
      {commandMenu ? <div className="absolute inset-x-0 bottom-full z-20">{commandMenu}</div> : null}
      {surface}
      <span
        aria-hidden="true"
        className={cn("pointer-events-none absolute inset-0 z-20 ring-2 ring-(--user-accent) transition-opacity duration-(--duration-color) ease-out", radius, dragging ? "opacity-100" : "opacity-0")}
        data-testid={dragging ? "composer-drop" : undefined}
      />
    </div>
  );

  // T3's round stop and send buttons (bot-ui ComposerPrimaryActions, adapted copies), with T3's
  // 44px hit area under a finger (its ui/button's pointer-coarse ::after).
  // `relative` (T3's ui/button has it): without it the ::after sits on the composer and widened the
  // page at 390 while Stop showed (QA MVP P2: 537 px).
  const COARSE_HIT = "relative pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11";
  // Only the copy on show carries the test id (the others wait, inert, in their slots).
  const renderStop = (shown: boolean, size?: string) => (
    <Tooltip>
      <TooltipTrigger render={<ComposerStopButton aria-label="Stop" className={cn("press", COARSE_HIT, size)} data-testid={shown ? "composer-stop" : undefined} onClick={props.onStop} />} />
      <TooltipPopup>
        Stop <Kbd>{mod}.</Kbd>
      </TooltipPopup>
    </Tooltip>
  );

  const hasDraft = text.trim().length > 0 || held;
  const renderSend = (shown: boolean) => (
    <ComposerSendButton
      aria-label={sendLabel}
      // A spinner only while it waits on files (a photo being fitted, uploads); a text send keeps its
      // arrow until it turns into Stop (a spinner for a few frames reads as a flash).
      busy={shown && (preparing || (sending && held))}
      // A press you can feel (Emil): a pointer press sinks it over --duration-press; no hover growth
      // (it fought the press: 1.05 → 0.97), and no `transition: all` (P9).
      className={cn(
        COARSE_HIT,
        "transition-[scale,background-color,color,box-shadow] duration-(--duration-press) hover:scale-100 active:scale-(--motion-press)",
        pill && "size-8 bg-primary text-primary-foreground hover:bg-primary/90 sm:size-8 enabled:shadow-none",
        // On its way: disabled (no second send) but in its own colours, so it doesn't grey out for the few frames before Stop.
        (sending || startingRun) && (pill ? "disabled:bg-primary disabled:text-primary-foreground" : "disabled:bg-message-action disabled:text-message-action-foreground"),
      )}
      data-dispatch={redirecting ? "redirect" : dispatch}
      data-testid={shown ? "composer-send" : undefined}
      disabled={!canSend}
      mode={redirecting ? "steer" : dispatch === "start" ? "send" : dispatch}
      onClick={() => void send(false)}
      title={sendTitle}
    />
  );

  const modeLabel = RUNTIME_MODE_LABELS[props.runtimeMode] ?? props.runtimeMode;
  const takesFiles = props.onUploadFile !== undefined || attachFiles !== undefined;
  const attachLabel = takesFiles ? "Attach files" : "Attach images";
  const ModeIcon = props.runtimeMode === "approval-required" ? ShieldCheckIcon : ShieldAlertIcon;

  // A Bot's model is its own (Edit changes it for all its chats), so a Bot's chat shows no model
  // control at all (calm-ui §1.6: the Bot panel names it); a raw chat keeps T3's picker.
  const modelChip = props.model && props.onModel ? (
          <Menu>
            <MenuTrigger
              disabled={modelLocked !== null}
              // T3's ghost composer control, not a filled chip (simplify-v04 change 3).
              render={
                <ComposerControl
                  aria-label={modelLocked !== null ? `Model: ${props.model?.label}. ${modelLocked}` : `Model: ${props.model?.label}`}
                  // Full muted text: the strip's /70 default is 3.1:1 in light (design review of M1).
                  className="text-muted-foreground hover:text-foreground"
                  data-testid="model-chip"
                  size="xs"
                  title={modelLocked ?? props.model?.provider ?? undefined}
                >
                  <ComposerControlIcon icon={SparklesIcon} size="xs" />
                  {props.model?.label}
                </ComposerControl>
              }
            />
            <MenuPopup align="end" side="top">
              <MenuGroup>
                <MenuGroupLabel>{props.model.provider ?? "Model"}</MenuGroupLabel>
                <MenuRadioGroup
                  onValueChange={(value) => {
                    const choice = props.model?.choices.find((candidate) => `${candidate.instanceId}/${candidate.slug}` === value);
                    if (choice) props.onModel?.(choice);
                  }}
                  value={props.model.current}
                >
                  {props.model.choices.map((choice) => (
                    <MenuRadioItem key={`${choice.instanceId}/${choice.slug}`} value={`${choice.instanceId}/${choice.slug}`}>
                      {choice.name}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuGroup>
            </MenuPopup>
          </Menu>
  ) : null;

  // The mic, only where this browser can listen (no SpeechRecognition: none at all).
  const canDictate = dictation.supported && dictation.presentation.trailingAction === "mic";
  // A send in flight keeps Send in its slot (the field is already empty) until the run starts, so it
  // turns straight into Stop instead of passing through the dictate circle.
  const slots = composerSlots({ running: working, draft: hasDraft || sending || startingRun, canDictate });
  // The slots start afresh each time the composer comes alive (the chat has loaded, or it is back
  // online): what it opens on just appears, and only a change you see happen crossfades (MOTION-REVIEW-2 N11).
  const life = props.disabled ? "waiting" : "live";
  // Every control a 32px circle, in the pill (shell design §3) as in T3's box.
  const cell = "size-8 sm:size-8";
  // The empty field's one circle is the mic on `--control` (shell design §3), Send's place once you type.
  const renderMic = (shown: boolean, variant: "ghost" | "accent") => (
    <DictateMic className={cn(cell, pill && variant === "accent" && "bg-control text-muted-foreground hover:bg-pill-hover hover:text-foreground")} disabled={props.disabled} onStart={() => void dictation.start()} phase={dictation.state.phase} testId={shown ? undefined : false} variant={variant} />
  );
  // Under a finger the 32px circles' 44px hit areas (COARSE_HIT) must not overlap: 32 + 12 apart.
  const sendControls = (
    <span className="flex items-center gap-1 pointer-coarse:gap-3">
      {props.running && text.trim() && !props.placeholder && !props.phone ? (
        <span className="me-1 hidden text-2xs text-faint lg:inline">
          ↵ {sendLabel.toLowerCase()}
          {alternateLabel ? ` · ${mod}↵ ${alternateLabel.toLowerCase()}` : null}
        </span>
      ) : null}
      {props.beforeSend}
      {canDictate || slots.lead !== null ? (
        <Slot
          className={cell}
          items={[...(canDictate ? [["mic", (shown: boolean) => renderMic(shown, "ghost")] as const] : []), ["stop", (shown: boolean) => renderStop(shown, cell)] as const]}
          key={`lead:${life}`}
          shown={slots.lead}
        />
      ) : null}
      <Slot
        className={cell}
        items={[
          ["send", renderSend] as const,
          ["stop", (shown: boolean) => renderStop(shown, cell)] as const,
          ...(canDictate ? [["dictate", (shown: boolean) => renderMic(shown, "accent")] as const] : []),
        ]}
        key={`primary:${life}`}
        shown={slots.primary}
      />
    </span>
  );

  // While it listens: Cancel · status · (Stop, while the Bot works) · Done, in place of the controls.
  const dictateToolbar = toolbar ? (
    <DictateToolbar
      extra={showStop ? renderStop(true) : null}
      leaving={toolbar.leaving}
      onCancel={dictation.cancel}
      onConfirm={() => void dictation.stop()}
      phase={toolbar.phase}
      presentation={toolbar.presentation}
    />
  ) : null;
  const dictateBar =
    dictationError !== null ? (
      <DictateError message={dictationError} onDismiss={dictation.cancel} retry={<DictateMic disabled={props.disabled} onStart={() => void dictation.start()} phase={dictation.state.phase} testId={false} variant="accent" />} />
    ) : (
      dictateToolbar
    );
  const consentSheet = dictation.supported ? <ConsentSheet kind={dictation.consent?.kind ?? null} onAllow={dictation.allowConsent} onNotNow={dictation.declineConsent} phone={props.phone} /> : null;
  const startMention = () => {
    const next = text === "" || /\s$/u.test(text) ? `${text}@` : `${text} @`;
    setText(next);
    setCaret(next.length);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(next.length, next.length);
    });
  };
  const focusField = (event: React.MouseEvent) => {
    if (event.target === event.currentTarget) field.current?.focus();
  };
  // A phone has no keyboard hint and no ⌘↵: once words are typed (the placeholder is gone), one quiet
  // line says a send denies the waiting cards, so a card that lands mid-typing is never denied unseen.
  // On any width it names the request when a send leaves another card waiting (review WP4 r1).
  const redirectHint =
    redirecting && (props.phone || (props.redirectTargets?.leaves ?? 0) > 0) && (text.trim() !== "" || images.length > 0 || docs.length > 0) ? (
      <div className="truncate px-2.5 pt-0.5 pb-1 text-xs text-muted-foreground" data-testid="composer-redirect-hint">
        {redirectDeniesLine(props.redirectTargets)}
      </div>
    ) : null;

  // Nothing but writing (a Bot's chat, a room, every phone): T3's ComposerSurface with one row,
  // "+" at the start and send at the end (Grok's pill); it opens into T3's box when the text wraps
  // or a quote or a file rides along (calm-ui §1.6).
  if (pill) {
    // While it listens (not yet leaving) or shows its error, the "+" and the slots step aside for the
    // bar; a ⌘D start or stop is instant (`data-pointer-motion`: keyboard changes never animate).
    const quiet = (node: ReactNode) => (
      <span className={cn("flex shrink-0 items-end transition-opacity duration-(--duration-swap) ease-out", barUp && "pointer-events-none opacity-0")} data-pointer-motion="" inert={barUp || undefined}>
        {node}
      </span>
    );
    return (
      <div className="flex flex-col gap-2" data-dragging={dragging || undefined} ref={rootRef}>
        {props.above}
        <div className={DOCK_FRAME}>
          {props.dock}
          {withEdge(
            <ComposerSurface.Shell className={PILL_SHELL}>
              <ComposerSurface.Host className={PILL_HOST}>
                <div data-chat-composer-main-surface="true" className={composerMainSurfaceClassName(`rounded-[26px] ${NO_DARK_EDGE}`)}>
                  <div className="relative min-h-[50px] px-[9px] py-[9px]" data-dictation={dictation.state.phase} data-model={props.model?.label} data-testid="composer" onClick={focusField}>
                    {redirectHint}
                    {quoteCard !== null || thumbnails !== null ? (
                      <div className="px-2 pt-1 pb-2">
                        {quoteCard}
                        {thumbnails}
                      </div>
                    ) : null}
                    {/* The field keeps its place in the tree in every layout (its caret and focus survive).
                        The bar lies over the field's own row, on the surface, so the composer and the
                        chat above it stay put; a draft waits under it and shows again as it fades. */}
                    <div className="relative flex items-end gap-1.5" onClick={focusField}>
                      {quiet(
                        canAttach ? (
                          <IconButton className={cn("size-8 rounded-full bg-control text-muted-foreground hover:bg-pill-hover hover:text-foreground", COARSE_HIT)} data-testid="composer-attach" label={attachLabel} onClick={() => files.current?.click()}>
                            <PlusIcon />
                          </IconButton>
                        ) : props.mentions ? (
                          // A room takes no files: its "+" (the 1:1's place) starts an @mention, which opens the member list.
                          <IconButton className={cn("size-8 rounded-full bg-control text-muted-foreground hover:bg-pill-hover hover:text-foreground", COARSE_HIT)} data-testid="composer-mention" label="Mention a Bot" onClick={startMention}>
                            <PlusIcon />
                          </IconButton>
                        ) : (
                          <span aria-hidden="true" className="w-1.5" />
                        ),
                      )}
                      {/* The field's line box is the circles' 32px, so one line sits centred between them. */}
                      <div className={cn("min-w-0 flex-1", props.phone ? "py-0.5" : "py-1")}>{textarea}</div>
                      {quiet(sendControls)}
                      {dictateBar !== null ? <div className="absolute inset-x-0 bottom-0 flex h-8 items-center ps-0.5 *:flex-1 *:rounded-full *:bg-(--chat-composer-glass-surface)">{dictateBar}</div> : null}
                    </div>
                    {fileInput}
                  </div>
                </div>
              </ComposerSurface.Host>
            </ComposerSurface.Shell>,
            "rounded-[26px]",
          )}
        </div>
        {consentSheet}
        {lightboxDialog}
      </div>
    );
  }

  // A raw chat: T3's two-row box on the same surface, its model and mode controls in the second row.
  return (
    <div className="flex flex-col gap-2" data-dragging={dragging || undefined} ref={rootRef}>
      {props.above}
      <div className={DOCK_FRAME}>
      {props.dock}
      {withEdge(
      <ComposerSurface.Shell>
      <ComposerSurface.Host className={NO_DARK_EDGE}>
      <div data-chat-composer-main-surface="true" className={composerMainSurfaceClassName(NO_DARK_EDGE)}>
      <div
        className="relative pt-3.5 pe-3 pb-2.5 ps-4.5"
        data-dictation={dictation.state.phase}
        data-model={props.model?.label}
        data-testid="composer"
        onClick={(event) => {
          if (event.target === event.currentTarget) field.current?.focus();
        }}
      >
        {quoteCard}
        {thumbnails}
        {textarea}
        {dictateBar ? <div className="-ms-2 mt-2">{dictateBar}</div> : (
        <div className="-ms-2 mt-2 flex items-center gap-1">
          {canAttach ? (
            <IconButton data-testid="composer-attach" label={attachLabel} onClick={() => files.current?.click()}>
              <PlusIcon />
            </IconButton>
          ) : null}
          {/* A Bot's permission level (Settings › Permissions) decides what asks: its chat header says
              it, and a menu here couldn't change it (simplify-v04 change 2). A raw chat's mode is a
              real choice, so it keeps the menu. */}
          {props.runtimeLocked ? null : (
            <Menu>
              <MenuTrigger
                render={
                  <ComposerControl aria-label={`Approvals: ${modeLabel}`} className="text-muted-foreground hover:text-foreground" data-testid="mode-chip" size="xs">
                    <ComposerControlIcon icon={ModeIcon} size="xs" />
                    {modeLabel}
                  </ComposerControl>
                }
              />
              <MenuPopup align="start" side="top">
                <MenuGroup>
                  <MenuGroupLabel>When the agent wants to act</MenuGroupLabel>
                  <MenuRadioGroup onValueChange={(value) => props.onRuntimeMode?.(String(value))} value={props.runtimeMode}>
                    {Object.entries(RUNTIME_MODE_LABELS).map(([mode, label]) => (
                      <MenuRadioItem key={mode} value={mode}>
                        {label}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>
              </MenuPopup>
            </Menu>
          )}
          {/* The model sits with Send on the right, as T3 groups them (#25869). */}
          <span className="ms-auto flex min-w-0 items-center gap-1">
            {modelChip}
            {sendControls}
          </span>
        </div>
        )}
        {fileInput}
      </div>
      </div>
      </ComposerSurface.Host>
      </ComposerSurface.Shell>,
      "rounded-2xl",
      )}
      </div>
      {consentSheet}
      {lightboxDialog}
    </div>
  );
}));

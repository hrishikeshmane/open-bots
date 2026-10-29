/**
 * The composer (mockup `.composer` / `.composer-m`): a rounded box on desktop and tablet with
 * attach, model chip (and a raw chat's approval mode) and send; a single 56px pill on phones.
 * While a run is active the send steers (or queues) and Stop sits beside it.
 *
 * Keys (bot-kit composerKeyAction): ↵ send · ⇧↵ newline · ⌘↵ the other dispatch · ⌘. stop ·
 * Esc blur · ↑ in an empty composer recalls your last message. On a phone with the keyboard up
 * (bot-ui useSoftwareKeyboardOpen, T3 #21763): ↵ new line, the send arrow or ⌘↵ sends, and a send
 * that starts a run folds the keyboard so the reply shows (a steer or queue keeps it up).
 *
 * Attach (button, paste, drop; the same rules for all three, bot-kit files `attachmentRoute`):
 * GIF, JPEG, PNG and WebP images go to the model as images when its provider takes them; in a Bot's
 * chat any other file (25 MB: a PDF, an SVG, a video) is uploaded into the Bot's inbox/ when you send,
 * and the message names each one on its own line (bot-kit files `withFileTrailers`). Up to 20 a
 * message (`MAX_FILES_PER_MESSAGE`, under T3's 100): past it a quiet toast, the first 20 kept.
 * Each shows as a thumbnail (an image), a poster frame (a video) or a chip, each removable.
 *
 * Dictate (features/voice, where the browser has speech recognition): the mic beside Send. While it
 * listens the field is read-only (T3's voiceInputFreezesEditor), Send is hidden, and Cancel, the
 * status line and Done take the controls' row (T3 mobile's layout). Dictation only writes the draft.
 */
import { composerKeyAction, composerPlaceholder, dispatchLabel, lastSentText, REDIRECT_SEND_LABEL, redirectDeniesLine, redirectPlaceholder, type RedirectTargets, resolveDispatch, splitQuote, withQuote } from "@open-bots/bot-kit/chat";
import { attachmentRoute, formatFileSize, MAX_FILES_PER_MESSAGE, MODEL_IMAGE_ACCEPT, withFileTrailers, withinFileCap, type FileEntry } from "@open-bots/bot-kit/files";
import { ComposerControl, ComposerControlIcon } from "@open-bots/bot-ui/chat/ComposerControl";
import { ComposerSendButton, ComposerStopButton, StopGlyph } from "@open-bots/bot-ui/chat/ComposerPrimaryActions";
import { ComposerSurface } from "@open-bots/bot-ui/chat/ComposerSurface";
import { QuoteCard } from "@open-bots/bot-ui/chat/MessageActions";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { useSoftwareKeyboardOpen } from "@open-bots/bot-ui/hooks/useSoftwareKeyboardOpen";
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { Menu, MenuGroup, MenuGroupLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { textDirection } from "@open-bots/bot-ui/lib/textDirection";
import { cn, isMacPlatform } from "@open-bots/bot-ui/lib/utils";
import { FileIcon, FileVideoIcon, PlayIcon, PlusIcon, ShieldAlertIcon, ShieldCheckIcon, SparklesIcon, XIcon } from "lucide-react";
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import type { UploadOutcome } from "../../lib/files";
import { toast } from "../../lib/toast";
import { ConsentSheet } from "../voice/ConsentSheet";
import { DictateError, DictateMic, DictateToolbar } from "../voice/DictateControl";
import { useDictation } from "../voice/useDictation";
import { readDraft, takeComposerFocus, writeDraft } from "./composerDraft";

export interface ComposerHandle {
  readonly focus: () => void;
  readonly setText: (text: string) => void;
  /** What the field holds now (Edit doesn't write over it). */
  readonly getText: () => string;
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

/** A file for the Bot's inbox/, uploaded when the message is sent (`entry` once it is: a retry skips it). */
interface PendingFile {
  readonly id: number;
  readonly file: File;
  readonly entry: FileEntry | null;
  /** Its face in the composer: an image's thumbnail, a video's poster frame, or a chip. */
  readonly thumbnail: "image" | "video" | null;
}
let nextFileId = 1;
const readDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

function IconButton(props: { readonly label: string; readonly className?: string | undefined; readonly children?: ReactNode } & React.ComponentProps<"button">) {
  const { label, className, children, ...rest } = props;
  return (
    <button
      {...rest}
      aria-label={label}
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-row-hover hover:text-foreground disabled:opacity-50 disabled:hover:bg-transparent [&_svg]:size-4",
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

const REMOVE_BADGE = "absolute -end-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-strong text-canvas shadow-float disabled:opacity-40";

/**
 * A file for the inbox/ in the composer: an image's thumbnail, a video's poster frame (its first
 * frame from the local file, `preload="metadata"`, never played; a chip when the browser can't
 * read it), or a chip with its name and size. Each has its Remove.
 */
function PendingFileTile(props: { readonly doc: PendingFile; readonly busy: boolean; readonly locked: boolean; readonly onRemove: () => void }) {
  const { doc } = props;
  const [unreadable, setUnreadable] = useState(false);
  const visual = doc.thumbnail !== null && !unreadable;
  const url = useObjectUrl(doc.file, visual);
  const name = doc.entry?.name ?? doc.file.name;
  if (visual) {
    return (
      <span className="group/thumb relative" data-kind={doc.thumbnail} data-testid="composer-file" title={`${name} · ${formatFileSize(doc.file.size)}`}>
        {url === null ? (
          // The object URL comes after the first paint: the tile's place, not a chip that jumps.
          <span aria-label={name} className="block size-12 rounded-lg border border-border-soft bg-control" role="img" />
        ) : doc.thumbnail === "image" ? (
          <img alt={name} className="size-12 rounded-lg border border-border-soft object-cover" onError={() => setUnreadable(true)} src={url} />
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
        <button aria-label={`Remove ${doc.file.name}`} className={REMOVE_BADGE} disabled={props.locked} onClick={props.onRemove} type="button">
          <XIcon className="size-3" />
        </button>
      </span>
    );
  }
  const Icon = doc.thumbnail === "video" ? FileVideoIcon : FileIcon;
  return (
    <span
      className="inline-flex h-12 max-w-56 items-center gap-2 rounded-lg border border-border-soft bg-surface ps-2.5 pe-1 text-[12.5px]"
      data-kind={doc.thumbnail === "video" ? "video" : "file"}
      data-testid="composer-file"
      title={doc.file.name}
    >
      {props.busy ? <Spinner className="size-3.5 shrink-0" /> : <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
      <span className="grid min-w-0">
        <span className="truncate text-foreground" dir="auto">
          {name}
        </span>
        <span className="text-[11px] text-faint">{formatFileSize(doc.file.size)}</span>
      </span>
      <button
        aria-label={`Remove ${doc.file.name}`}
        className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-row-hover hover:text-foreground disabled:opacity-40 max-md:size-11"
        disabled={props.locked}
        onClick={props.onRemove}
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
const DOCK_FRAME =
  "flex flex-col [--chat-composer-drawer-inset:1.375rem] [--chat-composer-glass-surface:var(--surface)] [--chat-composer-outline:var(--border)] [--glass-opacity:100%] max-md:[--chat-composer-drawer-inset:0.875rem]";

export const Composer = memo(forwardRef<
  ComposerHandle,
  {
    readonly botName: string;
    readonly phone: boolean;
    readonly running: boolean;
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
    readonly onSend: (text: string, options: { readonly alternate: boolean; readonly images: ReadonlyArray<Image> }) => Promise<boolean>;
    readonly onStop: () => void;
    /** The model chip; none (a room: each member keeps its own Bot's model). */
    readonly model?: { readonly label: string; readonly provider: string | null; readonly choices: ReadonlyArray<ModelChoice>; readonly current: string } | undefined;
    readonly onModel?: ((choice: ModelChoice) => void) | undefined;
    readonly runtimeMode: string;
    /** Bots always ask first: no approval-mode menu (the chat header says it). */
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
    /** A quiet line in the composer's bottom row (a room's cost line). */
    readonly footer?: ReactNode | undefined;
    /** Left of Send, as T3 puts its context meter (the context ring). */
    readonly beforeSend?: ReactNode | undefined;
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
  useEffect(
    () => () => {
      if (latest.current.key) writeDraft(latest.current.key, latest.current.text);
    },
    [],
  );
  const [images, setImages] = useState<ReadonlyArray<Image>>([]);
  const [docs, setDocs] = useState<ReadonlyArray<PendingFile>>([]);
  const [uploading, setUploading] = useState<{ readonly done: number; readonly total: number } | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const canAttach = props.canAttachImages || props.onUploadFile !== undefined;
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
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

  useImperativeHandle(ref, () => ({ focus: () => field.current?.focus(), setText: (value) => setText(value), getText: () => field.current?.value ?? "" }), []);

  // A model chip that can't switch says why (its title and label; QA pass 2 design notes): a Bot's
  // model is its own (Edit moves every chat of it), or there is no other model to pick.
  const modelLocked = !props.onModel ? `${props.botName}'s model is changed in Edit, for all its chats.` : (props.model?.choices.length ?? 0) <= 1 ? "The only model here." : null;

  // `@` in a room: the members whose mention name starts with what follows it, before the caret.
  const [caret, setCaret] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionClosed, setMentionClosed] = useState<string | null>(null);
  const mentionQuery = props.mentions ? (/(?:^|[\s(])@([A-Za-z0-9_-]{0,24})$/u.exec(text.slice(0, caret))?.[1] ?? null) : null;
  const mentionKey = mentionQuery === null ? null : `${caret}:${mentionQuery}`;
  const mentionChoices = mentionQuery === null || mentionClosed === mentionKey ? [] : (props.mentions ?? []).filter((member) => member.mention.toLowerCase().startsWith(mentionQuery.toLowerCase())).slice(0, 8);
  const pickMention = (member: { readonly mention: string }) => {
    if (mentionQuery === null) return;
    const start = caret - mentionQuery.length;
    const next = `${text.slice(0, start)}${member.mention} ${text.slice(caret)}`;
    const at = start + member.mention.length + 1;
    setText(next);
    setCaret(at);
    setMentionIndex(0);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(at, at);
    });
  };

  // A chat just made here (a new side chat) asked for its composer: focus it once it takes text.
  useEffect(() => {
    if (props.draftKey && !props.disabled && takeComposerFocus(props.draftKey)) field.current?.focus({ preventScroll: true });
  }, [props.draftKey, props.disabled]);

  // Auto-grow up to 40% of the viewport (T3's surface keeps its radius as it grows).
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    const max = Math.round(window.innerHeight * 0.4);
    element.style.height = `${Math.min(element.scrollHeight, max)}px`;
    element.style.overflowY = element.scrollHeight > max ? "auto" : "hidden";
  }, [text, props.phone]);

  const dispatch = resolveDispatch({ running: props.running, alternate: false, canSteer: props.canSteer });
  // A redirect only while a run waits on its approvals; the other dispatch (⌘↵) stays the queue.
  const redirecting = props.redirecting === true && props.running;
  const alternate = resolveDispatch({ running: props.running, alternate: true, canSteer: props.canSteer });
  // Dictation writes the draft at the caret (and puts the caret after what it added); nothing
  // sends while it listens.
  const caretAfterCommit = useRef<{ readonly start: number; readonly end: number } | null>(null);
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
  });
  const dictating = dictation.freezesEditor;
  const canSend = !props.disabled && !sending && !dictation.blocksSubmission && (text.trim().length > 0 || images.length > 0 || docs.length > 0);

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
      const attached = images;
      setSending(true);
      setImageError(null);
      // Files first, into the Bot's inbox/: a failed one keeps everything here (the ones already
      // up are not sent again).
      const quoted = props.quote ?? null;
      let value = withQuote(text, quoted?.text ?? null);
      if (docs.length > 0 && props.onUploadFile) {
        const done: PendingFile[] = [];
        setUploading({ done: 0, total: docs.length });
        for (const doc of docs) {
          if (doc.entry !== null) {
            done.push(doc);
            continue;
          }
          const outcome = await props.onUploadFile(doc.file);
          if (!outcome.ok) {
            setDocs([...done, ...docs.slice(done.length)]);
            setImageError(outcome.error);
            setUploading(null);
            setSending(false);
            return;
          }
          done.push({ ...doc, entry: outcome.entry });
          setDocs([...done, ...docs.slice(done.length)]);
          setUploading({ done: done.length, total: docs.length });
        }
        setUploading(null);
        value = withFileTrailers(value, done.flatMap((doc) => (doc.entry ? [doc.entry] : [])));
      }
      setText("");
      setImages([]);
      setDocs([]);
      // Sent: the draft goes now, not after the debounce (a reload right away must not bring it back).
      if (props.draftKey) writeDraft(props.draftKey, "");
      const ok = await props.onSend(value, { alternate: useAlternate, images: attached });
      setSending(false);
      // Sent, or a new message that failed (its Retry row holds the quote): the quote leaves the composer.
      if (quoted && (ok || !props.running)) props.onQuoteRemove?.();
      if (!ok && !props.running) return;
      if (!ok) {
        // A steer or queue that failed: give the text back (with its file lines: the files are in
        // the inbox), without the quote, which stays above the field. Words typed while it was on
        // its way (a redirect stops when the draft changes) stay, below the given-back text.
        const given = quoted ? value.slice(withQuote("", quoted.text).length).replace(/^\n+/u, "") : value;
        setText((current) => (current.trim() === "" ? given : `${given}\n${current}`));
        setImages(attached);
      }
    },
    [canSend, softKeyboardOpen, text, images, docs, props],
  );

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const element = event.currentTarget;
    // While it listens the field is read-only: Esc cancels, Enter sends nothing (⌘. still stops the Bot).
    if (dictating && !event.nativeEvent.isComposing) {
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
    if (mentionChoices.length > 0 && !event.nativeEvent.isComposing) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setMentionIndex((index) => (index + step + mentionChoices.length) % mentionChoices.length);
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        pickMention(mentionChoices[Math.min(mentionIndex, mentionChoices.length - 1)]!);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMentionClosed(mentionKey);
        return;
      }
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
      case "recall": {
        // What you typed, without a quote-reply's quote lines.
        const sent = lastSentText(props.userTexts);
        const last = sent === null ? null : splitQuote(sent).text || sent;
        if (last) {
          event.preventDefault();
          setText(last);
          requestAnimationFrame(() => element.setSelectionRange(last.length, last.length));
        }
        return;
      }
      default:
        return;
    }
  };

  const attach = async (list: FileList | null) => {
    setImageError(null);
    const picked = [...(list ?? [])];
    if (files.current) files.current.value = "";
    // Where each goes, in order (bot-kit attachmentRoute), then the first ones under the cap.
    let imageBytesHeld = images.reduce((total, image) => total + image.sizeBytes, 0);
    const accepted: Array<{ readonly file: File; readonly route: "image" | "image-inbox" | "video-inbox" | "inbox"; readonly mimeType: string }> = [];
    let refusal: string | null = null;
    for (const file of picked) {
      const route = attachmentRoute(file, { canAttachImages: props.canAttachImages, canUpload: props.onUploadFile !== undefined, imageBytesHeld });
      if (route.kind === "refused") {
        refusal = route.reason;
        continue;
      }
      if (route.kind === "image") imageBytesHeld += file.size;
      accepted.push({ file, route: route.kind === "image" ? "image" : route.thumbnail === "image" ? "image-inbox" : route.thumbnail === "video" ? "video-inbox" : "inbox", mimeType: route.kind === "image" ? route.mimeType : file.type });
    }
    const { kept, dropped } = withinFileCap(images.length + docs.length, accepted);
    if (refusal !== null) setImageError(refusal);
    if (dropped > 0) toast({ title: `Up to ${MAX_FILES_PER_MESSAGE} files a message`, description: `Kept the first ${MAX_FILES_PER_MESSAGE}.` });
    const nextDocs: PendingFile[] = [];
    const next: Image[] = [];
    for (const { file, route, mimeType } of kept) {
      // T3's type for an untyped image (a drag from another app), so its data URL says it too.
      if (route === "image") next.push({ name: file.name, mimeType, sizeBytes: file.size, dataUrl: await readDataUrl(mimeType === file.type ? file : new File([file], file.name, { type: mimeType, lastModified: file.lastModified })) });
      else nextDocs.push({ id: nextFileId++, file, entry: null, thumbnail: route === "image-inbox" ? "image" : route === "video-inbox" ? "video" : null });
    }
    if (next.length > 0) setImages((current) => [...current, ...next]);
    if (nextDocs.length > 0) setDocs((current) => [...current, ...nextDocs]);
  };

  // Phones: a short name keeps the hint on one line in the pill (QA-040). One trailing ellipsis:
  // a shortened name already ends in one ("Steer Chief of St…", never "St……").
  const placeholder = props.disabled
    ? (props.disabledReason ?? "Offline")
    : (props.placeholder ?? (redirecting ? redirectPlaceholder(props.botName, props.phone ? 12 : 48, props.redirectTargets) : composerPlaceholder(props.botName, dispatch, props.phone ? 12 : 48).replace(/…{2,}$/u, "…")));
  const showStop = props.running;
  const sendLabel = redirecting ? REDIRECT_SEND_LABEL : dispatchLabel(dispatch);
  const sendTitle = props.running
    ? `${sendLabel} (↵) · ${dispatchLabel(alternate)} (${mod}↵)`
    : "Send (↵)";

  const fileInput = (
    <input
      // A Bot's chat takes any file (a PDF, a video…: into its inbox/); elsewhere only T3's image types.
      accept={props.onUploadFile ? undefined : MODEL_IMAGE_ACCEPT}
      className="hidden"
      data-testid="composer-file-input"
      multiple
      onChange={(event) => void attach(event.currentTarget.files)}
      ref={files}
      tabIndex={-1}
      type="file"
    />
  );
  const quoteCard = props.quote ? (
    <div className={props.phone ? "px-1" : "pb-2"}>
      <QuoteCard author={props.quote.author ? `Quoting ${props.quote.author}` : "Quoting"} onRemove={props.onQuoteRemove} text={props.quote.text} variant="composer" />
    </div>
  ) : null;
  const thumbnails =
    images.length > 0 || docs.length > 0 || imageError ? (
      <div className={cn("flex flex-wrap items-center gap-2", props.phone ? "px-1 pb-2" : "pb-2")} data-testid="composer-attachments">
        {images.map((image, index) => (
          <span className="group/thumb relative" data-testid="composer-image" key={`${image.name}-${index}`} title={image.name}>
            <img alt={image.name} className="size-12 rounded-lg border border-border-soft object-cover" src={image.dataUrl} />
            <button
              aria-label={`Remove ${image.name}`}
              className="absolute -end-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-strong text-canvas shadow-float"
              onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
              type="button"
            >
              <XIcon className="size-3" />
            </button>
          </span>
        ))}
        {docs.map((doc) => (
          <PendingFileTile
            busy={uploading !== null && doc.entry === null}
            doc={doc}
            key={doc.id}
            locked={uploading !== null}
            onRemove={() => setDocs((current) => current.filter((item) => item.id !== doc.id))}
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
        props.phone ? "min-h-6 py-0.5 text-base leading-6" : "min-h-6 text-sm leading-6 pointer-coarse:text-base",
      )}
      data-testid="composer-input"
      // Typed text runs in the direction of most of its words (Arabic right-to-left even when it
      // opens with an English term, T3 #22777; B7); no letters yet: the browser's own guess.
      dir={textDirection(text) ?? "auto"}
      disabled={props.disabled}
      readOnly={dictating}
      aria-busy={dictating || undefined}
      onChange={(event) => {
        setText(event.currentTarget.value);
        setCaret(event.currentTarget.selectionStart ?? event.currentTarget.value.length);
        setMentionIndex(0);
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
      ref={field}
      rows={1}
      value={text}
    />
  );

  // Above the field: the members `@` offers (a listbox; the field keeps the focus).
  const mentionList =
    mentionChoices.length > 0 ? (
      <div className="absolute inset-x-3 bottom-full z-30 mb-2 overflow-hidden rounded-xl border border-border-soft bg-surface p-1 shadow-float enter-fade" data-testid="mention-list" role="listbox">
        {mentionChoices.map((member, index) => (
          <button
            aria-selected={index === mentionIndex}
            className={cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-[13.5px] max-md:min-h-11 max-md:text-[15px]", index === mentionIndex ? "bg-row-hover text-strong" : "text-foreground")}
            data-testid="mention-choice"
            key={member.mention}
            onMouseDown={(event) => {
              event.preventDefault();
              pickMention(member);
            }}
            role="option"
            type="button"
          >
            {member.face ?? null}
            <span className="min-w-0 truncate font-medium">{member.name}</span>
            {/* The mention only when it reads differently from the name ("ChiefOfStaff"), muted. */}
            {member.name.replace(/\s+/gu, "").toLowerCase() === member.mention.toLowerCase() ? null : <span className="shrink-0 text-xs text-muted-foreground">@{member.mention}</span>}
          </button>
        ))}
      </div>
    ) : null;

  // T3's round stop and send buttons (bot-ui ComposerPrimaryActions, adapted copies), with T3's
  // 44px hit area under a finger (its ui/button's pointer-coarse ::after).
  // `relative` (T3's ui/button has it): without it the ::after sits on the composer and widened the
  // page at 390 while Stop showed (QA MVP P2: 537 px).
  const COARSE_HIT = "relative pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11";
  const stopButton = (
    <Tooltip>
      <TooltipTrigger render={<ComposerStopButton aria-label="Stop" className={cn("press", COARSE_HIT)} data-testid="composer-stop" onClick={props.onStop} />}>
        {/* When a run starts the square sharpens in (the blur bridges arrow → square); Send comes
            back instantly. Not on first render: the chat view sets data-chat-ready once loaded. */}
        <StopGlyph className="transition-[opacity,scale,filter] duration-(--duration-reveal) ease-out in-data-[chat-ready]:starting:opacity-0 in-data-[chat-ready]:motion-safe:starting:scale-90 in-data-[chat-ready]:motion-safe:starting:blur-[2px]" />
      </TooltipTrigger>
      <TooltipPopup>
        Stop <Kbd>{mod}.</Kbd>
      </TooltipPopup>
    </Tooltip>
  );

  const sendButton = (
    <ComposerSendButton
      aria-label={sendLabel}
      busy={sending}
      className={COARSE_HIT}
      data-dispatch={redirecting ? "redirect" : dispatch}
      data-testid="composer-send"
      disabled={!canSend}
      mode={redirecting ? "steer" : dispatch === "start" ? "send" : dispatch}
      onClick={() => void send(false)}
      title={sendTitle}
    />
  );

  const modeLabel = RUNTIME_MODE_LABELS[props.runtimeMode] ?? props.runtimeMode;
  const attachLabel = props.onUploadFile ? "Attach files" : "Attach images";
  // Files dropped on the composer attach like picked ones.
  const dropProps = canAttach
    ? {
        onDragOver: (event: React.DragEvent) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        },
        onDrop: (event: React.DragEvent) => {
          if (event.dataTransfer.files.length === 0) return;
          event.preventDefault();
          void attach(event.dataTransfer.files);
        },
      }
    : {};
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
  // The mic beside Send, only where this browser can listen (no SpeechRecognition: none at all).
  const micButton =
    dictation.supported && dictation.presentation.trailingAction === "mic" ? (
      <DictateMic disabled={props.disabled} onStart={() => void dictation.start()} phase={dictation.state.phase} size={props.phone || (!modelChip && props.runtimeLocked) ? "md" : "sm"} />
    ) : null;
  const sendControls = (
    <span className="flex items-center gap-1">
      {props.running && text.trim() && !props.placeholder && !props.phone ? (
        <span className="me-1 hidden text-2xs text-faint lg:inline">
          ↵ {sendLabel.toLowerCase()} · {mod}↵ {dispatchLabel(alternate).toLowerCase()}
        </span>
      ) : null}
      {props.beforeSend}
      {micButton}
      {showStop ? stopButton : null}
      {!showStop || text.trim() || images.length > 0 || docs.length > 0 ? sendButton : null}
    </span>
  );
  // While it listens: Cancel · status · (Stop, while the Bot works) · Done, in place of the controls.
  const dictateToolbar = dictating ? (
    <DictateToolbar
      extra={showStop ? stopButton : null}
      onCancel={dictation.cancel}
      onConfirm={() => void dictation.stop()}
      phase={dictation.state.phase}
      presentation={dictation.presentation}
    />
  ) : null;
  const dictateError =
    dictation.presentation.statusKind === "error" && dictation.presentation.statusLabel ? <DictateError message={dictation.presentation.statusLabel} onDismiss={dictation.cancel} /> : null;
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
  // Under the composer, the room's "Goes to …" (props.footer): one quiet line, outside the surface.
  const footerLine = props.footer ? (
    <div className="px-3 text-center text-xs text-muted-foreground" data-testid="composer-footer">
      {props.footer}
    </div>
  ) : null;

  // Nothing but writing (a Bot's chat, a room, every phone): T3's ComposerSurface with one row,
  // "+" at the start and send at the end (Grok's pill); it opens into T3's box when the text wraps
  // or a quote or a file rides along (calm-ui §1.6).
  if (props.phone || (!modelChip && props.runtimeLocked)) {
    return (
      <div className="flex flex-col gap-2">
        {props.above}
        <div className={DOCK_FRAME}>
          {props.dock}
          <ComposerSurface.Shell>
            <ComposerSurface.Host>
              <ComposerSurface.Main>
                <div className="relative p-1.5" data-dictation={dictation.state.phase} data-model={props.model?.label} data-testid="composer" {...dropProps} onClick={focusField}>
                  {mentionList}
                  {dictateError}
                  {redirectHint}
                  {quoteCard !== null || thumbnails !== null ? (
                    <div className="px-2 pt-1 pb-2">
                      {quoteCard}
                      {thumbnails}
                    </div>
                  ) : null}
                  {/* While it listens, T3 mobile's layout: the draft over the dictation toolbar. The field
                      keeps its place in the tree (its caret and focus survive). */}
                  <div className={dictateToolbar ? "grid gap-1" : "flex items-end gap-1.5"} onClick={focusField}>
                    {dictateToolbar ? null : canAttach ? (
                      <IconButton className={cn("size-8 rounded-full", COARSE_HIT)} data-testid="composer-attach" label={attachLabel} onClick={() => files.current?.click()}>
                        <PlusIcon />
                      </IconButton>
                    ) : props.mentions ? (
                      // A room takes no files: its "+" (the 1:1's place) starts an @mention, which opens the member list.
                      <IconButton className={cn("size-8 rounded-full", COARSE_HIT)} data-testid="composer-mention" label="Mention a Bot" onClick={startMention}>
                        <PlusIcon />
                      </IconButton>
                    ) : (
                      <span aria-hidden="true" className="w-1.5" />
                    )}
                    <div className={cn("min-w-0 py-1", dictateToolbar ? "px-2.5" : "flex-1")}>{textarea}</div>
                    {dictateToolbar ?? sendControls}
                  </div>
                  {fileInput}
                </div>
              </ComposerSurface.Main>
            </ComposerSurface.Host>
          </ComposerSurface.Shell>
        </div>
        {footerLine}
        {consentSheet}
      </div>
    );
  }

  // A raw chat: T3's two-row box on the same surface, its model and mode controls in the second row.
  return (
    <div className="flex flex-col gap-2">
      {props.above}
      <div className={DOCK_FRAME}>
      {props.dock}
      <ComposerSurface.Shell>
      <ComposerSurface.Host>
      <ComposerSurface.Main>
      <div
        className="relative pt-3.5 pe-3 pb-2.5 ps-4.5"
        data-dictation={dictation.state.phase}
        data-model={props.model?.label}
        data-testid="composer"
        {...dropProps}
        onClick={(event) => {
          if (event.target === event.currentTarget) field.current?.focus();
        }}
      >
        {mentionList}
        {dictateError}
        {quoteCard}
        {thumbnails}
        {textarea}
        {dictateToolbar ? <div className="-ms-2 mt-2">{dictateToolbar}</div> : (
        <div className="-ms-2 mt-2 flex items-center gap-1">
          {canAttach ? (
            <IconButton data-testid="composer-attach" label={attachLabel} onClick={() => files.current?.click()}>
              <PlusIcon />
            </IconButton>
          ) : null}
          {/* A Bot always asks first: its chat header says so, and a menu that can't change it is gone
              (simplify-v04 change 2). A raw chat's mode is a real choice, so it keeps the menu. */}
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
      </ComposerSurface.Main>
      </ComposerSurface.Host>
      </ComposerSurface.Shell>
      </div>
      {footerLine}
      {consentSheet}
    </div>
  );
}));

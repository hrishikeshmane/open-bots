/**
 * The owner's messages and the Bot's replies with their actions (research 18 item 10): on a
 * desktop, a toolbar beside each message while it is hovered or focused (its time, react, quote,
 * copy, copy link; your own messages also Send again, and the last one Edit as a new message); a long press
 * with a finger or a pen (a phone, a tablet) opens the same actions in a sheet, which can also
 * lift the press for that message so its text can be selected. Your reaction shows under the message (this
 * browser only, never sent to the model). A quote-reply's quote shows in the bubble and jumps to
 * the message it quotes. Long replies fold with Show more, except the one that just came. A reply
 * reads aloud (features/voice readAloud: the app's one speech queue, in the Bot's voice) where the
 * browser can speak; a second tap stops it.
 *
 * T3 can't rewind a Bot's chat (no checkpoints: Bot folders never hold git, and only the Claude
 * and Codex adapters roll back), so Send again and Edit always add a new message; nothing is
 * taken back.
 */
import { agentFoldSummary, quoteOf, REACTIONS, reactionKey, senderAuthor, splitQuote, withoutEnvelopeTags, type BotFeedRow, type Reaction } from "@open-bots/bot-kit/chat";
import { splitFileTrailers } from "@open-bots/bot-kit/files";
import { AssistantBody, BotReactionPill, ROW_FOCUS, ROW_RING, SpeakerLabel, UserBubble } from "@open-bots/bot-ui/chat/FeedRows";
import type { MarkdownMention } from "@open-bots/bot-ui/markdown/BotMarkdown";
import { MessageToolbar, QuoteCard, ReactionPill, ReactionRow, type MessageTime } from "@open-bots/bot-ui/chat/MessageActions";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { toast } from "~/lib/toast";
import type { BotVoice } from "@open-bots/bot-kit/voice";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CopyIcon, LinkIcon, PencilIcon, ReplyIcon, RotateCcwIcon, SquareIcon, TextSelectIcon, Volume2Icon } from "lucide-react";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { SheetDone } from "../../app/shell/Toolbar";
import type { EnvironmentId } from "@open-bots/t3-adapter";

import { AttachmentStrip } from "./Attachments";
import { OutFileCards, useUserFiles } from "./FileCards";
import { messageTime } from "./messageTime";
import { usePacedText, useWordFade, WORD_FADE } from "./pacedReply";
import { takeFreshReaction, toggleMessageReaction, useReaction } from "./reactions";
import { arrivedLive } from "./typingHold";
import { readCssDuration } from "../../lib/cssTime";
import { notSentLine, useReachCause } from "../../lib/reach";
import { useLongPress } from "../../lib/hold";
import { readAloudSupported, toggleReadAloud, useReadingAloud } from "../voice/readAloud";

/** What a message's actions do in this chat; null outside a chat that can take them. */
export interface MessageActions {
  readonly environmentId: string;
  readonly threadId: string;
  readonly botName: string;
  readonly phone: boolean;
  /** The chat can send now (Send again, Edit). */
  readonly canSend: boolean;
  /** `rowKey`: the message quoted (a room's Reply wakes its Bot). */
  readonly onQuote: (quote: { readonly text: string; readonly author: string; readonly rowKey?: string | undefined }) => void;
  /** The phone sheet's quote action ("Reply", Grok's word, by default). */
  readonly quoteLabel?: string | undefined;
  readonly onSendAgain: (text: string) => void;
  readonly onEdit: (message: { readonly text: string; readonly quote: string | null }) => void;
  /** Jumps to the message a quote came from: the newest before `fromRowKey` that holds it (false: not loaded). */
  readonly onOpenQuote: (quote: string, fromRowKey: string) => boolean;
  /** The Bot's reading voice (BotState `voice`); null or absent: the browser's default. */
  readonly voice?: BotVoice | null | undefined;
  /** The in-app path of a link to a message (lib/messageLink `messagePath`); absent: no Copy link here. */
  readonly linkTo?: ((messageId: string) => string) | undefined;
}

const MessageActionsContext = createContext<MessageActions | null>(null);

/** The actions of the chat (or room) around a message; null outside one. */
export const useMessageActions = (): MessageActions | null => use(MessageActionsContext);

/** The sheet's opener, and the message whose long press is lifted so its text can be selected. */
interface SheetControls {
  readonly open: (target: SheetTarget) => void;
  readonly selectable: string | null;
}
const SheetContext = createContext<SheetControls | null>(null);

export interface SheetTarget {
  /** Its feed row (Select text lifts the long press there). */
  readonly rowKey: string;
  readonly author: string;
  readonly time: MessageTime | null;
  readonly reactionKey: string;
  readonly copyText: string;
  readonly quoteText: string;
  readonly sendAgain: string | null;
  readonly edit: { readonly text: string; readonly quote: string | null } | null;
  /** A reply's Markdown to read aloud (where the browser can speak), else null. */
  readonly readAloud?: string | null | undefined;
  /** The message's link path (Copy link), else null. */
  readonly link?: string | null | undefined;
}

/** Copies plain text; false when the browser refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

/**
 * ⋯ › Copy on a message: a refused clipboard says so, as the phone sheet and Copy link do; the
 * tray's check says it worked.
 */
export async function copyMessageText(text: string): Promise<boolean> {
  const ok = await copyText(text);
  if (!ok) toast({ type: "error", title: "Couldn't copy here" });
  return ok;
}

/** Copies a link to a message (this app's address and its path) and says so in a quiet toast. */
export async function copyMessageLink(path: string): Promise<boolean> {
  const ok = await copyText(`${window.location.origin}${path}`);
  toast({ type: ok ? "info" : "error", title: ok ? "Link copied" : "Couldn't copy here" });
  return ok;
}

/**
 * A reply's text as it reads on screen (its Markdown rendered: no `##`, `**` or table pipes),
 * for a quote; the Markdown itself when the row isn't rendered.
 */
export function renderedText(rowKey: string, fallback: string): string {
  const host = document.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(rowKey)}"] [data-find-text]`);
  if (host === null) return fallback;
  // Its text only: no Copy buttons, code-block labels or other chrome (buttons, [data-find-skip]),
  // and blocks kept apart, so "Offsite options" and the paragraph after it don't run together.
  const copy = host.cloneNode(true) as HTMLElement;
  for (const chrome of copy.querySelectorAll("button, [data-find-skip], svg")) chrome.remove();
  for (const block of copy.querySelectorAll("p, li, h1, h2, h3, h4, h5, h6, pre, tr, td, th, blockquote, div")) block.append("\n");
  const text = copy.textContent ?? "";
  return text.trim() === "" ? fallback : text;
}

/** How long the sheet takes to go (theme.css --duration-sheet-exit, 280 ms) plus two frames. */
const sheetExitMs = () => readCssDuration("--duration-sheet-exit", 280) + 40;

/** Selects a message's text (the sheet's Select text). */
function selectRowText(rowKey: string): void {
  const host = document.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(rowKey)}"] [data-find-text]`);
  if (host) window.getSelection()?.selectAllChildren(host);
}

/** The text selected inside a message's row, if any (a quote of part of a reply). */
export function selectionIn(rowKey: string): string | null {
  const selection = typeof window === "undefined" ? null : window.getSelection();
  const element = document.querySelector(`[data-row-key="${CSS.escape(rowKey)}"]`);
  if (!selection || selection.isCollapsed || selection.rangeCount === 0 || element === null) return null;
  const range = selection.getRangeAt(0);
  return element.contains(range.commonAncestorContainer) ? selection.toString() : null;
}

/** The chat's message actions, and the sheet for them. */
export function MessageActionsProvider(props: { readonly value: MessageActions | null; readonly children: ReactNode }) {
  const [target, setTarget] = useState<SheetTarget | null>(null);
  const [selectable, setSelectable] = useState<string | null>(null);
  const controls = useMemo<SheetControls>(() => ({ open: setTarget, selectable }), [selectable]);
  return (
    <MessageActionsContext value={props.value}>
      <SheetContext value={controls}>{props.children}</SheetContext>
      {props.value ? (
        <MessageSheet
          actions={props.value}
          onClose={() => setTarget(null)}
          onSelectText={(rowKey) => {
            setTarget(null);
            setSelectable(rowKey);
            // Once the sheet has gone (and given the focus back), its text is selected for you to adjust.
            window.setTimeout(() => selectRowText(rowKey), sheetExitMs());
          }}
          target={target}
        />
      ) : null}
    </MessageActionsContext>
  );
}

/**
 * A finger's or a pen's long press opens the sheet (a phone, a touch tablet; the mouse keeps its
 * own context menu). While it is armed the text can't be selected there (`data-hold`, styles:
 * iOS would select it under the sheet); Select text lifts it for that message.
 */
export function useHold(rowKey: string, target: () => SheetTarget | null) {
  const actions = use(MessageActionsContext);
  const sheet = use(SheetContext);
  const hold = useLongPress(
    () => {
      const next = target();
      if (next !== null) sheet?.open(next);
    },
    { touchOnly: true },
  );
  if (actions === null || sheet === null || sheet.selectable === rowKey) return undefined;
  return { ...hold, "data-hold": "" };
}

/**
 * A message's tray mounts once the pointer or the focus comes to it (never one per message on
 * open: a long chat's Bot switch built them all). It shows from CSS hover, so it is there in the
 * frame the pointer lands, and the row's height never depends on it.
 */
function useTrayIntent(): readonly [boolean, () => void] {
  const [armed, setArmed] = useState(false);
  return [armed, useCallback(() => setArmed(true), [])];
}

type UserRow = Extract<BotFeedRow, { kind: "user" }>;
type AssistantRow = Extract<BotFeedRow, { kind: "assistant" }>;

/** Your message: quote, text, file cards, reaction and actions. */
export function UserMessage(props: {
  readonly row: UserRow;
  readonly environmentId: EnvironmentId;
  readonly onRetry: (() => void) | undefined;
  readonly onDelete?: (() => void) | undefined;
  readonly last: boolean;
  /** The chat's Bot: its 👍 on this message (`row.reaction`) names it. */
  readonly botName: string;
}) {
  const { row } = props;
  // What the page knows about why it cannot reach OpenBots, for a failed message's line.
  const cause = useReachCause();
  // The Bot's 👍 pops in only when it lands while you watch: a row that mounted with it (history) shows it still.
  const [mountedBare] = useState(() => row.reaction === undefined);
  const actions = use(MessageActionsContext);
  const files = useUserFiles(row.text);
  const split = splitQuote(files.text);
  const key = reactionKey(props.environmentId, actions?.threadId ?? "", row.key);
  const reaction = useReaction(key);
  const time = row.at ? messageTime(row.at) : null;
  // A channel message whose words aren't read yet: a quiet line with nothing to copy, quote or repeat.
  const settled = row.local === null && row.placeholder !== true;
  // Only your own message, as typed: images wouldn't go again, and another sender's isn't yours to repeat.
  const repeatable = actions?.canSend === true && settled && row.attachments.length === 0 && row.attribution === null;
  const sendAgain = repeatable ? row.text : null;
  const edit = repeatable && props.last ? { text: splitQuote(row.text).text, quote: split.quote } : null;
  const link = settled && actions?.linkTo ? actions.linkTo(row.messageId) : null;
  // Another agent's or the server's words on your side are never "You" in the sheet or a quote.
  const author = senderAuthor(row.sender);
  // Another agent's message is read, copied and quoted as its words, never its envelope's tags.
  const shown = row.sender === "agent" ? withoutEnvelopeTags(split.text) : split.text;
  // Another agent's message nobody's ledger names folds to one line (arena E, T3 #23135); a peer
  // bubble (a handoff the ledger knows) is a different row and never folds (simplify-v04 #8).
  const folded =
    row.sender === "agent"
      ? { label: "Another agent", summary: agentFoldSummary(shown, row.attachments.length + splitFileTrailers(row.text).files.length), prefix: "Sent by another agent: " }
      : undefined;
  const sheetTarget = (): SheetTarget | null =>
    actions && settled
      ? { rowKey: row.key, author, time, reactionKey: key, copyText: shown, quoteText: quoteOf(shown), sendAgain, edit, link }
      : null;
  const hold = useHold(row.key, sheetTarget);
  const [armed, arm] = useTrayIntent();
  const strip = row.attachments.length > 0 ? <AttachmentStrip attachments={row.attachments} environmentId={props.environmentId} /> : null;
  const bubble = (
    <UserBubble
      aside={
        actions && !actions.phone && settled && armed ? (
          <MessageToolbar
            // Centred beside the bubble (Grok), never taller than a one-line one: nothing moves when it mounts.
            className="shrink-0 self-center"
            onCopy={() => copyMessageText(shown)}
            onCopyLink={link !== null ? () => void copyMessageLink(link) : undefined}
            onEdit={edit ? () => actions.onEdit(edit) : undefined}
            onQuote={() => actions.onQuote({ text: quoteOf(shown, selectionIn(row.key)), author })}
            onReact={(emoji) => toggleMessageReaction(key, emoji as Reaction)}
            onSendAgain={sendAgain !== null ? () => actions.onSendAgain(sendAgain) : undefined}
            reaction={reaction}
            reactions={REACTIONS}
            time={time}
          />
        ) : undefined
      }
      attachments={
        strip || files.cards ? (
          <>
            {strip}
            {files.cards}
          </>
        ) : undefined
      }
      attribution={row.channel === undefined ? row.attribution : null}
      // Said, not shown: who wrote it, for a screen reader (a line above already names another sender).
      speaker={row.attribution === null ? author : null}
      badge={
        row.reaction || reaction ? (
          <>
            {row.reaction ? <BotReactionPill animate={mountedBare} corner={reaction ? "left" : "right"} emoji={row.reaction.emoji} name={props.botName} /> : null}
            {reaction ? <YourReaction align="end" emoji={reaction} reactionKey={key} /> : null}
          </>
        ) : undefined
      }
      error={notSentLine(row.error, cause)}
      focusable={actions !== null && !actions.phone && settled}
      holdProps={hold}
      local={row.local}
      onIntent={arm}
      onDelete={props.onDelete}
      onRetry={props.onRetry}
      quote={
        split.quote !== null ? (
          <QuoteCard
            onOpen={
              actions
                ? () => {
                    if (!actions.onOpenQuote(split.quote!, row.key)) toast({ title: "That message isn't loaded here. Scroll up to find it." });
                  }
                : undefined
            }
            text={split.quote}
            variant="bubble"
          />
        ) : undefined
      }
      folded={folded}
      text={shown}
    />
  );
  // Written in Slack or Telegram (the launcher's map, never the text): the bubble's own attribution line, findable.
  if (row.channel === undefined) return bubble;
  // Full width, as an owner's bubble lays out (at 390 a shrink-wrapped column squeezed it to two words a line).
  return (
    <div className="flex w-full flex-col items-end gap-1" data-channel={row.channel} data-placeholder={row.placeholder ? "" : undefined}>
      {row.attribution ? (
        <span className="text-11.5 text-faint max-md:text-12.5" data-testid="via-channel">
          {row.attribution}
        </span>
      ) : null}
      {/* The placeholder's words in the muted tone: a note, not something the owner wrote. */}
      {row.placeholder ? <div className="w-full [&_[data-find-text]]:text-muted-foreground">{bubble}</div> : bubble}
    </div>
  );
}

const VEILS = [0, 1, 2, 3, 4] as const;

/** The Bot's reply: text (folded when long and not the newest), file cards, reaction and actions. */
export function ReplyMessage(props: {
  readonly row: AssistantRow;
  readonly environmentId: EnvironmentId;
  readonly newest: boolean;
  /** The Bots of the "Messages from …" caption above (`row.mentions` with their faces). */
  readonly mentions?: ReadonlyArray<MarkdownMention> | undefined;
}) {
  const { row } = props;
  const actions = use(MessageActionsContext);
  // Decided once: the reply you just got stays open; a long older one folds.
  const [collapsible] = useState(() => !props.newest);
  const key = reactionKey(props.environmentId, actions?.threadId ?? "", row.key);
  const reaction = useReaction(key);
  const time = row.at ? messageTime(row.at) : null;
  const author = actions?.botName ?? "Bot";
  const [canRead] = useState(() => readAloudSupported());
  const reading = useReadingAloud(row.key);
  const linkId = row.messageId ?? row.itemId;
  const link = !row.streaming && actions?.linkTo ? actions.linkTo(linkId) : null;
  const sheetTarget = (): SheetTarget | null => {
    if (!actions || row.streaming) return null;
    // A finger copies what it reads (no Markdown marks); the desktop's Copy keeps the Markdown.
    const reads = renderedText(row.key, row.text);
    return { rowKey: row.key, author, time, reactionKey: key, copyText: reads, quoteText: quoteOf(reads), sendAgain: null, edit: null, readAloud: canRead ? row.text : null, link };
  };
  const hold = useHold(row.key, sheetTarget);
  const [armed, arm] = useTrayIntent();
  const tray = actions !== null && !actions.phone && !row.streaming;
  // A streamed reply reads as steady typing, each new word fading in (pacedReply).
  const [live] = useState(() => arrivedLive(row.key));
  const shown = usePacedText(row.text, row.streaming, live);
  const bubble = useRef<HTMLDivElement>(null);
  const veils = useRef<HTMLSpanElement>(null);
  // Only a reply that mounts streaming has the layer (kept after, so its last words finish fading).
  const [layered] = useState(() => WORD_FADE && row.streaming);
  useWordFade(bubble, veils, shown, layered, live);
  return (
    // Grok's soft bubble, as wide as its words, up to 40rem. Where the column has room (a container
    // 42rem or wider) it leaves 12rem beside it for the toolbar (184px), centred on its end edge; in
    // a narrower one the bubble takes the width and the toolbar sits over its top corner.
    <div className="group/message @container/reply flex flex-col items-start gap-2" onFocus={arm} onPointerOver={arm}>
      <div
        {...hold}
        {...(tray ? ROW_FOCUS : null)}
        className={cn("relative w-fit max-w-[min(80%,35rem)] rounded-bubble bg-bot-bubble px-3.5 py-2.5 max-md:max-w-[88%] @2xl/reply:max-w-[min(calc(100%-7rem),35rem)]", WIDE_TABLE_BUBBLE, ROW_RING)}
        data-message-target=""
        ref={bubble}
      >
        <SpeakerLabel speaker={author} />
        <AssistantBody collapsible={collapsible} mentions={props.mentions} streaming={row.streaming} text={shown} />
        {/* The word fade's veils (pacedReply useWordFade) lie here, over the words, outside the text. */}
        {layered ? (
          <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]" ref={veils}>
            {/* Five veils in turn: a step's fade (240 ms) outlasts four steps (48 ms each). */}
            {VEILS.map((index) => (
              <span className="absolute inset-0 bg-no-repeat opacity-0" key={index} />
            ))}
          </span>
        ) : null}
        {reaction ? <YourReaction align="start" emoji={reaction} reactionKey={key} /> : null}
        {actions && tray && armed ? (
        <MessageToolbar
          className={REPLY_TRAY}
          onCopy={() => copyMessageText(row.text)}
          onCopyLink={link !== null ? () => void copyMessageLink(link) : undefined}
          onQuote={() => actions.onQuote({ text: quoteOf(renderedText(row.key, row.text), selectionIn(row.key)), author })}
          onReact={(emoji) => toggleMessageReaction(key, emoji as Reaction)}
          onReadAloud={canRead ? () => toggleReadAloud(row.key, row.text, actions.voice ?? null) : undefined}
          reaction={reaction}
          reactions={REACTIONS}
          readingAloud={reading}
          time={time}
        />
        ) : null}
      </div>
      <OutFileCards streaming={row.streaming} text={row.text} />
    </div>
  );
}

/**
 * On a phone a reply bubble leaves 12% of the column empty beside it, except for a table that
 * is too wide for it (bot-ui BotMarkdown WIDE_TABLE_ATTRIBUTE: its columns at their longest
 * words): that bubble takes the column, as T3 gives a table its whole lane, rather than scroll
 * the table under a fade that cuts its last column mid-word. A table that fits keeps the bubble.
 */
export const WIDE_TABLE_BUBBLE = "max-md:has-[[data-markdown-table-wide]]:max-w-full";

/**
 * A reply's tray: beside the bubble, centred on its end edge, where the column has room; over the
 * bubble's top corner where it hasn't, and only there on a surface of its own, so it never sits on the words.
 */
export const REPLY_TRAY =
  "absolute end-2.5 -top-4 z-10 @2xl/reply:start-[calc(100%+0.375rem)] @2xl/reply:end-auto @2xl/reply:top-1/2 @2xl/reply:-translate-y-1/2 @max-2xl/reply:rounded-full @max-2xl/reply:border @max-2xl/reply:border-border-soft @max-2xl/reply:bg-popover @max-2xl/reply:p-0.5 @max-2xl/reply:shadow-float";

/** Your reaction under a message: it pops in only when you just reacted, never on a reload or a scroll. */
export function YourReaction(props: { readonly reactionKey: string; readonly emoji: Reaction; readonly align: "start" | "end" }) {
  const [pop] = useState(() => takeFreshReaction(props.reactionKey));
  return <ReactionPill align={props.align} animate={pop} emoji={props.emoji} onRemove={() => toggleMessageReaction(props.reactionKey, props.emoji)} />;
}

function SheetRow(props: { readonly icon: ReactNode; readonly children: ReactNode; readonly onClick: () => void; readonly testId: string }) {
  return (
    <button
      className="grid min-h-13 w-full grid-cols-[22px_minmax(0,1fr)] items-center gap-3 rounded-xl px-3 text-start text-15.5 text-strong active:bg-row-hover"
      data-testid={props.testId}
      onClick={props.onClick}
      type="button"
    >
      <span className="grid place-items-center text-muted-foreground [&_svg]:size-[18px]">{props.icon}</span>
      <span className="truncate">{props.children}</span>
    </button>
  );
}

/** The sheet's message actions: react, quote, copy, select text, send again, edit. */
function MessageSheet(props: { readonly actions: MessageActions; readonly target: SheetTarget | null; readonly onClose: () => void; readonly onSelectText: (rowKey: string) => void }) {
  // Keep showing the message while the sheet closes.
  const [shown, setShown] = useState<SheetTarget | null>(props.target);
  useEffect(() => {
    if (props.target !== null) setShown(props.target);
  }, [props.target]);
  const target = props.target ?? shown;
  const reaction = useReaction(target?.reactionKey ?? "");
  const reading = useReadingAloud(target?.rowKey ?? "");
  const run = (action: () => void) => {
    props.onClose();
    action();
  };
  return (
    <Drawer onOpenChange={(open) => (open ? undefined : props.onClose())} open={props.target !== null} swipeDirection="down">
      <DrawerPopup className="max-h-[92dvh] pb-[calc(env(safe-area-inset-bottom)+12px)]" data-testid="message-sheet" side="bottom">
        <DrawerHandle />
        {target ? (
          <>
            <div className="flex items-center gap-3 px-5 pt-3 pb-2">
              <div className="min-w-0 flex-1">
                <DrawerTitle className="truncate text-17 font-semibold text-strong" dir="auto">
                  {target.author}
                </DrawerTitle>
                {target.time ? (
                  <p className="truncate text-13.5 text-muted-foreground" data-testid="message-sheet-time">
                    {target.time.long}
                  </p>
                ) : null}
              </div>
              <SheetDone mode="phone" onDone={props.onClose} />
            </div>
            <DrawerContent className="px-2 pb-2">
              <div className="px-3 pt-1 pb-3">
                <ReactionRow current={reaction} onPick={(emoji) => run(() => toggleMessageReaction(target.reactionKey, emoji as Reaction))} reactions={REACTIONS} size="lg" />
              </div>
              <div className="grid gap-0.5">
                <SheetRow icon={<ReplyIcon />} onClick={() => run(() => props.actions.onQuote({ text: target.quoteText, author: target.author, rowKey: target.rowKey }))} testId="sheet-message-quote">
                  {props.actions.quoteLabel ?? "Reply"}
                </SheetRow>
                <SheetRow
                  icon={<CopyIcon />}
                  onClick={() =>
                    run(() => {
                      void copyText(target.copyText).then((ok) => toast({ type: ok ? "info" : "error", title: ok ? "Copied" : "Couldn't copy here" }));
                    })
                  }
                  testId="sheet-message-copy"
                >
                  Copy
                </SheetRow>
                {target.link ? (
                  <SheetRow icon={<LinkIcon />} onClick={() => run(() => void copyMessageLink(target.link!))} testId="sheet-message-copy-link">
                    Copy link
                  </SheetRow>
                ) : null}
                {target.readAloud ? (
                  <SheetRow
                    icon={reading ? <SquareIcon /> : <Volume2Icon />}
                    onClick={() => run(() => toggleReadAloud(target.rowKey, target.readAloud!, props.actions.voice ?? null))}
                    testId="sheet-message-read-aloud"
                  >
                    {reading ? "Stop reading" : "Read aloud"}
                  </SheetRow>
                ) : null}
                <SheetRow icon={<TextSelectIcon />} onClick={() => props.onSelectText(target.rowKey)} testId="sheet-message-select">
                  Select text
                </SheetRow>
                {target.sendAgain !== null ? (
                  <SheetRow icon={<RotateCcwIcon />} onClick={() => run(() => props.actions.onSendAgain(target.sendAgain!))} testId="sheet-message-send-again">
                    Send again
                  </SheetRow>
                ) : null}
                {target.edit !== null ? (
                  <SheetRow icon={<PencilIcon />} onClick={() => run(() => props.actions.onEdit(target.edit!))} testId="sheet-message-edit">
                    Edit as a new message
                  </SheetRow>
                ) : null}
              </div>
            </DrawerContent>
          </>
        ) : null}
      </DrawerPopup>
    </Drawer>
  );
}

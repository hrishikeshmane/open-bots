import {
  CHAT_MARKDOWN_REHYPE_PLUGINS,
  CHAT_MARKDOWN_REMARK_PLUGINS,
  CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS,
  shouldPreserveAssistantLineBreaks,
} from "@open-bots/t3-adapter/shared/markdownPipeline";
import { CheckIcon, CircleIcon, ImageIcon } from "lucide-react";
import { createContext, Fragment, memo, use, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import type { PluggableList } from "unified";

import { BotAvatar } from "../avatar/BotAvatar";
import { cn } from "../lib/utils";
import { markdownBlocks } from "./blocks";
import { CodeBlock } from "./CodeBlock";
import { codeBlockFromPre, type HastNode, hastText, rehypeChecklists } from "./hast";
import { extractFenceLanguage } from "./highlight";
import { createIncrementalMarkdownPlugin } from "./incremental";
import { rehypeTextDirection } from "./markdownTextDirection";
import { MENTION_PROPERTY, rehypeMentions } from "./mentions";

/**
 * An agent-chosen remote image loads only when you ask: fetching it on render would tell that
 * host you read the message (and whatever the URL encodes). Until then it is a link-like chip.
 */
function RemoteImage(props: { readonly src: string; readonly alt: string; readonly standalone: boolean }) {
  const [shown, setShown] = useState(false);
  let host = props.src;
  try {
    host = new URL(props.src).host;
  } catch {
    // keep the raw URL
  }
  if (shown) {
    // Decoded off the main thread (T3 #19923); its own layer, so a repaint nearby can't warp it (#26308).
    return <img alt={props.alt} className={cn("h-auto max-w-full transform-gpu rounded-lg", props.standalone ? "my-2 block" : "inline")} decoding="async" loading="lazy" referrerPolicy="no-referrer" src={props.src} />;
  }
  return (
    <button
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border-soft bg-control px-2 py-1 align-middle text-[12.5px] text-muted-foreground hover:text-foreground max-md:min-h-11",
        props.standalone && "my-2",
      )}
      data-testid="markdown-image-gate"
      onClick={() => setShown(true)}
      title={props.src}
      type="button"
    >
      <ImageIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">{props.alt ? `${props.alt} · ` : ""}Load image from {host}</span>
    </button>
  );
}

export interface BotMarkdownProps {
  readonly text: string;
  /** True while the text is still arriving (incremental parsing, fade-in of new blocks). */
  readonly streaming?: boolean | undefined;
  readonly className?: string | undefined;
  /** "body" for replies; "muted" for reasoning (muted color, smaller). */
  readonly variant?: "body" | "muted" | undefined;
  /**
   * A single line break is a line break (default), as in chat apps: Claude writes lists,
   * addresses, poems and "1\n2\n3" with bare newlines and never hard-wraps prose (RC-13). Lists,
   * tables, code and headings parse the same either way. False: CommonMark, where it is a space
   * (T3's own rule, `shouldPreserveAssistantLineBreaks`, then decides).
   */
  readonly softBreaks?: boolean | undefined;
  /**
   * The Bots of the "Messages from …" caption above this reply (DESIGN §7): whole-word mentions of
   * their names (and only theirs) take their colour and face, in text only, never in code or a link.
   */
  readonly mentions?: ReadonlyArray<MarkdownMention> | undefined;
}

/** A Bot a reply may name: its name, colour and face shape. */
export interface MarkdownMention {
  readonly name: string;
  readonly color?: string | null | undefined;
  readonly shape?: string | null | undefined;
}

interface RenderState {
  readonly streaming: boolean;
  readonly muted: boolean;
  readonly mentions: ReadonlyArray<MarkdownMention>;
}

const RenderStateContext = createContext<RenderState>({ streaming: false, muted: false, mentions: [] });

// T3's chat pipeline (GFM, GitHub alerts, sanitizing) plus our checklist rows, then T3's block
// direction (#22777): each top-level block reads in the direction of most of its words.
const REHYPE_PLUGINS = [...CHAT_MARKDOWN_REHYPE_PLUGINS, rehypeChecklists, rehypeTextDirection];
const NO_MENTIONS: ReadonlyArray<MarkdownMention> = [];
const CODE_FENCE = /(?:^|\n) {0,3}(?:`{3}|~{3})/;
const HTTP_URL = /^https?:\/\//i;
/** Links that open (in a new tab): the web and mail. Anything else is a path, and stays text. */
const LINK_PROTOCOL = /^(?:https?:\/\/|mailto:)/i;

const ALERT_LABELS: Record<string, string> = {
  note: "Note",
  tip: "Tip",
  important: "Important",
  warning: "Warning",
  caution: "Caution",
};

/**
 * A long word in a link's label (a URL) may break after any letter, so it fits a narrow table
 * column; a short one (`#9514`) stays whole (T3 #26449 `breakableExternalLinkText`).
 */
function breakableLinkText(children: ReactNode): ReactNode {
  if (typeof children !== "string") return children;
  return Array.from(children.matchAll(/\s+|\S+/g), ({ 0: word, index: start }) =>
    word.length <= 16
      ? word
      : Array.from(word, (character, offset) => (
          <Fragment key={`${start + offset}:${character}`}>
            {character}
            <wbr />
          </Fragment>
        )),
  );
}

const HEADING = "font-semibold text-strong leading-snug mt-4 mb-2 first:mt-0 last:mb-0";

const COMPONENTS = {
  // Each top-level block carries the `dir` of most of its words (rehypeTextDirection, T3 #22777;
  // `dir="auto"` read only the first letter, so Arabic opening with an English term ran left to
  // right). Lines inside a list or quote follow their block; inline code is isolated left to right.
  p: ({ node: _node, ...props }) => <p {...props} className="mb-2 last:mb-0" />,
  h1: ({ node: _node, ...props }) => (
    <h1 {...props} className={cn(HEADING, "text-[16px] max-md:text-[18px]")} />
  ),
  h2: ({ node: _node, ...props }) => (
    <h2 {...props} className={cn(HEADING, "text-[15px] max-md:text-[17px]")} />
  ),
  h3: ({ node: _node, ...props }) => (
    <h3 {...props} className={cn(HEADING, "text-[14.5px] max-md:text-[16px]")} />
  ),
  h4: ({ node: _node, ...props }) => <h4 {...props} className={HEADING} />,
  h5: ({ node: _node, ...props }) => <h5 {...props} className={HEADING} />,
  h6: ({ node: _node, ...props }) => <h6 {...props} className={HEADING} />,
  span: function Span({ node, children, ...props }) {
    const { mentions } = use(RenderStateContext);
    const index = node?.properties?.[MENTION_PROPERTY];
    const mention = typeof index === "number" ? mentions[index] : undefined;
    if (mention === undefined) return <span {...props}>{children}</span>;
    return (
      <span className={cn("font-medium whitespace-nowrap", mention.color ? "text-bot" : "text-strong")} data-mention="" data-mention-name={mention.name} style={mention.color ? ({ "--bot": mention.color } as CSSProperties) : undefined}>
        {/* The face, on a name's first mention in the reply only (BotMarkdown hides the rest after layout). */}
        <span data-mention-face="">
          <BotAvatar className="me-1 inline-block align-[-2px]" color={mention.color} shape={mention.shape} size={14} />
        </span>
        {children}
      </span>
    );
  },
  strong: function Strong({ node: _node, ...props }) {
    const { muted } = use(RenderStateContext);
    return <strong {...props} className={muted ? "font-semibold" : "font-semibold text-strong"} />;
  },
  a: ({ node: _node, href, children, ...props }) => {
    // The URL transform empties links to protocols we do not open (file:, T3's own…).
    if (!href) return <span>{children}</span>;
    // A relative link (a Bot's `out/report.pdf`) never navigates: our origin would serve the app,
    // not the file. The chat shows a file card for an out/ file instead (bot-kit files).
    if (!href.startsWith("#") && !LINK_PROTOCOL.test(href)) {
      return (
        <span className="text-strong underline decoration-border decoration-dotted underline-offset-2" data-local-link={href} title={href}>
          {children}
        </span>
      );
    }
    const external = !href.startsWith("#");
    return (
      <a
        {...props}
        href={href}
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        className="text-strong underline decoration-border underline-offset-2 hover:decoration-current"
      >
        {breakableLinkText(children)}
      </a>
    );
  },
  img: ({ node, src, alt }) => {
    // Only web images: local paths and T3 attachment links need T3's resolver.
    if (typeof src !== "string" || !HTTP_URL.test(src)) return null;
    const standalone = node?.properties?.dataStandalone !== undefined;
    return <RemoteImage alt={alt ?? ""} src={src} standalone={standalone} />;
  },
  code: ({ node: _node, ...props }) => (
    // Fenced code never reaches here (`pre` renders a CodeBlock), so this is inline code.
    <code
      {...props}
      className="rounded-[5px] bg-control px-1 py-px font-mono text-[0.862em] [overflow-wrap:anywhere]"
      // A double-click takes the whole pill (`migration-gate`, `a.b`), not one word (T3 #26639).
      onDoubleClick={(event) => window.getSelection()?.selectAllChildren(event.currentTarget)}
    />
  ),
  pre: function Pre({ node }) {
    const { streaming } = use(RenderStateContext);
    const hast = node as HastNode | undefined;
    const block = codeBlockFromPre(hast);
    // mdast's code → hast step appends one newline to every block.
    const code = (block?.code ?? (hast ? hastText(hast) : "")).replace(/\n$/, "");
    return (
      <CodeBlock
        code={code}
        language={extractFenceLanguage(block?.className)}
        streaming={streaming}
      />
    );
  },
  blockquote: ({ node, children, ...props }) => {
    const alert = node?.properties?.dataAlert;
    const label = typeof alert === "string" ? ALERT_LABELS[alert] : undefined;
    return (
      <blockquote
        {...props}
        // T3 #24036: the text keeps its colour, the rule is 35% of it (a muted quote was unreadable).
        className="my-3 border-s-2 border-[color-mix(in_srgb,currentColor_35%,transparent)] ps-3 first:mt-0 last:mb-0"
      >
        {label ? <p className="mb-1 font-medium text-strong">{label}</p> : null}
        {children}
      </blockquote>
    );
  },
  ul: ({ node: _node, ...props }) => {
    const checklist = props["data-checklist" as keyof typeof props] !== undefined;
    return (
      <ul
        {...props}
        className={cn(
          "mb-2 list-disc ps-5 last:mb-0 [li>&]:my-1",
          // The mockup's `.done` list.
          checklist && "mt-0.5 mb-2.5 grid list-none gap-1 ps-0",
        )}
      />
    );
  },
  ol: ({ node: _node, ...props }) => {
    const checklist = props["data-checklist" as keyof typeof props] !== undefined;
    return (
      <ol
        {...props}
        className={cn(
          "mb-2 list-decimal ps-5 last:mb-0 [li>&]:my-1",
          checklist && "mt-0.5 mb-2.5 grid list-none gap-1 ps-0",
        )}
      />
    );
  },
  li: ({ node: _node, children, ...props }) => {
    const state = props["data-checklist-item" as keyof typeof props];
    if (state !== "done" && state !== "open") {
      return (
        <li {...props} className="my-0.5 ps-0.5">
          {children}
        </li>
      );
    }
    return (
      <li {...props} className="flex list-none items-baseline gap-2.5">
        {state === "done" ? (
          <CheckIcon
            role="img"
            aria-label="Done"
            className="size-3.5 shrink-0 translate-y-0.5 text-success"
          />
        ) : (
          <CircleIcon
            role="img"
            aria-label="Not done"
            className="size-3.5 shrink-0 translate-y-0.5 text-muted-foreground"
          />
        )}
        <div className="min-w-0 flex-1">{children}</div>
      </li>
    );
  },
  // Task checkboxes become the icons above; any other checkbox is dropped.
  input: () => null,
  // Tables fit the lane (T3 #26449): cells wrap at word boundaries (the root's
  // `overflow-wrap:anywhere` would shrink columns to one letter), a long path or URL is capped at
  // 24rem and wraps, and only what is still wider than the lane scrolls.
  table: ({ node: _node, ...props }) => (
    <div className="my-3 max-w-full overflow-x-auto first:mt-0 last:mb-0" data-testid="markdown-table">
      <table {...props} className="w-full border-collapse text-[0.93em] [overflow-wrap:normal] [word-break:normal]" />
    </div>
  ),
  th: ({ node: _node, ...props }) => (
    <th
      {...props}
      className="max-w-[24rem] border-b border-border px-3 py-1.5 text-start align-bottom font-semibold text-strong [overflow-wrap:break-word] [text-wrap:pretty] first:ps-0 last:pe-0"
    />
  ),
  td: ({ node: _node, ...props }) => (
    <td
      {...props}
      className="max-w-[24rem] border-b border-border-soft px-3 py-1.5 align-top [overflow-wrap:break-word] [text-wrap:pretty] first:ps-0 last:pe-0 [tr:last-child>&]:border-b-0"
    />
  ),
  hr: ({ node: _node, ...props }) => (
    <hr {...props} className="my-4 border-0 border-t border-border-soft" />
  ),
} satisfies Components;

/**
 * One markdown document through the pipeline, as it is. BotMarkdown renders each of a text's
 * blocks (blocks.ts) with it, memoized, so a streaming reply re-parses only its last block.
 */
export const BotMarkdownDocument = memo(function BotMarkdownDocument(props: { readonly text: string; readonly remarkPlugins: PluggableList; readonly rehypePlugins?: PluggableList | undefined }) {
  return (
    <ReactMarkdown remarkPlugins={props.remarkPlugins} rehypePlugins={props.rehypePlugins ?? REHYPE_PLUGINS} skipHtml={false} components={COMPONENTS}>
      {props.text}
    </ReactMarkdown>
  );
});

/**
 * A Bot's markdown: T3's chat pipeline (GFM, alerts, sanitized raw HTML) with
 * the mockup's `.body` typography. Fenced code renders as a CodeBlock, and
 * task items or "✓ …" items as checklist rows. While `streaming`, only the last
 * top-level block is parsed again on a token (and a completed code-heavy prefix
 * of it is not), and new blocks fade in.
 */
export const BotMarkdown = memo(function BotMarkdown({
  text,
  streaming = false,
  className,
  variant = "body",
  softBreaks = true,
  mentions,
}: BotMarkdownProps) {
  const lineBreaks = softBreaks || shouldPreserveAssistantLineBreaks(text);
  const blocks = useMemo(() => markdownBlocks(text), [text]);
  const plugins = lineBreaks ? CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS : CHAT_MARKDOWN_REMARK_PLUGINS;
  const incremental = streaming && CODE_FENCE.test(blocks.at(-1) ?? "");
  // One incremental parser per mounted renderer, for the last block: it caches that text's prefix.
  const lastPlugins = useMemo(() => (incremental ? [...plugins, createIncrementalMarkdownPlugin()] : plugins), [incremental, plugins]);
  const muted = variant === "muted";
  const named = mentions !== undefined && mentions.length > 0 ? mentions : NO_MENTIONS;
  const namesKey = named.map((mention) => mention.name).join("\n");
  // After T3's sanitizing: the spans are ours, and a reply's own HTML can't make one.
  const rehypePlugins = useMemo(() => (namesKey === "" ? REHYPE_PLUGINS : [...REHYPE_PLUGINS, rehypeMentions(namesKey.split("\n"))]), [namesKey]);
  const state = useMemo(() => ({ streaming, muted, mentions: named }), [muted, streaming, named]);
  // A face on each name's first mention in the reply; later ones keep only the colour. The blocks
  // render (and skip rendering) one by one, so the reply's order is only known in the DOM.
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (namesKey === "" || root.current === null) return;
    const seen = new Set<string>();
    for (const mention of root.current.querySelectorAll<HTMLElement>("[data-mention]")) {
      const name = mention.dataset.mentionName ?? "";
      const face = mention.querySelector<HTMLElement>("[data-mention-face]");
      if (face) face.hidden = seen.has(name);
      seen.add(name);
    }
  });
  // Blocks already written when this mounts (back in a chat mid-reply, a reload) must not fade
  // again: the fade switches on one commit after mount, once their style is computed. Only a
  // renderer that mounts streaming pays for that one extra render.
  const [settled, setSettled] = useState(!streaming);
  useEffect(() => {
    if (streaming && !settled) setSettled(true);
  }, [streaming, settled]);
  // Blocks that merge (a definition arrived: the reply below its first `[` is one block now) make
  // their elements again; those were already on screen and must not fade in a second time.
  const [shape, setShape] = useState({ count: blocks.length, merged: false });
  if (shape.count !== blocks.length) setShape({ count: blocks.length, merged: blocks.length < shape.count });
  useEffect(() => {
    if (shape.merged) setShape((current) => ({ ...current, merged: false }));
  }, [shape.merged]);
  return (
    <div
      className={cn(
        "min-w-0 [overflow-wrap:anywhere]",
        muted
          ? "text-[13px] leading-[1.6] text-muted-foreground max-md:text-[14.5px]"
          : "text-[14.5px] leading-[1.65] text-foreground max-md:text-[16px] max-md:leading-[1.6]",
        // Blocks that arrive while streaming fade in once (T3 web's index.css);
        // @starting-style only applies on insertion, so a finished reply never replays it.
        // Curve pinned to today's (Tailwind's former ease-out, cubic-bezier(0,0,0.2,1); T3 itself
        // writes the CSS ease-out keyword): --ease-out is now the strong UI curve.
        "motion-safe:[&[data-streaming]>*]:transition-opacity motion-safe:[&[data-streaming]>*]:duration-600 motion-safe:[&[data-streaming]>*]:ease-[cubic-bezier(0,0,0.2,1)] motion-safe:[&[data-streaming]>*]:starting:opacity-0",
        className,
      )}
      data-streaming={streaming && settled && !shape.merged ? "" : undefined}
      data-testid="bot-markdown"
      ref={root}
    >
      <RenderStateContext value={state}>
        {blocks.map((block, index) => (
          // Keyed by position: the block that grows (the last one) keeps its elements, so nothing fades twice.
          <BotMarkdownDocument key={index} rehypePlugins={rehypePlugins} remarkPlugins={index === blocks.length - 1 ? lastPlugins : plugins} text={block} />
        ))}
      </RenderStateContext>
    </div>
  );
});

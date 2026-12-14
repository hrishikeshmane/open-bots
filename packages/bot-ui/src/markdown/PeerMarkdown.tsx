/**
 * Another Bot's answer, as the owner reads it, on the answer card and the peer bubble (docs/hld/
 * handoffs-rooms.md, review round 4): bot-kit `peerMarkdown`'s safe subset, drawn with the chat's
 * typography. No Markdown library: every character of the answer is drawn, or is a syntax marker
 * of a construct the subset draws (the invariant, in bot-kit peerMarkdown.ts), and a drawing that
 * wouldn't show every token in order is plain text. Links are text with their address, always;
 * nothing loads, nothing is clickable. Each mark `peerText` left is a chip in words, the exact
 * mark in its title; a joiner kept as spelling (Persian, Arabic, Indic) is a chip in code.
 */
import { isScriptJoiner, peerMarkLabel, peerMarkdown, peerText, type PeerBlock, type PeerInline, type PeerText } from "@open-bots/bot-kit/handoffs";
import { createContext, Fragment, memo, use, useMemo, type CSSProperties, type ReactNode } from "react";

import { BotAvatar } from "../avatar/BotAvatar";
import { cn } from "../lib/utils";
import { mentionMatcher, type MentionMatcher, type PeerMention } from "./peerMentions";

export type { PeerMention } from "./peerMentions";

/** The group chat's members a message may name (text only: never in code). */
const MentionsContext = createContext<MentionMatcher | null>(null);

/** Another Bot named in a group chat message: its 16px face and the words as written, in its colour (`ink`: the bubble's own ink, on your accent bubble). */
function MentionChip(props: { readonly text: string; readonly mention: PeerMention; readonly ink?: boolean }) {
  const { mention } = props;
  return (
    <span
      className={cn("font-medium whitespace-nowrap", props.ink ? null : mention.color ? "text-bot-text" : "text-strong")}
      data-mention={mention.slug}
      style={mention.color && !props.ink ? ({ "--bot": mention.color } as CSSProperties) : undefined}
      title={`@${mention.mentionName}`}
    >
      <BotAvatar className="me-1 inline-block align-[-3px]" color={mention.color ?? null} shape={mention.shape ?? null} size={16} />
      {props.text}
    </span>
  );
}

/**
 * Your own group chat message: plain text (every character as written) with the members it woke
 * named as chips, their faces in the bubble's ink (qa-2 c-09). Only `@handles`: never a name in prose.
 */
export function MentionedText(props: { readonly text: string; readonly mentions: ReadonlyArray<PeerMention> }) {
  const matcher = useMemo(() => mentionMatcher(props.mentions.map((mention) => ({ ...mention, name: "" }))), [props.mentions]);
  if (matcher === null) return <>{props.text}</>;
  return (
    <>
      {matcher.split(props.text).map((piece, index) => (typeof piece === "string" ? <Fragment key={index}>{piece}</Fragment> : <MentionChip ink key={index} mention={piece.mention} text={piece.text} />))}
    </>
  );
}

/** Plain text with the members it names as chips. */
function Mentioned(props: { readonly text: string; readonly matcher: MentionMatcher }) {
  return (
    <>
      {props.matcher.split(props.text).map((piece, index) => (typeof piece === "string" ? <Fragment key={index}>{piece}</Fragment> : <MentionChip key={index} mention={piece.mention} text={piece.text} />))}
    </>
  );
}

/** A mark as a chip: what it is in words, the exact mark in its title and `data-peer-mark`. */
export function PeerMarkChip(props: { readonly mark: string; readonly label?: string; readonly joiner?: string | undefined; readonly gap?: boolean | undefined }) {
  return (
    <mark
      data-peer-gap={props.gap === true ? "" : undefined}
      className="mx-px rounded bg-warning-surface px-1 text-[0.8em] font-semibold text-warning-foreground"
      // A joiner kept as spelling, drawn as a chip in code: the character itself is in the text the other Bot gets.
      data-peer-joiner={props.joiner}
      data-peer-mark={props.mark}
      title={`${props.mark}: shown so you see what the other Bot gets`}
    >
      {props.label ?? peerMarkLabel(props.mark)}
    </mark>
  );
}

/** Text with its marks as chips; in code, a joiner `peerText` kept as spelling is a chip too. */
function Runs(props: { readonly text: PeerText; readonly code?: boolean }) {
  const matcher = use(MentionsContext);
  return (
    <>
      {props.text.map((segment, index) => {
        if (segment.mark) return <PeerMarkChip gap={segment.gap} key={index} mark={segment.text} />;
        if (!props.code && matcher !== null) return <Mentioned key={index} matcher={matcher} text={segment.text} />;
        if (!props.code || !/[\u200C\u200D]/u.test(segment.text)) return <Fragment key={index}>{segment.text}</Fragment>;
        const parts: Array<ReactNode> = [];
        let last = 0;
        for (let at = 0; at < segment.text.length; at += 1) {
          if (!isScriptJoiner(segment.text, at)) continue;
          if (at > last) parts.push(segment.text.slice(last, at));
          const point = segment.text.codePointAt(at)!;
          parts.push(<PeerMarkChip joiner={segment.text[at]} key={`j${at}`} mark={`⟦U+${point.toString(16).toUpperCase().padStart(4, "0")}⟧`} />);
          last = at + 1;
        }
        if (last < segment.text.length) parts.push(segment.text.slice(last));
        return <Fragment key={index}>{parts}</Fragment>;
      })}
    </>
  );
}

function Inlines(props: { readonly nodes: ReadonlyArray<PeerInline> }) {
  return (
    <>
      {props.nodes.map((node, index) => {
        switch (node.kind) {
          case "text":
            return <Runs key={index} text={node.text} />;
          case "strong":
            return (
              <strong className="font-semibold text-strong" key={index}>
                <Inlines nodes={node.children} />
              </strong>
            );
          case "em":
            return (
              <em key={index}>
                <Inlines nodes={node.children} />
              </em>
            );
          case "code":
            return (
              <code className="rounded-[5px] bg-control px-1 py-px font-mono text-[0.862em] [overflow-wrap:anywhere]" key={index}>
                <Runs code text={node.text} />
              </code>
            );
          case "link":
            // Text, with where it points, always: nothing to click from another Bot.
            return (
              <span data-peer-link="" key={index}>
                <Inlines nodes={node.children} />{" "}
                <span className="text-muted-foreground [overflow-wrap:anywhere]">
                  (<Runs text={node.address} />)
                </span>
              </span>
            );
          case "break":
            return <br key={index} />;
        }
      })}
    </>
  );
}

const HEADING = ["text-[16px] max-md:text-[18px]", "text-[15px] max-md:text-[17px]", "text-[14.5px] max-md:text-[16px]"];

function Blocks(props: { readonly blocks: ReadonlyArray<PeerBlock> }) {
  return (
    <>
      {props.blocks.map((block, index) => {
        switch (block.kind) {
          case "paragraph":
            return (
              <p className="mb-2 break-words whitespace-pre-wrap last:mb-0" dir="auto" key={index}>
                <Inlines nodes={block.inlines} />
              </p>
            );
          case "literal":
            return (
              // As written, wrapped (security r6: nothing scrolls out of view; a table may wrap on a phone).
              <div className="mb-2 font-mono text-[0.88em] whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere] last:mb-0" data-peer-literal="" dir="auto" key={index}>
                <Runs text={block.text} />
              </div>
            );
          case "heading":
            return (
              <p className={cn("mt-3 mb-1.5 leading-snug font-semibold break-words text-strong first:mt-0", HEADING[Math.min(block.level, 3) - 1])} data-peer-heading={block.level} dir="auto" key={index}>
                <Inlines nodes={block.inlines} />
              </p>
            );
          case "code":
            return (
              <div className="my-2 min-w-0 rounded-[10px] border border-border-soft bg-control first:mt-0 last:mb-0" data-peer-code="" key={index}>
                {block.info.length > 0 ? (
                  // The info string as written, wrapped, never cut and never read as a language.
                  <div className="border-b border-border-soft px-3 py-1 font-mono text-[11.5px] break-all text-faint" data-peer-info="">
                    <Runs code text={block.info} />
                  </div>
                ) : null}
                <pre className="m-0 px-3 py-2 font-mono text-[12.5px] leading-[1.6] break-words whitespace-pre-wrap">
                  <code>
                    <Runs code text={block.text} />
                  </code>
                </pre>
              </div>
            );
          case "rule":
            return <hr className="my-3 border-0 border-t border-border-soft" data-peer-rule="" key={index} />;
          case "quote":
            return (
              <blockquote className="my-2 border-s-2 border-border ps-3 text-muted-foreground first:mt-0 last:mb-0" dir="auto" key={index}>
                <Blocks blocks={block.children} />
              </blockquote>
            );
          case "list":
            return block.ordered ? (
              <ol className="mb-2 grid list-none gap-1 ps-0 last:mb-0" dir="auto" key={index}>
                {block.items.map((item, at) => (
                  <li className="flex items-baseline gap-2" key={at}>
                    {/* The source's own number, as written. */}
                    <span className="shrink-0 text-muted-foreground tabular-nums" data-peer-marker="">
                      {item.marker}
                    </span>
                    <div className="min-w-0 flex-1">
                      <Blocks blocks={item.children} />
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <ul className="mb-2 list-disc ps-5 last:mb-0" dir="auto" key={index}>
                {block.items.map((item, at) => (
                  <li className="my-0.5 ps-0.5" key={at}>
                    <Blocks blocks={item.children} />
                  </li>
                ))}
              </ul>
            );
          case "plain":
            return (
              <div className="break-words whitespace-pre-wrap" data-peer-plain="" dir="auto" key={index}>
                <Runs text={block.text} />
              </div>
            );
        }
      })}
    </>
  );
}

/**
 * `mentions`: a group chat's members; the ones the text names (`@MentionName`, `@slug`, or the
 * display name as written) are chips with their face, in their colour, the words unchanged.
 */
export const PeerMarkdown = memo(function PeerMarkdown(props: { readonly text: string; readonly className?: string; readonly testId?: string; readonly mentions?: ReadonlyArray<PeerMention> | undefined }) {
  const blocks = useMemo(() => peerMarkdown(peerText(props.text).text), [props.text]);
  const matcher = useMemo(() => (props.mentions === undefined ? null : mentionMatcher(props.mentions)), [props.mentions]);
  return (
    <div className={cn("min-w-0 text-[14px] leading-[1.6] text-foreground [overflow-wrap:anywhere] max-md:text-[15.5px]", props.className)} data-testid={props.testId ?? "peer-markdown"}>
      <MentionsContext value={matcher}>
        <Blocks blocks={blocks} />
      </MentionsContext>
    </div>
  );
});

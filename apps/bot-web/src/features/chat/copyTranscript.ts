/**
 * Copying a stretch of a chat says who said what (qa-4 a11y): a selection that takes in more than
 * one message copies as "You: …" and "<Bot>: …" paragraphs, the names the messages' speaker labels
 * carry for a screen reader (bot-ui FeedRows `SpeakerLabel`, drawn as generated content, which a
 * copy never holds). A selection inside one message copies as before: its Markdown, through the
 * message's own handler (bot-ui BotMarkdown).
 */

/** One message's part of a copy: who said it, and the words of it that were selected. */
export interface CopiedPart {
  readonly speaker: string | null;
  readonly text: string;
}

/** The copy's plain text: one paragraph per message, its speaker first. */
export function transcriptText(parts: ReadonlyArray<CopiedPart>): string {
  return parts
    .filter((part) => part.text !== "")
    .map((part) => (part.speaker ? `${part.speaker}: ${part.text}` : part.text))
    .join("\n\n");
}

/** A message's bubble in the feed, and its speaker label. */
const MESSAGE = "[data-message-target]";
const SPEAKER = "[data-testid=message-speaker]";
/** Inside a bubble, what isn't its words: buttons (Show more, a code block's Copy), hidden layers, the label. */
const NOT_WORDS = "button, [aria-hidden=true], [hidden], .sr-only";

/** Who wrote a bubble: its speaker label's name, else the attribution line over it ("From …"). */
function speakerOf(bubble: HTMLElement): string | null {
  const label = bubble.querySelector<HTMLElement>(SPEAKER)?.dataset.speaker?.trim() ?? "";
  if (label !== "") return label.replace(/:$/, "");
  const attribution = bubble.closest("[data-testid=user-message]")?.firstElementChild;
  return attribution instanceof HTMLElement && attribution.tagName === "SPAN" && !attribution.contains(bubble) ? (attribution.textContent?.trim() ?? null) : null;
}

/** The selected words of one bubble, read as they show (line breaks kept, controls left out). */
function selectedWords(bubble: HTMLElement, range: Range): string {
  const part = document.createRange();
  part.selectNodeContents(bubble);
  if (bubble.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
  if (bubble.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
  const holder = document.createElement("div");
  holder.append(part.cloneContents());
  for (const node of holder.querySelectorAll(NOT_WORDS)) node.remove();
  // Laid out off screen for its line breaks (innerText), then gone.
  holder.style.cssText = "position:fixed;left:-99999px;top:0;white-space:pre-wrap;";
  document.body.append(holder);
  const text = holder.innerText ?? holder.textContent ?? "";
  holder.remove();
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * The feed's copy handler (capture phase, on the scroller): when the selection takes in two or more
 * messages, the clipboard gets the transcript instead of the page's own text. Otherwise it does nothing.
 */
export function copyWithSpeakers(event: { readonly clipboardData: DataTransfer | null; readonly currentTarget: EventTarget; preventDefault(): void; stopPropagation(): void }): void {
  const root = event.currentTarget;
  const selection = typeof document.getSelection === "function" ? document.getSelection() : null;
  if (!(root instanceof HTMLElement) || selection === null || selection.isCollapsed || selection.rangeCount === 0 || event.clipboardData === null) return;
  const range = selection.getRangeAt(0);
  const bubbles = [...root.querySelectorAll<HTMLElement>(MESSAGE)].filter((bubble) => range.intersectsNode(bubble));
  if (bubbles.length < 2) return;
  const text = transcriptText(bubbles.map((bubble) => ({ speaker: speakerOf(bubble), text: selectedWords(bubble, range) })));
  if (text === "") return;
  event.preventDefault();
  event.stopPropagation();
  event.clipboardData.setData("text/plain", text);
}

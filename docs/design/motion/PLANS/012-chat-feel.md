# 012 — Chat feel: paced replies, arrivals, the typing hold, failed replies that name the fix

- **Status**: DONE except the unread divider (there is none in the chat to linger; see "Not done").
- **Files**: new `packages/bot-kit/src/chat/reveal.ts` (+ test), new `apps/bot-web/src/features/chat/pacedReply.ts`,
  `typingHold.ts` (+ test), `PendingRow.tsx`, `FailureCard.tsx` (+ test); `chat/rowMotion.ts` (+ test),
  `chat/MessageRows.tsx` (`ReplyMessage`), `chat/Feed.tsx` (three lines), `bot-ui/src/chat/FeedRows.tsx`
  (`PendingRow`), `bot-ui/src/styles/theme.css` (tokens), bot-kit `providerErrors.ts` and `feed.ts` (the
  error row's `action`), `bot-ui/src/chat/Cards.tsx` (`ErrorCard`).

## What a person sees

| Moment | Behaviour | Tokens |
| --- | --- | --- |
| A reply streams | Shown as a prefix that steps at most every 48 ms (144 ms past 1,500 characters: a long chat pays a style pass per step, measured), at a rate that clears any backlog in 0.7 s and never under 70 characters a second, always cut at a word's end, never inside a link, on a fence line, on a line of bare block marks or a table's header; open `**`, `*`, `_`, `~~` and inline code are closed at the cut. The rest shows at once when the stream ends | `--duration-stream-step`, `--duration-stream-step-long`, `--duration-stream-catch-up` |
| A slow device | Each long task (the browser's `longtask` entries) while a reply is paced doubles the step interval, up to 8x, and drops the word fade; a second without one halves it again. Measured at 4x CPU: pacing at the full rate added more than one long task a second on a long chat; with the back-off it adds none | — |
| New words | Each step's new words fade in over 240 ms on the ease-out: a veil in the bubble's own fill lies over them and fades out (WAAPI opacity, on the compositor), a few boxes per step that remove themselves; no element in the text, no layout change. Words on their own background (code, tables, mentions) show at once. Not CSS highlights: changing `CSS.highlights` every frame forced a full-document style pass per frame (about 45 ms at 1x CPU on a long chat) | `--duration-word-fade` |
| You send | Your bubble rises 16 px and grows from 0.9 at its bottom-end corner over 280 ms. Only for a send from this window (`row.local === "sending"`); one from elsewhere rises like any row | `--duration-arrive`, `--motion-send-rise`, `--motion-send-from` |
| The reply's first bubble | Grows from 0.94 at its top-start corner over 280 ms, streaming or not; later bubbles of the turn fade | `--duration-arrive`, `--motion-reply-from` |
| The typing hold | A new reply waits behind the pending row until that row has shown on its own for 500 ms (from its arrival, or from the reply before); rows after it wait with it, and the pending row stays while it holds one | `--duration-typing-hold` |
| The pending row | The Bot's mark alone, then its words after 2 s (a fade); a new label cross-fades over the old one (360 ms, opacity only) once the old one has been up 2.4 s | `--duration-typing-words`, `--duration-typing-dwell`, `--duration-typing-swap` |
| A failed reply | One action that fits the cause (sign in, switch model, see usage, check connection, try again) and one plain sentence (bot-kit `failureAction`, `failureWords`) | — |

Mirrored for RTL (transform origins). History loaded on open never animates or paces (the baseline is the
first live commit, `typingHold.ts` `arrivedLive`). Reduced motion: no pacing beyond the frame batching, no
word fade, arrivals fade only (the travel tokens are 0 and 1 there); the hold and the staging still run.

## What the layout must keep for this to hold

The motion reads no bubble class. It needs: the row wrapper's `data-row-key` and `data-row` (Feed), the
reply's `[data-find-text]` host inside the bubble element `ReplyMessage` puts its ref on (positioned, as the veil layer is `absolute inset-0` in it; the veils take its computed background), the pending row's
`data-testid="pending-row"` and `data-pending-words`, `data-chat-ready` on the chat (the staging's
`@starting-style` only applies under it), and the tokens above.

## Measured

`node scripts/qa/chat-feel-e2e.ts` (pacing and arrival recordings) and `node scripts/qa/frame-budget.mjs
--only stream-long` (a 5,000-character reply). Numbers are in the chat-feel unit report.

## Not done

The unread divider: the chat has none today (the "New messages" jump pill is not one), so there was nothing
to make linger. Building one needs T3's last-visit time per thread in the feed.

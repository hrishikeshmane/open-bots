# 21 - Streaming assistant text: why OpenBots' chat doesn't stream, and what we can do

*Research date: 2026-10-17. OpenBots at `build/v1` f6ef5ff. T3 is pinned at v0.0.46-nightly.20261012.3021
(`7b6d907574`). Upstream was checked read-only with `gh`: main at `13aa882c` (2026-10-17 17:24 UTC),
newest nightly v0.1.1-nightly.20261017.3272. This was a read-only review. No server was started and
no port was touched. Two unit suites ran green: `@open-bots/t3-adapter` (199 tests) and
`@open-bots/bot-ui` (40 tests).*

Paths starting with `apps/server`, `apps/web`, `packages/contracts` or `packages/client-runtime` are
under `vendor/t3code/`. Every other path is ours.

The owner's report: "our web UI does not have streaming when the agent is actually processing text"
(replies don't grow token by token the way they do in T3 Code's own web UI).

---

## 0. Summary

- **T3's web app has no token streaming in this version, and neither has any T3 client.** T3's v2
  orchestrator retired token delivery. `ResponseStreamingMode` is `"turn" | "paragraph"`, and a
  saved `"token"` is migrated to `"paragraph"`. On the server, a filter sits *in front of* the
  read model and lets assistant text through only at markdown-safe paragraph boundaries, at most
  once every 400 ms per item. T3 web then fades each new block in over 600 ms. That is all of
  T3's "streaming": a paragraph appears and fades in.
- **For Claude there is no streaming at all, in T3 web too.** That is upstream issue #17270.
  `ClaudeAdapterV2` drops every `text_delta`, so the text arrives with each completed content
  block's snapshot, already `streaming: false`. It is still open. PR #17278 (+385/-70) was closed
  unmerged on 10-11. Upstream main today still has zero `text_delta` references. Claude Bots are
  OpenBots' main path, so this is almost certainly what the owner sees.
- **OpenBots already uses exactly what T3's web uses.** It uses the same client-runtime atom family
  (`createEnvironmentThreadStateAtoms` over `orchestration.subscribeThread`), the same
  `turn-item.updated` events, and the same turn-item source with `streaming: true`. It renders the
  same way too: T3's incremental markdown parser (copied), T3's line-by-line code rendering
  (copied) and T3's 600 ms block fade (ported). We don't use a completed-only projection, we don't
  drop deltas, and we add no throttle beyond one render per animation frame. Codex Bots and the
  fake agent stream paragraph by paragraph today, exactly as T3 web does.
- **The owner's principle ("reuse T3 first") is already met.** No T3 stream or component carries
  finer text: the WS method list has no delta or raw-provider channel. There is nothing more of
  T3's to subscribe to or copy.
- **Recommendation:**
  1. Get #17270 fixed upstream. The draft is FOUNDATION "Upstream asks" 3. Reviving or filing it
     is the user's call (open-source policy). Once it lands, `npm run t3:bump` makes Claude Bots
     stream paragraphs with no OpenBots code. We only add a fixture test, about 0.5 day, plus the
     bump and a QA pass.
  2. Optional, only if the owner wants a word-by-word feel beyond T3 parity: a client-side paced
     reveal in bot-web. T3 has none to reuse. About 1.5-2 days. It helps Codex and fake today,
     and Claude only after (1).
  3. Not recommended: a launcher "tee" around the claude binary. It would be real Claude token
     streaming with no T3 change, but it puts a shim in the hardened Bot-session path, takes
     5-8 days plus security review, and becomes throwaway once (1) lands.

---

## 1. How T3's own web app streams assistant text

### 1.1 The wire: one subscription, whole-text snapshots, no delta events

- **Subscription.** T3 web reads a thread through client-runtime's
  `createEnvironmentThreadStateAtoms(connectionAtomRuntime).stateAtom(env, thread)`
  (`apps/web/src/state/threads.ts:24-27`, used by `components/ChatView.logic.ts:1120`). Underneath
  is `ORCHESTRATION_V2_WS_METHODS.subscribeThread` = `"orchestration.subscribeThread"`
  (`packages/contracts/src/orchestrationV2.ts:3253`, opened at
  `packages/client-runtime/src/state/threads.ts:798`).
- **Stream items** (`OrchestrationV2ThreadStreamItem`, orchestrationV2.ts:3467-3489):
  - `snapshot`: a projection. It is bounded for long threads.
  - `event`: `{ sequence, event: OrchestrationV2DomainEvent }`.
  - `synchronized`: marks the end of catch-up.
  - unknown events, which are skipped.
- **The events that carry text** (domain events, orchestrationV2.ts:1736-1873):
  - `turn-item.updated` with an `assistant_message`, `reasoning` or `proposed_plan` item. Each has
    `text`/`markdown` and `streaming: boolean` (:1482-1500).
  - `message.updated`, role `assistant`, with `streaming` (:1205-1218).
  - Every update carries the **whole text so far**. No event type is an append or delta. Codex
    sends `message.updated` only at completion: "Clients render streaming text from the turn item"
    (`apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts:3391-3393`).
- **The client reducer** applies every event in sequence order. There is no client-side debounce
  (`client-runtime/src/state/threads.ts:444-560`, `applyOrchestrationV2ProjectionEvent`).

### 1.2 The server pipeline: the throttle is upstream of the read model

```
provider adapter ──ProviderAdapterV2Event──▶ RunExecutionService
   makeAssistantStreamingFilter(responseStreamingMode)   ← drops/trims streaming text here
   └─▶ providerEventIngestor.ingestNormalized (persisted to the event store)
        └─▶ streamStoredEventsFrom ─▶ coalesceThreadLiveStream ─▶ WS subscribeThread
```

- **The mode** is read per project when a run starts (`RunExecutionService.ts:856-863`). The filter
  is applied to every provider event *before* ingest (`:1226-1259`).
- **The filter** is `apps/server/src/orchestration-v2/assistantStreaming.ts:92-128`. It handles
  assistant `message.updated` and assistant/reasoning `turn_item.updated`:
  - `streaming: false` passes untouched.
  - `turn` mode drops every streaming update.
  - `paragraph` mode delivers at most one update per item per 400 ms (`now - previous.at < 400`).
    The text is cut to `splitBufferedAssistantText(text).ready`. That split is the last blank
    line, closing fence, list-item start or top-level heading outside an open fence (:35-89),
    and a section title waits for its first content line. A partial line never leaks.
- **No token mode exists.**
  - `ResponseStreamingMode = Schema.Literals(["turn", "paragraph"])`
    (`packages/contracts/src/settings.ts:925`). The default is `"paragraph"` (:1123-1125).
  - The server decodes a persisted `"token"` as `"paragraph"`
    (`apps/server/src/serverSettings.ts:291-304`).
  - T3's settings copy says: paragraph = "Each paragraph or code block appears as soon as it is
    complete" (`apps/web/src/components/settings/SettingsPanels.tsx:185-188`).
  - Upstream main is the same (settings.ts:842 on `13aa882c`).
  - Why: every delivered update is persisted as a stored event, so token-level updates would mean
    one SQLite row per token per reply.
- **The WS coalescer** (`orchestration-v2/ThreadLiveEventCoalescer.ts:18-37`) only folds *running
  tool* updates (50 ms window). Assistant text passes through as stored.

### 1.3 Per provider, on the pinned server

| Provider (OpenBots instance) | What the adapter emits | What a client receives |
| --- | --- | --- |
| Claude (`claude-bots`) | Thinking deltas only. The `stream_event` branch handles `message_start`, thinking `content_block_start`, `thinking_delta` and `content_block_stop`, then `return`s (`Adapters/ClaudeAdapterV2.ts:6715-6760`). Text comes from each `assistant` snapshot, one per completed content block, with `streaming: false`. `includePartialMessages: true` (:1015) and `streamsAssistantText: true` (:257) are set but unused for text. | Nothing while a text block is written, then the whole block at once. Stop loses the unshown text (QA RC-04: a 2.4k-character block written over 5.45 s showed only "Thinking", then all at once). |
| Codex (`codex-bots`) | `item/agentMessage/delta` (:4208) → `makeProviderTextDeltaCoalescer` (:3351-3395) → `streaming: true` turn items. `flushTurn` completes buffered items on every turn end, interrupted or not. | Paragraph chunks, ≥400 ms apart. A Stop keeps what was written. |
| ACP (the fake agent, `fake`) | `agent_message_chunk` appended to a `streaming: true` item. | Paragraph chunks. The fake ends every `say` with `\n\n` so it isn't held behind a tool (FOUNDATION §7). |

**Recheck at the v0.6 V6 bump** (2026-10-19, pin v0.1.1-nightly.20261016.3190 and the newest
nightly v0.1.1-nightly.20261019.3348): still no Claude text streaming. #17270 is OPEN (last
updated 2026-10-08), #17278 stays closed, and `ClaudeAdapterV2.ts` (9,796 lines at the pin) has no
`text_delta`: its `stream_event` branch (:6983-7027) still handles only `message_start` and the
thinking `content_block_*` events. The M6 fixture (`claudeStreaming.test.ts`) passes against the new
contracts, so the bump that brings the fix still needs no OpenBots change.

**Upstream status** (read-only `gh`, 2026-10-17):
- #17270 is OPEN. A maintainer's triage confirms the root cause and that "Claude reply text doesn't
  stream in any mode right now".
- PR #17278 "fix(server): Claude replies stream while they are written" was CLOSED unmerged
  (2026-10-11).
- `ClaudeAdapterV2.ts` on main (9,230 lines) still has no `text_delta`. Today's commits to it
  (#20786 "a running Claude workflow member shows its answer so far", #19750) don't add it.

### 1.4 How T3 web renders in-progress text

- `AssistantTimelineRow` passes `isStreaming={row.message.streaming}` to `ChatMarkdown`
  (`apps/web/src/components/chat/MessagesTimeline.tsx:2833-2856`).
- `ChatMarkdown` parses the streaming text incrementally (`markdown-incremental.ts`). It keeps
  line-by-line code rendering while streaming (`ChatMarkdown.tsx:1095-1130`) and holds mermaid
  rendering until the reply settles.
- It sets `data-streaming` (:3455). `index.css:2015-2027` then fades each newly inserted block in:
  600 ms ease-out, opacity only, through `@starting-style`, only under
  `prefers-reduced-motion: no-preference`.
- There is no typewriter, smoothing or caret. Neither apps/web, apps/mobile, client-runtime nor
  shared has a reveal-pacing helper.
- Reasoning shows as a one-line "Thinking" preview in the work log (MessagesTimeline.tsx:5582-5740).

### 1.5 What the owner may have compared against

Read-only `ps` and file reads only. No connection was made.
- The user's T3 on 3773 runs `~/.t3/runtime/versions/0.0.46-nightly.20261012.3021/t3.bin`, the
  **same build as our pin**. A Claude thread there also lands whole per block, as #17270 describes.
- 3774 is a separate T3 install with its own state dir. It was not inspected: that
  directory is off-limits (AGENTS.md).
- The npm `t3` under mise is 0.0.32-nightly.20260730, which predates v2. Its bundle has an
  `enableAssistantStreaming` setting and a Claude `text_delta` path.
- So if the owner saw replies grow token by token, it was a pre-v2 T3 (or the other install), not
  this nightly. If they saw paragraphs appear, it was a Codex or ACP thread. OpenBots shows the
  same on Codex Bots and the fake agent.

---

## 2. What OpenBots subscribes to, and why no partial text shows

| Layer | T3 web | OpenBots | Same? |
| --- | --- | --- | --- |
| Subscription | `createEnvironmentThreadStateAtoms(...).stateAtom` | the same factory: `rt.core.threadState` (`packages/t3-adapter/src/runtime.ts:228`), read by `chatFamily` (`thread.ts:316-330`) | yes |
| Text source | turn items (`assistant_message.text`, `streaming`) | turn items: `toChatItem` maps `assistant_message` → `{ kind: "assistant", text, streaming }` (`chatView.ts:192-193`) from `projectQuestionHistory(projection)` rows (:502-509). Not `projection.messages`, which Codex fills only at completion. | yes |
| Dropped updates | none | none. The per-row cache keeps unchanged rows' identity, so only the streaming row changes (`chatView.ts:491-509`, `shareStructure`). `chatOutlineAtom` swallows text-only growth (`onlyStreamingTextChanged`, :457-483), but only the details panes read it. The chat reads `chatAtom`. | yes |
| Client throttle | React render per change | `useFrameAtomValue(t3.thread.chatAtom(...))` (`apps/bot-web/src/features/chat/useChat.ts:117`; `useFrameValue.ts`): at most one render per animation frame, as a transition. Server updates are ≥400 ms apart, so this never delays text. | effectively yes |
| Feed | assistant row inline | bot-kit `feed.ts:1049-1144`: inline assistant row, `streaming = item.streaming && !runSettled(runId)`, key `assistant:<itemId>`, stable across updates | yes |
| Markdown | `ChatMarkdown` incremental + per-line code + 600 ms block fade | `BotMarkdown` (`packages/bot-ui/src/markdown/BotMarkdown.tsx:284-322`) with T3's `markdown-incremental.ts` and `HighlightedCodeLines.tsx` (sync-manifest `copy`) and the same fade, ported as `motion-safe:` classes, never re-fading blocks it mounted with. The row fades in as a whole when it arrives streaming (`rowMotion.ts:155-171`). | yes |

So we don't get partial Claude text because T3 never produces any (#17270). We don't get finer
than paragraphs for any provider because T3 v2 delivers nothing finer. Nothing on our side drops,
throttles or hides streaming text, except two deliberate, narrow holds:
- **Quiet-token hold** (`feed.ts:1089`, `mayBecomeQuiet`): a streaming reply whose whole text so
  far could still become `NO_REPLY`-style waits, so the run may fold into "Nothing new".
- **Fenced cards** (`replyBlocks`, `feed.ts:1113`): an unclosed OpenBots card block (app request,
  routine proposal, handoff) is hidden until its fence closes. Ordinary code fences stream.

The "Writing" pending label (`packages/bot-kit/src/chat/steps.ts:298-311`) and the
`providerReportedAt` heuristic (`chatView.ts:409-425`) already cover Claude's silent text blocks
honestly.

**The shell and `latestVisibleMessage` are unrelated to chat streaming.** `shell.ts:99-101` maps
it to `lastMessage`, but T3 always sends `null` (FOUNDATION "Upstream asks" 1). It only costs the
roster its preview fetches (`fetchPreview`, `thread.ts:349-402`). The chat never reads message
text from the shell.

---

## 3. Can we get streaming with no T3 modification?

### 3.1 "Subscribe to the same stream T3's web uses, per open chat only": already the case

- **Per open chat.** The thread-state atom has `Atom.setIdleTTL(0)` (`client-runtime threads.ts:957`):
  the WS subscription closes when the chat unmounts. A resume cache keeps the last snapshot
  5 minutes (`THREAD_SNAPSHOT_IDLE_TTL_MS`, `threadRetention.ts:3`; resume family at `threads.ts:931-939`).
- **Memory.** One projection per open chat; text updates replace the item's text in place. Long
  threads open as a bounded window (`acceptBoundedSnapshot`, history paged with `loadEarlier`).
- **Reconnect.** `followStreamInEnvironment` resubscribes with `afterSequence`. The server replays
  up to 128 events (`THREAD_RESUME_MAX_REPLAY_EVENTS`, `apps/server/src/orchestration-v2/ThreadStream.ts:15`),
  else sends a fresh snapshot. Because every text event carries the whole text, a missed event
  loses nothing.
- **Approval-card invariants.** They are untouched, because streaming lands in the same projection
  the gates already read:
  - `checkApprovalDecision`, `checkCodexApproval`, `approvalsStopLeavesOpen`, `leftOpenRefusal` and
    `editGrantEnded` decide from `chatNow` (`thread.ts:469-473`, `toThreadChatView` of the registry's
    projection).
  - Cards are driven by runtime requests, not text.
  - Any future overlay (§4.4) must stay out of that projection and out of `ThreadChatView`.

There is no additional cost or risk here: nothing to add.

### 3.2 Is there a finer stream to tap? No

- `ORCHESTRATION_V2_WS_METHODS` (orchestrationV2.ts:3238-3254) has `subscribeThread`, `subscribeShell`,
  `subscribeArchivedShell` and RPCs.
- `WS_METHODS` (`packages/contracts/src/rpc.ts:372+`) subscribes to auth, install, scheduled tasks,
  PR refreshes and the like. Nothing exposes `OrchestrationV2RawProviderEvent` or unfiltered
  provider events.
- The `responseStreamingMode` setting is already at its finest value, `paragraph`. The launcher
  never sets it (no hits in `apps/openbots/src`).

### 3.3 Does #17270 block it?

- **Claude:** yes, completely. The partial text never leaves the adapter, so no client can show it.
  The one way around it without touching T3 is to read Claude's own stdout (§4.4).
- **Codex and ACP:** no. They already stream paragraphs to us.

### 3.4 Options

| Option | No T3 change? | Claude | Codex / fake | Reuses T3 | Cost | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| A. Upstream fix of #17270, then `t3:bump` | T3 changes upstream; we change nothing | paragraphs, Stop keeps text (if the fix does as asked) | unchanged | fully | ours ~0.5 d + bump/QA | **Do** (user decides on filing) |
| B. Client paced reveal (word-by-word within the chunks T3 sends) | yes | only after A (today a whole block would just type out late) | smoother | renderer and incremental parser stay T3's; the pacing is new (T3 has none) | 1.5-2 d | Optional |
| C. Launcher tee of `claude` stream-json via the instance's `binaryPath` | yes | real tokens | n/a | no | 5-8 d + security review, throwaway | Don't |
| D. Run Claude Bots through an ACP Claude agent | yes | paragraphs | n/a | partly | new dependency, redo the claude-bots hardening (verify suites, edit grants keyed to `claude-bots`, approval linking) | Don't |
| E. Change `responseStreamingMode` | yes | no effect | already finest | yes | 0 | No-op |

---

## 4. Implementation plan

### 4.1 Decision (from the evidence above)

Ship A on our side now (a fixture test and readiness), so the bump that brings the upstream fix
is a no-code change for Claude Bots. Ask the owner whether the T3-parity paragraph streaming is
enough. Do B only if they want a word-by-word feel. Record in PLAN.md that C and D were
considered and rejected, and why.

### 4.2 A: be ready for the upstream fix (≈0.5 day ours, plus the bump)

1. **Upstream.**
   - The issue-ready text is FOUNDATION "Upstream asks" 3. It matches the maintainer's own "Possible
     fix" on #17270: a second coalescer like `reasoningDeltas`, a stable item id
     `${message.id}:text:${index}` that the snapshot reuses, and the interrupted turn keeping its
     partial text.
   - Options: comment on #17270, or reopen or refile #17278. This is the user's decision (PLAN
     "Upstream T3 asks: draft, don't file").
2. **Fixture test** (`packages/bot-kit/src/chat/feed.test.ts`, with a hand-built stream in
   `packages/t3-adapter/src/testdata/claude-text-stream.json`):
   - Replay with `replayThreadStream` a `claude-bots` run: a `turn-item.updated` `assistant_message`
     with id `m1:text:0`, `streaming: true`, growing in three paragraphs; then the completed item
     with the same id, `streaming: false`; then `run.updated` completed.
   - Assert one assistant row, key `assistant:m1:text:0`, at every step.
   - Assert `streaming` true then false, `derivePendingStatus` "Writing" during, and the row object
     reused when only the text changed (`onlyStreamingTextChanged` true).
   - Add an interrupted variant: the last streamed text survives next to the "Stopped" chip.
3. **Duplicate guard (only if the upstream fix ships with mismatched ids).** The maintainer flags
   this risk: "the reply may render twice". T3 web would show it twice too, so first report it
   upstream. If we must guard, do it in `chatView.ts`, not the feed:
   - Drop a `streaming: true` assistant item when a completed assistant item of the same run and
     `providerTurnId` exists whose text starts with the streamed text.
   - Test it next to `chatView.test.ts`.
4. **After the bump** (`npm run t3:bump`): rerun the RC-04 steps on real Claude through the UI with a
   cheap model:
   - Sample the feed every 0.5 s. Expect ≥3 distinct lengths for a 5-paragraph reply.
   - Stop mid-reply and confirm the partial text stays.
   - Update FOUNDATION "Upstream asks" 3 and the `steps.ts:298-301` comment.

### 4.3 B (optional): paced reveal in bot-web (≈1.5-2 days)

The goal is that text T3 has already sent flows in word by word instead of popping in a
paragraph at a time. It is purely presentational. It never shows text the server hasn't sent, it
lags at most ~0.7 s, and it changes nothing in `ThreadChatView`, the feed rows, cards or the gates.

**Data flow (unchanged up to the row):**
`chatAtom` → `useFrameAtomValue` → bot-kit feed → `ReplyMessage` (`MessageRows.tsx`) →
`useRevealedText(row)` → `AssistantBody` / `BotMarkdown` with `text = revealed`.

**Files:**
- `packages/bot-kit/src/chat/reveal.ts` (new, pure, exported from `chat/index.ts`):
  - `nextReveal(state, { target, streaming, settled, nowMs })` → `{ shown, done }`.
  - Speed: the observed arrival rate (characters since the row was first seen ÷ elapsed time),
    clamped to 150-1500 chars/s, raised so that any backlog drains within 700 ms. Once the item is
    final, the backlog drains within 250 ms.
  - Snap to the full text when the run settles or is stopped, or when the target shrinks or stops
    being a prefix (a replaced text).
  - `safeRevealPrefix(text, n)`:
    - prose: cut at the last whitespace ≤ n and trim a dangling inline marker (`**`, `__`, a lone
      `` ` ``, an unclosed `[`) so emphasis never flashes raw;
    - inside a fence or a table: cut at the last newline (a whole line at a time), as T3's server
      split avoids partial lines.
- `apps/bot-web/src/features/chat/useRevealedText.ts` (new):
  - One `requestAnimationFrame` loop per row, running only while `shown < target`.
  - State in a module `Map` keyed by row key, so remounts don't replay.
  - First mount shows the current text whole: no replay after a reload or a chat switch, and an
    item that was never `streaming` is never paced.
  - The rule mirrors BotMarkdown's `settled`.
- `MessageRows.tsx` `ReplyMessage`:
  - Pass the revealed text, and keep `streaming` true until the reveal is done, so actions,
    `OutFileCards` and the incremental parser behave as they do now.
  - A text part followed by a card of the same reply shows whole (otherwise a card would appear
    above text still typing).
- `BotMarkdown`: a `fade={false}` prop while pacing. The per-block opacity fade would double the
  motion.

**Reconcile with the final message:** the row key is the item id, which is stable from the first
streamed update to the completed item (Codex, ACP, and A's upstream fix). When `streaming` turns
false the reveal drains within 250 ms, then actions and file cards appear. On Stop, a failure or
a settled run, it snaps to full at once.

**Reduced motion:** with `prefers-reduced-motion: reduce` there is no pacing. Chunks appear as
they arrive, exactly today's behavior, and today's fade is `motion-safe` so it is off too. The
same snap applies:
- to a hidden tab (rAF pauses; on return it snaps);
- while chat find is open (`useChatFind`'s MutationObserver rescans on every mutation:
  `find/useChatFind.ts:170`).

**Risks to check:**
- Per-frame growth means up to 60 renders/s of one row instead of ~2.5/s. The block memo means
  only the last block re-parses, but rerun the long-chat perf traces (`~/opne-bots-dev/qa/perf-chat`
  method). Cap at 30 Hz if a phone trace drops frames.
- Scroll-follow on growth (`Feed.tsx:640`) fires per frame: check it stays a single
  measure-then-write per frame.
- Copy, quote and search read `row.text`, not the revealed text. That is fine: actions stay hidden
  until the reveal is done.

**Tests:**
- `reveal.test.ts`:
  - monotonic, never past the target;
  - speed clamps, backlog bound, final drain ≤250 ms, snap on settle or stop, reset on a
    non-prefix target;
  - `safeRevealPrefix` on the BotMarkdown samples: every cut renders with no stray markers, and
    fences and tables move a line at a time.
- `useRevealedText.test.tsx` (fake rAF and clock):
  - a mount mid-stream shows the full text;
  - growth animates;
  - reduced motion shows the target;
  - an unmount and remount doesn't replay;
  - a key change resets.
- `Feed.render.test.tsx`: a paced row re-renders only itself, and other rows keep their elements.
- `BotMarkdown.test.tsx`: extend "every streamed prefix" to word-boundary prefixes cut by
  `safeRevealPrefix`.
- e2e on the fake provider (`scripts/qa/`, preview build, throwaway browser): a 3-paragraph `say`
  shows ≥10 distinct DOM text lengths with motion on, and only chunk steps with
  `prefers-reduced-motion` emulated. Both themes, phone and desktop.

### 4.4 C (not recommended): a tee around Claude's stdout

This is the only way to show Claude tokens on the pinned T3, so here is the design and its cost.

- **Design.**
  - The launcher points the `claude-bots` instance's `binaryPath` (passed to the SDK as
    `pathToClaudeCodeExecutable`, ClaudeAdapterV2.ts:1048) at a launcher-owned shim.
  - The shim spawns the native claude with the same argv, env and stdio. It forwards every stdout
    byte first and unchanged, then parses root `stream_event` lines (`message_start`, text
    `content_block_start/delta/stop`, `parent_tool_use_id: null`) into a bounded per-session
    buffer: current block only, ≤64 KB, dropped on backpressure.
  - The control API serves that buffer as SSE (`GET /v1/bots/stream?thread=`, bearer, loopback, one
    per open chat while a run is live). It is keyed by the session id from `--session-id`/`--resume`
    and matched to the thread's `providerThreads[].nativeThreadRef`.
  - bot-web keeps it in a separate atom and renders a draft row after the live run's last item.
    The draft is dropped when T3's completed `assistant_message` of that run lands with a text
    starting with the draft.
- **Costs and risks.**
  - A new process in every Bot session's tree, in the hardened path: argv, signals, sandbox PATH
    (FOUNDATION §5a), `verify:mcp-pins` and `verify:bots-offline`, which insist on the native
    binary. The instance-match check (`hasBotsProviderInstance`) and Set up would have to own
    `binaryPath`.
  - A second data channel carrying Bot text with its own auth, reconnect and memory rules.
  - The reconcile is a heuristic: T3's item ids come from the snapshot's uuid, not the stream's ids.
  - The draft must never reach `ThreadChatView`, or the gates (§3.1) would read text T3 doesn't have.
  - It breaks on any Claude stream-json change and is throwaway once A lands.

### 4.5 Effort

| Work | Days |
| --- | --- |
| A: fixture tests and readiness (+ optional duplicate guard) | 0.5 (+0.25) |
| A: `t3:bump` once upstream merges, plus the real-Claude RC-04 recheck | 0.5-1 |
| B: pacing (bot-kit), hook and wiring (bot-web), tests, perf, motion review | 1.5-2 |
| C: shim, control API stream, overlay, reconcile, verify-suite updates, security review | 5-8 + review rounds |

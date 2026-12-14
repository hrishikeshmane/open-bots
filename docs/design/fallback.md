# Fallback models

Status: design, the pure data layer (`packages/bot-kit/src/fallback`) and its input measured on the
fake agent (below, "Measured on the fake agent"). Nothing switches yet:
unit shell-s4 ships the row's component but shows no Fallback row until the switch exists. The numbered list at the end is the
rest, sized.

## Goal

When a Bot's model can't answer a turn because of its plan or its provider, another model the owner
already set up answers it, the chat says so in one line, and the chat moves back once the first model
can answer again. It never hides a problem the owner has to fix: a refused model, a Stop, a safety
block, a chat that is too long.

T3 has a single `fallbackModelSelection` (contracts `settings.ts`). It only seeds a NEW thread when
the default model's usage window is already spent (shared `usageLimits.ts`
`resolveNewThreadModelSelection`). It never acts on a turn that failed. We keep its rule that a
fallback must be enabled, installed, signed in and not spent itself, and we add the per-Bot list,
the per-chat override, and the switch after a failed turn.

## Data shape

```ts
type BotFallback =
  | { kind: "automatic" }                               // not set: other ready providers' default models
  | { kind: "none" }                                    // never switch
  | { kind: "list"; models: ReadonlyArray<ModelRef> };  // 1..5, distinct, never the Bot's own model
type ChatFallback = { kind: "same-as-bot" } | BotFallback;
```

`ModelRef` is `@open-bots/t3-adapter/types` (`instanceId`, `model`, `options?`). A list entry keeps
its own options (its effort). Automatic picks send none ("Default effort"): option ids differ
between providers. Identity is `instanceId` + `model`; options never make two entries distinct.

The module is pure, with type-only imports, so the launcher can load it under Node type stripping
as it loads `bot-kit/limits`. Its header lists the exports.

## Storage

Bot-level, in `BotState` (`packages/bot-kit/src/domain/botState.ts`), optional and never
defaulted, like `knownDestinations`: a state without it encodes without it, so a launcher that
predates the field keeps accepting every write that doesn't set it (its validator refuses unknown
keys). Absent means Automatic, so `encodeBotFallback` returns `undefined` for Automatic.

```ts
// botState.ts, next to knownDestinations
fallback: Schema.optional(StoredBotFallback),
chatFallbacks: Schema.optional(Schema.Record(ThreadId, StoredChatFallback).check(maxKeys(256))),
// StoredBotFallback = { kind: "none" } | { kind: "list"; models: ModelRef[1..5], unique by instanceId+model }
// StoredChatFallback = StoredBotFallback | { kind: "automatic" }   (absent key = same as the Bot)
```

The per-chat override sits in the same state, keyed by thread id, because the T3 thread has no
field for it and the launcher must read it without a browser. A chat with no entry follows the Bot.
Both fields are `admin` (the computer), like `providerInstanceId` and `model`: not in
`stateScope.mjs` `DEVICE_KEYS`.

Runtime state (the active switch per chat, models that failed lately, hops per run) is the
launcher's own file, `<state>/control/fallback/ledger.json`, never BotState: it changes on every
failure and is not the owner's choice.

## Where the decision lives: the launcher

The launcher sees every Bot's turns: routines, channel chats (Slack, Telegram) and handoffs run
when no browser is open. It already holds an `orchestration:operate` session, watches runs
(`control/codexTurnFailures.mjs`, `rulesAnswerer.mjs` through the script client's `watchShell`), and
owns the cap ledger, so a fallback turn can be counted where the cap is enforced. It is also one
decider: two open clients (a phone and a desktop) would each retry the same failed turn.

The adapter only sees turns while a client is open, so a routine that fails at 3 AM would stay
failed. It would also need a lock between clients. Its one advantage is speed: it sees the
failure on the stream at once. The launcher matches that with `watchShell` (a push, not a 30 s
poll). Its costs: the switch code is `.mjs` loading this module through `kit.mjs`, and the
launcher must read server providers and the failed run's items itself.

Model changes still go through T3's thread metadata (`thread.model-selection.set`, the script
client's `setThreadModel`, the same command the adapter's `setModel` sends). Across providers,
T3's context handoff ("Recovered context") carries the conversation to the new provider.

## Failure classification: named causes only

The input is `fallbackCause(ProviderFailure)` (`packages/bot-kit/src/chat/providerErrors.ts`). It
reads the same failure the card reads (`failureAction`) and shares its patterns, but it has no
fall-through: the card's "Try again" is offered for any failure a retry might get past, and the
fallback switches only for a class it can name (D128).

When the API answered with a status (T3's `api_error_<status>`, or Claude Code's own
"API Error: <status>" at the start of its words), the status alone decides; words beside it never
do, since a 400 or a 422 is the request itself and would be sent, and billed, again on the fallback.
Only with no status (an ACP agent's -32603) do the provider's own words decide.

| `fallbackCause` | With a status | With no status | Reason |
|---|---|---|---|
| `usage-limit` | 429; a 400 saying "credit balance is too low" (the Anthropic API's empty prepaid balance) | T3's `usage_limit` class, or the provider's words for a usage, plan or rate limit | `usage-limit` |
| `signed-out` | 401, 403 (after the refused-model check) | ACP's auth_required (-32000), the server's exact "Claude could not authenticate", "not logged in", an expired token | `signed-out` |
| `overloaded` | 502, 503, 504, 529 | "Overloaded", `overloaded_error`, "Service Unavailable" (never a name like `overloaded.txt`) | `provider-down` |
| `network` | none | T3's `transport_error`, or the words of a connection that dropped or was refused | `provider-down` |
| null | any other status (400, 404, 422, 500…) | a refused model, T3's own refusals, a prompt too long, an image error, a spent budget, and every failure whose words name nothing | **no switch** |

**An unnamed failure never switches.** An ACP agent reports any error it doesn't otherwise name as
-32603, so T3 records it as `provider_error` with no status, and the card reads it as `retry`. That
can be a failure the same message meets on every model (a content refusal sent as an error, a bug
in the agent). Switching on it would walk every candidate and bill each. T3's `retryable: true`
alone is not a name either. A plain 500 is the API's catch-all and does not switch.

**A refused model does not switch.** It is a provider failure before the turn did anything, but it
is a setup fault that will meet every later turn too. A silent switch would hide that the Bot's
saved model is wrong, which breaks §5's "never a silent switch". The model card already offers a
one-click switch, so the card wins.

**Measured on the fake agent** (`scripts/qa/fallback-probe.ts`, 12/12, 2026-12-14). Each `/fail
<cause>` fails at once with nothing done, and T3 records the same thing for each:
the run is `failed`, the items are `[user, error]` (so `turnDidWork` is false), the failure class is
`provider_error` and `resetAt` is null. Code and message per cause, and what the decision does
with them:

| `/fail` | code, message | `failureAction` (card) | `fallbackCause` | `shouldFallBack` |
|---|---|---|---|---|
| `usage` | -32603 "Claude AI usage limit reached." | `see-usage` | `usage-limit` | switch, `usage-limit` |
| `network` | -32603 "API Error: Connection error." | `check-connection` | `network` | switch, `provider-down` |
| `auth` | -32000 "Authentication required" | `sign-in` | `signed-out` | switch, `signed-out` |
| `overloaded` | -32603 "API Error: 529 {…overloaded_error…}" | `retry` | `overloaded` | switch, `provider-down` |
| `model` | -32603 "API Error (…): 400 The provided model identifier is invalid." | `switch-model` | null | no |
| (none) | -32603 "Fake agent: scripted failure" | `retry` | null | no |

A usage limit from an ACP agent carries no reset time, so going back waits `USAGE_PROBE_MS`.

**Retries first.** By the time T3 marks a run failed, the provider's own retries are done: Claude
retries an API error about ten times, Codex five. The launcher adds no retry on the same model.

## The exact rules

It switches only when all of these hold:

1. `fallbackCause` names the failure (the table above);
2. the run did nothing (`turnDidWork` is false): no tool, command, file change, search, subagent,
   approval, question, plan or todo item, no assistant text. An item kind it doesn't know counts as
   work: when unsure, it never switches. Reasoning alone is not work, since it has no effect;
3. it wasn't stopped (`cancelled`: Stop, interrupted, cancelled runs);
4. the chat's effective fallback (`effectiveFallback(chat, bot)`) is not None and yields a
   candidate (`fallbackCandidates`);
5. this run hasn't switched `MAX_FALLBACK_HOPS` (2) times already. Every failed attempt waits out
   the provider's retries, so a longer walk could keep a chat busy for many minutes.

It never switches: mid-turn after any work (repeating work could send an email twice); on Stop; on
a safety block or a chat too long for the model (`prompt_too_long`): `fallbackCause` names
neither, or the provider's words arrive as assistant text, which counts as work; on a tool's own
failure (the turn has a tool item, and a tool failure never fails the run); on a refused model; on
a failure nothing names.

Candidates (`fallbackCandidates`), in order:

- **List**: its models in the owner's order.
- **Automatic**: each other ready instance's default model (`isDefault`, else its first model).
  A different provider (driver) comes first, since it is least likely to share the outage, then
  the same driver on another sign-in.
- Always skipped: an instance not in `ready` (Bots instances only: `useBotProviderChoices` today,
  `providerAllowed` in the launcher; signed in, enabled, not spent); a model the instance no longer
  lists; the model that failed; a model that failed in the last 10 minutes (`FAILED_SKIP_MS`); repeats.
- **Usage limit or signed out**: never the same sign-in, so never another model on the same
  instance and never another instance with the same `signInKeyOf` (same driver, same login or same
  home folder). Two sign-ins of one subscription share its limit, and moving to one evades the
  plan's terms. A pay-per-use key on the same driver is another sign-in and is allowed.
- **Provider down**: another model on the same instance is allowed (an overloaded model, a
  sibling that answers).

Going back (`shouldGoBack`), checked by the launcher on a timer while the chat is idle, never
mid-turn:

- usage limit: at the reset time the error carried (`resetAt`), or after `USAGE_PROBE_MS` (1 h) when
  none came, and only once the first model's provider is ready;
- signed out: once its provider reports signed in again;
- provider down: 10 minutes after the switch, if the provider is ready.

A probe that fails the same way again moves the chat back to the fallback silently, in the same
episode: one line per switch, not one per probe.

## The cap on automatic work

A fallback turn is the automatic work it replaces. It is not a new run. The launcher sends the retry
with a fixed message id, `fallback:<failed message id>:<hop>`, so a launcher restart replays it
rather than sending it twice. The limits ledger counts it under the failed run's fire key: the run
count stays one, and its tokens are added to the day's weighted tokens. A routine's retry is not
sent when the limit has paused the Bot since the failed run started: the cap wins, and the routine
shows failed as it does today. The owner's own messages are never capped, and that does not change.

## What the chat shows

One line when it switches, and one when it comes back (`fallbackNotice`), in our words:

- "Claude reached its usage limit until Thu 9:00 AM, so Codex (GPT-5.5) answered."
- "Claude is signed out, so Codex (GPT-5.5) answered. Sign in again to switch back."
- "Claude couldn't answer just now, so Codex (GPT-5.5) answered."
- Same provider: "Claude Opus 5 couldn't answer just now, so Claude Sonnet 5 answered."
- "Back on Claude (Claude Opus 5)."

The failed run and its retry read as one exchange: the feed folds the retry's repeated user message
into the first, puts the switch line between that message and the answer, and drops the failed
run's error card when the retry answered. If the retry fails too, the last failure's card shows.

## Cost

Each switch adds at most two extra turns for one message, and the earlier attempts failed before
doing anything, so they cost close to nothing. The fallback model's sign-in pays for its answer.
The chat then stays on it until it goes back, so later turns are billed there too. That is why the
switch line says who answered. With Automatic, that is a provider the owner set up for Bots, never
one only found on this computer (§5).

## What ships in this unit

- This doc.
- `packages/bot-kit/src/fallback/index.ts` and its tests: the shape, lenient decode, labels, the
  decision, candidates, going back, notices.
- The Fallback row's component (`BotModelPicker` `role="fallback"`: `fallbackLabel`, marked "not
  active yet"), hidden: `SHOW_FALLBACK_ROW` in `apps/bot-web/src/features/bots/BotModelPicker.tsx`
  is false, so no row that does nothing is shown. Nothing is stored.

## The rest, sized

1. **S · BotState fields.** `packages/bot-kit/src/domain/botState.ts`: `fallback`, `chatFallbacks` as
   in Storage (Effect schemas over `ModelRef`). `apps/openbots/src/control/botState.mjs`:
   `TOP_LEVEL_KEYS`, `FIELDS`, `OPTIONAL`, each list entry's `instanceId` through `providerAllowed`
   (stored values kept, as for `providerInstanceId`). Tests in both.
2. **S · Kit entry.** `apps/openbots/src/kit.mjs` `KIT_ENTRIES["bot-kit/fallback"]` and
   `["bot-kit/chat/providerErrors"]`, plus the release kit bundle list. Done in part: the decision
   takes `fallbackCause`'s `FallbackCause` (D128's narrowing).
3. **S · Fallback ledger.** New `apps/openbots/src/fallback/store.mjs`: per-thread episode
   (`from`, `to`, `reason`, `at`, `until`), failed models with times (pruned after 10 min), hops per
   run. Written atomically like `limits/store.mjs`.
4. **L · The switch worker.** New `apps/openbots/src/fallback/service.mjs`, started beside the limits
   worker in `control/server.mjs`. `watchShell` on Bot projects. When a run turns failed, it reads
   the projection: run items → `turnDidWork`, error item → `ProviderFailure` → `fallbackCause` →
   `shouldFallBack`. Ready instances come from the server's providers, with `signInKeyOf`. Then
   `fallbackCandidates` → `setThreadModel` → `deliver` the failed message (text and attachments)
   with id `fallback:<id>:<hop>`, and the episode is recorded. A timer runs `shouldGoBack` and
   `setThreadModel` back on idle chats. Script client: a provider read if missing
   (`packages/t3-adapter/src/script.ts`).
5. **M · The cap.** `packages/t3-adapter/src/routineRuns.ts` (`scheduledTaskIdOfMessageId` reads
   through the `fallback:` prefix), `packages/bot-kit/src/limits/index.ts` `observeBot` (same fire
   key, tokens added), `routines/outcome.ts` (the retry's reply is the routine's). In
   `apps/openbots/src/limits/service.mjs`, the paused check before a routine retry.
6. **S · Control API.** `GET /v1/bots/:bot/fallback` (episodes for the feed) in
   `apps/openbots/src/control/server.mjs`, and its client in `packages/bot-kit/src/control`.
7. **M · Feed lines.** `packages/bot-kit/src/chat/feed.ts`: fold the `fallback:` user message,
   the switch and back rows, the failed card dropped after a good retry. Row rendering in
   `apps/bot-web/src/features/chat` (a notice row from bot-ui).
8. **M · Settings rows active.** The chat row (Same as {Bot} / Automatic / None / a list) and
   the Bot's ordered list (up to five, reorder, the model picker to add) in the Bot panel
   (`apps/bot-web/src/features/bots`), saved through the state PUT. Turn `SHOW_FALLBACK_ROW` on (and the Bot panel's rows) and drop
   "not active yet".
9. **S · Channels and handoffs follow the retry.** `packages/t3-adapter/src/delivery.ts`
   `runOfMessage` and `apps/openbots/src/channels/service.mjs`: a delivery waiting on a failed run
   follows its `fallback:` retry and relays that answer.
10. **M · QA.** The fake already fails before any output in every way the table names (`/fail usage`,
    `network`, `auth`, `overloaded`, `model`; `scripts/qa/fallback-probe.ts` reads them through the decision), and
    `scripts/qa/model-picker-e2e.ts` shows how to add a second fake instance (`scripts/qa`). An e2e test checks the switch
    line, the retry's answer, the back line after the reset, and the cap counted once.

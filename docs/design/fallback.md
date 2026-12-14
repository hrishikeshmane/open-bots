# Fallback models

Status: design, the pure decision (`packages/bot-kit/src/fallback`: classify, pick next, one hop,
the cap, going back, the notice) and the launcher's switch ledger
(`apps/openbots/src/limits/fallbackLedger.mjs`), each tested, and the input measured on the fake agent
(below). Nothing switches yet: no worker calls them, and the Bot panel shows no Fallback row
(`SHOW_FALLBACK_ROW` is false) until the switch is whole and tested (D42). "The rest, sized" at the
end is exactly what is left.

## Goal

When a Bot's model can't answer a message for a named reason (its usage or rate limit, a
sign-out, an overload, the network), the next model the owner picked answers that one message, and
the chat says so once, in plain words. The next message goes to the Bot's own model again. It never
hides a problem the owner has to fix: a refused model, a Stop, a safety block, a chat that is too
long, a failure nobody can name.

It is off until the owner picks a fallback model. It never answers on a model the owner did not
pick, and never on a provider the owner is not signed in to.

T3 has a single `fallbackModelSelection` (contracts `settings.ts`). It only seeds a NEW thread when
the default model's usage window is already spent (shared `usageLimits.ts`
`resolveNewThreadModelSelection`). It never acts on a turn that failed. We keep its rule that a
fallback must be enabled, installed, signed in and not spent itself, and we add the per-Bot list,
the per-chat override, and the switch after a failed turn.

## Data shape

```ts
type BotFallback =
  | { kind: "none" }                                    // the default (nothing set): never switch
  | { kind: "list"; models: ReadonlyArray<ModelRef> };  // 1..5 the owner picked, distinct, never the Bot's own model
type ChatFallback = { kind: "same-as-bot" } | BotFallback;
```

There is no "automatic" choice (an earlier draft had one: other providers' default models). The
owner's rule is that a fallback never answers on a model they did not pick; a stored
`{ kind: "automatic" }` reads as None.

`ModelRef` is `@open-bots/t3-adapter/types` (`instanceId`, `model`, `options?`). A list entry keeps
its own options (its effort). Identity is `instanceId` + `model`; options never make two entries
distinct.

The module is pure. Its one value import, `chat/providerErrors.ts`, imports nothing, so the launcher
can load it under Node type stripping as it loads `bot-kit/limits` (checked: `import()` of the
`.ts` file in Node runs `planFallback`). Its header lists the exports.

## Storage

Bot-level, in `BotState` (`packages/bot-kit/src/domain/botState.ts`), optional and never
defaulted, like `knownDestinations`: a state without it encodes without it, so a launcher that
predates the field keeps accepting every write that doesn't set it (its validator refuses unknown
keys). Absent means None, so `encodeBotFallback` returns `undefined` for None and for an emptied list.

```ts
// botState.ts, next to knownDestinations (NOT BUILT)
fallback: Schema.optional(StoredBotFallback),
chatFallbacks: Schema.optional(Schema.Record(ThreadId, StoredChatFallback).check(maxKeys(256))),
// StoredBotFallback = { kind: "list"; models: ModelRef[1..5], unique by instanceId+model }
// StoredChatFallback = { kind: "none" } | StoredBotFallback   (absent key = same as the Bot)
```

The per-chat override sits in the same state, keyed by thread id, because the T3 thread has no
field for it and the launcher must read it without a browser. A chat with no entry follows the Bot.
Both fields are `admin` (the computer), like `providerInstanceId` and `model`: not in
`stateScope.mjs` `DEVICE_KEYS`.

The switches the launcher made are its own file, never BotState: `<state>/control/limits/fallback.json`
(`fallbackLedger.mjs`, built). One record per switch: Bot, chat, the failed message's id, the
retry's id, from, to, reason, cause, when, the reset if one came. Kept a week, at most 1,000. It is
the owner's readable ledger (`fallbackSwitchesOf`) and the plan's memory: a second record for the
same message is refused, and a file that can't be read whole is never replaced and stops the
switch (`FallbackLedgerError`), since it could no longer tell whether a message already switched.
control/ is denied to Bots, so no Bot lifts its own cap.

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

## The exact rules (`planFallback`, built)

For one finished run of a chat, in this order; the first that fails says why it stays:

1. the run failed (`not-failed` otherwise), and was not stopped (`stopped`: interrupted, cancelled);
2. its message is not itself a fallback's retry (`is-retry`): one hop per message
   (`MAX_FALLBACK_HOPS` is 1). If the fallback fails too, its failure card shows;
3. the chat's effective fallback (`effectiveFallback(chat, bot)`) is a list (`off`);
4. `fallbackCause` names the failure (`unnamed`; the table above);
5. the run did nothing (`did-work`; `turnDidWork`): no tool, command, file change, search, subagent,
   approval, question, plan or todo item, no assistant text. An item kind it doesn't know counts as
   work: when unsure, it never switches. Reasoning alone is not work, since it has no effect;
6. this message never switched (`already-switched`; the ledger), so a restart that looks at the
   same failed run again sends nothing;
7. the chat switched fewer than `MAX_SWITCHES_PER_HOUR` (3) times in the last hour (`cap`);
8. a picked model is usable (`no-candidate`; `fallbackCandidates`).

Then it switches to the first candidate and sends the failed message again with two fixed ids:
message `fallback:<failed message id>` (`fallbackRetryId`) and command
`fallback-command:<failed message id>` (`fallbackRetryCommandId`). Both matter. Measured on two fake
instances (`scripts/qa/fallback-mechanics-probe.ts`, 5/5, 2026-12-14): T3 replays a command it
already accepted by its command id only. The same command sent again adds no run, but a NEW command
with the same message id is a second run, so the message would be answered twice. The same run
also showed the rest of the mechanics working: `setThreadModel` to the other instance, then the
retry, ran on it and answered (T3 adds its context `handoff` item), and moving back sent the next
message to the first instance.

It never switches mid-turn after any work: repeating it could send an email twice or say half an
answer twice. Proven on the fake agent (`fallback-probe`, measured): text then a usage limit, and a
command then an overload, both record the work item before the error, and the plan says `did-work`.
So a switch never replays a tool call that already ran, because it never switches after one.

Candidates (`fallbackCandidates`), in order:

- **List**: its models in the owner's order. **None** tries nothing.
- Always skipped: an instance not in `ready` (Bots instances only: `useBotProviderChoices` today,
  `providerAllowed` in the launcher; signed in, enabled, not spent), so never a provider the owner
  is not signed in to; a model the instance no longer lists; the model that failed; a model that
  failed in the last 10 minutes (`FAILED_SKIP_MS`); repeats.
- **Usage limit or signed out**: never the same sign-in, so never another model on the same
  instance and never another instance with the same `signInKeyOf` (same driver, same login or same
  home folder). Two sign-ins of one subscription share its limit, and moving to one evades the
  plan's terms. A pay-per-use key on the same driver is another sign-in and is allowed.
- **Provider down** (overloaded, the network): another model on the same instance is allowed (an
  overloaded model, a sibling that answers).

Going back (`shouldGoBack`, built): a switch is for one message. Once the fallback has answered and
the chat is idle, the chat's model is set back to the Bot's own, so the next message goes there. If
that fails the same way, it switches again, within the cap. Two exceptions keep the chat on the
fallback so it does not knock on a door it knows is shut: a usage limit before the reset time the
error named, and an own model whose provider is not ready (signed out). An ACP agent's usage limit
names no reset, so the next message tries the own model again.

## The cap on automatic work

Two caps. The fallback's own: at most `MAX_SWITCHES_PER_HOUR` (3) switches per chat per hour and
one per message (built, in `planFallback`). And the limits ledger's: a fallback turn is the
automatic work it replaces, not a new run. It counts under the failed run's fire key: the run count
stays one, and its tokens are added to the day's weighted tokens. A routine's retry is not sent
when the limit has paused the Bot since the failed run started: the cap wins, and the routine shows
failed as it does today (not built). The owner's own messages are never capped by the limits, and
that does not change; the fallback's hourly cap does apply to them.

## Where else a Bot answers

- **Routines** (scheduled, event, the brief and check-ins): same rule, through the same worker
  (it watches every chat). Their retry is counted as above.
- **Slack and Telegram chats**: same rule. The relay must follow the retry (`fallback:` id) and
  relay its answer, once (step 9). Until that is built, the switch must not run for channel chats,
  or the person in Slack would get the failure and never the answer.
- **Handoffs: left out.** A handoff chat's runs are handoff-class (`handoffs/origin.ts`), which is
  what keeps a saved rule from answering their cards. A retry is a new message with another id;
  nobody has proven that the class survives it, and a retry that read as attended could let a rule
  answer a card the owner never saw. Left out until a test shows the class holds.
- **Group chats: left out**, for the same reason (every seat run is handoff-class) and because a
  seat answering on another model changes who speaks in the room without the room seeing it.

## What the chat shows

One line where it happened (`fallbackNotice`, built), once, as a note and never as an error:

- "Claude Sonnet 5.5 could not answer (usage limit until 3:40 PM). Claude Opus 5.5 answered this one."
- "Claude Sonnet 5.5 could not answer (signed out). GPT-5.5 answered this one."
- "… (overloaded) …", "… (no connection) …"

The models are named as the picker names them. There is no "back on" line: the notice says "this
one", and the next answer simply comes from the Bot's own model. The failed run and its retry read
as one exchange: the feed folds the retry's repeated user message into the first, puts the note
between that message and the answer, and drops the failed run's error card when the retry answered.
If the retry fails too, its failure card shows (not built).

## Cost

Each switch adds one extra turn for one message, and the failed attempt failed before doing
anything, so it costs close to nothing. The fallback model's sign-in pays for its answer, which is
why the note says who answered. A chat can switch at most three times an hour.

## What ships so far

- This doc.
- `packages/bot-kit/src/chat/providerErrors.ts` `fallbackCause` (named causes only; PR #107).
- `packages/bot-kit/src/fallback/index.ts` and its tests: the shape (None by default), lenient
  decode, labels, the decision, candidates, `planFallback` (one hop, never twice, the hourly cap),
  going back, the notice. Each of the plan's guards fails a test when removed (measured).
- `apps/openbots/src/limits/fallbackLedger.mjs` and `test/fallbackLedger.test.mjs`: the ledger.
- `scripts/qa/fallback-probe.ts`: every cause, the plan, and work-before-failure on the fake agent.
- The Fallback row's component (`BotModelPicker` `role="fallback"`, reads "None"), hidden:
  `SHOW_FALLBACK_ROW` is false.

## The rest, sized

Each step below is NOT built.

1. **S · BotState fields.** `packages/bot-kit/src/domain/botState.ts`: `fallback`, `chatFallbacks` as
   in Storage (Effect schemas over `ModelRef`). `apps/openbots/src/control/botState.mjs`:
   `TOP_LEVEL_KEYS`, `FIELDS`, `OPTIONAL`, each list entry's `instanceId` through `providerAllowed`
   (stored values kept, as for `providerInstanceId`). Tests in both.
2. **S · Kit entry.** `apps/openbots/src/kit.mjs` `KIT_ENTRIES["bot-kit/fallback"]` and
   `["bot-kit/chat/providerErrors"]`, plus the release kit bundle list. Done in part: the decision
   takes `fallbackCause`'s `FallbackCause` (D128's narrowing).
3. **Built (not wired) · Fallback ledger.** `apps/openbots/src/limits/fallbackLedger.mjs` (above). Left: the
   models that failed lately (`failedAt`) can be read from its records' `from` and `at`.
4. **L · The switch worker.** New `apps/openbots/src/fallback/service.mjs`, started beside the limits
   worker in `control/server.mjs`. `watchShell` on Bot projects. When a run turns failed, it reads
   the chat (`threadChat`, not `thread`: the probe's lesson): the run, its items and its error item
   → `planFallback` with the ledger's records. Ready instances come from the server's providers, with
   `signInKeyOf`. On a switch: `recordFallbackSwitch` FIRST, then `setThreadModel`, then `deliver`
   the failed message (text and attachments) with id `fallback:<id>`. When the retry settles and the
   chat is idle, `shouldGoBack` → `setThreadModel` back. Send with both fixed ids (above): with
   them, a restart between the record and the send replays the command and adds nothing. Script client: a provider read if missing (`packages/t3-adapter/src/script.ts`). Channel
   chats, handoff chats and group chat seats are skipped by this worker until step 9 (above).
5. **M · The cap.** `packages/t3-adapter/src/routineRuns.ts` (`scheduledTaskIdOfMessageId` reads
   through the `fallback:` prefix), `packages/bot-kit/src/limits/index.ts` `observeBot` (same fire
   key, tokens added), `routines/outcome.ts` (the retry's reply is the routine's). In
   `apps/openbots/src/limits/service.mjs`, the paused check before a routine retry.
6. **S · Control API.** `GET /v1/bots/:bot/fallback` (episodes for the feed) in
   `apps/openbots/src/control/server.mjs`, and its client in `packages/bot-kit/src/control`.
7. **M · Feed lines.** `packages/bot-kit/src/chat/feed.ts`: fold the `fallback:` user message,
   the one note row (`fallbackNotice`), the failed card dropped after a good retry. Row rendering in
   `apps/bot-web/src/features/chat` (a notice row from bot-ui).
8. **M · Settings rows active.** The chat row (Same as {Bot} / None / a list) and
   the Bot's ordered list (up to five, reorder, the model picker to add) in the Bot panel
   (`apps/bot-web/src/features/bots`), saved through the state PUT. Turn `SHOW_FALLBACK_ROW` on (and the Bot panel's rows) and drop
   "not active yet", only after step 10 passes. The owner's readable ledger goes one tap away in the
   same row (step 6's route).
9. **S · Channels and handoffs follow the retry.** `packages/t3-adapter/src/delivery.ts`
   `runOfMessage` and `apps/openbots/src/channels/service.mjs`: a delivery waiting on a failed run
   follows its `fallback:` retry and relays that answer.
10. **M · QA.** The fake already fails before any output in every way the table names (`/fail usage`,
    `network`, `auth`, `overloaded`, `model`; `scripts/qa/fallback-probe.ts` reads them through the decision), and
    `scripts/qa/model-picker-e2e.ts` shows how to add a second fake instance (`scripts/qa`). An e2e on a private
    stack with the fake provider only checks: each probe cause (switch or not), the note once, the retry's
    answer, the cap (a fourth failure in an hour stays failed), the way back (the next message on the own
    model), and a launcher restart between the record and the send (nothing sent twice, nothing lost).

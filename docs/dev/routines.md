# Honest routines and the cap on automatic work

Routines, their outcomes, event triggers and the launcher's cap on automatic work.

T3's `succeeded` means a routine's prompt was delivered, T3 skips a fixed-time run more than 10
minutes late without a trace, and Claude reports a plan-limit hit as an ordinary reply. Design and
evidence: FOUNDATION.md §14.

## Reply markers

**Reply markers** (bot-kit `routines/outcome.ts`, dependency-free, so the launcher and pushes can
use them): a reply that is `[SILENT]`/`NO_REPLY` plus at most one short line is quiet (one chip
"Morning scan: nothing new" that opens the run; never pushes; a success), unless a line starts with
`[ROUTINE_FAILURE]` or a step failed; a line `[ROUTINE_FAILURE] <reason>` fails the run (a failure
card; the row reads Failed); a one-line reply that is a provider limit notice in its exact wording
("You've hit your session limit · resets 4:10pm") is a neutral "Hit plan limit" chip (Show reply), never
the Bot's answer, in every run. The persona's working rules (`OPEN_BOTS_RULES`) teach both tokens as two of a routine's three endings (a result, verified quiet, an honest failure); `bots/safety.test.ts` checks that the rules' examples and every template's routine prompt agree with this classifier.

## Routine rows

**Routine rows** (`routineMarker` with `routineRunOutcomes`, `missedRun`, `overdueRun`): Missed (a
slot T3 skipped, with Run now; the server also stamps the skip as a failed run, "Missed a
scheduled run because the server was not running at that time.", so a skipped slot newer than
the last run reads Missed, not Failed), Overdue (a next run 15 minutes past, or a run past its window),
Failed, Plan limit, Limit (paused by the cap), on top of T3's own states. A fire T3 queued
behind another run is never "Running": `RoutineRunOutcome.waitsOn` says what holds it, "you" (a
card in the chat: Needs you) or "work" (a reply working: Queued). T3's `runCount` counts fires it
sent to the chat, so `lastRunLine` takes the unfinished ones off ("Ran" means finished; qa-fresh Q-04).

## The cap

The launcher's limits worker (`src/limits/`, every 30 s, its own T3 session
`openbots-launcher`) counts routine fires per Bot per local day (Run now is not automatic) and
weighted tokens; at the cap (48 by default) it pauses the Bot's enabled routines with T3
`setEnabled(false)`, and at local midnight resumes only those nobody touched. Caps and counts
belong to one Bot (its `identity`), not the slug: deleting a Bot drops them, and a leftover never
applies to a new Bot made on the slug. bot-web shows the
"Paused automatic work" card (Keep paused / Raise and resume), chips and the day's count
(`~/lib/limits`); the owner's messages are never blocked. `service.subscribe(listener)` hands
`{ botId, type: "paused" | "resumed", …, text }` to the push code, and so does `onLimitEvent(listener)`
(`src/limits/events.mjs`) for any module in the launcher process. The 80% plan-window warning
(`planNotice`) is on Home, in readiness and as a chat chip; Bedrock and API keys say "not reported".

## Routines you can ask for

**Routines you can ask for** (docs/hld/routine-proposals.md): a Claude Bot whose T3 guard is
ready saves a routine itself with T3's `schedule_task` (`control/t3Guard/routines.mjs`: only in a
chat with the owner, never from a helper, only in its own project, at most `MAX_BOT_ROUTINES` of
its own, no webhook triggers, nothing more often than every 15 minutes); it lists only its own
project's routines and deletes only routines it made. In a run of one of them the guard answers
every guarded call at Ask (origin `bot-routine`). Otherwise, and on Codex, it proposes: a fenced `openbots-routine` JSON block in its reply (the working rule in
`OPEN_BOTS_RULES` shows the format) that the feed takes out as a `proposal` row (bot-kit
`splitProposals`) and the chat shows as a card (bot-ui `ProposalCard`, bot-web
`features/chat/ProposalRow.tsx`). The card checks the block strictly on the owner's clock
(`parseProposal`: only title, prompt and a daily/every/once schedule, then the form's own
`checkDraft`, hidden characters refused), shows the exact prompt as text, the next runs and the runs
a day against the cap (one over the cap can't be created), and Create routine saves it through
the dialog's path with the card as its source (`proposal:<itemId>:<n>`: one routine per card,
remembered across reloads by the routine clock). Nothing is ever applied from the text.

## Connect an app from the chat

**Connect an app from the chat** (docs/hld/connect-from-chat.md): a Bot that needs an app it
can't use ends its reply with an `openbots-app` block (`{app, why, access?}`, the working rule
shows it; bot-kit `chat/fenced.ts` `splitAppRequests`, `connectors/appRequest.ts`
`parseAppRequest`, strict). The feed makes it an `app-request` row, and a failed connector call
an `app-attention` row (one per app per run). bot-web `features/chat/AppRequestRow.tsx` shows a
card whose state comes only from facts (`appRequestState`: a Claude Bot, Executor set up, its
catalog, the saved grant, the imported Bot's ceiling, the sandbox), never from the block. "Give
<Bot> <App>…" opens `AppGrantDialog` (Bot settings' `GrantCard` for that app, read only to
start whatever the Bot asked for, Sign in in the same dialog (the apps v2 popup, key form or sign-in key card)), Save is
`saveBotGrants` (the launcher's checks as ever), then `restartBotSessions` (RC-02), then
Continue sends one plain message. An attention row shows (and stays) only when Executor's
catalog says the app needs a sign-in (read fresh once after a failure: `refreshCatalogFresh`);
T3's compact tool output carries no error code. QA: `node scripts/qa/connect-from-chat-e2e.ts
[--t3-port 4861 --control-port 4862 --web-port 5261] [--shots DIR]` (a private stack, fake agent
and fake Executor, build bot-web first).

## Time zones and once

T3 runs fixed-time routines on the server's wall clock and has no zone
or one-shot schedule. Each routine keeps its wall time and zone in the launcher's routine clock;
bot-kit `routines/clock.ts` gives T3 the server's `fixed_time` for the next occurrence
(`t3ScheduleFor`), and the limits worker re-times the row when DST (either zone's) moves it
(`clockActions`, only enabled rows: re-timing a paused one would change the `updatedAt` the
midnight resume reads), and only once T3's own next run for the new time is the routine's next
occurrence (T3 recomputes from now: on the day DST ends it would run twice). One occurrence a year
can have no server time at all: a routine on another zone's clock whose time lands on the second
reading of the computer's repeated autumn hour (Berlin 07:30 on a New York computer, Nov 1: 01:30
EST; T3 fires a wall time's first reading only). Then the worker gives the row the occurrence after
it (that weekday only until it may widen), so T3 fires nothing that day, and runs that occurrence
itself at its instant with T3's Run now (`clockActions` "run", `clockRunAt`; the worker wakes for
it, `nextLookDelay`): once (marked before the call; the fresh row read again and the rule asked
again right before it), never more than T3's 10-minute grace late, never on a model this host lacks
or a Codex Bot's planted folder, counted as automatic work (ledger trigger `clock`). Never T3's
once: the server deletes a once task after its run, and the row is the person's routine. The
week's first run is that occurrence (`upcomingRuns`). `clock.test.ts` sweeps every zone pair it
uses across 2026's DST changes against T3's next-run rule. A once routine is
T3's own one-time task; the server removes it once its turn completed (server 0.1.15), and the
worker then records it done (a once row gone at or after its time ran; gone before it, it was
deleted), so its card still says it was created and ran. It marks one paused past its time
missed; an earlier build's interval once row is still paused after it ran. `saveRoutine` writes the
row paused, saves the record, then resumes it (a failed create deletes the row), and a card is
claimed with the launcher first (`claimProposal`). The pane and the
dialog show times on the routine's own clock (older routines read from the server's zone exactly,
`whenOfSchedule`), never the server's "UTC"; Settings › General › Time zone (`#routines`) sets the install's zone.

## The week and Catch up on start

**The week and Catch up on start** (v0.5 I3): bot-kit `routines/week.ts` `upcomingRuns` (T3's
`nextRunAt`, then T3's rule: `t3NextRun`, or the routine's own clock where the launcher keeps a
daily record; t3-adapter `scheduleParity.test.ts` runs T3's own `Schedule.ts` against it) and
`routineWeek` (seven days on the viewer's clock, a routine with more than three runs a day folded
into one line); bot-web `features/details/RoutineWeek.tsx` is a read-only dialog from the Routines
heading (no route), a block opens its routine; the dialog shows the next three runs. Catch up on
start is the routine clock's `catchUp` (daily only, off unless sent; `saveRoutine` sends the
dialog's switch). The limits worker (`service.mjs` `catchUpBot`), in the first 10 minutes after it
starts, runs once per start (in memory) each routine `catchUpsDue` names (switch on, the newest slot
skipped on the launcher's word, more than 12 hours behind, its next slot over 2 hours off, room under the cap, not paused by it),
with T3's Run now through the adapter's `runNow`, skipping a model this host lacks and a Codex
Bot's planted folder, and records it with `recordCatchUp` (trigger `catch-up`: automatic, kept when
the window later says `manual`) before the cap decides; `caughtUp` in the Bot's limits status. With
the switch off a missed slot is a quiet chip (`MissedLine quiet`, `data-quiet`: "Morning brief ·
Missed · Run now", why in its tooltip) and the row's "Missed 7:30 AM" marker is muted (`missedQuietly`).

## The budget line and cost per routine

**The budget line and cost per routine** (research 25 §5 #11; bot-kit `limits/budgetLine.ts`,
`limits/costs.ts`): every owner message sent from a Bot's chat (useChat `send`: home and side
chats, not a slash command, not rooms or handoffs) ends with one final line
`<openbots-budget day="…">Automatic work today: 3 of 48 runs (45 left); …</openbots-budget>` from
the launcher's limits (`currentBudgetLine`; none when it can't be read or isn't counting), the
owner's own `<openbots-budget` text neutralised to `‹`; `OPEN_BOTS_RULES` explains it. Strip it
(`stripBudgetLine`, exactly our final line; `stripBudgetSnippet` for search snippets and previews)
wherever owner text is shown or reused: the feed's user rows (so copy, quote, edit and Send
again), up-arrow recall, the queue tray, roster previews, search results. The ledger keeps eight
days of runs (`KEEP_RUNS_MS`; ledger file cap 32 MB); `GET /v1/bots/:botId/limits` adds
`routineCosts` (by routine: `last`, `average`, `runs`, `measured`, `lastRunAt`; settled runs that
reported tokens only) and `week` (the last 7 calendar days on the owner's zone, the routine
clock's). Test ids: `routine-cost` (a row's "12.4k tokens · avg 9.8k"), `routines-week-total`
(`data-runs`, `data-tokens`), `week-run` `data-cost` (its tooltip; `week-run-cost` on a phone),
`routine-dialog-cost`.

## Event triggers

**Event triggers** (research 25 §5 #6; `apps/openbots/src/events/`, bot-kit `events`): a routine's trigger
"When something happens in…" GitHub (new issue / new PR / review requested on a repo, optional label), Linear
(assigned / changed in a team) or Sentry (new issue in a project), offered only for connected apps. Each trigger
is T3's own webhook scheduled task, unchanged: the worker (a lock, one per state; the launcher's own Executor key,
never the Bot's grant) polls every 2 minutes through `executorRequest`, every call checked by `assertReadCall`
(bot-kit `events/reads.ts`: listed read tools only; a write word, a catalog mutation or an approval answer is
refused before anything is sent), records a cursor on the first look (no backfill), dedupes by event id, matches
the owner's filter without a model, and only then POSTs the event signed (`x-openbots-signature: sha256=<hex>`)
to T3's `/api/hooks/<id>/<token>` on loopback, on a connection checked as it opens (`postSignedBy`). So the event arrives in T3's
`<webhook-data-ID>` framing (untrusted), T3's rate limits and deliveries log apply, and the 48-run cap counts it
(trigger `webhook`). Nothing new listens. Secrets: `<state>/control/events/triggers.json` (0600; Bots are denied
`control/`). Routes `/v1/events/sources`, `/v1/bots/:bot/events[/:routine[/deliveries[/:delivery]]]`
(`EVENT_ROUTE_SCOPES`: making or removing a trigger is `admin`, reading `read`). bot-web: the routine dialog's
"When something happens" (`RoutineEventFields.tsx`), "Events received" (`EventsReceived.tsx`, T3's deliveries
dialog as an `adapted` bot-ui entry, every word passed in). A trigger goes with its routine (deleted, or back to
a time schedule); a deleted Bot's at the next look. The real Executor's GitHub/Linear/Sentry read tool names are
listed as likely spellings (unverified on a real account). QA: `node scripts/qa/routine-events-e2e.ts
[--t3-port 4601 --control-port 4611 --web-port 5001] [--shots DIR]` (private stack, fake Executor over HTTP with
GitHub connected, ~5 min, 28 checks; dev-only `OPEN_BOTS_DEV_EVENTS_INTERVAL_MS`, 2 s to 10 min; the fake
Executor's feed: `fake.appendEvent(app, record)` or `POST /fake-admin/events/<app>`). Test ids:
`routine-cadence-event`, `routine-event` (`data-app`), `routine-event-app`, `routine-event-repo`,
`routine-event-kind`, `routine-event-label`, `routine-event-team`, `routine-event-project`,
`routine-event-disconnected`, `routine-events-received`, `events-received`, `delivery-row` (`data-outcome`),
`delivery-detail`, `deliveries-none`; `routine-row` has `data-trigger`.

## The morning brief and check-ins

**The morning brief and check-ins** (docs/design/proactive.md; bot-kit `proactive`, launcher
`src/proactive/`): two T3 webhook routines on the primary Bot's home chat, "Morning brief" and
"Check-ins", made by the launcher when the owner turns a switch on (`PUT /v1/proactive`; written
paused, then on; the star moving deletes them and makes them on the new primary; a deleted one turns
its switch off; the worker never re-enables one the owner paused). The proactive worker (a lock, one
per state; the limits worker's guarded session; every 5 minutes, `OPEN_BOTS_DEV_PROACTIVE_INTERVAL_MS`
in dev) reads the status digest (`collectStatus`, now with each routine's `lastRunAt`), the
notifications' quiet hours as the day window, the cap, the primary Bot's granted calendar and mail
apps and presence, then bot-kit `proactiveStep` decides: the brief once per owner-local day when
quiet hours end (6 hours of catch-up, never within 12 hours of the last, `quiet` with no model turn
when there is nothing to say), check-ins only for `checkInReasons` (a card waiting an hour, a failed
run, a cap pause; meeting and urgent-event slots fed by nothing yet), each fact once a day, at most
3 a day, `checkInHours` apart, none in quiet hours, none while the owner typed in that chat in the
last 2 minutes. A send is the events path: the facts as `{{body.facts}}`, signed, to T3's
`/api/hooks/<id>/<token>` on loopback after `serverGuard.check()`; the cap counts it (`webhook`).
State: `<state>/control/proactive/state.json` (0600; the switches, eight days, the secret). The fake
agent answers both prompts from their facts (`packages/fake-agent/src/proactive.ts`). QA:
`node scripts/qa/proactive-e2e.ts` (private stack, fake provider). Test ids: `brief-switch`,
`check-ins-switch`, `brief-error`, `brief-offer` (`data-step`), `brief-offer-yes`,
`brief-offer-not-now`, `question-recommended`.

## Declined while you were away

**Declined while you were away** (research 28 §5 item 3; `control/awayDecline.mjs`, run by the saved-rules
answerer over its watch and session; bot-kit `routines/away.ts`): a card in a routine's run (ledger origin
`routine`, or a run the note started) waits `defaults.awayDeclineMinutes` of the limits config (`PUT /v1/limits`,
10 by default, 0 = off); one in a channel chat waits that surface's session idle limit ("Never expire": off). Then
the launcher answers it `decline` (the only decision that module sends; a card someone claims, the owner's on
screen, waits on) and dispatches ONE fixed note into the thread (`AWAY_REDIRECT_TEXT`, message id
`awayMessageId(requestId)`, `deliver` with `intent: "auto"`: T3's `deliveryIntent: "auto"`, steer or queue). Never
an owner's home or side chat, a handoff, a room, a run nobody can attribute. A card is looked at up to four
times in its first three seconds, until it is known to be one of these or the owner's own (then once). Ledger: the Bot's rules audit,
`away-declined` (`class`, `kind`, `what`) written once the decline went through (a refused one is tried again,
`DECLINE_RETRY_MS`, at most `MAX_DECLINE_TRIES`, never recorded), then `away-note` (`delivered`, or `code:
"REDIRECT_NOT_DELIVERED"` and `error`, or `skipped: "run-ended"`: no note into an ended run, it would start a new
one); a card the audit names is never declined or noted again. Its claim is its own (`AWAY_CLAIM`, `by: "away"`),
never the rules answerer's. Report:
`routineRunOutcomes` `declinedAway` ("Declined while you were away: run `rm -rf build` (command)") in the
routine row's marker title; the channel reply's line, kinds only (`awayDeclinesOf` handed to the host by the
supervisor, so channels/ still reaches no rules module). Tests: launcher `awayDecline`, `channels-host`. Not the
composer's "Deny and send" (bot-web `redirect()`, the owner on screen answering for themselves): the two never share
a claim or a path.

## QA

`node scripts/qa/control-sidecar.mjs --port 4796 --web-port N --limits-worker
--limits-only <botId> [--limits-interval 5000]` runs this checkout's worker for one Bot only (a
lock keeps a second worker off a state); `node scripts/qa/honest-routines-e2e.ts [--t3-port 4911
--control-port 4912 --web-port 5311] --out DIR` (a private throwaway stack whose own launcher's
limits worker pauses the Bot, then declines a routine's card while nobody is there, ~4 min, 31 checks, screenshots);
`node scripts/qa/missed-run-e2e.ts [--t3-port 4797 --control-port 4798 --web-port 5191] --out DIR`
(a private throwaway stack, its launcher serving the built web app, stopped across a slot: a real
T3 skip, ~14 min, 11 checks); `node scripts/qa/routine-proposals-e2e.ts
--web-port N [--t3-port 4831 --control-port 4832] --out DIR` (a private server, the owner in New
York: cards, Create, the server's wall clock, a once reminder run, removed and its card still
Created after a reload, markup, the cap;
~8 min, dark shots at 1440 and 390); `node scripts/qa/routine-calendar-e2e.ts [--t3-port 4921
--control-port 4922 --web-port 5321] --out DIR` (a private stack with 20 routines, stopped across a
slot: the switch on runs once at start and counts, off is the quiet chip; the week at 1440 and 390
in both themes, first blocks at T3's next runs, a tapped block's next three runs T3's; the cost per
routine from a seeded ledger, and the budget line reaching the fake agent's echo; ~18 min).
Fake scripts: `quiet`, `routine-failure`, `routine-proposal`,
`plan-limit` (the shared `fake` instance runs the main checkout's agent: use inline `/script {…}`
there until they merge). Test ids: `limit-card` (`limit-card-title`, `limit-keep`, `limit-raise`,
`limit-error`), `limits-usage` (has `data-worker`), `routine-missed`, `routine-run-now`,
`routine-honest` (has `data-marker`), `routines-week-open`, `routine-week` (has `data-total`),
`week-day` (has `data-day`), `week-run` (has `data-routine-id`, `data-at`), `week-repeat`, `week-off`,
`routine-next-runs` (has `data-runs`), `routine-caught-up`, `routine-catch-up`,
`routine-catch-up-hint`, `home-plan` (has `data-state`), `event-chip` (has `data-chip`:
`quiet`, `plan-limit`, `limit`, `plan-warning`).

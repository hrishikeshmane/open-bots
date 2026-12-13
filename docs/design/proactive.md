# The morning brief and check-ins

OpenBots reaches out first, usefully and rarely. When the owner's quiet hours end, a short brief
arrives in the primary Bot's chat. During the day, a check-in arrives only when something cannot
wait. Today a Bot mostly waits to be asked. This note audits the parts OpenBots already has, names
the data shape, records each decision with its reason, and lists what is built and what follows.

Owner: unit `proactive` (2026-12-11). Settings side: `settings-plus` and shell unit S5. First run:
`install-ux`.

## 1. Audit: what exists and how far it gets

Read from the code, not guessed.

| Part | Where | How far it gets | What the loop takes from it |
| --- | --- | --- | --- |
| Routines | T3 scheduled tasks through `packages/t3-adapter` (`script.ts` `RoutinesSession`: `listRoutines`, `setEnabled`, `runNow`, `upsertWebhookRoutine`, `listRoutineWebhooks`, `deleteRoutine`); bot-web `lib/routineClock.ts` `saveRoutine` | Daily, interval and once schedules, on the owner's clock (bot-kit `routines/clock.ts`). Only bot-web creates time routines. The launcher creates only webhook routines (event triggers). | A webhook routine the launcher makes and fires is a routine the owner sees, pauses and deletes like any other. |
| Catch up on start | bot-kit `routines/catchUp.ts`, limits `service.mjs` `catchUpBot` | Daily routines, switch on, more than 12 h behind, within 10 min of start | The idea. The brief has its own catch-up window (6 h after quiet hours end), because its time is the quiet hours', not a fixed slot. |
| Honest routines | bot-kit `routines/outcome.ts` | `NO_REPLY`/`[SILENT]` is a quiet chip with no push; `[ROUTINE_FAILURE]` fails the run; plan limits are named | Both prompts end in "reply with just NO_REPLY" when nothing needs the owner. |
| Away decline | `control/awayDecline.mjs` | Declines a routine's card after 10 min while nobody is there | Unchanged. A brief asks the Bot to send and change nothing, so it raises no card. |
| The primary Bot | `BotState.primary`, bot-kit `bots/primary.ts` `primaryBotSlug`, bot-web `PrimaryOffer.tsx` | OpenBot starts starred. Its offer is "Look ahead", weekdays 08:30, and NO_REPLY on quiet days, created only on a tap. | Who speaks. Look ahead is the brief's ancestor: a fixed time, a model turn every weekday even when nothing changed, no facts from OpenBots. |
| Quiet hours | `notify/config.mjs` `quietHours {enabled,start,end,timeZone}`, default 22:00–07:00, off | They only hold pushes (`pipeline.mjs` `quietUntil`). | The day window: the brief is due when they end, and no check-in falls inside them. |
| Push | `notify/pipeline.mjs` | A routine run's reply in a home chat pushes `run-done` (a quiet one never does). A watched chat drops its push. There is no "wait for a pause", and the launcher has no way to send a push of its own. | The brief and check-in push as routine replies, unchanged. |
| Presence | `notify/presence.mjs` `watching()` `{slug, threadId, until, attentionAt}` | In memory; `attentionAt` comes from input in a focused tab | "Wait for a pause": no send while the owner typed in the primary Bot's chat in the last 2 minutes. |
| Status digest | `control/statusDigest.mjs` `collectStatus`, bot-kit `status/digest.ts` `buildDigest` | Per Bot: waiting cards with `since`, handoffs owed, held channel messages, routines with next and last run, the newest run's honest outcome, the cap's count and pause | Everything a brief says about OpenBots itself. `collectStatus` now also passes each routine's `lastRunAt`. |
| Handoff ledger | `control/handoffs.mjs`, bot-kit `handoffs/roster.ts` `handoffTapsOwedIn` | Counts what waits for the owner's Send | Through the digest. |
| The cap and costs | `limits/service.mjs`, bot-kit `limits/costs.ts` | 48 automatic runs a day; webhook runs count; `routineCosts` per routine | Proactive runs count like any routine, and their cost shows the same way. |
| Event triggers | `events/service.mjs` | GitHub, Linear, Sentry polls posting signed bodies to T3's webhook route on loopback. No "urgent" field. | The whole delivery path, reused: signed POST, server guard, deliveries log, `{{body.…}}` framed as untrusted. |
| Approval cards, saved rules | `rulesAnswerer.mjs`, `ruleClaims.mjs` | Cards with `createdAt`; claims say who has a card on screen | A card's age is the check-in bar's first reason. |
| Question cards | Claude's `AskUserQuestion` → T3 user input → bot-ui `Cards.tsx` `QuestionFields` | Options are `{label, description, value}`; no recommended field; no working rule about recommending | §6. |
| Connected apps | `control/grants.mjs` `connectorsOverview`, Executor's catalog, bot-kit `connectors/access.ts` `botAccessFromOverview`, `chat/connectors.ts` `connectorApp(slug).kind` | A Bot's granted, connected apps and their classes | Whether the primary Bot can read a calendar or mail. The launcher reads neither itself. |

So a brief can be made, today, of: what waits on the owner across Bots (cards, questions,
handoffs, held channel messages), what ran since quiet hours began and what failed, what runs later
today, Bots paused by the cap, and, only where the primary Bot was granted a connected calendar or
mail app, whatever the Bot reads there in its own turn. A check-in is made of the same facts,
filtered by the silence rule. Missing: a trigger tied to quiet hours, a no-model gate for "cannot
wait", a once-a-day record, an urgency mark on event triggers, a calendar read the launcher can do
without a model, and a "recommended" option on question cards.

## 2. The data shape

bot-kit `proactive` (pure, tested in `proactive.test.ts`):

- **`DayWindow {start, end, zone}`**: the notifications' quiet hours, always set (their times count
  even while the push switch is off), on their zone, else the owner's (the routine clock), else
  the host's. Empty or malformed: 22:00–07:00.
- **`DayNow {phase, date, startedAt, endsAt, quietFrom, nextStartAt}`**: where an instant sits. A
  day starts when quiet hours end and is named by the owner's local date at that instant.
- **`ProactiveFacts`**: `cards`, `handoffs`, `held`, `ran`, `today`, `paused`, `urgent`,
  `meetings`, `reads {calendar, mail}`. Each fact has a stable `key`.
  `factsFromDigest(digest, …)` builds them; `briefLines` writes them as plain lines.
- **`Reason {kind, key, line}`**, `kind` one of `meeting-soon`, `card-waiting`, `run-failed`,
  `cap-paused`, `urgent-event`: what can't wait.
- **`ProactiveDay {date, zone, brief, checkIns, told}`**: one day's record. `brief` is `sent`,
  `quiet`, `missed` or `held`; `told` is every fact key the owner heard today.
- **`proactiveStep(input) → {day, send, wait}`**: one look's decision. `send` is a brief or a
  check-in, or null with a `wait` word saying why.
- **`ProactiveStore`** (`<state>/control/proactive/state.json`, 0600): the switches, eight days,
  `lastBriefAt`, `everBriefed`, the two routine ids and their webhook secret, the last look.
- **`ProactiveView`**: what `GET /v1/proactive` shows (never the secret).

A day moves through: **quiet** (nothing is sent) → **due** (quiet hours ended, the brief not yet
handled) → **briefed** (`sent`; `quiet` when there was nothing to say; `missed` when the computer
woke more than 6 hours late; `held` when a brief went less than 12 hours ago) → **check-ins** (0 to
3, each only when the silence rule finds something) → **quiet** again.

## 3. Decisions

**Who speaks: the primary Bot, in its home chat.** One continuous thread the owner already reads,
whose Bot can act on a reply ("do the first one") with its own apps and memory. The brief is about
every Bot, but it comes from one voice. With no primary Bot nothing is sent, the switches say
"Star a Bot as primary to get these", and turning one on is refused (409 `no_primary`). When the
star moves, the launcher deletes the old Bot's two routines and makes them on the new one.

**How: two T3 webhook routines, fired by a launcher worker.** "Morning brief" and "Check-ins" are
ordinary routines on the primary Bot: the owner sees them in its panel, pauses them, runs them and
deletes them there. They are webhook routines, the kind event triggers already are, because a
fixed-time routine can't do three things the loop needs: follow quiet hours as the owner moves them,
receive OpenBots' facts (the Bot has no tool that reads the digest), and stay silent at zero cost.
The worker (`apps/openbots/src/proactive/`, beside the limits and events workers, with their guarded
session and the server guard; nothing new listens, no new credential) looks every 5 minutes,
gathers, asks `proactiveStep`, and only on a send POSTs the facts, signed, to T3's
`/api/hooks/<id>/<token>` on loopback. T3 renders them into the prompt's `{{body.facts}}` inside its
untrusted-data frame, so a card label or routine title can't instruct the Bot. The owner's controls
win: the worker never turns on a routine the owner paused; a deleted routine turns its switch off.

**When: the brief once, when quiet hours end.** Due at the end of quiet hours in the window's zone.
Once per day by the date key, stored, so a restart never sends a second. A computer that slept
through the end sends it at the first look after it wakes, up to 6 hours late; later it is `missed`
(a 2 PM "morning brief" is noise). A zone change can make a new date at once (a flight east), so no
brief goes within 12 hours of the last. Check-ins: only in the day, never in quiet hours, at most 3
a day, at least `checkInHours` (1, 2 or 4; 2 by default: settings-plus §1.6's "Every 1, 2 or 4
hours") after the brief or the last check-in. The brief runs every day, not only on weekdays
(settings-plus §1.6 says "Weekdays"): a weekend with nothing to say costs nothing and sends nothing,
and a weekend with a failed run is one the owner wants to hear about.

**What a brief contains.** The facts from §1, five short sections, at most six lines each, cut
labels: waiting on you, ran since quiet hours began (failures first), routines later today, apps
the Bot can read. The prompt asks for at most six short lines, the most urgent first, today's
meetings and mail only if the Bot can read them now, and nothing guessed. With no apps it is still
useful: what waits and what ran. The first brief this install sends says once that connecting a
calendar in Connect apps would add meeting prep (`everBriefed`). A day with nothing to say (no
fact, no routine today, no app to read) sends nothing and costs nothing: the day is marked `quiet`.
When the Bot can read a calendar or mail the brief always goes, since only the Bot can look; it
answers `NO_REPLY` (a quiet chip, no push) if it finds nothing.

**The silence rule** (`checkInReasons`, pure). A check-in sends nothing unless one of these holds
for something the owner wasn't told today. Quiet days stay quiet: that is the product.

| Reason | Bar | Why |
| --- | --- | --- |
| `meeting-soon` | starts within 30 min and its prep is ready | Later is too late. No calendar read lands in the launcher yet: the slot is modelled and tested, fed by nothing today. |
| `card-waiting` | an approval, question or sign-in waiting 60 min or more | A Bot is stopped on the owner. Past the push's 15-minute reminder and before its 2-hour one, and one message names every such card. |
| `run-failed` | a routine run failed (T3's failure, or the Bot's `[ROUTINE_FAILURE]` or plan limit) since quiet hours began | Work the owner set up didn't happen, and they would otherwise find out later. |
| `cap-paused` | the cap paused a Bot's routines today | Its automatic work stopped for the rest of the day. |
| `urgent-event` | an event trigger the owner marked urgent fired | The owner said so. Triggers have no urgency mark yet (Follow-ups): modelled and tested, fed by nothing today. |

Each fact is told once a day (the day's `told` keys include the brief's). Up to 3 a day.

**Cost and consent.** Proactive runs are automatic work: webhook runs count toward the Bot's daily
cap (48), the worker waits while the cap has no room, and each routine's cost shows like any
routine's (`routineCosts`; `GET /v1/proactive` repeats it). Both switches start off. One tap turns
both on (the first-run offer, or Settings › Notifications › Morning brief); one tap turns each off.
A phone may turn them off, never on (`PUT /v1/proactive` is scope `limits`; widening needs
`admin`). Measured cost: on the fake provider, a quiet day is zero model turns (the gate is code;
the e2e counts T3 runs). A brief is one turn on the Bot's model; one real brief is measured in
§7.

**Notifications wait for a pause.** The worker holds a send while the owner typed in the primary
Bot's chat in the last 2 minutes (presence `attentionAt`) or the Bot is working; the next look
sends it. The push itself is the notifier's routine-reply push, unchanged: none in quiet hours,
none for a quiet reply, none while that chat is on screen.

**Look ahead.** The brief does the job Look ahead did, better: at the owner's time, with facts, and
free on quiet days. This change leaves Look ahead alone (a routine the owner made is theirs); the
follow-up for the chat owner is to offer the brief instead of Look ahead to a newly starred Bot
(`showsLookAheadOffer` false while the brief is on).

## 4. Decisions carry a recommendation

When a Bot asks the owner to choose, it says which option it would pick and why, in one line: a
working rule in bot-kit `persona.ts` `OPEN_BOTS_RULES`. On a question card it puts that option first
and ends its label with " (Recommended)" (Claude's own convention for `AskUserQuestion`); bot-ui
`QuestionFields` shows the label without the mark and a quiet "Recommended" beside it
(`question-recommended`; bot-kit `chat/questions.ts` `recommendedOption`). The answer still sends
the option's value. Approval cards stay exactly as they are: the rule forbids marking one, and the
card renderer for approvals is untouched.

## 5. A Tasks view

The digest plus routines already is "active, waiting and done work": `waiting` (cards, handoffs,
held messages) is waiting, `health` working and the newest `lastRun` is active, routine runs and
their outcomes are done, `nextRoutine` and the week are saved. The smallest honest view is not a new
page: Home's Bot list already shows each Bot's state, and `openbots status --bots` prints the digest.
A Tasks page would be one list grouped Waiting on you / Working / Done today, built from
`GET /v1/status/bots` with nothing new in the launcher. Built by unit `tasks-page`: [tasks.md](tasks.md)
(it reads the browser's own live data instead of that route).

## 6. Settings and the first run

Settings data (for S5): `GET /v1/proactive` → `ProactiveView` (`packages/bot-kit/src/proactive/store.ts`):
`settings {brief, checkIns, checkInHours, updatedAt}`, `window {start, end, zone, quietHoursOn}`, `primary {slug} |
null`, `routines {brief, checkIns}` each `{id, enabled, cost {last, average, runs} | null}`, `today
{date, phase, brief, checkIns, maxCheckIns, nextBriefAt, runsAtMost}` (`runsAtMost` is settings-plus's
"About N runs a day of its 48": 1 for the brief plus 3 for check-ins, an upper bound; most days use 0
or 1), `last {at, wait, sent, error}`, `worker`.
`PUT /v1/proactive {brief?, checkIns?, checkInHours?}`. The rows name the primary Bot: bot-web
maps `primary.slug` to its name (`botName(record)`). The quiet hours stay the notifications' (`PUT
/v1/notifications`): S5's timeline edits those. Words: bot-kit `PROACTIVE_COPY`. bot-web:
`~/lib/proactive` `useProactive()`, `saveProactive(patch)`. The plain row today:
`features/settings/ProactiveSettings.tsx` (`#brief`; test ids `brief-switch`, `check-ins-switch`).

First run: `BriefOffer` in `apps/bot-web/src/features/proactive/BriefOffer.tsx`, shown once under the
first Bot's first reply in the primary offer's slot (`chat/primaryOfferPlan.ts`, in place of Look ahead
for the Bot the first run made; unit onboarding-2 moved it from under the card of jobs),
`<BriefOffer onTurnedOn={() => …} onDismiss={() => …} />`. "Want a short brief each morning?", one
line saying when and what, "Yes, brief me" / "Not now". Nothing runs before the tap; renders nothing
on a phone; `onTurnedOn` once after the routines exist. Test ids `brief-offer` (`data-step`),
`brief-offer-yes`, `brief-offer-not-now`.

## 7. Verification and cost

- Model: `packages/bot-kit/src/proactive/proactive.test.ts` (the day, DST, the window's fallback;
  brief once, across a restart, a sleep, a missed morning, a zone change; nothing in quiet hours;
  quiet days; every reason; the gap and the daily cap; off).
- Worker: `apps/openbots/test/proactive.test.mjs` (routines made paused then on, the brief once
  across a restart, a quiet day, a waiting card's one check-in, a pause while typing, the cap, the
  owner's pause, delete and switches, the star moving, a phone's switches).
- Fake agent: `packages/fake-agent/src/proactive.ts` answers both prompts from their facts.
- End to end: `node scripts/qa/proactive-e2e.ts` (private stack, fake provider, the dev-only clock
  `POST /v1/proactive/look {at}`).
- One real brief on the cheapest Claude model (`node scripts/qa/proactive-real.ts`, Haiku, a Bot
  with a waiting card and a routine later today, the first brief, no apps). Measured on 2026-12-11:
  two runs of the brief, 5 lines and 56 words, then (after "don't mention apps you can't read") 3
  lines and 42 words; 21,090 and 35,476 weighted tokens per run (the limits worker's
  `routineCosts`, on a cold session). Neither invented anything. The fake provider reports no
  tokens (ACP), so the fake e2e measures turns instead: a quiet day is 0 runs, a brief day 1.

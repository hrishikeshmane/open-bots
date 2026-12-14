# Routines you can ask for (research 18 item 4)

> **2026-11-09:** A Claude Bot with the `schedule_task` tool now saves a routine itself, in the
> owner's chat, through the T3 guard (`docs/design/t3-tools-for-bots.md` §3 B1, §6). The proposal
> block below stays the fallback: Codex Bots, and any Bot without the tool, still propose.

Status: building on `feat/routine-proposals`, 2026-10-16. One page; the code says the rest.

## What the user gets
- "Remind me tomorrow at 9 to call Ana" or "every weekday at 7:30, brief me": the Bot answers with
  a **routine proposal card** in its reply. The card shows what (the name and the **exact prompt**
  the routine will send, as plain text), when (the schedule in words and the next three runs, in
  the user's time zone), where (this Bot's chat), and the runs a day against the Bot's cap.
- Nothing exists until the user taps **Create routine**. That goes through the same path as the
  routine dialog (`t3.routines.upsert` from bot-web). The card then says it was created and opens
  it. Edit opens the dialog with the proposal filled in.
- **One-time reminders** ("Once") and a **time zone per routine** (default: this install's), in
  the dialog and in proposals.

## How a Bot proposes (no new tool, no new power)
A fenced block in its reply, which bot-kit `routines/proposal.ts` parses:

    ```openbots-routine
    {"title": "Morning brief", "prompt": "…", "schedule": {"type": "daily", "time": "07:30", "days": ["mon","tue","wed","thu","fri"]}}
    ```

`schedule` is `daily` (`time`, optional `days`), `every` (`minutes`) or `once` (`at`:
`YYYY-MM-DDTHH:MM`, the user's wall time). The check is strict: exactly these keys, then the
dialog's own `checkDraft` (name, prompt length, 15-minute floor, 31 days at most), hidden or
bidi characters refused, a `once` in the future and within a year. There is no field for a
model, mode, project, thread or zone: a proposal is always the Bot's home chat, Supervised, on
its model, in the install's zone. An invalid block becomes a card that says why and offers
nothing. The feed takes blocks out of the reply text; while a reply streams, an unclosed block
is hidden. The AGENTS.md working rule (RC2-07) changes from "point to Routines" to "propose a
routine card" with the format; the existing ensure refresh re-renders untouched Bots.
Cron, ScheduleWakeup and T3's schedule tools stay denied.

## Time zones
- T3 runs fixed-time routines on the server's wall clock and has no zone or one-shot field
  (`ScheduledTaskService` uses `withCurrentZoneLocal`; `Schedule.ts` knows interval, fixed_time,
  webhook). The launcher runs T3 on the same host, so its zone is the server's (`GET
  /v1/limits` already reports it).
- The install's zone is saved in the launcher (`<state>/control/limits/clock.json`), taken from
  the first browser that sees none; Settings shows and changes it.
- Each routine's wall time and zone are kept there too (`routines[taskId]`), with its source
  (`proposal:<item>:<n>`, so a card knows it was used). bot-kit `routines/clock.ts` turns a wall
  time in zone Z into the server's `fixed_time` for the NEXT occurrence (days moved across
  midnight); the launcher's limits worker re-times the T3 row whenever that differs (after each
  run, and across either zone's DST change), on its 30-second look. T3 recomputes a changed
  schedule's next run from now, so a re-time waits until T3's next run for the new time IS the
  routine's next occurrence (on the day DST ends it would otherwise run twice); a save on that day
  writes the new time on its one weekday until the worker can widen it (`safeServerSchedule`).
  An occurrence on the second reading of the server's repeated autumn hour has no server time:
  the row skips that day and the worker runs it itself at its instant, once (docs/dev/routines.md).
- The details pane shows each routine in its own zone ("7:30 AM", plus the zone when it isn't
  this browser's), never the server's "UTC". Routines without a record (older ones) are converted
  from the server's zone exactly.

## One-time reminders
A "once" routine is T3's own one-time task at its instant (no DST question). The server removes
it once its turn completed (server 0.1.15), so the worker records it done when the row is gone at
or after its time (gone before its time, someone deleted it: the record goes), and the card that
made it still says Created and "Ran once" after a reload, with nothing to create again. The
worker marks one paused past its time missed. Rows an earlier build made as an `interval` of the
time left are moved to a one-time task while ahead, and paused once they ran.

## Saving
A routine is written to T3 paused, then its record is saved with the launcher, then it is resumed;
a create that fails after its row exists deletes the row, an edit stays paused and says so. Once
reminders and cards are refused until the launcher's clock has been read. A card is claimed with
the launcher before its routine is created (`POST /v1/routines/clock/claims`: one tab at a time,
never twice once its record exists). A once reminder that ran or missed its time is paused again if
anything resumes it; the dialog asks for a new time instead.

## Safety
- A proposal can set nothing a user-made routine couldn't: the same check and the same input
  builder (`routineInput`), and the card refuses one that alone runs more often than the Bot's
  cap (48 a day by default); the total with its other routines is shown, and the limits worker
  still pauses at the cap.
- The prompt is shown exactly, as text (React text nodes, `whitespace-pre-wrap`), never as
  Markdown or HTML; the title too. A block can't reach the DOM as markup.
- The card is the Bot's own reply, shown only in its home chat; a block quoted from a fetched page
  is just as visible and still needs the tap.

## Tests
bot-kit: parsing and every refusal, schedules in words, next runs, runs a day, zone conversion
across DST (Berlin/New York/Sydney vs a UTC server), the worker's decisions (re-time, one-shot
done, drift, missed). Launcher: the clock store and routes, the worker pass. e2e on a private
server with the fake agent (`routine-proposal` script): card, Create, the T3 row's schedule,
Once disabled after it runs, screenshots at 390 and 1440 (dark).

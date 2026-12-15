# Routines

A routine is a scheduled message to a Bot: "every weekday at 7:30, brief me", "every 2 hours,
sweep my inbox", "tomorrow at 9, remind me to call Ana". When it fires, the Bot gets the routine's
prompt in its chat and works on it like any other message. Its permission level decides what asks
you first, as in your own chat ([the levels](chat.md#approvals)).

Routines run while your computer and OpenBots run. If the computer is off or asleep at a routine's
time, that run is skipped and the routine says so, unless you turn on **Catch up on start** for it
(below).

<p>
  <img src="../showcase/details-routines-1440-dark.png" width="280" alt="Chief of Staff's panel, on Details: Waiting for you, Morning brief failed; its routines: Morning brief marked Failed, End-of-day wrap and Weekly review paused, and This week and costs; then its model, fallback, apps, chats and files">
</p>

## Make one

- **Ask the Bot.** Say what you want and when. A Claude Bot saves the routine itself; at **Asks
  every time** it asks on a card first ([below](#the-cap-on-automatic-work)). A Codex Bot answers
  with a routine card: the name, the exact prompt the routine will send, the schedule in words, the
  next three runs in your time zone, and how many runs a day it adds against the Bot's cap. Nothing
  exists until you tap **Create routine**. **Edit** opens the routine dialog with the card filled
  in.
- **Make it yourself.** Open the Bot's panel (the panel button at the top right of its chat) and
  press the **+** by **Routines** (or **New routine…** in Ctrl+K).

A schedule is one of:

- **At a time** each day, optionally on some days only (weekdays, say);
- **Repeating** every N minutes or hours (15 minutes at least, 31 days at most);
- **Once** at a date and time (a one-time reminder).

A routine you make yourself is active from the start (the dialog's **Active from the start**; off
creates it paused). Routines from a template or an import start paused.

Each routine has its own time zone; the default is this install's, which **Settings › General › Routines**
shows and changes. Across daylight saving changes, in its zone or this computer's, a routine still runs
once a day at its own time.

By default a routine runs in the Bot's home chat. Turn on **Run in a fresh chat each time** in the
dialog to give each run its own chat, so a daily routine doesn't grow the home chat. The Bot's
**Chats** list then shows the routine as one row with its runs.

## The week

The calendar icon in the Routines heading opens **This week**: every run of the Bot's routines over
the next seven days, on your clock, day by day (side by side on a computer, one under another on a
phone). A routine that runs more than three times a day is one "Every hour · 24" line per day; paused
routines are listed below it. Tap a run to open its routine. The week only shows: change a routine in
its own dialog.

The routine dialog also shows its next three runs. They are the server's own: its next run, then its
schedule from there.

## Run, pause, delete

Tap a routine in the Bot's panel: its dialog has **Run now**, **Pause** or **Resume**, edit and
**Delete routine**. With a
Bot's chat open, Ctrl+K (⌘K on a Mac) also lists "Run <routine> now" for its routines.

A paused routine's row in the panel says **Paused**, without its time (the time is in the row's
tooltip and its dialog). A row that says **Unsaved** is a routine whose last edit OpenBots stopped
in the middle of: it is paused at the time it had before. Open it and save it again to resume it.

A webhook routine made outside OpenBots shows up too. You can run, pause or delete it, but not
edit it.

## Catch up on start

A daily routine has a **Catch up on start** switch in its dialog, off by default.

- **Off:** if the computer was off at its time, that run is skipped, unless OpenBots is back within
  10 minutes: then it runs late. The Routines block shows a skipped run quietly ("Morning brief ·
  Missed", and why in its tooltip), with **Run now** if you want it anyway.
- **On:** if the computer was off at its time and the routine hasn't run for more than 12 hours, it
  runs once when OpenBots starts (not when its next time is under 2 hours away: that run comes soon). It runs at most once per routine each time OpenBots starts, however
  many runs it missed, and counts toward the Bot's automatic runs for the day: a Bot at its cap, or
  paused by it, catches nothing up.

Repeating routines need no switch: one that came due while the computer was off runs once when the
server is back. A once reminder that missed its time says so and waits for a new time.

## What a run tells you

- A slot the server skipped shows as **Missed**, with **Run now**.
- A late run shows as **Overdue**.
- A run can't start while the chat waits for your answer (a question or an approval card): it
  shows as **Needs you**, and above the composer it "waits for your answer, then runs". Behind a
  reply that's still working it shows as **Queued**. "Ran" only counts runs that finished.
- A Bot that found nothing worth your time replies `NO_REPLY`, and the run folds into one quiet
  line with no push.
- A reply that starts with `[ROUTINE_FAILURE]` marks the run failed, with that line's reason.
- A plan-limit notice shows as "Hit plan limit", never as the Bot's answer.

Bots know these markers from their working rules; you don't need to write them into prompts.

## The morning brief and check-ins

Your primary Bot can send a brief each morning (07:00, the end of your quiet hours' times, unless you
change them), and check in during the day only when something can't wait. They are two routines in its panel, **Morning brief** and **Check-ins**, that
OpenBots starts for you when something is worth saying. Turn them on in **Settings ›
Notifications › Morning brief**. Pause or delete them here like any routine. See
[Your morning brief and check-ins](brief.md).

## The cap on automatic work

Every Bot gets 48 automatic runs per local day by default. Routine runs, catch-ups at start and
handoffs it receives count; your own messages and Run now never do. At the cap the launcher pauses
the Bot's routines, the chat says so, and the Bot's Routines section offers **Keep paused** or
**Raise to N and resume**. Home warns when you reach 80% of your plan's window.

A Bot has no timers, wakeups or background shells. On a Claude Bot it can save a routine itself
when you ask for one in its chat. Its permission level decides whether that needs a card. A routine
a Bot saves:

- runs in that Bot's chat, at least 15 minutes apart;
- has no webhook trigger;
- shows **Made by <Bot>** on the Routines page;
- counts toward the cap.

A Bot keeps at most 10 routines of its own. It deletes only the ones it saved. A routine run can't
save routines, but it can start helpers and refresh its Page ([Helpers and Pages](chat.md#helpers-and-pages)).
Everywhere else (Codex Bots, or when OpenBots' check on these calls isn't ready), the Bot proposes a
routine card for you to create.

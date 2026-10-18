# Routines

A routine is a scheduled message to a Bot: "every weekday at 7:30, brief me", "every 2 hours,
sweep my inbox", "tomorrow at 9, remind me to call Ana". When it fires, the Bot gets the routine's
prompt in its chat and works on it like any other message, asking you before it acts.

Routines run while your computer and OpenBots run. If the computer sleeps, a slot can be missed;
the routine then says so.

<p>
  <img src="../showcase/details-routines-1440-dark.png" width="280" alt="Chief of Staff's details pane: Claude Sonnet 5.5, usage this week, and its routines: Morning brief marked Failed, End-of-day wrap and Weekly review paused, 0 of 48 automatic runs today">
</p>

## Make one

- **Ask the Bot.** Say what you want and when. The Bot answers with a routine card: the name, the
  exact prompt the routine will send, the schedule in words, the next three runs in your time zone,
  and how many runs a day it adds against the Bot's cap. Nothing exists until you tap **Create
  routine**. **Edit** opens the routine dialog with the card filled in.
- **Make it yourself.** In the Bot's details pane, **Routines › +** (or **New routine**).

A schedule is one of:

- **Daily** at a time, optionally on some days only (weekdays, say);
- **Every N minutes** (15 minutes at least, 31 days at most);
- **Once** at a date and time (a one-time reminder).

Each routine has its own time zone; the default is this install's, which **Settings › General › Routines**
shows and changes.

By default a routine runs in the Bot's home chat. Turn on **Run in a fresh chat each time** in the
dialog to give each run its own chat, so a daily routine doesn't grow the home chat. The Bot's
**Chats** list then shows the routine as one row with its runs.

Routines from templates and from imported Bots start paused.

## Run, pause, delete

Each routine in the details pane has **Run now**, **Pause** or **Resume**, edit and delete. With a
Bot's chat open, Ctrl+K (⌘K on a Mac) also lists "Run <routine> now" for its routines.

A webhook routine made outside OpenBots shows up too. You can run, pause or delete it, but not
edit it.

## What a run tells you

- A slot the server skipped shows as **Missed**, with **Run now**.
- A late run shows as **Overdue**.
- A Bot that found nothing worth your time replies `NO_REPLY`, and the run folds into one quiet
  line with no push.
- A reply that starts with `[ROUTINE_FAILURE]` marks the run failed, with that line's reason.
- A plan-limit notice shows as "Hit plan limit", never as the Bot's answer.

Bots know these markers from their working rules; you don't need to write them into prompts.

## The cap on automatic work

Every Bot gets 48 automatic runs per local day by default. Routine runs and handoffs it receives
count; your own messages never do. At the cap the launcher pauses the Bot's routines, the chat says
so, and the Bot's Routines section offers **Keep paused** or **Raise to N and resume**. Home warns when
you reach 80% of your plan's window.

A Bot can't schedule anything by itself: it has no timers, wakeups or background shells. It can
only propose a routine card for you to create.

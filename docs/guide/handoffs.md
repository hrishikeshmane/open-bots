# Handoffs between Bots

Sometimes a request fits another of your Bots better: your Research Analyst found a venue, and
your Inbox Concierge has Gmail. A Bot can **hand the task over**. You allow each handoff, the
other Bot works on it in its own chat with its own apps and approvals, and its answer waits for you
before it goes back.

<p>
  <img src="../showcase/handoff-01-card-1440-dark.png" width="720" alt="A handoff card in Research Analyst's chat: Hand off to Inbox Concierge, the exact task and context, and the buttons Send once, Always allow Research Analyst to Inbox Concierge, and Don't send">
</p>

## How it goes

1. **The Bot proposes it.** Its reply ends with a handoff card: "Hand off to <Bot>", the exact
   task, any context, up to three files from its `out/` folder, and whether an answer comes back.
   The files are copied into the other Bot's `inbox/`.
2. **You decide.** **Send once**, **Always allow <A> → <B>**, or **Don't send**. Nothing is sent
   until you tap. A card nobody taps shows as expired after a day; **Send** still works for a week.
3. **The other Bot works on it.** In its home chat the task appears as a message from the first
   Bot ("handed this over"), never as you. It runs with its own folder, its own apps and its own
   approvals. Any card it raises while working on the handoff offers only **Allow once** and
   **Deny**: no "Allow this session", and no saved rule answers it. If it's busy, the handoff waits
   its turn ("<Bot> is busy; it's next").
4. **The answer waits for you.** Under its reply, and on the first Bot's card, you get **Send back
   to <A>** or **Keep here**. Only Send back delivers it. An answer is text: files the second Bot
   makes stay in its own `out/`.

<p>
  <img src="../showcase/handoff-02-answer-waits-1440-dark.png" width="720" alt="The handoff card after Inbox Concierge answered: its draft for Ana, and the buttons Send back to Research Analyst and Keep here">
</p>

## Limits, by design

- **One step at a time.** A Bot can't hand on work it was handed. One target per block, one block
  per reply.
- **From the home chat only.** Handoffs are read from a Bot's home chat and land in the other Bot's
  home chat. A handoff written in a side chat says so on its card and isn't used.
- **Daily caps.** By default a Bot sends at most 20 handoffs a day and receives at most 20, and a
  pair of Bots exchanges at most 10 a day in each direction. Change them in **Settings ›
  Safety › Handoff limits** (1 to 50). Caps reset at midnight your time. Every handoff a Bot receives also counts
  as its automatic work.
- **"Always allow" is narrow.** It covers one pair in one direction (<A> → <B>), and only chains you
  started by typing: a handoff from a routine always asks. It sends at most 10 a day by itself, then
  the cards ask again. It's listed in **Settings › Safety** with both Bots' faces, and in each Bot's
  Rules, with Revoke. It's tied to both Bots: a new Bot made under the same name doesn't inherit it.
- **Stop pauses handoffs.** **Stop all**, or stopping a Bot from the roster, pauses handoffs until
  you turn them back on in **Settings › Safety** (**Pause handoffs**). Handoffs you allowed wait
  meanwhile.
- **Text from another Bot is shown as text.** Hidden characters and tag-like text in a task or an
  answer are made visible as marks, and an answer's links and images aren't live. Read a handoff the
  way you'd read an email from a stranger: anything a Bot read can try to steer it.
- **A model this computer can't run gets nothing.** A handoff to a Bot whose model isn't available
  here is refused, and an answer to one is kept.
- **On a phone** you can see handoffs, but you answer them on your computer.

You get a push when a handoff or its answer waits for you, through the usual "needs you" push
(see [Your phone](remote-access.md#push)).

Both Claude and Codex Bots can hand off and receive handoffs.

Design and threat model: [docs/hld/handoffs-rooms.md](../hld/handoffs-rooms.md). Group chats
between Bots (Rooms) come later.

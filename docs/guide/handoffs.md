# Handoffs between Bots

Sometimes a request fits another of your Bots better: your Research Analyst found a venue, and
your Inbox Triage has Gmail. A Bot can **hand the task over**. You allow each handoff, the
other Bot works on it in a new chat of its own, with its own apps and approvals, and its answer
waits for you before it goes back.

<p>
  <img src="../showcase/handoff-01-card-1440-dark.png" width="720" alt="A handoff card docked on Research Analyst's composer: Hand off to Inbox Triage, the exact task and context, and the buttons Send once, Don't send and ⋯">
</p>

## How it goes

1. **The Bot proposes it.** A handoff card docks above the composer, like an approval: "Hand off to <Bot>", the exact
   task, any context, up to three files from its `out/` folder, and whether an answer comes back.
   The files are copied into the other Bot's `inbox/`.
2. **You decide.** **Send once**, **Don't send**, or **Always allow <A> → <B>** under **⋯**. Nothing is sent
   until you tap. A card nobody taps shows as expired after a day; **Send** still works for a week.
3. **The other Bot works on it, in a new chat.** Each handoff gets a chat of its own, so it never
   mixes into the Bot's home chat. The home chat shows a chip ("Handoff from <A> ran in its own
   chat · Open"). In that chat the task shows as a message from the first Bot, never as you. The
   Bot runs with its own folder, its own apps and its own approvals, and **asks before each step**:
   every card offers only **Allow once** and **Deny**, with no "Allow this session", no saved
   rule and no permission level answering for you. That holds for messages you type there too,
   because the chat holds another Bot's words.
   A Bot takes one handoff at a time. If it's busy, the next one waits ("<Bot> is busy; it's next").
   A Bot whose chat only waits for your answer (its questions, an approval) isn't busy: the
   handoff starts in its own chat, and the questions wait for you.
4. **The answer waits for you.** Under its reply, and on the first Bot's card, you get **Send back
   to <A>** or **Keep here**. Both Bots' rows in the sidebar say it waits for you. Only Send back delivers it, into a new chat of the first Bot. An
   answer is text: files the second Bot makes stay in its own `out/`.

<p>
  <img src="../showcase/handoff-02-answer-waits-1440-dark.png" width="720" alt="The handoff card after Inbox Triage answered: its draft for Ana, and the buttons Send back to Research Analyst and Keep here">
</p>

## Limits, by design

- **One step at a time.** A Bot can't hand on work it was handed. One target per block, one block
  per reply.
- **From the home chat only.** A Bot proposes handoffs from its home chat. A handoff written in any
  other chat says so on its card and isn't used.
- **Handoff chats fold away.** A Bot's **Chats** list names each one by who it's with: "Handoff from
  Research Analyst" for one it was handed, "Answer from Inbox Triage" for one sent back. Closed ones are archived, and old ones are removed after a while. The
  handoff's record and the home chat's chip stay.
- **Daily caps.** By default a Bot sends at most 20 handoffs a day and receives at most 20, and a
  pair of Bots exchanges at most 10 a day in each direction. Change them in **Settings ›
  Permissions › Handoff limits** (1 to 50). Caps reset at midnight your time. Every handoff a Bot receives also counts
  as its automatic work.
- **"Always allow" is narrow.** It covers one pair in one direction (<A> → <B>), and only chains you
  started by typing: a handoff from a routine always asks. It sends at most 10 a day by itself, then
  the cards ask again. It's listed in **Settings › Permissions** with both Bots' faces, and in each Bot's
  Rules, with Revoke. It's tied to both Bots: a new Bot made under the same name doesn't inherit it.
- **Stop pauses handoffs.** **Stop all**, or stopping a Bot from the roster, pauses handoffs until
  you turn them back on in **Settings › Permissions** (**Pause handoffs**). **Stop all** also stops any
  handoff that is working. Handoffs you allowed wait meanwhile.
- **Text from another Bot is shown as text.** Hidden characters and tag-like text in a task or an
  answer are made visible as marks, and an answer's links and images aren't live. Read a handoff the
  way you'd read an email from a stranger: anything a Bot read can try to steer it.
- **A model this computer can't run gets nothing.** A handoff to a Bot whose model isn't available
  here is refused, and an answer to one is kept.
- **On a phone** you can see handoffs, but you answer them on your computer.

You get a push when a handoff or its answer waits for you, through the usual "needs you" push
(see [Your phone](remote-access.md#push)).

Both Claude and Codex Bots can hand off and receive handoffs.

To talk with several Bots at once, use a [group chat](rooms.md).

Design and threat model: [docs/hld/handoffs-rooms.md](../hld/handoffs-rooms.md).

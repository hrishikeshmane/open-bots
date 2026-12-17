# Group chats

A group chat is one conversation with 2 to 6 of your Bots. Ask once, and the right Bots answer in turn.
Each one still works in its own folder and asks before it acts.

<p>
  <img src="../showcase/room-1440-dark.png" width="560" alt="A group chat called Offsite: you ask Research Analyst and Expense Manager about Lisbon and each answers in turn, then Chief of Staff, the lead, answers the two messages that name nobody; the panel lists the members, with Offsite settings">
  <img src="../showcase/phone-room-390-dark.png" width="160" alt="The same group chat on a phone">
</p>

## Make one

A group chat needs at least 2 Bots: **New group chat** shows on the New Bot page once you have two.

1. Open **New Bot** (the **+** next to Search at the top of the sidebar) and pick **New group chat**,
   below the templates. Or press Ctrl+K (⌘K on a Mac) and pick **New group chat…**.
2. Give it a name and, if you like, what it's for.
3. Pick 2 to 6 Bots. The first you pick is the **lead**. A check marks each one you picked, and
   until the group chat can be made a line says what is missing ("Pick at least 2 Bots.").
4. Set a daily budget under **Usage** if you like, then make the group chat.

Close the form before you finish (a tap outside it, Esc, a reload) and it keeps what you filled
in, until you make the group chat or close the tab. A Bot you picked that is gone since drops out.

Group chats take Claude Bots only for now. You make, change and delete group chats on your computer.
A group chat shows in the sidebar, under your Bots.

## Change one

Open the group chat's panel (its name at the top), then **<its name> settings**.

- **Name**: type a new one and press Enter. Its Bots see it on their next turn.
- **Members**: **Add a Bot** adds one of your Claude Bots (up to 6); **Remove** takes one out (a
  group chat keeps at least 2). The group chat says who joined and who left. A Bot you take out loses its notes
  and chats in this group chat; the Bot, its memory and its own chats stay. Take out the lead and the
  next Bot leads. A Bot that is answering right now can't be taken out until it finishes.
- **Delete** is at the bottom of the same page.

## Talk in it

- **A message that names nobody** goes to the lead.
- **`@Name`** wakes that Bot. Name several and they answer one at a time, in that order.
  Each one sees the replies before it.
- **`@everyone`** wakes every Bot in the group chat, the lead last.
- **Reply** on a Bot's message wakes only that Bot.
- `@Name` for a Bot that isn't in the group chat wakes nobody: OpenBots says so, and who answers
  instead.
- Under the box you type in, one line says who your message goes to and about what the group chat
  will have used today with it: "Goes to Writer · about 60k of 1M tokens today". While a Bot works it
  says your message sends after it finishes.
- A message sent while a Bot works waits its turn. The feed says how many wait.
- What you type stays with its group chat: go to another one and its box has its own words, or
  none.
- A Bot with nothing new to add stays quiet.
- A Bot can pass part of the task to another Bot in the group chat, without a tap. Each message gets
  two rounds. Then the group chat waits for you.
- `@Name` written by a Bot wakes nobody. Only your messages route.

## Each Bot keeps its own space

- In a group chat a Bot has a folder of its own, with its persona and its notes for that group chat (`NOTES.md`).
- It can't read its private memory, other Bots or other group chats.
- It has no apps in a group chat.
- Every card it raises offers only **Allow once** and **Deny**. Saved rules don't answer them.
  The card says which group chat asked.
- Bots can't add routines or ask for apps from a group chat.

## Budget and Stop

- Every group chat has a daily token budget: 1M by default (about 50 replies), from 10k to 10M. Every token counts, so a one-line reply is about 19k.
- Change it in the group chat's settings (**Usage**), or when you make the group chat.
  Every turn in the group chat counts. **Usage** shows what it used today.
- At the budget the group chat pauses until tomorrow. Its card's **Raise the budget** opens **Usage**,
  where **Raise and resume** raises it and goes on. After you lower the budget below what the group chat
  used today (**Usage** says so before you save), the next message you write pauses it the same way and
  waits under the card; **Raise and resume** sends it.
- If OpenBots can't read what the group chat spent, it counts that reply at a guess (**Usage** says how
  many). Two guesses in a row pause the group chat rather than go on guessing: its card and **Usage** offer
  **Resume**.
- **Stop** (the composer's Stop, or **Stop this group chat** in Ctrl+K) interrupts the Bot that's
  working and drops what was waiting. The group chat shows **Stopped**: write again to go on. A
  reply that was already written when you pressed Stop still shows; a message Stop dropped says
  **Not sent**, with **Retry** to send it again.
- **Stop all** stops every group chat too.

## Good to know

- A time stamp ("Today 3:45 PM") says "Yesterday 3:45 PM" once midnight passes, with no reload.
- The **New** line in a group chat marks what came since you last looked on this device (a Bot's
  chat remembers that across your devices; a group chat, for now, on each one).
- On a phone you can read and write in a group chat. Rename it, change its Bots or raise its budget on
  your computer.
- Deleting a group chat removes its messages and the Bots' notes there. The Bots, their memory and their
  own chats stay.
- **Search** at the top of the sidebar (and the Search page) finds what was said in a group chat,
  yours and the Bots', next to messages in Bots' chats. Open a match to go to that message in the
  group chat.
- At most 8 group chats. At 8, **New group chat** says so (delete one to make another) instead of
  showing its form.
- With more than about 500 Bots, a Bot in a group chat can't be kept apart from all the others, so it
  is skipped there and the group chat says why. Delete Bots you no longer use.

Design and threat model: [docs/hld/handoffs-rooms.md](../hld/handoffs-rooms.md#rooms-phase-1-v05).

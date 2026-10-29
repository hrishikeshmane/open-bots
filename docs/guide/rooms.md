# Rooms

A room is one conversation with 2 to 6 of your Bots. Ask once, and the right Bots answer in turn.
Each one still works in its own folder and asks before it acts.

<p>
  <img src="../showcase/room-1440-dark.png" width="560" alt="A room called Offsite: you ask Research Analyst and Expense Manager about Lisbon, each answers in turn, then Chief of Staff, the lead, answers a message that names nobody and works on the next; the panel lists the members; under the composer, it sends after Chief of Staff finishes, 33k of 1M tokens used today">
  <img src="../showcase/phone-room-390-dark.png" width="160" alt="The same room on a phone">
</p>

## Make one

A room needs at least 2 Bots: **New room** shows on the New Bot page once you have two.

1. Open **New Bot** (the **+** next to Search at the top of the sidebar) and pick **New room**, below the
   templates. Or press Ctrl+K (⌘K on a Mac) and pick **New room…**.
2. Give it a name and, if you like, what it's for.
3. Pick 2 to 6 Bots, and mark one as the **Lead**.
4. Set a daily budget, then make the room.

Rooms take Claude Bots only for now. You make and delete rooms on your computer.
A room shows in the sidebar, under your Bots.

## Talk in it

- **A message that names nobody** goes to the lead.
- **`@Name`** wakes that Bot. Name several and they answer one at a time, in that order.
  Each one sees the replies before it.
- **`@everyone`** wakes every Bot in the room, the lead last.
- **Reply** on a Bot's message wakes only that Bot.
- The line under the composer says where your message goes ("Goes to Research Analyst and
  Expense Manager") and about how much of today's budget it will use. A message sent while a Bot works waits its turn ("Sends after … finishes").
- A Bot with nothing new to add stays quiet.
- A Bot can pass part of the task to another Bot in the room, without a tap. Each message gets
  two rounds. Then the room waits for you.
- `@Name` written by a Bot wakes nobody. Only your messages route.

## Each Bot keeps its own space

- In a room a Bot has a folder of its own, with its persona and its room notes (`NOTES.md`).
- It can't read its private memory, other Bots or other rooms.
- It has no apps in a room.
- Every card it raises offers only **Allow once** and **Deny**. Saved rules don't answer them.
  The card says which room asked.
- Bots can't add routines or ask for apps from a room.

## Budget and Stop

- Every room has a daily token budget: 1M by default (about 50 replies), from 10k to 10M. Every token counts, so a one-line reply is about 19k.
- Change it in the room's menu (the **⋯** at the top, **Budget**), or when you make the room.
  Every turn in the room counts. The room's menu shows what it used today, and so does the line
  under the composer while a Bot works.
- At the budget the room pauses until tomorrow. The card offers **Raise and resume**. A message you
  write after lowering the budget below what the room used today pauses it the same way and waits
  under the card; **Raise and resume** sends it.
- If OpenBots can't read what the room spent, the room pauses rather than guess.
- **Stop room** (the room's menu, or the composer's Stop) interrupts the Bot that's working and
  drops what was waiting. The room shows **Stopped**: write again to go on, or **Resume** in its
  menu.
- **Stop all** stops every room too.

## Good to know

- On a phone you can read and write in a room. Raise its budget on your computer.
- Deleting a room removes its messages and the Bots' room notes. The Bots, their memory and their
  own chats stay.
- At most 8 rooms.

Design and threat model: [docs/hld/handoffs-rooms.md](../hld/handoffs-rooms.md#rooms-phase-1-v05).

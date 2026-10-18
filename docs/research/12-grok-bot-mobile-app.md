# 12 — Grok Bot mobile app (iOS/iPadOS)

Source: App Store listing https://apps.apple.com/us/app/grok-bot/id6794501026, the iTunes lookup API (`itunes.apple.com/lookup?id=6794501026`) and the customer-reviews RSS feed (150 most recent reviews), all fetched 2026-10-14. The screenshots are kept outside the repo at `~/.t3/scratch/opne-bots-src/appstore/shot-{1..9}.jpg` (5 iPhone, 4 iPad). They are X Corp marketing assets, so don't commit or publish them.

## Listing facts [C]

| Field | Value |
| --- | --- |
| Seller | X Corp. (legal footer: © 2026 Anysphere, Inc.; terms and privacy at cursor.com) |
| Released | 2026-08-11 · current version 1.14.0 (2026-10-06) |
| Rating | **4.90 ★ from 10,309 ratings** |
| Requirements | iOS 18+, 89 MB, free download (paid plans in-app) |
| 1.14.0 release notes | "Your messages now send faster, and your bot starts replying faster." "Getting started is quicker, so you can meet your first bot and start chatting sooner." "Improved information hierarchy of your bot's profile." |

The listing copy repeats the desktop positioning: "AI teammates and AI coworkers you can hand real work to", "keep going even after you close your laptop", "Text from your phone or pick up the same thread on desktop", "only comes back when your approval is needed", "Stay in the loop only when something needs your yes".

## Screens (from the screenshots) [C]

**1. Splash / sign-in (iPhone + iPad).** White canvas with 8–10 floating Bot characters of different shapes: circle, triangle, droplet, cloud, hexagon, rounded square, arch, blob. Each has two tilted white capsule eyes. Centered "Grok Bot", the subtitle "Your team of always-on agents that finish the work.", and one dark pill button, "Sign in →" ("Log In or Sign Up" on iPad).

**2. Home = the roster (iPhone).**
- Top bar: the user's avatar in a circle on the left; floating circular **search** and **+** buttons on the right.
- **Pinned Bots** show as three big avatars (~100pt) with names underneath ("Chief of Staff", "EA", "Inbox Manager"). Pinned Bots are *not* repeated in the list below.
- **Flat list** sorted by recency, with no section headers. Each row has a 52pt avatar, the name in semibold, a timestamp on the right ("8:41 AM", "Yesterday", "Tuesday") and a one-line preview that reads like a status report: "Outreach drafts queued for approval.", "Shortlist of 6 candidates ready.", "Receipts coded — one needs a look.", "3 new listings match your filters."
- There is no tab bar.

**3. Chat (iPhone).**
- A floating header with no bar background: a circular **back** button, a **pill holding the Bot's avatar and name** (it opens the Bot's profile), and a circular **computer** button on the right.
- Centered timestamp "Today 8:00 AM".
- **Bot messages are light-gray bubbles on the left**, split into several short bubbles ("8am routine done. Inbox triaged, 3 unread left." / "One email from Dan needs a reply. I drafted one in your inbox.").
- **User messages are black bubbles on the right.**
- **Email draft card**: a gray bubble titled "New email" holding a white body (the email text), with two equal-width buttons: **Send email** (black) and **Discard** (gray). After use it shows a status chip ("Answered" on iPad).
- **Link and file cards** (Google Docs icon, "Q3 board deck v4", "docs.google.com") sit inside gray bubbles.
- **Emoji reactions** (👍) attach to the bottom-left of a bubble.
- One-word confirmations as their own tiny bubble: "Done", "Sent", "Pulled and added".
- Composer: a separate circular **+** button, then a pill input "Ask Inbox Manager" with a gray circular **mic** button inside. The send button appears once you type (inferred).

**4. Computer view (iPhone + iPad).**
- Full-screen **black** background with the Bot's remote screen letterboxed in the middle (16:10, showing a browser "Sign in to Acme CRM").
- Header: back (iPhone) or ✕ (iPad), the Bot pill, a **keyboard** button (type into the remote screen), and **…**. iPad adds **?** (help).
- Bottom corners on iPad: a clipboard button (paste) and a keyboard button.
- This is the take-control surface for logins and 2FA.

**5. iPad layout.**
- Two panes. Left (~240pt): search and +, pinned avatars (the selected one highlighted with a rounded tile), the flat list, and the account email at the bottom.
- Right: chat with a **sidebar toggle**, the Bot pill and the computer button.
- No details pane is visible; the Bot profile opens from the pill.
- iPad chat bubbles are compact (13pt text) with multiple timestamp groups ("Today 7:40 AM", "Today 7:58 AM", "Today 8:15 AM"…).

## Review themes (150 most recent reviews, versions 1.13–1.14) [R]

Distribution: 131 × 5★, 3 × 4★, 3 × 3★, 2 × 2★, 11 × 1★.

**Why people love it** (verbatim):
- "literally magic … It just works"
- "There's more time in the day now."
- "It has completed 95% of my admin workload this week"
- "Literally every manual task is now automated and running in the background"
- "A team of VAs at your fingertips"
- "So easy even a boomer like me can do it" · "I'm 66 years old so anybody can use these tools" · "Been on this planet for 51 years and I've always wanted something like this"
- "felt like the first time I logged on to the internet via dial up"
- "Deleted newsletters and old emails 8,000 made folders … 3 hours sorting through 12,000"
- "My new best friend!"

**Why people leave** (verbatim):
- **Usage limits and cost (the biggest theme):** "A weeks usage runs in about a day or 2" · "Credits run out in about an hour and don't reset for a month. No such limits with Muse." · "way to expensive" for personal use · "my free trial was up" after one task.
- **Account bans with no explanation:** "Account was blocked by cursor. Will not give a reason … holding my business hostage" · "Out of nowhere I got banned and lost access to everything".
- **Billing confusion:** different prices in-app and on the web, an extra-usage purchase that didn't apply, "Unexpected Cloud Agent charges … no clear warning".
- **Loss of the live screen view:** "I can no longer see the screen showing what my bot is doing … That feature was really helpful. Please bring it back."
- **Quality:** "hallucinates a lot and dont follow the instructions strictly" · "glorified chatbot … Claude Cowork, ChatGPT Work can perform computer actions".
- **Friction:** "Too difficult to login!", a loop asking to connect SuperGrok, and "The new updated avatars looks weird and ugly".

## Implications for OpenBots [I]

1. **Mobile web must feel like the iPhone app**, not a squeezed desktop:
   - Home is the roster: pinned big avatars, then a recency list with status-report previews.
   - The chat has a floating header (back · Bot pill · computer).
   - The composer has a separate + button and a pill input with mic.
   - Draft cards use two equal-width buttons.
   - The Bot profile is a sheet opened from the pill.
2. **On iPad and tablet: two panes** (roster + chat) with a sidebar toggle; the details pane becomes an overlay.
3. **Always keep a "watch it work" view.** Users explicitly ask for it; Grok removed it from the home screen and drew complaints. Our computer view is T3's preview browser, and it should be reachable from the chat header on every screen size.
4. **Our structural advantages answer the top complaints directly:**
   - The user's own Claude or Codex subscription means no metered weekly pool on top of it.
   - No vendor account means nobody can suspend it.
   - Self-hosting means no surprise charges.
   - Show the subscription's real usage windows clearly (T3 already tracks them).
5. **Avatars matter emotionally.** People notice and complain when they change. Keep the character system stable and let users pick a shape and color.

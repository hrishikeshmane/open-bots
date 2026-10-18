Verdict: **FIX**. The bones are right (T3 tokens verified against `themePalettes.ts:137-264`; 46rem/52px/8px geometry matches `index.css`). What reads "generated" is redundancy and three visible defects, not the palette. Prioritized:

**P0 — defects visible in both screenshots**
1. Composer clips the Slack card (`mockup.html` `.scroll` padding-bottom 170px isn't enough; the card sits under the gradient). Anchor the transcript to its tail: `.scroll{display:flex;flex-direction:column;justify-content:flex-end}` and let the "Today" divider scroll off the top. Also cut content (see 4).
2. Computer thumbnail (`.screen`, `.ln`) is a skeleton loader, and in dark it's invisible (#141414 lines on #161616). Since the state is *Idle*, don't show a window at all: a 1-row item "Computer · Idle since 7:42 · Open ›" (same `.li` style as Routines). Show a real screenshot only when Working.
3. Green `.live` dot in the topbar says "working" while the pane says "Idle". Per Grok (research §3.2, line 325) green = working. Make the dot `--faint` or remove it when idle.

**P1 — redundancy (the main source of "mockup smell")**
4. Delete `.pins`. Four of five Bots repeat 60px below. Grok's pinned tiles only make sense with a long roster.
5. Apps appear three times: footer stack (`.stack`), "Gmail" chip in the card header, and the details "Apps" row. Keep only the card-header chip; footer "Connect apps" becomes text + chevron; drop the details Apps block.
6. Details has tabs "Overview / Memory / Library" *and* a Memory section. Remove the `.seg`; keep identity → Computer (1 row) → Routines → Memory. Narrow the pane 304→280px (T3's 17.5rem).
7. "Today" divider + "Morning scan ran at 7:30" event are two stacked centered captions. Keep the event chip, drop the hairlines on "Today" (plain 12px caption).
8. Topbar: drop the `Primary` chip (it's already in the details subtitle) and the theme + settings icon buttons (Grok puts appearance in Settings). Right side = Computer status + panel toggle.

**P2 — cards and type**
9. Email card ~270px tall. Collapse `.fields` to one line: "To **Lilet Park** · Re: Q4 renewal" (13px, muted). Use "Nothing sends until you approve" as the card subtitle instead of "Draft · ready to send" and delete the `.note`. Buttons: Send (primary) · Edit · overflow `…` instead of "Discard". Target ≤180px.
10. `.done` list: bold label + "→" + mixed bold numerals is busy. Use "**Calendar** — 2pm double-booking resolved" and un-bold the numbers. Drop the "Deck" line (three bullets became two; it also helps P0-1).
11. Bot voice: all-lowercase ("morning. here's…", "sent. the legal…") reads affected; Grok's copy is sentence case. Also "the legal thread" is never introduced; say "the DPA thread" and reference it in the Inbox bullet.
12. Keep bubble-less assistant messages (T3) and gray user bubble; it's cleaner than Grok's gray bot bubbles and consistent with the cards. Composer placeholder 15px → 14.5px to match body.
13. "Needs you" pill is the only saturated chrome in the UI and forces the preview to truncate. Replace with a 7px `--warning` dot in `.meta` (unread stays `--strong` dot); the preview "Wants to post in #team-ops" already carries the meaning.
14. Pending row: replace the three dots with a 20px animated avatar in the 28px column (Grok §3.2 line 313: "the avatar is the progress indicator"); drop `padding-left:40px`.

**Also noted**
- Chief's "41 unread" and Inbox Triage's "41 unread → 6 need a reply" imply two Bots doing the same job; change Inbox Triage's preview.
- Sidebar bottom ~40% is empty after removing pins; that's fine (Linear-sparse), don't fill it.
- Avatars read fine at 26px; eye proportions are not the problem.

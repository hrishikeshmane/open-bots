(a) Round-1 list applied correctly. All 14 items verified in `docs/hld/mockup.html` (flex-end + scrollTop :121/:401; one-row Computer :365; faint idle dot :123; pins gone; seg gone, 280px :74; chips only in card headers; collapsed email card :301-318; dots :98-100; bobbing 20px avatar :183-186). Theme toggle in the account row is a fine deviation.

(b) Last 10%, in order:

1. **Top clip (defect, both themes).** "Morning. Here's where things stand:" is cut mid-glyph under the topbar. Add `mask-image: linear-gradient(to bottom, transparent, #000 24px)` on `.scroll` (matches T3's `--workspace-titlebar-scroll-fade-height: 1.5rem`, index.css:127) and raise `padding-top` 24→32px so the fade never eats a readable line.

2. **Quote fill vs email body.** Drop `.quote`'s background (:159). In dark, #161616 on #111 is a smudge anyway. Make the two cards structurally parallel: Slack card gets a `.meta` line `To #team-ops · as Chief of Staff`, then plain 13.5px text, exactly like `To Lilet Park · Re: Q4 renewal`. Lighter and more consistent.

3. **Topbar status is triple-coded**: dot + monitor icon + "Idle" (:271). Remove the dot when idle; show a green dot only when Working.

4. **Details pane header: leave it headerless.** Linear's side panel does the same. Only nudge: `.inner` padding-top 22→20px so the 52px avatar's top aligns with the topbar title cap height; the hairline stopping at the pane is fine.

(c) Yes, slightly sterile — the Bot color appears in avatars only. One signature detail, which is also canonical Grok (research §8 line 168, 203, 814: "user bubbles tinted in the Bot's color"):

- Define `--bot: #7c6cf2` once on `.main` and `.details` (it's hardcoded inline seven times now) and set `.user { background: color-mix(in srgb, var(--bot) 11%, var(--surface)); }` light, `22%` dark, text stays `--strong`. This makes the transcript read as *this* Bot's room, fixes the near-invisible dark user bubble (#161616 on #0a0a0a), and costs zero chrome.
- Optional, same mechanism: composer focused state `border-color: color-mix(in srgb, var(--bot) 35%, var(--border))`. Show it in the mockup since the composer is the hero.
- Skip eyes-tracking-the-composer. The bobbing pending avatar already carries the character motion; more is clutter.

**FIX** — items 1 and 2 are visible defects; 3, the bubble tint, and the composer ring are the premium delta. Then SHIP.

Also noted
- Dark hairlines (`--border-soft` #171717 on #0a0a0a) are nearly invisible; consider #1a1a1a for topbar/sidebar edges only.
- Slack footer "View full request" vs email footer "…" is asymmetric but defensible; leave.
- "Nothing sends until you approve" + "asked because posting is set to Ask first": good copy, Grok-faithful.

Verdict: **FIX**. The structure is right (Grok home, T3 chat, sheet, computer) but four things stop it feeling shipped, and one is a real information loss.

**Must fix (phone)**

1. **Approval request vanishes on phone home.** Chief of Staff is the only bot needing you, but its status lives in the `.row.pinned` that phone hides (`mockup.html:283`), and `.pin` (`:278`) carries no badge. Grok's m-40 puts the dot on the avatar; do the same: wrap pin avatars in `.avw`, add an amber 14px badge (and green for working), and swap the pin caption to the status word when set ("Approval" in `--warning`). Also unify names: pin says "Expenses", row says "Expense Manager".
2. **Tap targets under 44pt.** `.fab` 40px (`:94`), `.me` 40px, `.botpill` 40px, `.composer-m .plus` 28px wide (`:325`), `.mic` 36px (`:327`), `.li` rows ~52px fine. Make all round controls 44px on phone; composer pill 56px.
3. **Sheet has no close affordance.** Only the scrim (top 12% at 88dvh, `:334`) dismisses. Add a 44px "Done"/× top-right of the sheet, and drop to 92dvh.
4. **Account/usage/Hidden Bots/Connect apps have no home on phone** (`.side-foot { display:none }`, `:298`). Your own research calls usage visibility the #1 churn driver; the 38% plan meter is unreachable. Make the "YO" avatar (`:379`, no `data-act`) open an account sheet (plan meter, Hidden Bots, Connect apps, theme toggle). That also answers Unsure #1: remove the theme fab from the header; two buttons like Grok.

**Should fix**

5. Approval card footer: "Always allow" bordered next to borderless "Deny" reads as one half-button. Make both equal secondary buttons, or Deny a full-width text row below. Gmail chip shows on phone (`:498`) while Slack's is `d-only` (`:526`); pick one.
6. Sub-13px type on phone: `.card-h .t span` 12px (`:162`), `.row .meta time` and `.st-word` 12.5px (`:105`), `.worked` 12.5px, `.caption` 12px. iOS footnote is 13pt; bump these to 13–14px inside the phone block.
7. Pins are small: 76px (`:279`) vs Grok's ~125px on 390. Go 100px, label 15px.
8. Computer view: ~60% black void; "Watching" chip (`:614`) contradicts "Idle since 7:42". Top-align the screen under the header, use the lower space for a 3-line action log ("Opened portal.northwind.co · 7:41"), chip → "Paused". Caption copy: "Paused at 7:42 AM — needs your sign-in."

**Desktop regression check**

Not clean. Two new elements leaked onto desktop: the "Worked for 48s ›" line (`:178`, no `d-only`/`m-only` gate) and the "Usage this week" row (`:583`), which wraps to "14 / runs" at 280px (visible in desktop-light.png). Either gate them or accept them as approved and fix the wrap (`white-space:nowrap`, shorten to "3.1% · 14 runs").

**Tablet**: fine as 2-pane with drawer; keep desktop sections (Unsure #5: no). `.t-panel .i-right` (`:261`) matches nothing, dead rule.

**Testing**: hash presets only; no click path exercised. One real click-through (row → chat → pill → sheet → Computer → close) before calling it done.

**Also noted**
- Unsure #2: bubble-less is correct given no avatar/name shown; Unsure #3: no, the pill is enough.
- `<body data-view="chat">` default (`:351`) flashes chat before JS flips to home on phone; set via CSS or inline script in `<head>`.

# Judge: F-tokens (theme.css port of T3 #24865/#25251/#25323/#25778)

## Scores (1-5)
| Criterion | C1 | C2 |
|---|---|---|
| Calm / owner taste | 4 | 4 |
| Reuse of T3 tuned values | 5 | 4 |
| Accessibility (AA) | 3 | 5 |
| Accuracy of claims | 4 | 4 |
| QA plan | 5 | 5 |
| **Total** | **21** | **22** |

Both agree on the same core: radius 0.5rem, the lucide 1.75 `:where` rule, light text zinc-900, the light composer hairline, the #ebebed light bubble, emerald-700/red-700 diff colours, dark canvas #000, a literal #1e1e1e dark bubble, muted #a3a3a3, input 11%, the index.html:9 meta, the useTheme.test.ts edits, and a new contrast unit test. Neutral primary and Bot colours stay ours in both.

## Base pick: C1, with C2's AA work grafted in
C1 follows "Reuse T3 first" more closely. It takes T3's dark `--border` 8% and `--border-soft` 6% alpha, plus `--sidebar-border: var(--border)` (all verified in HEAD index.css, lines 1178 and 1273). On #111 cards, 8% white is #242424, 1.22:1, against today's #1f1f1f at 1.15:1. So copied primitives lift the way T3 tuned them. On black, 8% is #141414 at 1.14:1, where #1f1f1f is 1.27:1. That is dimmer but calmer. C1 already gives a fallback (QA check 1) if the divider fades. C2 keeps #1f1f1f and invents `--strong #09090b`. Neither is wrong, but both are extra divergence from T3 that we would have to maintain.

## Grafts
1. **From C2: raise dark `--faint` to #868686.** Fix it at the token, not at one call site. I recomputed: #7d7d7d is 4.05:1 on #1e1e1e and 4.19:1 on dark `--row-active` #1a1b1b, so it fails AA in both places (today it is 3.91 on the #212121 bubble). #868686 gives 4.58 / 4.74 / 5.19 on #111, which passes and still sits below muted #a3a3a3. Still apply C1's HeldMessages.tsx:35 change to `text-muted-foreground`. Light faint #71717b is also 4.05 on the light #ebebed bubble, and no token bump fixes that. Extend the contrast test to the bubble and row-active pairs.
2. **From C2: handle the explicit `strokeWidth={2}` lucide icons and add its extra QA checks.** The six lucide sites are Cards.tsx:935 and FeedRows.tsx:329/401/465/582/635. Decide in shots whether to bump them to 2.25. Also add C2's checks for the Computer view tab chips on black and grain banding on Sidebar/AppShell.

## Verified claims
- The line anchors in theme.css (43, 44, 52, 62, 69, 124, 128, 129, 149, 223, 226-229, 233, 234, 244, 248, 276) match the file.
- theme.css has no entry in sync-manifest.json.
- index.html:9 is `#0a0a0a`.
- useTheme.test.ts hard-codes `#0a0a0a` at lines 22, 52, 91 and 99.
- MOBILE.md lines 20 and 32 say `#0a0a0a`.
- HeldMessages.tsx:35 is `text-faint`.
- calm-shots.ts shoots 1440x900 and 390x844 and has no channels shot.
- There are 12 `calc(var(--radius-lg)-1px)` hits, against the "8 sites" C1 claims.
- T3's manifest is #161616, as C2 says.

## Recomputed contrast ratios (sRGB WCAG)
- #059669 on #fcfcfc is 3.67 and on #fff is 3.77. Both candidates are right, each against a different background.
- #a3a3a3 on #000 is 8.33, and on #1e1e1e it is 6.61.
- #1e1e1e on #000 is 1.26.
- #71717b on #ebebed is 4.05.
- #62626b on #ebebed is 5.07.

## Factual errors and weak spots
**C1:**
- It says it "keeps the `--faint` tier" and calls that sufficient, but misses the 4.19 failure on dark row-active.
- It counts menu.tsx:162 among the "explicit 2s". That is a raw `<svg>` without the `.lucide` class, like Icons.tsx:722, so the rule never touches it. C1 flags this only for Icons.
- It says "8 sites" for `rounded-[calc(var(--radius-lg)-1px)]`. Grep finds 12.

**C2:**
- It says the light status tokens "are already the -700 shades T3 uses". Ours is #15803d (green-700). T3 uses emerald-700 #047857. C1 correctly ports it.
- "Light is the system default for most users" is unsupported.
- It lists dark muted on canvas "before" as 6.7. My computed value is 6.61.
- `--strong #09090b` is our own invention, not T3. It is low risk but not needed.

**Both:** the light faint-on-bubble failure (4.05) is left to "don't use it there". That is acceptable only if the contrast test enforces it.

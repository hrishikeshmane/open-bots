# Design system and sync status (07-design-system-sync)

Pin 88d104a35f (2026-10-19) to HEAD 29f33af7d7 (2026-10-28). About 30 PRs change the design system. One theme dominates: T3's **design overhaul** (#24865, then #25251, #25323, #25324, #25778), now the only design. It brings a 0.5rem radius scale (4/6/8/12/16), 1.75 lucide strokes, Inter on Windows/Linux, zinc-900 light text, a **true-black dark canvas** with a #1e1e1e user bubble, neutral row fills, and blue kept only for action and state. The rest is primitive polish (dialogs keep their content while closing, MiddleTruncate cuts at a whole letter, MenuSearchInput, CheckboxMark), a11y work (screen-reader announcements, RTL, Reduce Motion) and repo-wide noise (`"use client"` removal #22587, comment halving #21514, effect-reason lint #26161).
**Sync:** of 79 manifest entries, 17 are unchanged, 61 changed and 1 was deleted. No component/ui primitive was added, removed or renamed upstream. No `copy` entry pulls a new npm dep, a new `@t3tools/*` import or a sibling missing from the manifest. But `sync-ui update` will **break the build in 4 places** (listed in Notes), so the update cannot be a blind pass.

## User-visible changes, newest first

| Date | PR | What the user sees now | Why (from PR) | Main upstream files | Verdict for OpenBots |
|---|---|---|---|---|---|
| 10-29 / 10-23 | #25588 #23924 (menu.tsx) | `MenuSearchInput`, `width="content"` menus, `icon` checkbox variant | searchable menus match comboboxes | ui/menu.tsx | COPY. Useful for a searchable Bot or model picker |
| 10-28 | #26449 | Chat tables wrap at word boundaries and fit the lane. No collapsed mode, 24rem cell cap | Collapsed tables were unreadable until you expanded them | index.css `.chat-markdown table` | PORT to packages/bot-ui/src/markdown/BotMarkdown.tsx (our table is `w-max min-w-full`, so it scrolls sideways on a phone). S |
| 10-28 | #22348 | Theme color pickers use popover glass | consistency | settings theme editor | SKIP (no theme editor) |
| 10-28 | #25869 | Simpler composer: grouped controls, effort words, no collapsed state. `ComposerControlChevron`/`Separator` removed | composer was noisy | ComposerControl.tsx, ComposerSurface.tsx | COPY, but it breaks Composer.tsx:696 (see Notes). Composer area owns the UX call |
| 10-27 | #25778 | New design is the only design. Splash, `theme-color` and desktop background are `#000` | two styles were hard to maintain; dark mode flashed gray before true black | index.css, many | PORT the tokens (row below). Also set our PWA `theme-color` and manifest background to match whichever dark canvas we pick |
| 10-27 | #25877 | F6 cycles workspace areas, and a focused area shows a 2px ring (`[data-workspace-area]:focus-visible`) | keyboard a11y | index.css, sidebar.tsx | SKIP for now (desktop-coding chrome). The ring rule is cheap if we add areas later |
| 10-27 | #25066 | Context chips drop their pill and stay readable on every theme | readability | ContextChip.tsx, contextChipParts.tsx | SKIP (coding chips) |
| 10-26 | #25323 | Dark user bubble is a solid ~#1e1e1e, level with the selected sidebar row | on true black the 4%-white bubble came out at #0a0a0a and vanished | index.css `--message-surface` | PORT with the canvas change: theme.css `--user-bubble` dark. S |
| 10-26 | #25251 | Colour returns where it means something: identity icons in colour, blue for switches/checkbox/focus/sliders, green/red/muted-blue diff marks, chat tables 14px | #24865's grayscale looked flat and hid state | index.css, many | PORT the principle (our Bot colours are identity, blue or primary for action). Diff tokens SKIP |
| 10-25 | #24865 | The overhaul: Inter on Win/Linux, radius 0.625rem→0.5rem, lucide stroke 2→1.75, light text zinc-800→900, darker light status/diff tokens (emerald-700/red-700), dark `--border` 6→8%, `--input` 8→11%, `--muted-foreground` neutral-400, a lighter light-mode `--shadow-composer`, sidebar icon colour 60→85% | a designer and a 4-model council scored the app 7/10 (fonts, radii, icons, hierarchy); this got it to 9.5 | index.css, ~all components | PORT tokens into packages/bot-ui/src/styles/theme.css (we have our own token file, not a copy of index.css). S-M. No new dep: we already self-host Inter |
| 10-25 | #25329 #25316 #25335 | Composer corners, context strip and stacked notices lose double edges and dark bands | visual bugs | ComposerBanner/ComposerSurface.tsx, utils.ts | COPY |
| 10-25 | #23255 | Question options show a real radio (`CheckboxMark`) and an aligned shortcut `Kbd` | options looked like plain text | ComposerPendingUserInputPanel.tsx, checkbox.tsx | COPY checkbox.tsx, then PORT into the adapted src/chat/PendingUserInput.tsx. S |
| 10-25 | #23178 | Code highlights 7x faster (@pierre/highlights). Some languages colour differently or plain (prisma, ini, dotenv) | Shiki took ~2s on large files | lib/incrementalHighlighting.ts, syntaxHighlighting.ts | NEEDS-BUMP: @pierre/diffs 1.5.2→1.6.1 (T3 catalog plus T3's local patch). Comes with the T3 pin bump |
| 10-25 | #25328 | Branch names and paths in MiddleTruncate cut at a whole letter with a flush "…", and the tail snaps to a word | ragged CSS ellipsis | ui/middle-truncate.tsx | COPY |
| 10-24 / 10-23 | #23752 #23780 #23676 #23839 | Screen readers hear when the open chat starts, needs you or finishes. They can wrap to the first/last message and are told which chat a shortcut opened | a11y | chat/ThreadActivityAnnouncer.tsx, threadActivityAnnouncement.ts, MessagesTimeline.tsx | PORT: an aria-live announcer in apps/bot-web/src/features/chat/ChatView.tsx ("Bot is replying / needs you / done"). M |
| 10-23 | #24036 | Blockquotes inherit text colour with a 35% currentColor rule | muted quotes were unreadable on some themes | index.css | PORT one line in BotMarkdown.tsx blockquote if we mute ours. S |
| 10-22 | #22777 | Arabic and Hebrew read and navigate right to left (markdown, composer, sidebar), with logical CSS (`padding-inline-start`) | RTL users | markdownTextDirection.ts, composer-text-direction.ts, index.css | PORT: we already put `dir="auto"` on some markdown; extend it to every block and the composer. S-M |
| 10-22 | #23799 | No em dashes in product copy | style | many | PORT as a copy rule (scripts/check-status-words.mjs could flag "—"). S |
| 10-20 | #21960 | Dialogs, alert dialogs and sheets keep their content while they animate closed | content blanked mid-close | ui/dialog.tsx, alert-dialog.tsx, sheet.tsx | COPY (free fix for our sheets) |
| 10-20 | #18636 | Toast and list icons line up with the first line of text (`h-lh`) | misaligned icons | ui/toast.tsx | PORT into the adapted toast.tsx (small) |
| 10-20 | #18814 #16014 | Status animations stop and programmatic scrolls jump under Reduce Motion | a11y | ThreadStatusIndicators.tsx, pageScrollController.ts | Already covered (theme.css has 9 reduced-motion blocks). Check chat scroll-to-end uses `behavior: "auto"` under reduce. S |
| 10-20 | #22587 #21514 #26161 | `"use client"` removed, comments halved, effect-reason lint comments | repo hygiene | ~every copy | COPY (noise; makes the diff look bigger than it is) |
| 10-20 | #23233 | Provider updates no longer pop toasts on launch; `hiddenToastActionProps` removed | noisy launch | ui/toastHelpers.ts | COPY, plus a 1-line edit to the adapted toast.tsx |

## Top picks for OpenBots

1. **Take the new token set into theme.css (S-M).** Radius 0.5rem, the lucide 1.75 stroke base rule (`:where(svg.lucide[stroke-width="2"]) { stroke-width: 1.75 }` in `@layer base`), light text zinc-900, dark border/input 8%/11%, `--muted-foreground` neutral-400, the light `--shadow-composer`. Every copied primitive was tuned against these values upstream, so leaving ours at the old values leaves the copies slightly off. File: packages/bot-ui/src/styles/theme.css.
2. **True-black dark canvas plus a #1e1e1e bubble (S).** It matches Grok-style calm and our sidebar is already `#000`. Change `--canvas`, `--user-bubble` and the PWA theme-color together. Screenshot at 390px. Files: theme.css, apps/bot-web PWA manifest/index.html.
3. **`sync-ui update` of the copy entries (S, after the 4 fixes in Notes).** 45 of the 60 copy entries changed. 42 update cleanly; toastHelpers needs a 1-line edit to the adapted toast.tsx; hold ComposerBannerStack, ComposerControl and HighlightedCodeLines. Dialog/sheet content kept while closing, MiddleTruncate, MenuSearchInput, CheckboxMark, kbd/select/combobox polish.
4. **Hold or fork the decision dock (M).** Upstream deleted the 1/N peek stack that DecisionDock/RoomDock are built on (#25401). Recommendation: switch `components/chat/ComposerBannerStack.tsx` to `adapted` at its pinned content, keep our dock, and `accept` later. Re-designing the dock is a chat-area decision.
5. **Chat tables that wrap and fit the lane (S).** #26449's rules in BotMarkdown.tsx. This is a real phone win.
6. **Screen-reader announcer for Bot activity (M).** #23752's pattern in features/chat/ChatView.tsx.
7. **Question options with radio and Kbd (S).** CheckboxMark into src/chat/PendingUserInput.tsx.
8. **RTL `dir="auto"` everywhere text is user or Bot written (S-M).** BotMarkdown.tsx, PeerMarkdown.tsx, Composer.tsx.

## New components/ui primitives worth ADDing

No primitive was added upstream since the pin (`git diff --name-status` shows only test files added under components/ui). Primitives that exist at HEAD but that we do not copy:
- `ui/draft-input.tsx` (13 lines): commit-on-blur input for settings. It needs `hooks/useCommitOnBlur` added too. **ADD candidate** for Settings text fields (Bot name, instructions), S.
- `ui/refresh-icon.tsx` (38 lines): spinning refresh glyph (cva, visibleAnimation, both in manifest). ADD if Channels/Settings get a "check again" button.
- `ui/discovery-list.tsx` (37 lines, react only): ADD candidate for empty or first-run lists. Look at it first.
- `ui/color-picker.tsx` (221 lines): it needs `lib/color` (not in manifest). Maybe for Bot colour, but we already have a swatch picker. SKIP.
- `ui/calendar.tsx`: needs **new npm dep @daypicker/react**. SKIP unless scheduled tasks need a date picker.
- `ui/sidebar.tsx` (864 lines, MorphIcon, useResizeDrag ...), `sidebarState.ts`, `panel-tab-close-button.tsx`, `standalone-page.tsx` (imports T3Wordmark): SKIP (coding chrome or branding).

## Sync status of all 79 manifest entries

Status = commits on the upstream path since the pin, and diff lines. "Import" = whether HEAD pulls a new import that would make `sync-ui update` fail or need an `add` (verified by resolving every import at HEAD against the manifest), and any break in our code.

| Local (packages/bot-ui/) | Upstream (apps/web/src/) | Mode | Status | What changed | PRs | Import / breakage |
|---|---|---|---|---|---|---|
| src/chat/ComposerBanner.tsx | components/chat/ComposerBanner.tsx | copy | changed: 4, +10/-52 | `placement` prop and `Peek` removed (attached only); corner radius depends on density; button rows rounded-xl with hover | #25401 #25329 #22546 #21514 | none; BREAKS nothing we use |
| src/chat/ComposerBannerStack.tsx | components/chat/ComposerBannerStack.tsx | copy | changed: 9, +75/-271 | rewritten: no 1/N peek stack; flat `group` list (environment/attention); `priority` and `ComposerBannerStackContent` gone (#25401) | #26161 #25401 #25238 #22228 #21514 #20086 #20054 #19810 #18919 | none new; **BREAKS** DecisionDock.tsx + RoomDock.tsx (type + behaviour) |
| src/chat/ComposerControl.tsx | components/chat/ComposerControl.tsx | copy | changed: 2, +3/-45 | `ComposerControlChevron` and `ComposerControlSeparator` removed (#25869 grouped controls) | #25869 #24865 | none; **BREAKS** Composer.tsx:696 (ComposerControlChevron) |
| src/chat/ComposerPrimaryActions.tsx | components/chat/ComposerPrimaryActions.tsx | adapted | changed: 8, +32/-39 | send tooltip shows platform modifier; compact toggle fixes; channel art | #26238 #26138 #25818 #25778 #24865 #22436 #22075 #17111 | adapted; send tooltip uses `isMacPlatform` (in our utils.ts already) |
| src/chat/ComposerSurface.tsx | components/chat/ComposerSurface.tsx | copy | changed: 5, +13/-28 | rounded-3xl to rounded-2xl; `contextStrip` prop renamed `contextRow`; context strip becomes a plain row (#25869) | #25869 #25335 #25316 #24865 #21514 | none; we do not pass contextStrip |
| src/chat/HtmlRenderDocument.tsx | components/files/BrowserDocumentFrame.tsx | adapted | changed: 5, +101/-105 | one message listener (#25456); PDF/office previews (#21469) | #26161 #25456 #21514 #21469 #17736 | adapted; new siblings PdfViewer, fileSurfaceChrome (not needed for HtmlRenderDocument) |
| src/chat/HtmlRenderFrame.tsx | components/chat/HtmlRenderFrame.tsx | adapted | changed: 4, +23/-46 | asset URLs re-mint without effects (#24970); ref-callback Escape/copy (#25246) | #26161 #25246 #24970 #21514 | adapted; new assets/longLivedAssetUrls (not ours) |
| src/chat/PendingApproval.tsx | components/chat/ComposerPendingApprovalPanel.tsx | adapted | deleted (3 commits) | **DELETED** (#26255); not a rename: approvals now render as `components/chat/TimelinePendingApprovalRow.tsx` on the timeline | #26255 #23799 #22546 | n/a: re-point the adapted entry or drop it |
| src/chat/PendingApproval.tsx | components/chat/ComposerPendingApprovalActions.tsx | adapted | changed: 2, +49/-24 | uses `InlineButton`; compact approval menu; em-dash copy | #26255 #22566 | adapted; InlineButton is in our button.tsx copy |
| src/chat/PendingUserInput.tsx | components/chat/ComposerPendingUserInputPanel.tsx | adapted | changed: 6, +59/-40 | options show a radio (`CheckboxMark`) and aligned `Kbd` key (#23255); background-thread context | #26161 #24847 #23255 #22229 #21933 #21514 | adapted; new sibling backgroundThread.ts (T3-only) |
| src/chat/WorkLog.tsx | components/chat/WorkLog.tsx | copy | changed: 2, +2/-3 | comment/lint only | #26161 #21514 | none |
| src/components/alert-dialog.tsx | components/ui/alert-dialog.tsx | copy | changed: 2, +9/-3 | keeps content while closing (`renderRetainedPopup`, #21960) | #22587 #21960 | imports dialog.tsx (in manifest) |
| src/components/alert.tsx | components/ui/alert.tsx | copy | unchanged | unchanged |  |  |
| src/components/anchoredCopyToast.ts | components/ui/anchoredCopyToast.ts | copy | unchanged | unchanged |  |  |
| src/components/AnimatedHeight.tsx | components/AnimatedHeight.tsx | copy | changed: 2, +2/-2 | lint comments only | #26161 #22587 | none |
| src/components/autocomplete.tsx | components/ui/autocomplete.tsx | copy | changed: 2, +0/-3 | `use client` removed | #22587 #21514 | none |
| src/components/badge.tsx | components/ui/badge.tsx | copy | changed: 2, +1/-4 | comment only | #22587 #21514 | none |
| src/components/button.tsx | components/ui/button.tsx | copy | changed: 3, +1/-3 | InlineButton `picker` variant drops dotted underline (underline only when open) | #25778 #24865 #22587 | none |
| src/components/checkbox.tsx | components/ui/checkbox.tsx | copy | changed: 3, +35/-10 | new `CheckboxMark` export (look without hidden input) | #23255 #22587 #21514 | none |
| src/components/collapsible-section-header.tsx | components/ui/collapsible-section-header.tsx | copy | changed: 3, +7/-4 | `info` tone removed; muted tone brighter; collapsed chevron points right (-rotate-90); rule hidden when there is an accessory | #25778 #25251 #24865 | none (we never use tone=info) |
| src/components/collapsible.tsx | components/ui/collapsible.tsx | copy | changed: 1, +0/-2 | `use client` removed | #22587 | none |
| src/components/combobox.tsx | components/ui/combobox.tsx | copy | changed: 4, +2/-7 | item hover/selected fills become foreground/9% and 6% (neutral) | #25778 #25251 #22587 #21514 | none |
| src/components/command.tsx | components/ui/command.tsx | copy | changed: 5, +7/-6 | palette focuses its input first; footer gets a top border | #25778 #25315 #25251 #22587 #21514 | none (adds react useRef) |
| src/components/dialog-styles.ts | components/ui/dialog-styles.ts | copy | unchanged | unchanged |  |  |
| src/components/dialog.tsx | components/ui/dialog.tsx | copy | changed: 2, +31/-3 | `Dialog` wrapper keeps popup content while closing; exports ControlledOpenContext, renderRetainedPopup (#21960) | #22587 #21960 | none |
| src/components/DiffPanelShell.tsx | components/DiffPanelShell.tsx | copy | unchanged | unchanged |  |  |
| src/components/empty.tsx | components/ui/empty.tsx | copy | unchanged | unchanged |  |  |
| src/components/FoldedSettingsSection.tsx | components/settings/FoldedSettingsSection.tsx | adapted | unchanged | unchanged |  |  |
| src/components/group.tsx | components/ui/group.tsx | copy | changed: 1, +0/-1 | `use client` removed | #22587 | none |
| src/components/Icons.tsx | components/Icons.tsx | copy | changed: 1, +0/-250 | 6 forge icons removed (GitHub, GitLab, AzureDevOps, Bitbucket, Forgejo, GitCafe) to provider definitions (#23998) | #23998 | none; we use none of them |
| src/components/input-group.tsx | components/ui/input-group.tsx | copy | changed: 1, +0/-2 | `use client` removed | #22587 | none |
| src/components/input.tsx | components/ui/input.tsx | copy | changed: 1, +0/-2 | `use client` removed | #22587 | none |
| src/components/kbd.tsx | components/ui/kbd.tsx | copy | changed: 2, +1/-1 | bg-muted to bg-foreground/[0.07] | #25778 #25251 | none |
| src/components/label.tsx | components/ui/label.tsx | copy | changed: 1, +0/-2 | `use client` removed | #22587 | none |
| src/components/menu.tsx | components/ui/menu.tsx | copy | changed: 6, +56/-13 | new `MenuSearchInput`, `width="content"` popup, `icon` checkbox variant, 1.75 check stroke | #25588 #24865 #23924 #22587 #22566 #21514 | imports input.tsx + spinner.tsx (both in manifest) |
| src/components/middle-truncate.tsx | components/ui/middle-truncate.tsx | copy | changed: 4, +79/-8 | cuts at a whole letter with a flush tail ellipsis (ResizeObserver + clip-path), word-snapped tail | #26161 #25328 #24865 #21514 | imports lib/observeResize (in manifest) |
| src/components/number-field.tsx | components/ui/number-field.tsx | copy | changed: 1, +0/-2 | `use client` removed | #22587 | none |
| src/components/popover.tsx | components/ui/popover.tsx | copy | changed: 2, +3/-7 | comments only | #22587 #21514 | none |
| src/components/preview-card.tsx | components/ui/preview-card.tsx | copy | unchanged | unchanged |  |  |
| src/components/ProviderRow.tsx | components/settings/ProviderInstanceCard.tsx | adapted | changed: 9, +75/-90 | provider settings as explicit flows (#25524); dead code removed (#26238) | #26238 #25778 #25524 #25251 #23799 #22591 #22587 #21514 #18623 | adapted; T3-only siblings |
| src/components/ProviderRow.tsx | components/settings/providerStatus.ts | adapted | changed: 2, +30/-3 | unchecked Antigravity sign-in neutral (#18623) | #21514 #18623 | adapted |
| src/components/qr-code.tsx | components/ui/qr-code.tsx | copy | unchanged | unchanged |  |  |
| src/components/radio-group.tsx | components/ui/radio-group.tsx | copy | changed: 2, +0/-3 | comment only | #22587 #21514 | none |
| src/components/RightPanelSheet.tsx | components/RightPanelSheet.tsx | copy | unchanged | unchanged |  |  |
| src/components/scroll-area.tsx | components/ui/scroll-area.tsx | copy | changed: 1, +0/-2 | `use client` removed | #22587 | none |
| src/components/select.tsx | components/ui/select.tsx | copy | changed: 2, +2/-3 | chevron size-3/50% to size-3.5/70% | #24865 #22587 | none |
| src/components/separator.tsx | components/ui/separator.tsx | copy | unchanged | unchanged |  |  |
| src/components/SettingsGroup.tsx | components/settings/SettingsGroup.tsx | copy | changed: 1, +1/-0 | adds `data-slot="settings-group"` | #25251 | none |
| src/components/settingsLayout.tsx | components/settings/settingsLayout.tsx | adapted | changed: 3, +73/-26 | derived state, no effects (#25070); search reaches collapsed rows (#18903); scope sentence/inheritance | #25070 #24865 #18903 | adapted; new scope siblings are T3-only |
| src/components/sheet.tsx | components/ui/sheet.tsx | copy | changed: 2, +9/-3 | keeps content while closing (#21960) | #22587 #21960 | imports dialog.tsx (in manifest) |
| src/components/skeleton.tsx | components/ui/skeleton.tsx | copy | unchanged | unchanged |  |  |
| src/components/spinner.tsx | components/ui/spinner.tsx | copy | unchanged | unchanged |  |  |
| src/components/switch.tsx | components/ui/switch.tsx | copy | changed: 2, +1/-5 | comment only | #22587 #21514 | none |
| src/components/table.tsx | components/ui/table.tsx | copy | unchanged | unchanged |  |  |
| src/components/textarea.tsx | components/ui/textarea.tsx | copy | changed: 1, +0/-2 | `use client` removed | #22587 | none |
| src/components/toast.logic.ts | components/ui/toast.logic.ts | adapted | changed: 1, +2/-5 | comments only | #21514 | adapted |
| src/components/toast.tsx | components/ui/toast.tsx | adapted | changed: 7, +48/-13 | buffered toast managers (#25233); icon aligns to first line `h-lh` (#18636); full-width content (#23777); drops `hiddenToastActionProps` re-export | #26161 #25233 #23777 #23233 #22587 #21514 #18636 | adapted; **must drop** its re-export of hiddenToastActionProps when toastHelpers updates |
| src/components/toastHelpers.ts | components/ui/toastHelpers.ts | copy | changed: 2, +0/-10 | `hiddenToastActionProps` removed (#23233) | #23233 #22587 | none; breaks our adapted toast.tsx:757 re-export |
| src/components/toggle-group.tsx | components/ui/toggle-group.tsx | copy | changed: 1, +0/-2 | `use client` removed | #22587 | none |
| src/components/toggle.tsx | components/ui/toggle.tsx | copy | changed: 1, +0/-2 | `use client` removed | #22587 | none |
| src/components/tooltip.tsx | components/ui/tooltip.tsx | copy | changed: 2, +2/-2 | lint/comment only | #26161 #21514 | none |
| src/components/wizard.tsx | components/ui/wizard.tsx | copy | unchanged | unchanged |  |  |
| src/components/WorkspaceBreadcrumb.tsx | components/WorkspaceBreadcrumb.tsx | copy | unchanged | unchanged |  |  |
| src/components/WorkspacePageContainer.tsx | components/WorkspacePageContainer.tsx | copy | unchanged | unchanged |  |  |
| src/hooks/useCopyToClipboard.ts | hooks/useCopyToClipboard.ts | copy | changed: 2, +1/-1 | comment only | #26161 #21514 | none |
| src/hooks/useStableCallback.ts | hooks/useStableCallback.ts | copy | changed: 3, +6/-8 | useLayoutEffect to useInsertionEffect (callbacks fresh before layout effects, #25489) | #26161 #25489 #21514 | none |
| src/lib/env.ts | env.ts | adapted | changed: 1, +1/-4 | comments only | #21514 | adapted |
| src/lib/observeResize.ts | lib/observeResize.ts | copy | changed: 1, +1/-6 | comments only | #21514 | none |
| src/lib/Sidebar.motion.ts | components/Sidebar.motion.ts | copy | changed: 1, +4/-7 | comments only | #21514 | none |
| src/lib/utils.ts | lib/utils.ts | adapted | changed: 2, +8/-3 | twMerge knows `bg-composer-seam-*` image classes (#25316) | #25316 #21514 | adapted; 1-line merge |
| src/lib/visibleAnimation.ts | lib/visibleAnimation.ts | copy | changed: 1, +0/-1 | comment only | #21514 | none |
| src/lib/windowControlsOverlay.ts | lib/windowControlsOverlay.ts | copy | changed: 1, +1/-3 | comments only | #21514 | none |
| src/markdown/highlight.ts | lib/syntaxHighlighting.ts | adapted | changed: 3, +7/-7 | @pierre/highlights engine; `pierre-light` theme dropped (#23178, #25778) | #25778 #25251 #23178 | adapted; NEEDS-BUMP @pierre/diffs 1.5.2 to 1.6.1 (T3 catalog + patch) |
| src/markdown/highlight.ts | lib/incrementalHighlighting.ts | adapted | changed: 2, +97/-59 | rewritten on codeToTokens/renderTokenLines; exports `highlightCodeToHast` (#23178) | #25778 #23178 | adapted; NEEDS-BUMP @pierre/diffs 1.6.1 |
| src/markdown/HighlightedCodeLines.tsx | components/chat/HighlightedCodeLines.tsx | copy | changed: 2, +5/-7 | type now from `highlightCodeToHast` in lib/incrementalHighlighting | #23178 #21514 | **BREAKS** typecheck: our adapted markdown/highlight.ts lacks `highlightCodeToHast` |
| src/markdown/incremental.ts | markdown-incremental.ts | copy | changed: 1, +5/-14 | comments only | #21514 | none |
| src/chat/ContextWindowMeter.tsx | components/chat/ContextWindowMeter.tsx | adapted | unchanged | unchanged |  |  |
| src/chat/ContextWindowMeter.tsx | lib/contextWindow.ts | adapted | changed: 5, +20/-6 | perf: streamed text and visit marks no longer re-render (#23117, #23124) | #23124 #23117 #22075 #21514 #18332 | adapted; new `import type` from @t3tools/client-runtime/state/shell (adapter must re-export, or keep local type) |
| src/components/WebhookDeliveriesDialog.tsx | components/settings/ScheduledTasksSettings.tsx | adapted | changed: 10, +282/-82 | +282: webhook settings flows, settings regrouped (#25651), em dashes gone | #26350 #26238 #25651 #25070 #23799 #22234 #22230 #22194 #21514 #18653 | adapted; many T3-only siblings |

## Notes

- **`sync-ui update` breaks in 4 places (verified by grep):**
  1. `ComposerBannerStack.tsx`: `ComposerBannerStackContent`, the `content` entries and `priority` are gone, and the stack no longer peeks or pages (#25401). It breaks apps/bot-web/src/features/chat/DecisionDock.tsx:13,179,189,233 and RoomDock.tsx:11,51,70. Make the entry `adapted` at its pinned content before running update.
  2. `ComposerControl.tsx`: `ComposerControlChevron` was removed. It breaks apps/bot-web/src/features/chat/Composer.tsx:22,696. Inline a ChevronDownIcon there, or copy the HEAD composer pattern (#25869).
  3. `HighlightedCodeLines.tsx` (copy) now types against `highlightCodeToHast` from `lib/incrementalHighlighting`. Our adapted `src/markdown/highlight.ts` does not export it, and it only exists with @pierre/diffs 1.6.1. Update this entry only together with the T3 pin bump and a re-port of highlight.ts.
  4. `toastHelpers.ts` drops `hiddenToastActionProps`, but our adapted `src/components/toast.tsx:757` re-exports it. Delete it from that export (nothing else uses it).
- **Adapted entries needing manual action:** `ComposerPendingApprovalPanel.tsx` was **deleted** (#26255) with no rename. Approvals moved to `components/chat/TimelinePendingApprovalRow.tsx` on the timeline. Re-point that adapted entry of src/chat/PendingApproval.tsx to the new row (or drop it) so `sync-ui check` stops failing on it. `lib/contextWindow.ts` now does an `import type` from `@t3tools/client-runtime/state/shell`. If we merge it, keep a local type or re-export the type through packages/t3-adapter.
- **Not a dep problem:** the @fontsource-variable/inter added upstream is unnecessary for us (bot-ui self-hosts InterVariable.woff2). `@formkit/auto-animate` was dropped upstream, and we never used it. New upstream web deps (katex, pele, pdfjs-dist, @betteroffice/*, sql.js …) are not reached by any manifest entry.
- **Removed upstream CSS tokens** (`--update-surface`, `--surface-raised` utility, `--color-code-foreground`, `.surface-subheader`): no copied file or bot-web class uses them (grep). Our `[data-surface-subheader]` attribute selectors in AppShell.tsx still work.
- Tailwind classes introduced in copy-file diffs all resolve to tokens we define (checked against theme.css `--color-*`).
- The upstream token values in this doc are from `git diff 88d104a35f HEAD -- apps/web/src/index.css`. Our theme.css is a separate, hand-kept token file (mockup names plus T3 semantic names), so "COPY" never covers tokens. Token changes are always PORT.
- Other areas: the composer (#25869) and the timeline-end state (#25401) are larger chat-UX changes that areas covering chat/composer should judge. This doc only flags their sync breakage.

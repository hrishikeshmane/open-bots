# C. Phone Return = newline (T3 #21763), candidate 2

## 1. Recommendation
- Bring #21763 in whole. Copy T3's `softwareKeyboard.ts` and `useSoftwareKeyboardOpen.ts` (and its test) into packages/bot-ui unchanged. Pass one new flag, `softKeyboardOpen`, into bot-kit `composerKeyAction`.
- While the on-screen keyboard is open, Return adds a line and the Send button sends. With a hardware keyboard (desktop, a narrow window, an iPad with a keyboard) nothing changes: Enter sends.
- `sync-ui add` can't do the copy yet: the files landed one day after our pin. So we hand-copy them at 34c5a6d446, register them as `adapted` with a "verbatim, ahead of pin" note, and flip them to `copy` at the next bump. Effort S.

## 2. Verified gap (read from the code, not tried on a device)
- `packages/bot-kit/src/chat/composer.ts:38-42`: `Enter` without Shift or Alt returns `"send"` (or `"send-alternate"` with mod). Nothing in it knows about the device.
- `apps/bot-web/src/features/chat/Composer.tsx:582`: `enterKeyHint={props.phone ? "send" : undefined}`, so iOS and Android label Return "send". `:436-444` sends on that action. Soft keyboards have no Shift+Return, so **a phone user can't type a second line**. The only way is to paste one.
- The same gap hits tablets (768-1179px, `app/shell/layout.ts:14-17`) on the soft keyboard: it is the raw box, with no key hint, and Return still sends.
- T3 itself never had this bug. At our pin, `composer-logic.ts:51` returned `null` (no send) for `isMobileViewport`. #21763 swapped the viewport test for real keyboard detection, because narrow desktop windows had lost Enter-to-send. We diverged when we wrote our own key map.
- No blur after send today (`send()`, `Composer.tsx:351-400`). On a phone the keyboard stays up over the reply.

## 3. What the user sees
**Desktop, any width (hardware keyboard).** No change. Enter sends, Shift+Enter adds a line, ⌘/Ctrl+Enter sends the other way. The Send tooltip copy stays as it is.

**390px phone, Bot chat pill and room pill (`Composer.tsx:773`), keyboard up:**
- Return key shows the plain return glyph (the `enterKeyHint` is gone). Tapping it adds a line. The pill grows into T3's box as it already does when text wraps (`items-end` keeps "+", mic and Send on the bottom row).
- Send (the up-arrow disc, `aria-label` "Send", "Steer" or "Queue" from `dispatchLabel`) is the only way to send. No new copy, no hint line, no setting. Calm: the keyboard just behaves like Messages or WhatsApp.
- After a **new** message sends (dispatch `start`), the field blurs, so the keyboard drops and the reply shows (T3 `blurMobileComposerAfterSend`). After a **Steer** or **Queue** (run active), focus stays so you can keep steering (T3 skips the blur when `phase === "running"`).
- Placeholder unchanged ("Message {name}", 12 characters on phones, `:505`).

**Phone with a Bluetooth keyboard / iPad with a keyboard.** Soft keyboard closed, so Enter sends, exactly as on desktop.

**Raw chat (desktop or tablet box, `Composer.tsx:826-887`).** Same rule. Only the keyboard state decides, not the layout branch, so the pill and the box can't drift.

**Voice.** No change in the logic. While dictating, Enter is already swallowed and the field is read-only (`Composer.tsx:405-416`, T3 `voiceInputFreezesEditor`). After Done, the draft holds the text: Return adds a line, and Send or ⌘↵ sends. The mic stays beside Send. Blur-after-send also applies to a dictated message (it goes through the same `send`).

## 4. Copy whole vs adapt vs write; files touched
| File | What |
|---|---|
| `packages/bot-ui/src/lib/softwareKeyboard.ts` | **Copy whole** from T3 `apps/web/src/lib/softwareKeyboard.ts` @34c5a6d446 (83 lines, no imports). Keeps the Ionic attribution comment in place |
| `packages/bot-ui/src/hooks/useSoftwareKeyboardOpen.ts` | **Copy whole**, one import rewritten the way sync-ui would: `../env` becomes `../lib/env` (our `env.ts` entry, `isElectron = false`, sync-manifest.json:413-417) |
| `packages/bot-ui/src/lib/softwareKeyboard.test.ts` | **Copy whole** (187 lines). bot-ui tests already import `vite-plus/test` (`hooks/useTheme.test.ts:1`), so it runs as is |
| `packages/bot-ui/sync-manifest.json` (+ regenerated SYNC.md via `sync-ui md`) | Three entries: `mode: "adapted"`, `commit: 34c5a6d446…`, note "verbatim from #21763, ahead of the pin; switch to copy at the next bump". Why not `copy`: `add` refuses a file missing at the pin (`scripts/sync-ui.mjs:238`). `check` will print `REMOVED upstream` for them until the bump. That is a log line, not a failure (`:177-180`; only hand-edited copies fail, `:285-286`) |
| Licence notice | Ionic's MIT notice (Copyright (c) 2015-present Drifty Co., the source URL). Put it in the bot-ui third-party notices wherever we keep T3's MIT notice, mirroring T3's `third-party-licenses.config.json` entry. No npm dependency |
| `packages/bot-kit/src/chat/composer.ts` | **Write** (2 lines): add `readonly softKeyboardOpen?: boolean` to `state`. In the Enter branch: `if (!event.mod && state.softKeyboardOpen) return "newline";` before the send. ⌘/Ctrl+Enter keeps meaning `send-alternate`. That is our existing meaning; T3 sends "foreground" here, a deliberate keep. Update the header table (`:5-7`): "Enter: newline while the on-screen keyboard is open" |
| `apps/bot-web/src/features/chat/Composer.tsx` | **Adapt (port)**: `const softKeyboardOpen = useSoftwareKeyboardOpen()`. Pass it into the `composerKeyAction` state (`:436-439`). Delete `enterKeyHint` (`:582`). In `send`, after a successful `start` dispatch with `softKeyboardOpen`, call `requestAnimationFrame(() => field.current?.blur())`. Update the header comment (`:6`) |

Not touched: t3-adapter (no `@t3tools/*` import), bot-kit index, ChatView, DecisionDock (it already reads `visualViewport` for its own height, `DecisionDock.tsx:48-55`; leave it). Optional later: the one store could also feed DecisionDock. Not in this change.

Considered and left out: T3's `keyCode === 229 || event.repeat` guards. Our `isComposing` check covers the IME case, and a held Return now just adds lines.

## 5. Pinned server or bump?
Works on the **pinned** server. It is client-only, uses React's `useSyncExternalStore` (already a dependency), and needs no adapter work and no new npm deps. The only pin interaction is the manifest bookkeeping above. At the bump, run `sync-ui update` on the three files and switch them to `copy`. If the files are byte-identical, they're done.

## 6. Tests
**Unit (bot-kit, `packages/bot-kit/src/chat/helpers.test.ts:164` "composer keys"):**
- Soft keyboard open: `Enter` gives `newline`, `Shift+Enter` gives `newline`, `mod+Enter` gives `send-alternate`, `isComposing` gives `null`, and `Escape` still gives `blur`.
- Soft keyboard closed or absent: the current expectations stay exactly as they are (`:176-184`). This covers the narrow-desktop regression T3 fixed.

**Unit (bot-ui):** the copied `softwareKeyboard.test.ts`, with fixtures at 390×844: VirtualKeyboard overlay geometry, the visualViewport fallback, rotation (width change gives no false open), pinch zoom, mounting with the keyboard already open, `isDesktop` doing nothing, and unsubscribe.

**Component (jsdom, bot-web `*.render.test.tsx` pattern):** mock `@open-bots/bot-ui/hooks/useSoftwareKeyboardOpen` to `true`.
- Enter in `composer-input` adds no send call (onSend not called) and leaves the default action alone (newline).
- A click on `composer-send` calls `onSend`, and then `document.activeElement !== field` for `start` but stays focused when `running`.
- With the mock at `false`, Enter calls `onSend`.
- `enterKeyHint` attribute is absent.

**QA e2e at 390×844, light and dark** (a new `scripts/qa/phone-enter-e2e.ts` on the hold-tap pattern: private throwaway stack, fake provider, touch emulation; never the shared ports). Emulate the keyboard by shrinking the visual viewport: CDP `Emulation.setVisibleSize` / `setDeviceMetricsOverride` from 844 to 500 tall, same width. That fires `visualViewport` `resize` with the same width and a drop over 150, Ionic's open signal.
1. Bot chat pill: type "one", press Enter, type "two". The value is "one\ntwo", the pill has opened into the box, and the feed is unchanged. Tap Send: one user bubble with two lines, the field blurred.
2. Run active (fake slow turn): type, tap Steer, focus stays.
3. Restore 844 (keyboard "closed"): Enter sends (hardware-keyboard case).
4. Desktop 1440×900 and a narrow 600×900 desktop window: Enter sends (regression).
5. Raw chat at 820px tablet with the viewport shrunk: Enter adds a line.
6. Dictation (where the fake speech is available): Enter during listening does nothing, after Done Enter adds a line.

Screenshots: the pill grown to two lines, keyboard "open", light and dark. Then one real-device pass on iOS Safari and Android Chrome before release, since emulation can't fake a real IME.

## 7. Effort and risks
**S** (about 2 hours plus the QA script). Risks:
- Heuristic misses (an Android browser that resizes by an odd amount, or an iPad split view). A miss falls back to today's behaviour (Enter sends). That is safe, not worse.
- Our viewport meta uses `interactive-widget=resizes-content` (`apps/bot-web/index.html:5`), the same as T3's, so T3's tuning applies to us as is.
- Blur-after-send on iOS may also drop focus the user wanted; T3 shipped exactly this, and we copy their rule.
- Manifest noise (`REMOVED upstream`) until the bump. Document it in the entry note.

## 8. Alternatives rejected
1. **Width test (`props.phone`: newline on phones).** It's one line, but it is exactly the bug T3 fixed in #21763: a narrow desktop window or a phone with a hardware keyboard loses Enter-to-send. It also misses soft-keyboard tablets.
2. **Write our own keyboard detector in bot-kit or bot-web.** It reinvents tested, licensed upstream code ("Reuse T3 first", "copy whole") and would drift from T3's fixes.
3. **Keep Return as send and add a "new line" control or a hint.** It adds clutter to a calm pill and departs from every chat app's phone convention.
4. **Wait for the T3 bump and `sync-ui add`.** It's cleaner bookkeeping, but phone users can't write two lines today, and the bump also drags in the banner-stack hazard (03-composer.md #25401). Two hand-copied files are cheap to reconcile later.
5. **Keep `enterKeyHint="send"` while the keyboard is closed.** It's pointless: the hint is only ever visible while the keyboard is open.

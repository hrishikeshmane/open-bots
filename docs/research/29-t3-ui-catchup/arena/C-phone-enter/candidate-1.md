# C. Phone Return = new line (T3 #21763), candidate 1

## 1. Recommendation
Copy T3's `lib/softwareKeyboard.ts` and `hooks/useSoftwareKeyboardOpen.ts` whole into packages/bot-ui. Pass one `softKeyboardOpen` flag into bot-kit `composerKeyAction` so Return makes a new line only while the on-screen keyboard is up, and drop `enterKeyHint="send"`.
Fold the keyboard after a first send (not while steering), as T3 does. Narrow desktop windows and hardware keyboards keep Enter-to-send. Client only, works on the pinned server, effort S.

**Gap verified from code (not tried on a device).** `packages/bot-kit/src/chat/composer.ts:40-42` returns `"send"` for any Enter without Shift or Alt. Composer.tsx:436-445 runs it on every textarea keydown and calls `preventDefault()` + `send()`. Composer.tsx:582 sets `enterKeyHint={props.phone ? "send" : undefined}`. Soft keyboards have no Shift+Return, so a phone user cannot type a line break. T3 at our pin already had `if (input.isMobileViewport …) return null` (Enter never sent on a narrow viewport). We never ported that guard. #21763 swapped the width test for real keyboard detection.

## 2. What the user sees
- **Desktop (1440) and a narrow desktop window (390 wide, no on-screen keyboard):** no change. ↵ sends, ⇧↵ makes a new line, ⌘/Ctrl+↵ sends the other way, ⌘. stops. In the phone layout (`layoutModeForWidth` < 768, Composer.tsx:773 pill), Enter still sends, because no soft keyboard is detected.
- **390px phone, keyboard up:** the Return key shows the system's plain "return" label (no blue "Send"). Tapping it adds a line. The Grok-style pill opens into the box as the text wraps (existing behaviour, Composer.tsx:770-772). The round send arrow is how you send. A paired Bluetooth keyboard's ⌘/Ctrl+↵ also sends.
- **After tapping send (idle Bot):** the keyboard folds away so the reply streaming in is visible. **While the Bot works** (send means Steer or Queue), the keyboard stays up so you can keep typing, matching T3's `phase === "running"` exception.
- **Tablet with a hardware keyboard / iPad Magic Keyboard:** no soft keyboard, so Enter sends as on desktop.
- **Copy strings:** none added or changed. The placeholder stays `Message <Bot>` / `Steer <Bot>…` / `Queue a follow-up for <Bot>…`. The send button's aria-label stays `Send` / `Steer` / `Queue`. Its `title="Send (↵)"` is never seen on touch, so leave it alone. Only the code comments change: Composer.tsx:6-7 and composer.ts:5-7 add "on a phone with the keyboard up: ↵ new line, ⌘↵ send".

## 3. Copy whole vs adapt vs write
**Copy whole (verbatim, `copy` entries):**
- `packages/bot-ui/src/lib/softwareKeyboard.ts` ← `apps/web/src/lib/softwareKeyboard.ts` (83 lines, no imports, keeps the Ionic MIT attribution comment inline).
- `packages/bot-ui/src/hooks/useSoftwareKeyboardOpen.ts` ← `hooks/useSoftwareKeyboardOpen.ts`. sync-ui's import rewrite maps `../env` to our `src/lib/env.ts` (manifest `env.ts` entry, sync-manifest.json:413, `isElectron = false`). It also maps `../lib/softwareKeyboard`. No hand edits.
- **Mechanics catch:** `sync-ui add` reads the *pinned* submodule (`add()` → `upstreamExists(headCommit(), …)`, scripts/sync-ui.mjs:232-238), and these files are post-pin, so `add` refuses. Place the two transformed files by hand and add manifest entries with `mode: "copy"`, `commit: "34c5a6d4461ff7be2c1a059c3c51c3496c1e14df"`. That is #21763's commit; neither file changed after it up to HEAD. `check` still verifies them verbatim against that commit (`upstreamAt(entry.commit)` fetches it, sync-ui.mjs:189). Until the bump it also logs a misleading `REMOVED upstream`. It doesn't fail: exit 1 is only for hand-edits, sync-ui.mjs:284-285. Optional 3-line tweak: log `NEWER than pin` when the file exists at `entry.commit` but not at head. At the next bump these become ordinary copies. A precedent for a non-pin commit exists (`lib/utils.ts`, manifest:435).
- Manifest `note` on softwareKeyboard: "includes Ionic keyboard assist, MIT, Copyright (c) 2015-present Drifty Co." That carries into the generated SYNC.md. The repo has no third-party notices file (T3 uses `third-party-licenses.config.json`). For the private alpha the inline comment plus the note is enough. Add a NOTICES entry before going public.

**Adapt (bot-kit, pure):** `packages/bot-kit/src/chat/composer.ts:38` takes `state.softKeyboardOpen?: boolean` (default false). The new Enter branch:
```ts
if (event.key === "Enter") {
  if (event.shiftKey || event.altKey) return "newline";
  if (event.mod) return "send-alternate";
  return state.softKeyboardOpen ? "newline" : "send";
}
```
It also gets T3's `repeat` guard: add `repeat?: boolean` to `ComposerKey`, and return null on a held Enter. `keyCode 229` already misses because we match `key === "Enter"` and IME uses `isComposing`. "newline" falls through the switch's `default` (Composer.tsx:466), so the browser inserts the line. No new handling is needed.

**Write (bot-web, apps/bot-web/src/features/chat/Composer.tsx):**
- Add `const keyboardOpen = useSoftwareKeyboardOpen();` and pass `softKeyboardOpen: keyboardOpen` in the state at :438.
- Delete `enterKeyHint` at :582. T3 sets none. A "send" label on a key that now makes a line would be a lie. "Keep it while the keyboard is closed" means nothing, because the hint only shows on the keyboard.
- Blur after send inside `send()` (:351). It runs for the button and for ⌘↵, after `canSend` passes and before `await props.onSend`: `if (keyboardOpen && !props.running) field.current?.blur();`. This is T3's `shouldBlurMobileComposerOnSubmit` rule (ChatComposer HEAD:2027-2041), reduced to our states: `canSend` already covers disabled, busy and offline.
- Keep the mention list's Enter-picks-a-member (:424). T3's menu also takes Enter before the submit intent.

**Untouched:** t3-adapter, RoomComposer and the Bot chat pill vs raw chat box. Both layouts share one `onKeyDown`, `textarea` and `send` (pill at :773, box after it), so one change covers 1:1 Bot chats, raw chats and rooms. ChatView and RoomChatPage need nothing.

**Voice interplay:** no change. While dictating, the field is read-only and Enter is swallowed (:407-415). iOS shows no keyboard for a read-only field, so the store reads closed, and that is harmless. After Done, the existing focus at :327-334 brings the keyboard back, so the next Return makes a new line and the send arrow folds it. The mic stays beside Send (`sendControls`) with no layout change.

## 4. Pinned server or bump
Works on the pin, because it is pure client code. No adapter work and no new npm deps. The only pin interaction is the sync-ui bookkeeping above.

## 5. Tests
- **bot-kit** `src/chat/helpers.test.ts` (next to :176-184), new `it("keeps Return for a new line while the on-screen keyboard is open")`:
  - With the keyboard open: Enter gives `"newline"`, ⇧↵ gives `"newline"`, mod+Enter gives `"send-alternate"`, isComposing gives null, repeat gives null.
  - With it closed: Enter still gives `"send"` (the narrow desktop case). Existing assertions stay unchanged with the flag omitted.
- **bot-ui:** port T3's `lib/softwareKeyboard.test.ts` (187 lines, same `vite-plus/test` import as useTheme.test.ts) as `src/lib/softwareKeyboard.test.ts`. It covers native geometry and overlay preference, the viewport fallback with and without the API, mounting with the keyboard already open, width changes (rotation) not counting, and desktop being inert. Test files aren't manifest-tracked, so it is ours to keep.
- **bot-web jsdom** `Composer.render.test.tsx`: `vi.mock("@open-bots/bot-ui/hooks/useSoftwareKeyboardOpen")` with a toggle. Cases:
  - phone + open: keyDown Enter does not call `onSend` and `defaultPrevented` is false.
  - Ctrl+Enter calls `onSend` and the textarea is no longer `document.activeElement`.
  - A Send click blurs too.
  - `running: true` + send: the field stays focused.
  - phone + closed (narrow desktop): Enter sends.
  - The textarea has no `enterkeyhint` attribute.
- **QA at 390x844, dark and light** (extend scripts/qa/chat-polish-e2e.ts, which already shoots 390):
  - Set up CDP mobile metrics plus touch emulation. Then `Page.addScriptToEvaluateOnNewDocument` installs a fake `navigator.virtualKeyboard` (an EventTarget with `boundingRect.height`, `overlaysContent: false`), because the store binds at module load.
  - Open it with `geometrychange` at height 300.
  - Variant B: replace `window.visualViewport` with a fake EventTarget and dispatch `resize` 844 → 500 at the same width. This is the iOS path, since iOS has no VirtualKeyboard API.
  - Type "Line one", Return, "Line two". Assert the value has `\n`, the pill opened into the box, and nothing was sent. Screenshot dark and light.
  - Tap send. Assert one user bubble with two lines and that `activeElement` is not the input.
  - With the Bot running: type, tap send. Assert focus is kept.
  - Repeat at 390 with no fake keyboard: Enter sends. At 1440: Enter sends.
- **One real-device pass** (owner's paired phone, iPhone Safari and Android Chrome): emulation can't prove the heuristic.

## 6. Effort and risks
**S** (about half a day including QA). Risks:
- The heuristic misses on some browser (iOS standalone PWA, Samsung Internet). The failure mode is the old behaviour (Return sends), so it is never worse than today.
- `isElectron` is always false here, so the store also runs in desktop browsers. Its guards apply: height within 1px of `innerHeight/scale` means closed, and a width change never opens it. A docked DevTools panel resizes `innerHeight` too. Covered by T3's tests.
- Blur on send could feel abrupt if a send fails: the text comes back with the keyboard folded. That is acceptable and matches T3.
- The manifest's post-pin entries confuse `check` output until the bump (cosmetic).

## 7. Alternatives rejected
1. **Use our `phone` prop (width < 768) or `pointer: coarse` to make Return a new line.** That is exactly what T3 removed in #21763: "a narrow or zoomed desktop window disabled every composer send shortcut". `pointer: coarse` also misfires on an iPad with a keyboard and on touch laptops.
2. **Write our own keyboard detection in bot-kit.** It reinvents a solved, tested, MIT-attributed T3 module and breaks "Reuse T3 first". bot-kit is pure logic, and a DOM store belongs in bot-ui.
3. **A "Return sends" setting (T3 has `sendShortcut`).** It adds a control almost nobody touches, against the calm-UI and progressive-disclosure taste. The automatic behaviour is right for everyone.
4. **Wait for the T3 bump so `sync-ui add` works.** That leaves a real phone bug (no two-line messages) in place for a two-file, client-only change. The hand-placed copies become normal copies at the bump with zero diff.
5. **Keep `enterKeyHint="send"` and send on Return; add a new-line button.** That puts extra chrome in the pill, and T3 and the platform conventions (iMessage, WhatsApp) use Return for a new line plus a send arrow.

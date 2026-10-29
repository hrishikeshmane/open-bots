# Judge: C. Phone Return = new line (T3 #21763)

## Scores (1-5)
| Axis | C1 | C2 |
|---|---|---|
| 1. Calm UX, phone + desktop correctness | 5 | 5 |
| 2. Reuse T3 / sync-ui correctness | 4 | 4 |
| 3. Accuracy of file/line claims | 4 | 4 |
| 4. Test plan | 5 | 3 |
| 5. Risk | 4 | 4 |
| **Total** | **22** | **20** |

Both have the same core design: copy `softwareKeyboard.ts` + `useSoftwareKeyboardOpen.ts` at 34c5a6d446, add one `softKeyboardOpen` flag to bot-kit `composerKeyAction`, drop `enterKeyHint`, blur after an idle send (not while running), no new copy, works on the pin. Both match upstream's gate (`isSoftwareKeyboardOpen && Enter && !meta && !ctrl` gives null). The UX is equally calm.

## Base pick: Candidate 1
Its QA emulation actually trips the detector. It keeps T3's `repeat` guard. It uses `copy` mode, so `sync-ui update` takes over on its own at the bump. It also says plainly that the repo has no third-party notices file.

## Grafts from C2
1. Tablet coverage. The 768-1179 raw box on a soft keyboard has the same bug (`layout.ts:14-17`). Add C2's QA step 5 (820px, keyboard open, Enter makes a new line) and its explicit "the pill and the box share one rule" statement.
2. Blur timing. Use C2's `requestAnimationFrame(() => field.current?.blur())`, and do it only on dispatch `start`. That mirrors T3's `composerBlurFrameRef`. C1 blurs synchronously before `await props.onSend`.

(Optional, from C1's own idea, but make it real.) Teach `check` to verify against `entry.commit` when the file exists there but not at the pin. See the first factual error below.

## Factual errors / weak claims
**C1**
- "`check` still verifies them verbatim against that commit (sync-ui.mjs:189)". False. At `scripts/sync-ui.mjs:177-180`, a file absent at the pin logs `REMOVED upstream` and `continue`s before the verbatim block (:187-193). Until the bump, a hand-edited "copy" entry would pass `check` silently. `copy` and `adapted` behave the same here.
- The exit-1 line is :286, not :284-285 (minor).
- "Place the transformed files by hand". It should say they must include the `// Copied from T3 Code ... @ 34c5a6d446` header that `transform()` adds (:91-147). Otherwise the first `update` after the bump creates diff noise. (It is implied, but not stated.)

**C2**
- QA emulation is wrong. `Emulation.setDeviceMetricsOverride` (or `setVisibleSize`) from 844 to 500 shrinks `innerHeight` along with `visualViewport.height`. The store treats `|vv.height - innerHeight/scale| <= 1` as closed (softwareKeyboard.ts at HEAD, `onViewportResize`), so the keyboard never reads open. Steps 1, 2, 5 and 6 would fail or mislead. C1's fake `visualViewport` / `navigator.virtualKeyboard` injection is the correct method.
- It drops T3's `event.repeat` guard ("a held Return now just adds lines"). That ignores the keyboard-closed path, where a held Enter repeats `send` (cheap guard, keep it). The `keyCode 229` skip is fine.
- "Put it ... wherever we keep T3's MIT notice". There is no such file (only the root `LICENSE`, no NOTICES or third-party config). C1 is right.
- Registering the copied test file in the manifest is extra bookkeeping. The test is 187 lines at 34c5 but was pruned to 136 at HEAD (#22557/#22591), so it would show `CHANGED upstream` right after the bump.
- `adapted` + "flip to copy at the bump" is honest labelling, but it is a manual step. `copy` gets the same pre-bump behaviour and updates automatically at the bump.

## Verified correct (both)
- `composer.ts:38-42` Enter gives send. `Composer.tsx:351` `send`, :436-445 key switch, :466 default, :582 `enterKeyHint={props.phone ? "send" : undefined}`, :773 pill.
- The pin's `composer-logic.ts:51` returned null on `isMobileViewport`, so we diverged when we wrote our own key map.
- `add()` refuses post-pin files (:238, `headCommit()` = submodule pin). Neither source file changed between 34c5a6d446 and HEAD. softwareKeyboard.ts is 83 lines with no imports. The hook imports `../env`, which maps to manifest `env.ts` entry (:413-417, `isElectron` false).
- T3's blur skips on `phase === "running"` (ChatComposer HEAD ~:2026-2041). `index.html:5` has `interactive-widget=resizes-content`. `DecisionDock.tsx:48-55` reads `visualViewport`.
- `lib/utils.ts` precedent for a non-pin commit (manifest :435).

# apps/bot-mobile: what comes from T3 Code's mobile app

T3 Code's mobile app (`vendor/t3code/apps/mobile`) is Expo 58 / React Native 0.88 and imports
`@t3tools/*` in about 650 files; only `packages/t3-adapter` may import those. So nothing is imported
from it, and the app is not a fork (docs/research/30-grok-changelog-3.md §6). The pieces below are
copied or adapted by hand. After a T3 bump, diff each upstream file against the new pin and carry
over what applies; bump the versions in `package.json` to the ones `vendor/t3code/apps/mobile/package.json`
pins.

**T3 pin:** `4a68c84103da3859d8b363a009216590b1b795ed` (v0.1.15, `t3-pin.json`). The versions in `package.json` are that pin's; the hand-ported files below were last walked against `9e09926d97` (v0.1.4-nightly.20261028.3841).

| Local file | Upstream (vendor/t3code/apps/mobile) | Mode | Note
| --- | --- | --- | ---
| `package.json` (dependencies) | `package.json` | copy | Same versions for every library both use (expo 58.0.26, react-native 0.88.1, React Navigation 7, reanimated 4.8.0, worklets 0.14.0, gesture-handler ~3.5.0, safe-area-context ~5.11.1, svg 15.16.1, the expo-* modules including expo-blur 58.0.6 and expo-splash-screen ~58.0.14, effect and @effect/atom-react from the catalog). `react-native-screens` and `react-native-enriched-markdown` are T3's own patched tarballs, read from `../mobile/deps/` through the overlay mount (the lockfile key is T3's, so nothing new is resolved). The `expo.install.exclude` and `expo.autolinking.buildFromSource` entries are T3's, cut to those packages.
| `babel.config.js` | `babel.config.js` | copy |
| `metro.config.js` | `metro.config.js` | adapted | Expo's default config with a watch folder over the workspace (ours is the OpenBots checkout, whose `node_modules` live under `vendor/t3code`), and a block list of what never needs crawling. T3's license and stream-script generation and uniwind are dropped.
| `tsconfig.json` | `tsconfig.json` | copy | Plus `skipLibCheck`, `exactOptionalPropertyTypes` (our packages' sources are written for it) and the include list.
| `app.config.ts` | `app.config.ts` | adapted | The shape only: OpenBots' name, scheme (`openbots`), bundle id (`dev.openbots.mobile`), icon and launch screen (`assets/`, from `scripts/make-icons.mjs`; the expo-splash-screen plugin configured as T3's) and plugins (secure store, camera with the QR scanner). No Clerk, widgets, notifications, fonts or custom plugins; `NSAllowsLocalNetworking` for a computer's plain-http link.
| `src/App.tsx` | `src/App.tsx` | adapted | The provider order (atom registry, gesture root, safe area, navigation) without Clerk, appearance settings or the keyboard controller; a dynamic native stack instead of `createStaticNavigation`.
| `src/lib/glass.ts` | `src/native/glass-header-options.ts`, `src/native/scrollEdgeEffects.ts` | adapted | The native bar's options: transparent, scroll-edge effects on iOS 26+, a blur material before. Without the `unstable_*` item-style and Duo-minimization options (they need T3's own navigator, `createV5StackNavigator.ios.tsx`) and the expo-glass-effect probe (an iOS version check instead).
| `src/components/Glass.tsx` | `src/components/ui/GlassBackdrop.tsx` | adapted | expo-blur's chrome material as the fill of the chat's title capsule and the composer's pill (Messages' glass); the surface color off iOS.
| `src/polyfills.ts` | `src/lib/uuid.ts` | adapted | `randomUUID`, `getRandomValues` and `digest` from expo-crypto, as global WebCrypto for the adapter.
| `src/connection/storage.ts` | `src/connection/catalog-store.ts`, `src/persistence/mobile-secure-storage.ts` | adapted | The connection catalog (servers and their bearer credentials) in expo-secure-store, as the adapter's synchronous storage (keys mapped onto the store's alphabet, reads cached so a remove shows at once).
| `src/connection/client.ts` (`nativeHost`) | `src/connection/platform.ts` | adapted | Connectivity from expo-network and wake-ups from AppState, as the adapter's `T3Host` (the adapter's `runtime.ts` already carries the rest of T3's bearer-only platform).
| `src/screens/PairScreen.tsx` (camera) | `src/features/connection/ConnectionsNewRouteScreen.tsx` | adapted | expo-camera's `CameraView` with QR-only barcode settings and `useCameraPermissions`. The screen, the copy and the pairing flow are ours.
| `src/components/Markdown.tsx` | `src/native/EnrichedMarkdownText.tsx` (`enrichedStyle`, the `EnrichedMarkdownText` props) | adapted | T3's style map in bot-web's tokens; no file embeds, skill links, link variants, image menus or math.
| `src/components/Composer.tsx` (the text field) | `src/native/T3ComposerEditor.tsx` | adapted | The plain multiline `TextInput` T3 falls back to; no paste-images (expo-paste-input) or skills. The pill, send and Stop are ours.

**Not copied, and why:**
- `ThreadFeed.tsx` (3,400 lines, ~90 internal imports) and `ThreadComposer.tsx` (1,200): coding UI. The feed's rows come from bot-kit's `createBotFeedDeriver`, the one bot-web's chats use (`src/lib/feed.ts`).
- The iOS composer editor and the other custom native modules (`modules/*`), Clerk (`@clerk/expo`, only for T3 Connect), push registration through T3's relay, widgets, voice, attachments and the share extension: out of scope for v1 (README "v2").
- uniwind and T3's generated themes: the app uses bot-web's own tokens (`src/theme.ts`, from `packages/bot-ui/src/styles/theme.css`).
- `features/layout/AdaptiveWorkspaceLayout.tsx` and the native column views (`native/NativeWorkspaceColumns.ios.tsx`, `NativeLayoutObserver`, the `T3NativeControls` module): a wide window's two columns come from T3's own native code. `src/screens/SplitScreen.tsx` is a small in-tree split (a nested native stack for the list, the chat pane beside it) at a width breakpoint (`src/lib/layout.ts`).

**OpenBots' own code ported to React Native** (not T3's; keep in step with the source):

| Local file | Source | Note
| --- | --- | ---
| `src/avatar/tracks.ts` | `packages/bot-ui/src/avatar/generated/<id>.json`, `still.ts` | Every character's Lottie animation compiled to the properties it moves (per-family key times and eases, per-property value palettes), the markers, `changes`, and each character's still drawing, written by `scripts/sync-avatar-art.mjs`: run it after a change there (`--check` fails when it is stale; `npm run check` runs it). docs/dev/avatars.md "On the phone".
| `src/avatar/motion.ts`, `segments.ts`, `performer.ts`, `machine.ts` | `packages/bot-ui/src/avatar/` (same names) | Copies, as they are, written by the same script: the sequencer the web's player runs.
| `src/avatar/evaluate.ts`, `clock.ts` | `packages/bot-ui/src/avatar/player.ts` (with lottie-web's rules for the properties above) | The evaluator (a frame to transforms) and the shared clock: one frame loop, one timer for every resting avatar, `heldFrom`, paused off screen and in the background.
| `src/components/avatarArt.ts` | `packages/bot-ui/src/avatar/characters.ts`, `motion.ts`, `still.ts` | Every character of both families at rest and in each state's pose, written by the same script; the tests' reference (the app draws from `tracks.ts`).
| `src/components/Avatar.tsx` | `packages/bot-ui/src/avatar/BotAvatar.tsx` (`LiveAvatar`, the tiers), `apps/bot-web/src/features/roster/parts.tsx` (`RosterAvatar`, `BADGE`, `AVATAR_STATE`), `features/chat/ChatPill.tsx` | The animated avatar with react-native-svg and the status badge; bot-kit `lookFor` for the look a Bot didn't choose.
| `src/lib/color.ts` | `packages/bot-ui/src/styles/theme.css` (bubble accent, Polish 18) | The linear-light darkening of your bubble's fill, as a function.
| `src/theme.ts` | `packages/bot-ui/src/styles/theme.css` | Light `:root` and `.dark` values (`--bot-bubble` and `--user-bubble` are the surface in dark).
| `src/lib/bots.ts` | `apps/bot-web/src/features/roster/useRoster.ts`, `model.ts` (`toRosterInput`) | A record as bot-kit roster's input, then `buildRosterView` and `phoneSections`: the web's rows, sections and order (no handoffs, run blockers or sign-in names).
| `src/screens/BotsScreen.tsx` (pins, rows) | `apps/bot-web/src/features/roster/RosterSection.tsx` (`PhoneHome`, `PinTile`, `PhoneRow`) | The pinned Bots as a grid of big faces (three across, the name under each, a More tile past the limit) when two or more are pinned; rows with a 48 px avatar cell, the name with its time, one line; unread in the time and line, the status as the avatar's badge, never a word. The rows run a little larger than the web's (16.5/500, 15, 12 px vertical padding), after Grok Bot's phone home.
| `src/components/ChatPane.tsx` (bubbles, `ChatTitle`) | `packages/bot-ui/src/chat/FeedRows.tsx` (your bubble), `apps/bot-web/src/features/chat/MessageRows.tsx` (the reply bubble), `ChatHeader.tsx` `PhoneChatHeader` | Your messages in the Bot's accent with white text (radius 18, 14×7 padding, 16/23), replies in `--bot-bubble`, the header pill the face with its badge and the name. Your bubble is the primary color (the web's default `--user-accent`, Grok's black), not the tinted setting's Bot color. Floating controls (the header pill, the composer, a card's secondary button) are white with bot-ui's `--shadow-float` in light and glass with a 6% ring in dark (`theme.ts` `floatShadow`); cards are `--bot-bubble` with no border, as Grok's decision cards.
| `src/lib/pairingLink.ts` | `apps/bot-web/src/connection/control.ts` (`loopbackUrl`, `controlFromLink`) | The loopback rule for a link's launcher.
| `src/connection/pair.ts` | `apps/bot-web/src/features/connection/PairRoute.tsx`, `apps/bot-web/src/lib/devices.ts` | The ticket redeem, the phone claim and the renewal, as a native client.
| `src/connection/presence.ts` | `apps/bot-web/src/lib/presence.ts` | One chat's reports, every 20 s while the app is in front.

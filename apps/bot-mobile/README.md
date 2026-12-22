# OpenBots for iPhone and Android (v1)

An Expo app that pairs with one or more OpenBots computers and shows their Bots: the list, each Bot's
chat (history, live replies, working or idle), and its approval cards. It runs on T3 Code's mobile
stack at T3's exact versions (SYNC.md) and talks to the computer only through
`@open-bots/t3-adapter` (the server) and the launcher API (`@open-bots/bot-kit/control`).

## Run it (simulator)

On a Mac with Xcode, an iOS Simulator runtime and CocoaPods (`pod --version`; install it with
Homebrew or RubyGems if it is missing: `expo run:ios` runs `pod install`). The first build compiles
React Native, Reanimated and the screens module from source, so expect well over 10 minutes; later
builds reuse it.

```sh
npm run setup:mobile                     # once: the Expo/React Native toolchain, from T3's lockfile
cd apps/bot-mobile
EXPO_NO_GIT_STATUS=1 npx expo prebuild --platform ios --no-install
npx expo run:ios --device <simulator udid>   # pods + the dev client build (long the first time)
npx expo start --dev-client              # Metro, for later runs
```

What a build downloads, and what checks it:

- `npm run setup:mobile`: npm packages, against T3's lockfile; the code parsers' C sources (npm and
  GitHub), against `scripts/phone-parsers/pins.json`.
- `pod install`: React Native, its dependencies and Hermes prebuilt, from repo.reactnative.dev or Maven
  Central by version, checked only against the sha1 the same site gives; ZXingObjC (the QR scanner)
  from CocoaPods, by version. No digest of ours.
- An Android build: Gradle from services.gradle.org and libraries from Google's Maven, Maven Central
  and JitPack (expo-blur's BlurView), by version. No digest of ours.

Typecheck and tests: `node scripts/ws.mjs typecheck @open-bots/bot-mobile`, `node scripts/ws.mjs test @open-bots/bot-mobile`
(pure modules under `src/lib` and `src/avatar`); every pull request runs both (`.github/workflows/ci.yml`, job `phone`). After a change to the avatars in `packages/bot-ui`,
run `node scripts/sync-avatar-art.mjs` here (docs/dev/avatars.md "On the phone").

## Layout: phones, the iPhone Duo, wide windows

Every bar is UIKit's (`src/lib/glass.ts`, the options T3's mobile app uses): transparent, with the
list's large title collapsing as it scrolls and content scrolling under it. That is what makes the
app behave like Messages on the iPhone Duo: closed, iOS moves Back and the bar's buttons into the
Duo's side bar (the camera and status bar live there; a side safe area, top inset 0), and screens
take their side insets from a native `SafeAreaView` (`edges={["left", "right"]}`), which measures
the view itself, so a sheet or modal gets its own. Top and bottom insets come from
`lib/screenInsets.ts` (a 12 pt floor at the top). The chat's title is a glass capsule and its
composer a glass pill (`Glass.tsx`, expo-blur), both floating over the feed with nothing behind them, as
Messages; the composer drops the home-indicator inset while the keyboard is up.

A wide window (the open Duo's 951×669 pt, an iPad; `lib/layout.ts`, 700 pt) shows two columns
(`SplitScreen`): the Bots list in a 360 pt column with its own native bar, the chosen Bot's chat
beside it under its title capsule; the chat the phone had pushed (unfolding) or else the newest Bot is open
until one is picked. A phone pushes
the Chat route instead; the list asks `lib/chatTarget.ts` which. Feed and composer keep a centered
column (`COLUMN` in `theme.ts`, 720 pt) in either.

Check both poses: the Duo simulator needs the iOS 27.1+ runtime (`xcodebuild -downloadPlatform iOS`),
T3's Device list shows a simulator only after it has booted once, and the Device panel's
`agent-device fold open|closed` switches between the outer (466×678) and inner display.

## QA in the simulator

With no tap tool on the machine (T3's Device panel off, no idb), `scripts/qa-driver.mjs` drives the
app through its dev-only QA hook (`src/dev/qa.ts`, compiled in only when Metro runs with
`EXPO_PUBLIC_OPENBOTS_QA_DRIVER=http://127.0.0.1:<port>`): pair with a link (a fresh one from an
isolated dev stack, `pairFresh`), open a chat, send through the composer, press an approval card's own
button, and a `simctl` screenshot after each step. Launch the dev client straight into Metro with
`xcrun simctl launch <udid> dev.openbots.mobile --initialUrl "http://127.0.0.1:8081?disableOnboarding=1"`
(no "Open in…" prompt, no dev-menu intro). Point it only at a private stack (its own
`OPEN_BOTS_DEV_DIR` under `~/opne-bots-dev/`, its own ports), never 3773/3774 or the shared :4773/:4779.

## Pairing

- **A phone:** on the computer, `openbots pair --phone` (or Settings › Devices › Add a phone) with
  remote access on (`openbots url`, Tailscale Serve). Scan the QR code or paste the link
  (`https://<computer>.ts.net/pair/phone#code=…`). The app reads the computer's remote URLs from its
  own `/openbots.json`, claims the code as a **native device** (no web Origin; every launcher call
  carries `X-OpenBots-Client: native`), then pairs with the server through the gate. The device token
  renews itself before its server session ends.
- **The simulator on the computer itself:** the link `openbots pair` prints for a browser
  (`http://127.0.0.1:<web>/pair?host=…&control=…#token=…&controlTicket=…`) works too: the ticket is
  swapped for the computer's own token on its loopback launcher, as bot-web's `/pair` does. On a real
  phone 127.0.0.1 is the phone, so use Add a phone.
- **Several computers:** pair each one; the name at the top of Bots switches between them (long-press
  one to forget it). Each keeps its own server credential and launcher token in the Keychain.

## What v1 leaves out (v2)

- **Push.** ntfy keeps working. Native push needs a sender decision (an OpenBots relay, Expo push, or
  launcher-held APNs/FCM keys for self-builds; research 30 §6).
- **Voice, attachments, Library, side chats, rooms, routines, settings** beyond host management.
- **Approvals beyond plain ones:** the phone answers Allow once / Deny on a live approval card, using bot-kit's
  feed rows. A draft to edit, a form-style approval, a question or a secret says "Answer this on your
  computer" (Deny stays). "Allow this session" stays on the computer.
- **Not measured on a real tailnet yet:** the phone path (claim, gate, socket) is covered by the
  launcher's tests only. One thing to check there: React Native's WebSocket on iOS may send an Origin of its own
  (the server's address), which the gate allows on the one-origin layout (v0.4's default) but not
  on an older three-origin one.

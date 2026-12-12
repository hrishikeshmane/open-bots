# The phone loop: installable app, push from the launcher, one private remote path (design)

> **2026-11-09:** Where this doc says approval-first (§7.10, §8), read the Bot's permission level.
> At the default level many actions run without a card (`docs/design/permissions-v07.md`). The
> cards that remain reach the phone as described here.

Status: **built.** Phase 1 (A and core B) and phase 2 (the rest of B) merged; **phase C (remote
access) built on `feat/phone-loop-c`** with Fable r1's eight changes, offline e2e `scripts/qa/remote-e2e.ts`
(a fake Tailscale Serve), awaiting its security review and the real-tailnet checklist (§10.4). What
phase C measured and decided is in §7.10. Original author: design agent, 2026-10-16.
Plan item: PLAN.md "Post-MVP roadmap from research 18", item 1 ("the phone loop: PWA, push,
Tailscale Serve"); research 18 §4.1 gap 1 and §5 row 1. Order after this doc: Fable review, then
three builds (§12), each with one review round and a security review for phases B and C.

Measured against:

| Piece | Version | Where |
|---|---|---|
| OpenBots | `build/v1` 97ff995 | this repo |
| The server (T3, internal) | `v0.0.46-nightly.20261012.3021`, commit `7b6d907` | `t3-pin.json` |
| Node | v24.15.0 (`crypto.hkdfSync`, P-256, ES256 with `ieee-p1363` all present) | this host |
| Host | Amazon Linux 2; no `tailscale` or `cloudflared` installed | this host |

Server citations are relative to `vendor/t3code/`. Nothing here was run against a phone, a push
service or a tailnet: those facts are marked **(verify)** and are on the manual checklists (§10.3, §10.4).
No model call was made, and nothing touched 127.0.0.1:3773/3774, `~/.claude`, `~/.codex` or
`~/.t3/userdata`.

**Naming.** This is an internal doc, so it says "T3" where the server's code matters. Every
user-facing string proposed here says "OpenBots", "the server" or "your computer" (PLAN "Rule: T3
Code is an internal abstraction"); `scripts/check-no-t3-copy.mjs` gets the new files (§12).

---

## 1. Summary

1. **The loop:** a Bot asks → the launcher pushes to the phone → a tap opens the installed app on
   the card → the user reads it and answers → the Bot carries on → an opt-in "replied" push. Nothing
   is approved from a lock screen: a notification only opens the card (§8).
2. **Installable app:** a manifest, icons and a hand-written service worker (no new dependency) on
   bot-web's own origin, scope `/`. It precaches the app shell (about 3.4 MB of the 15 MB of JS),
   caches hashed chunks on first use, never touches the server's or the launcher's origins, and
   updates on a tap ("Update ready"). Offline, it opens and says which hop failed. It never shows a
   stale card as answerable and never queues an answer (§5).
3. **Push:** the launcher's notifier gets a second channel, **Web Push** (VAPID, RFC 8291 payload
   encryption in `node:crypto`), beside ntfy. The pipeline, the batching and the fixed vocabulary
   stay as they are. New events: an opt-in **reply ready** and **reminders** for a card that still
   waits (15 min, then 2 h, at most two). Pushes for a Bot are held while someone is watching its
   chat. The app badge and the tab title count the Bots that need you (§6).
4. **Privacy:** Web Push payloads are encrypted to the device, so the push services can't read
   them, and they still carry only the existing vocabulary ("Chief of Staff needs you · wants to
   send an email"). No message text by default, no reply previews in v1 (§6.6).
5. **Remote path (recommended): Tailscale Serve, tailnet only.** Three HTTPS ports on the
   computer's tailnet name map to the three loopback services: the web app (443), a new
   launcher-owned **server gate** in front of the chat server (8443), and the launcher API (9443).
   Funnel is refused. Executor is never exposed. Plain SSH stays documented as best effort, and
   Cloudflare Tunnel is not supported (§7.1).
6. **The server gate** exists because we can't change the server, and it has no Host
   allowlist, an origin check only for cookie sessions, a wildcard CORS, an unauthenticated
   surface (`/oauth/*`, webhooks, `/.well-known/*`) and its own web UI on its port (§3.2). The gate
   pins the Host, allows only the paths bot-web uses, refuses browser navigations (so the server's
   own UI and cookie sign-in never load remotely) and checks the tailnet owner (§7.4).
7. **Phones get their own credentials.** Today's pairing link carries the launcher's master token,
   which lasts until rotated. A phone instead claims a **one-time code** (10 min, one use, 5 tries)
   for a **device token** with narrow scopes, plus a T3 pairing **narrowed to the scopes bot-web
   needs** (no terminal, no provider or settings writes, no file writes). The master token is
   refused on the remote origin (§7.6).
8. **Nothing that widens a Bot can be done remotely:** grants, Executor, sandbox and MCP options,
   Set up, Bot create/delete and persona edits stay at the computer (or over SSH). The phone reads,
   chats, answers cards, edits memory, pins, and manages its own pushes (§7.6, Appendix B).
9. **Revoking a phone** is one command or one tap on the computer: its device token, its push
   subscriptions and its T3 session go together, and its live socket closes at once (§7.8).
10. **Unanswered cards:** the server never expires a pending approval and doesn't reap a session
    that waits on one (§3.3), so a card can wait for days. OpenBots never answers for you: it
    reminds twice, shows "waiting since 9:14", and says honestly when the phone can't reach the
    computer (§8.3).
11. **Tests:** the crypto against RFC vectors, the pipeline with a fake clock, the gate and the
    control API's scope table offline, and an end-to-end run through a **fake Tailscale Serve**
    (a local TLS proxy and Chrome host rules) with pushes delivered by CDP. Then a manual checklist
    on a real iPhone and Android phone (§10).
12. **Top risks:** exposing the server beyond loopback (mitigated by the gate, the owner check
    and refusing Funnel); long-lived credentials on a phone (device tokens, narrow scopes, one-tap
    revoke); a broken service worker bricking the app (network-first navigations, a kill switch);
    and iOS install quirks (§11).

---

## 2. Goals, non-goals and constraints

**Goals.** Approve from the phone within a minute of a Bot asking, without an SSH session. Know
when a Bot needs you while every tab is closed. Install the app on the home screen. Keep the
safety posture: cards fail closed, nothing acts without a tap, connectors only widen at the
computer.

**Non-goals (v1 of this item).** A native app; approving from a notification; an always-on cloud
relay (the computer must be awake and the launcher running); reply previews in pushes; an offline
outbox; the share target (roadmap item 3); public internet exposure of any kind; Executor's connect
pages on the phone (connect apps at the computer).

**Constraints.**
- The server is unmodified (PLAN principles). Everything we need from it is a CLI call the
  launcher already makes (`auth pairing create`, `auth session issue|list|revoke`) or a path bot-web
  already uses.
- New dependencies must already be in T3's lockfile (AGENTS.md rules). There is no `web-push`,
  `workbox` or `vite-plugin-pwa` there, so the service worker and the Web Push sender are ours,
  built on `node:crypto` and the browser's own APIs. QR codes use the Nayuki code T3 already ships
  (`packages/shared/src/qrCode.ts`, re-exported as `@open-bots/t3-adapter/shared/qrCode`).
- Everything still binds to 127.0.0.1. Remote access is a separate, opt-in mode the user turns on
  from the CLI, and it is fail-closed: any drift turns it off.
- Never 3773/3774 on any host (`packages/t3-adapter/src/reservedHosts.ts:29-38`): the remote setup
  refuses a mapping to those ports and never edits a Serve mapping it didn't make (the user's own
  T3 may already use Tailscale HTTPS on 443: `docs/user/remote-access.md:122-148`).

---

## 3. What exists today (facts)

### 3.1 Topology and auth

```
browser ── http://127.0.0.1:5174  bot-web bundle (supervisor's static server, src/static.mjs)
   │  WS + HTTP, bearer ── http://127.0.0.1:4773  the chat server (T3, `serve --host 127.0.0.1`)
   │  HTTP, bearer ──────── http://127.0.0.1:4779  launcher control API (src/control/server.mjs)
   └ (never) ───────────── http://127.0.0.1:4312  Executor (prod; 4399 dev)
```

- The static server only serves files and `/openbots.json`; it sets `no-cache` on everything but
  `/assets/*` (immutable) and has no Host check and no security headers (`src/static.mjs:53-112`).
  Its type table already knows `.webmanifest` (`:21`).
- The control API: loopback peers only, `Host` must be `127.0.0.1|localhost|[::1]:<port>`, CORS only
  for origins in `control/origins.json`, which must match a loopback regex, and a bearer on every
  request except a preflight and the CLI's challenge (`src/control/server.mjs:85,519-549,586`;
  `src/control/token.mjs:44,57-59`). One token for everything, persisted until the user deletes it
  (`token.mjs:1-35`).
- Pairing: `openbots pair` checks every target is this install's (`bin/openbots.mjs:405-470`), mints
  a T3 pairing code with **standard scopes** and a 15-minute TTL (`:321`,
  `src/scriptToken.mjs:14`), and prints
  `…/pair?host=…&control=…#token=<code>&controlToken=<master token>`. bot-web strips the secrets
  (`features/connection/PairRoute.tsx:32`) and keeps the control token in localStorage per
  environment, refusing any non-loopback control URL (`connection/control.ts:96-105`).
- `openbots sessions [--revoke]` lists and revokes the server's browser sessions; the web app's
  Forget can't end its own session, and the master token stays valid after a revoke
  (README "Paired browsers"; `bin/openbots.mjs:756-780`).

### 3.2 The server's auth, from its source

- Pairing codes: about 60 bits, one use, 5 minutes by default (`--ttl` overrides)
  (`apps/server/src/auth/PairingGrantStore.ts:254,273-274,559-586`). Two exchanges:
  `POST /api/auth/browser-session` sets a cookie (HttpOnly, SameSite=Lax, **no Secure**), and
  `POST /oauth/token` returns a bearer, which is what bot-web and the notifier use
  (`auth/http.ts:298-414`). Sessions last 30 days with no refresh (`SessionStore.ts:432`).
- WebSockets use a 5-minute `?wsTicket=` in the query string (`SessionStore.ts:866-935`), so a proxy
  must never log query strings.
- **Origin is checked only for cookie credentials**, and `X-Forwarded-Host` is trusted
  unconditionally there (`EnvironmentAuth.ts:702-730,796-813`). **No Host allowlist, no DNS-rebinding
  defence.** CORS is `*` without credentials in production (`http.ts:261-284`).
- Unauthenticated: `/.well-known/t3/environment`, `/oauth/token`, `/oauth/mcp/*`,
  `/.well-known/oauth-*`, and the webhook routes (`/api/hooks/*`). `/mcp` needs a bearer
  (`mcp/McpHttpServer.ts:148-181`). No rate limit on `/oauth/token` (60-bit codes make guessing
  pointless).
- The server serves its own web UI at `GET *` with no CSP or frame protection (`http.ts:568-703`).
  Answering a card there skips OpenBots' checks (README FAQ "Can I open the server's own web UI?").
- **Scopes:** 17 of them (`packages/contracts/src/auth.ts:82-118`). Standard pairing gets everything
  but `access:*` and `relay:write` (`:205-219`), which includes `terminal:operate` (a shell on the
  host, outside the Bot sandbox), `providers:manage`, `settings:write` and `filesystem:write`.
  **A pairing can be narrowed** with `--scope` on `auth pairing create`, and `/oauth/token scope=`
  only narrows further (`auth/http.ts:429-447`, `EnvironmentAuth.ts:979-985`).
- Sessions record a label, user agent and device type, plus `lastConnectedAt` and a live
  `connected` flag (no lastSeen) (`auth/utils.ts:167-198`, `SessionStore.ts:577-609`). Revoking a
  session closes its live socket (`ws.ts:3246-3260`).
- No service worker, Push API or VAPID anywhere in the server or its web app; its in-page
  notifications need an open tab (`NotificationSettings.tsx:41-50`). T3 has its own Tailscale
  helper (`packages/tailscale/src/tailscale.ts:341-363`: `tailscale serve --bg --https=443 …`);
  OpenBots never passes `--tailscale-serve` and never runs `t3 pair --tailscale`.

### 3.3 Pending approvals on the server

- **No deadline.** `canUseTool` waits on the user's decision or the SDK's abort only
  (`orchestration-v2/Adapters/ClaudeAdapterV2.ts:2466-2479,7854-8081`).
- **The idle reaper skips a waiting session:** a session is idle only with no busy turns, and a
  turn blocked on an approval is busy (`ProviderSessionManager.ts:54-55,224-227,1155-1168`).
- A released session, a server restart and an interrupt close the request as `expired` or
  `cancelled` (`ProviderSessionManager.ts:267-271,671-775`; `ProviderRuntimeRecoveryService.ts:228-317`;
  `Orchestrator.ts:8665-8683`). Requests carry `status`, `createdAt`, `resolvedAt`, no `expiresAt`
  (`packages/contracts/src/orchestrationV2.ts:1114-1133`); the shell's `pendingRuntimeRequest` is
  `{ id, kind, createdAt }` (`:1910-1914,1964`).
- **The server has no presence.** It learns a thread was seen only through `thread.visit`
  (`Orchestrator.ts:2325-2347`).

### 3.4 Push today

- ntfy, sent by the launcher's notifier worker over the adapter's `watchShell` with an
  `orchestration:read` session (`src/notify/notifier.mjs:20,93`; FOUNDATION.md §13). bot-kit decides
  what counts (`notify/events.ts`), what it may say (`notify/compose.ts`) and dedupes it.
  Batches go out 4 s after the first event (`pipeline.mjs:75`); quiet hours, a per-Bot hourly limit,
  retries on 30 s, 2 min and 10 min (`:45`).
- A plain reply never pushes: `classifyRun` returns no push for an `ok` run that no routine started
  (`compose.ts:183`).
- The egress layer resolves, classifies, pins and never redirects (`notify/egress.mjs`); Web Push
  reuses it.
- Settings › In this browser saves switches and asks for permission, but nothing ever shows a
  notification (research 18 §0, "Found along the way" 1); bot-web's `public/` has only
  `favicon.svg`.

---

## 4. The loop, end to end

```
 Bot session        server            launcher                  push service       phone
 (claude-bots)      127.0.0.1:4773    notifier · control · gate (Apple/Google/…)    installed app + SW
     │ asks a tool      │                  │                        │                  │
     │─────────────────▶│ pending request  │                        │                  │
     │                  │── shell update ─▶│ needs-you; nobody is   │                  │
     │                  │   (watchShell)   │ watching that Bot;     │                  │
     │                  │                  │ batch 4 s; vocabulary  │                  │
     │                  │                  │── encrypted Web Push ─▶│─────────────────▶│ notification
     │                  │                  │   (+ ntfy if set up)   │                  │ tap → /bots/x?card=id
     │                  │◀═══ wss via Tailscale Serve :8443 → gate ═══════════════════│ chat loads,
     │                  │   (narrow-scope bearer)                                       │ card in view
     │                  │                  │◀═══ https :9443 (device token): approval-check (Codex) ══│
     │                  │◀══════════════════════ respond: Allow once ═════════════════│
     │◀── allowed ──────│                  │                        │                  │
     │ … run finishes   │── shell update ─▶│ reply ready (opt-in),  │                  │
     │                  │                  │ not watched, unseen ──▶│─────────────────▶│ "replied"
```

Fifteen minutes without an answer and nobody watching: one reminder; two hours: a second; then
nothing more until the user opens the app (§8.3).

---

## 5. The installable web app (PWA)

### 5.1 Manifest and icons

`apps/bot-web/public/manifest.webmanifest` (served as `application/manifest+json`, `no-cache`):

```json
{
  "id": "/",
  "name": "OpenBots",
  "short_name": "OpenBots",
  "description": "Your Bots, approval-first.",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "background_color": "#fcfcfc",
  "theme_color": "#fcfcfc",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    { "src": "/icons/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```

- **Icons** come from `assets/icon.svg`: `icon-192`, `icon-512`, `maskable-512` (the mark inside the
  80% safe zone on a full-bleed `--canvas` square), `apple-touch-icon.png` (180×180, opaque: iOS
  paints transparency black) and `badge-96.png` (a white mark on transparent, Android's status-bar
  icon for notifications). Rendered once by a small script through `scripts/qa/browser.mjs`
  (headless Chrome screenshots of the SVG; no new dependency) and committed.
- `index.html` gains `<link rel="manifest">`, `<link rel="apple-touch-icon">`,
  `<meta name="apple-mobile-web-app-title" content="OpenBots">` and
  `<meta name="apple-mobile-web-app-status-bar-style" content="default">`. The existing per-scheme
  `theme-color` metas stay (the manifest takes one colour; the metas win in the browser). The
  viewport already has `viewport-fit=cover`, and the phone layout already pads safe areas.
- No `share_target` (roadmap item 3 adds it with the upload route), no `shortcuts`, no
  `orientation` lock.

### 5.2 The service worker

**Source and build.** `apps/bot-web/src/sw/sw.ts`, compiled by a second, tiny Vite build after the
main one (`build.manifest: true` on the main build; the SW build reads `dist/.vite/manifest.json`
and injects the precache list and a `BUILD_ID`). It's emitted as `dist/sw.js`, unhashed, at the root
so its scope is `/`. Its decisions are pure functions in `src/sw/routes.ts` (tested with Vitest);
`sw.ts` is wiring only. `BUILD_ID` is the SHA-256 of the sorted precache list, and the launcher
also announces it in `/openbots.json` (`buildId`).

**Registration.** Only in production builds (`import.meta.env.PROD`), on `load`, only in a secure
context (`https:` or loopback): `navigator.serviceWorker.register("/sw.js", { scope: "/" })`. Vite
dev never registers one, so builders never fight a cache.

**Caching:**

| Request | Strategy | Why |
|---|---|---|
| Any request to another origin (the server, the launcher API, attachments, remote images) | **not intercepted** (no `respondWith`) | Private data and bearer-carrying calls never touch a cache. WebSockets never pass through a SW anyway. |
| Navigations on the app's origin (`mode: "navigate"`) | **network first, 2.5 s timeout**, then the precached `index.html` | A reachable computer always serves the current bundle; an unreachable one opens the app at once, and the app shows why (§5.4). |
| `/assets/*` in the precache list | **cache first** | Hashed and immutable. |
| Other `/assets/*` (lazy chunks: 400+ Shiki grammars, route pages) | **cache first, filled on first use**, in `openbots-assets`, capped at 300 entries / 40 MB, oldest out | 15 MB of JS can't all be precached on a phone; grammars a user never opens are never downloaded. |
| `/openbots.json` | **network first**, cached copy as fallback | The app reads `buildId` and remote URLs from it; offline it still knows where it lives. |
| `/openbots.json?probe=…` | **network only**; a synthetic `503` with `x-openbots-offline: 1` on failure | The app's reachability probe (§5.4) must never be answered from a cache. |
| `/sw.js`, `/manifest.webmanifest`, `/icons/*` | the browser's own update check (`no-cache`) | |
| `*.map` | never cached | |

**Precache list:** `index.html`, the entry chunk, everything in its `modulepreload` list, the CSS,
the Inter font, the route chunks of the phone's three screens (home roster, chat, details), the
manifest and the icons. About **3.4 MB** at today's build (measured: the entry's 31 preloads, the
CSS, `BotChatPage` and the font). Cache name `openbots-shell-<BUILD_ID>`.

**Update flow:**
1. A new launcher build means a new `sw.js` (its `BUILD_ID` changed). The browser installs it in the
   background; `install` precaches the new shell. It **does not** `skipWaiting` by itself: a running
   chat may still lazy-load a chunk of the old build.
2. The app sees `registration.waiting` (or `/openbots.json`'s `buildId` differing from its own) and
   shows a toast: **"Update ready · Reload"**. Composer drafts already survive a reload
   (`composerDraft.ts`).
3. Reload posts `{ type: "skip-waiting" }`; on `controllerchange` the page reloads once.
4. On a cold start (no visible client), a waiting worker activates at once: there's nothing to
   interrupt.
5. `activate` deletes shell caches of other build ids and asset entries no longer listed by the
   current build or the one before it (one build of grace for tabs still running old code).

**Kill switch.** `openbots start --no-service-worker` (and `OPEN_BOTS_SERVICE_WORKER=0`) makes the
static server answer `/sw.js` with a worker that deletes every `openbots-*` cache, unregisters
itself and reloads its clients. It's documented in the README's troubleshooting section. It's the
recovery path for a worker bug that ships.

**What the SW never holds:** a credential. Tokens stay in the page's localStorage (as today). The SW
gets only what a push payload carries (§6.6), and it re-subscribes nothing by itself: on
`pushsubscriptionchange` it sets a flag in its own cache storage, and the app re-registers the new
subscription the next time it opens (§6.5).

### 5.3 iOS and Android specifics

**iOS and iPadOS (16.4 or newer; Safari's engine everywhere):**
- Web Push works **only for a Home Screen web app**, and the permission prompt must come from a tap
  inside the installed app. A Safari tab gets no push. The app says so: "To get pushes on iPhone,
  add OpenBots to your Home Screen and open it from there."
- **A Home Screen app has its own storage, separate from Safari's (verify on 17 and 18).** Pairing in
  a Safari tab and then installing leaves the installed app unpaired. So the phone pairing flow is
  **install first, then pair inside the app** (§7.7). A Home Screen app also counts Safari's 7-day
  limit on script-written storage in days *of its own use*, so a pairing made inside it isn't
  cleared by that rule; one made in a Safari tab can be (verify).
- Every push must show a notification (no silent push; Safari may drop the subscription after
  pushes that show nothing). Our pushes always show one.
- No notification action buttons. We don't use any (§8.2).
- The badge: `navigator.setAppBadge(n)` works for Home Screen apps once notifications are allowed.
- Links to other origins open in Safari, outside the app. That's fine for external links, and
  Connect apps is desktop-only anyway.
- No custom splash screens in v1: iOS shows the background colour, then the shell.
- Status bar: `default` style (the content starts below it); dark mode follows `theme-color`.

**Android (Chrome, Samsung Internet, Firefox):**
- Push works in the browser without installing. Installing is a convenience.
- Chrome's install prompt needs the manifest above and HTTPS (or loopback); older versions also
  want a SW with a fetch handler, which ours has. The account sheet keeps the `beforeinstallprompt` event and shows **"Install app"**;
  otherwise it shows "Menu › Install app".
- **Whether Chrome can mint a WebAPK for a tailnet-only origin is unknown (verify).** If it can't, the
  fallback is a home-screen shortcut, and push and the badge still work.
- Notifications use `badge: /icons/badge-96.png`. Needs-you pushes go out with `Urgency: high`, so
  they arrive in Doze.

**Desktop (Chrome, Edge):** the loopback app can be installed too (`http://127.0.0.1:5174` is a
secure context), and it can subscribe to Web Push. The badge shows on the dock or taskbar icon.

### 5.4 Offline, honestly

The app knows four hops, and the copy names the one that failed. The pure state machine goes in
bot-kit (`pwa/reach.ts`), fed by `navigator.onLine`, the probe, the server's connection state
(existing `health.state`) and the launcher's health.

| State | How it's known | What the app shows (`data-state` on `connection-notice`) |
|---|---|---|
| `phone-offline` | `navigator.onLine === false` | **"This phone is offline."** |
| `computer-unreachable` | `/openbots.json?probe` fails (synthetic 503) | **"Can't reach your computer."** On a `.ts.net` origin, also: "Is Tailscale on for this phone?" Otherwise: "It may be asleep or offline." |
| `server-down` | the probe answers but the server's socket and `/.well-known` don't | **"Your computer answers, but OpenBots' server isn't running there."** With "Run `openbots start` on your computer." |
| `launcher-down` | the server answers but the launcher API doesn't | **"Some settings can't load right now."** Chats still work. |
| `live` | everything answers | nothing |

Rules, so the offline app never lies:
- **No cached chat data.** The orchestration cache is in memory only (FOUNDATION.md §6). The roster
  shows the last-known list from this browser only as names, greyed, under "As of 10:42". No status
  words, no counts, no cards.
- **Cards are never answerable offline,** and an answer is never queued for later. An approval sent
  an hour late may approve something the user no longer means.
- **Messages aren't queued either.** The composer keeps the text as a draft (existing) and says
  "Reconnect to send". There's no offline outbox (§13 Q10).
- Coming back online reconnects with the existing backoff, and the banner leaves.
- **A push can arrive while the app can't reach the computer** (the computer reaches Apple or Google,
  but the phone's tailnet is off). Tapping it opens the app on the same banner, now worded "Chief of
  Staff is waiting on your computer. Connect to answer."

### 5.5 Badges, the tab title and in-browser notifications

- **Count:** the number of Bots that need you (status `needsYou`: a card, a handoff or answer, a held
  message, a hand-back), the same on a push and in the open app (bot-kit `tasks` `botsWaiting`, from
  the Tasks page's rows: docs/design/tasks.md). An answer waiting for your Send counts on one Bot.
  The Tasks page and its sidebar row count the rows themselves. That's the actionable number. Unread replies stay a dot in the roster. The pure helper is `badgeCount(roster)`
  in bot-kit `roster`.
- **Tab:** the title is `(2) OpenBots`, and the favicon gains a dot: an inline SVG `data:` URL built
  from the existing favicon (`img-src` allows `data:`).
- **App icon:** `navigator.setAppBadge(n)` / `clearAppBadge()` from the app while it runs, and from
  the SW when a push arrives: the payload carries the current `badge` count (§6.6).
- **"In this browser" becomes "This device".** Its switches (`notifications.enabled`, `needsYou`,
  `runFinished`, `routines`, `sound` in prefs) never fired. They're replaced by one switch,
  **"Push to this device"** (this device's Web Push subscription), plus "Send a test" and its state:
  on, blocked by the browser, not supported here, or "Add to Home Screen first" (iOS Safari tab). What
  gets pushed is the launcher's global choice (Settings › Notifications). The old pref keys are left
  in storage, harmless: the prefs writer keeps keys it doesn't know. The page never calls
  `new Notification()`. Every notification is the SW's, from a push, so there's exactly one per event
  on each device.

---

## 6. Push sent by the launcher

### 6.1 Channels

The pipeline (`src/notify/pipeline.mjs`) keeps doing what it does: detect, filter, batch, check
relevance at send time, classify runs, compose. One thing changes: `send(config, token, message)`
becomes `deliver(batch)`, which fans the composed batch out to each active channel:
- **ntfy** (as today: plaintext to the ntfy server; the user picks it);
- **Web Push:** one encrypted push per subscribed device.

A user can run either or both. Settings says plainly that both means two notifications. The worker
runs while **any** channel is on (today it needs `enabled && topic`, `notifier.mjs:173`).

### 6.2 VAPID and payload encryption, with no new dependency

- **Keys:** one P-256 key pair per install, minted when Web Push is first turned on:
  `<state>/notifications/secrets/vapid.json` (0600 in the existing 0700 `secrets/` dir)
  `{ version: 1, publicKey: <base64url uncompressed point>, privateKey: <JWK d>, subject, createdAt }`.
  The notifications dir is already read- and write-denied to Bots, and `checkNotificationsProtection`
  gets the new file by name (`config.mjs:337-344`).
- **VAPID (RFC 8292):** a JWT per push-service origin, `{ aud: <endpoint origin>, exp: now + 12 h,
  sub }`, signed ES256 with `crypto.sign("sha256", …, { key, dsaEncoding: "ieee-p1363" })`, cached
  until an hour before it expires. Header: `Authorization: vapid t=<jwt>, k=<publicKey>`.
- **`sub`:** `mailto:` plus a configurable address, default `mailto:openbots@localhost`. Apple
  requires a `mailto:` or `https:` subject, and whether it accepts this placeholder needs checking
  (verify). The alternative is the remote origin as an `https:` subject, which tells Apple the
  tailnet name. See §13 Q7.
- **Payload (RFC 8291, `aes128gcm`):** a fresh P-256 ECDH key and a random 16-byte salt per push
  (`crypto.createECDH`, `crypto.randomBytes`), `crypto.hkdfSync` for the IKM, CEK and nonce, `aes-128-gcm` with the `0x02` delimiter, record
  size 4096, one record. About 150 lines, in `src/notify/webpush.mjs`, and tested against the RFC
  8291 Appendix A vector byte for byte (§10.1).
- **Rotation:** `openbots notifications rotate-push-keys` mints a new pair and deletes every
  subscription (each is bound to the old public key). Each device re-subscribes the next time the app
  opens, because the app compares its subscription's `applicationServerKey` with
  `GET …/webpush`'s `vapidPublicKey`.

### 6.3 Sending

- `POST <endpoint>` through `egress.mjs`: resolved, every address public, pinned, https, no
  redirects, no proxy, 10 s deadline, response capped and never echoed.
- Headers:
  - `Content-Encoding: aes128gcm`;
  - `Content-Type: application/octet-stream`;
  - `TTL`: 12 h for needs-you and reminders, 12 h for failures, limits and routines, 1 h for reply
    ready (a stale "replied" is noise);
  - `Urgency`: `high` for needs-you and reminders, `normal` otherwise;
  - `Topic`: `b-<12 hex>` per Bot, so a phone that was offline gets the newest push per Bot, not
    ten. **The Topic is a stable pseudonym:** the push service sees the same value on every push
    about one Bot, so it can tell which pushes concern the same Bot and how often that Bot needs
    you (not what it says: the payload stays encrypted). Phase 1 used a bare `sha256(tag)`, which
    anyone could match to a guessable slug ("chief-of-staff"); since phase 2 it is an HMAC of the tag
    keyed with the install's secret (derived from its VAPID private key, no new file), so the
    pseudonym links pushes but names no Bot. It changes with a key rotation. Dropping the Topic would
    remove the linkage and the collapse with it; we keep the collapse.
- Answers:
  - `201`/`202`: sent.
  - `404`/`410`: the subscription is gone. Delete it, and mark the device "Push stopped; open the app
    to turn it back on".
  - `413`: a bug (payloads are capped at 3 KB of JSON). Log it, don't retry.
  - `429`: honour `Retry-After` within the existing retry schedule.
  - `5xx` or a network error: the existing 30 s / 2 min / 10 min retries.
  - Any other `4xx` (Apple's `403 BadJwtToken`, for example): no retry. The device shows the
    status code in words.

### 6.4 Endpoint validation (SSRF)

A subscription's endpoint is a URL the device hands the launcher, and the launcher then POSTs to
it. So a device token must not be able to aim the launcher at the host's own network:
- `https:` only, with no credentials and no fragment. A query is allowed: WNS endpoints have one.
- **Host allowlist** (suffix match, a constant in `webpush.mjs`, with a test): `fcm.googleapis.com`,
  `push.apple.com` (`web.push.apple.com`), `updates.push.services.mozilla.com`,
  `notify.windows.com`. Anything else is refused with `push_service_unknown` ("This browser's push
  service isn't one OpenBots knows").
- Then the egress rules on every send: the name must resolve only to public addresses (never
  private, loopback, link-local or metadata, **without** the ntfy LAN opt-in), and the connection is
  pinned to the checked address.
- At most 5 subscriptions per device and 20 in total; an endpoint at most 1 KB; `p256dh` must decode
  to a 65-byte point on P-256, `auth` to 16 bytes.

### 6.5 Subscriptions and their API

Stored in `<state>/notifications/secrets/webpush.json` (0600): `{ version: 1, subscriptions: [{ id,
deviceId, endpoint, keys: { p256dh, auth }, createdAt, lastOkAt, lastError, userAgentFamily }] }`.
Endpoints and keys are capabilities: they're never returned by any route, only `endpointHost`.

| Route | Who | What |
|---|---|---|
| `GET /v1/notifications/webpush` | any token | `{ enabled, vapidPublicKey, self: { subscribed, lastOkAt, lastError }, subscriptions?: [...] }`; the list only for the master token |
| `PUT /v1/notifications/webpush/self` `{ endpoint, keys, label? }` | the calling device | add or replace this device's subscription (by endpoint); turns the channel on |
| `DELETE /v1/notifications/webpush/self` | the calling device | remove this device's subscriptions |
| `POST /v1/notifications/webpush/self/test` | the calling device | one test push to this device only, 5 a minute |
| `DELETE /v1/notifications/webpush/:id` | master token (local) | remove any subscription |
| `PUT /v1/notifications` `{ webPush: { enabled } }` | master token (local) | the channel on or off for everyone |

The app subscribes from a tap ("Push to this device"):
`Notification.requestPermission()`, then
`pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`, then `PUT …/self`. On every
start it compares its live subscription with `self` and re-registers if they differ (a rotated key,
a browser-rotated endpoint, a `410` the launcher saw).

### 6.6 Events, payload and vocabulary

**Events** (toggles in the existing `config.events`; new ones default as shown):

| Event | Toggle | Default | Push |
|---|---|---|---|
| needs you (approval, question, secret) | `needsYou` | on | "Chief of Staff needs you" · "wants to send an email" |
| **reminder** (the same request still pending, nobody watching) | `reminders` | on (only with needsYou) | "Chief of Staff is still waiting for you" · "since 9:14" |
| a run or routine failed | `failed` | on | as today |
| routine finished | `routineDone` | on | as today |
| plan limit, paused automatic work | `limits` | on | as today |
| **reply ready** (a run you started finished, unseen, nobody watching) | `replyReady` | **off** (opt-in) | "Chief of Staff replied" |

- **Reply ready** is `classifyRun`'s `ok` case with no routine (`compose.ts:183`), now a `RunPush`
  `{ kind: "replied" }` when `replyReady` is on. The intro turn's reply counts. A quiet reply
  (`NO_REPLY`), a stop and a still-running run never push (unchanged).
- **Reminders** are computed from the request's own `createdAt` (§8.3), keyed
  `remind:<requestId>:<n>` in the push log, so a restart neither repeats nor skips one.

**Payload** (JSON inside the encryption, at most 3 KB; Appendix A has the schema):

```json
{ "v": 1, "kind": "needs-you", "title": "Chief of Staff needs you", "body": "Wants to send an email",
  "tag": "bot:chief-of-staff", "path": "/bots/chief-of-staff?card=req_123", "badge": 2,
  "at": "2026-10-16T09:14:03Z", "renotify": true }
```

- `title` and `body` are exactly what `composePush` produces today, for one Bot or several ("3 Bots
  need you"). They use the same fixed vocabulary, `plainLabel` and `stripHiddenChars`. **"Title only"**
  privacy sends `title: "OpenBots"` and the headline as `body`, and the worker never reads the pending
  request (unchanged).
- **No message text, ever, in v1:** no reply preview, no tool arguments, no recipients, no file
  names. The encryption protects against the push service, not the lock screen (§13 Q5).
- `path` is **relative and checked by the SW** (`/` or `/bots/<slug>` with an optional
  `?card=<id>`). Anything else opens `/`, so a forged payload can't send the app off-origin.
- `tag` is one per Bot (one per batch for several Bots). A newer push for a Bot replaces its older
  notification; `renotify` alerts again for needs-you and reminders.
- `badge` is the count at send time (§5.5), from the pipeline's own thread map.

**The SW:**
- On `push`: `showNotification(title, { body, tag, renotify, badge: "/icons/badge-96.png", icon:
  "/icons/icon-192.png", timestamp: at, data: { path } })`, then `setAppBadge(badge)`.
- On `notificationclick`: it finds a window of its origin, focuses it and posts `{ type: "open",
  path }`, and the router navigates in place with no reload. With no window open, it calls
  `clients.openWindow(path)`.
- There's no `actions` array, on any platform (§8.2).

### 6.7 "Not while you're watching": presence

The server has no presence (§3.3), so the launcher keeps it, **in memory only**.

- **Who may report it (phase 2, Fable r1):** a holder of the launcher API's bearer: that is the
  control. The route also wants an Origin its CORS list allows, which keeps our own scripts from
  reporting by mistake but stops no one who has the token (an Origin header is easy to send). Each
  report lapses after 45 s, and nothing is written to disk. A spoofed or stuck report could hold
  back pushes; since the security review of phase 2 it can't silence reminders for good without
  evidence of attention (below). In
  phase C, device tokens get a `presence` scope; whether a remote device's presence should count
  toward "seen" is decided there (Fable's suggestion: only the computer's).
- **Heartbeat:** each tab sends `PUT /v1/presence` `{ clientId, view: { kind: "bot", slug } | null,
  visible, focused, idleMs }` while visible:
  - every 20 s;
  - at once on a route change, `visibilitychange`, `focus` and `blur`;
  - and on hide with `fetch(…, { keepalive: true })`, which, unlike `sendBeacon`, carries the
    `Authorization` header.

  `clientId` is random per tab. `idleMs` is the time since the last pointer, key or touch input,
  so the launcher never reads the browser's clock.
- **Watching a Bot** means an entry for that Bot that arrived within the last 45 s, `visible`, and
  with its last input under 2 minutes old, **focused or not** (the security review: a focused tab
  left open in a meeting counted for as long as it stayed open). A tab nobody uses stops counting
  after two minutes. Watching only holds back the push of the moment.
- **Attention** is stronger: the last input of a visible AND focused tab (`attentionAt`, placed on
  the launcher's clock as the report's arrival minus its idle time). Only attention after a card
  arrived (`attentionAt >= createdAt`) marks it seen. The tab reports input at once when its last
  report is 5 s old, and going hidden or blurred at once (never held back), so attention and its
  end both reach the launcher well before a reminder is due. The id is one per page load.
- The control API holds the map, and the supervisor sends the worker `{ type: "presence", watching:
  [slugs] }` over the existing IPC (`notifier.mjs`) when it changes.
- **At flush:** a reply, routine, failure or limit item for a watched Bot is dropped (the user sees it
  happen; `stillRelevant` would mostly drop it too once the chat marks the run visited). **Built
  differently from this draft (phase 2, the orchestrator's call, narrowed by the security review):**
  a needs-you item for a watched Bot is dropped too. The pending request is marked **seen**
  (`seen:<id>` in the push log, kept a week across restarts) only with attention after it arrived,
  and a seen card gets no reminder, ever. Without attention (the chat merely open), its reminders
  still come at 15 minutes and 2 hours. The card's own "Waiting since 9:14 AM" and the badge still
  say it waits.
- Presence is global, not per device. Watching on the computer silences the phone too, which is what
  "skip a Bot you're viewing on the computer" means (research 18 §3.7).

### 6.8 Limits, quiet hours, failures

- **Unchanged:** the 4 s batch, `maxPerBotPerHour` (default 6) plus the global 60 an hour, quiet hours
  (a batch waits, and only what is still true goes out then), and the push log's week of handled keys.
- Reminders count against the hourly limit like any push.
- One batch makes one push per device per channel.
- A device whose pushes keep failing shows it on the computer: Settings › Devices, readiness
  `push-device`: "Pushes to iPhone stopped: Apple refused the key (403)."

---

## 7. One private remote path

### 7.1 Options compared

| | **Tailscale Serve** (recommended) | Tailscale Funnel | Cloudflare Tunnel | Plain SSH forward |
|---|---|---|---|---|
| Who can reach it | your tailnet's devices (narrowed by ACLs and the owner check, §7.5) | **the public internet** | the public internet, unless Cloudflare Access is put in front | whoever holds an SSH login |
| TLS | real certificate for `<node>.<tailnet>.ts.net`, issued automatically; WireGuard end to end between phone and computer | same certificate, public | ends at Cloudflare's edge: **Cloudflare sees every chat, card and token in plaintext** | none needed (loopback) |
| Inbound ports, router changes | none | none | none | an SSH server reachable from the phone |
| Accounts | a Tailscale account; the app on both devices | same | Cloudflare account and a domain on it | none new |
| Phone experience | always on in the background; MagicDNS name; pushes link straight in | same | same | the tunnel lives only while the SSH app is in front (iOS suspends it), so a push's link usually opens a dead origin |
| Installable PWA and Web Push | yes (`https`) | yes | yes | Android Chrome yes (`http://localhost` is a secure context); iOS unclear and fragile |
| Who the phone is to the launcher | a **device** with narrow scopes (§7.6) | (not offered) | (not offered) | the **computer itself**: the loopback origin, the master token, every power |
| Fits "private, self-hosted, no vendor sees content" | yes | no | no | yes |
| Verdict | **supported** | **refused** (the launcher turns remote off if Funnel is on for a mapped port) | **unsupported**, and documented why | **documented, best effort** (laptops; phones only while the tunnel holds) |

Not covered in v1: Headscale (whether Serve's certificates work with it isn't verified), plain
WireGuard or ZeroTier with your own certificates, and any other reverse proxy. `remote.json` keeps a
`provider` field so a "custom HTTPS origin" can be added later behind the same checks (§13 Q12).

**Managed machines:** a corporate laptop or managed server may not allow a third-party VPN. There, SSH
stays the path, and the docs say so.

### 7.2 Topology with remote access on

```
phone (tailnet) ── https://box.tail1234.ts.net        (Serve :443)  ─▶ 127.0.0.1:5174  web app (static server)
               ── https://box.tail1234.ts.net:8443   (Serve :8443) ─▶ 127.0.0.1:4776  server gate ─▶ 127.0.0.1:4773 server
               ── https://box.tail1234.ts.net:9443   (Serve :9443) ─▶ 127.0.0.1:4779  launcher API
               ✗  Executor (4312/4399) is never mapped; the setup refuses a mapping to it, to 4773
                  directly (bypassing the gate), or to 3773/3774.
```

**v0.4 M4, as built: one origin** (docs/build/v04-plan.md M4; this section's three origins stay
for records made before it, one release more). `openbots url` makes one Serve mapping,
`https://box.tail1234.ts.net` (443, else 8443, else 10443) → `127.0.0.1:4778`, the **router**
(`src/remote/router.mjs`). The server's paths still sit at the origin's root, so the server stays
unmodified: the router hands `/v1/*` to the launcher API, the server's paths (`/.well-known`,
`/oauth`, `/api`, `/ws`, `/mcp`, matched in any case, encoding or with trailing dots) to the gate,
and the rest to the static server, in process, after the gate's own canonicalization (it refuses
exactly what the gate refuses: dot segments, encoded separators, absolute-form…). It adds dispatch,
not authority: each destination runs every check it ran on its own port. remote.json `layout:
"one-origin"` sets all three `ports` to the one port, so the gate's Host, the CORS origin, the CSP
and `/openbots.json` all name the one origin. A Serve mapping to the user's own T3 (3773/3774, its
own Tailscale HTTPS) is someone else's mapping on that port, never drift (research 20 §7.5). Two
points changed for the same origin: the launcher accepts a device token on a same-origin GET (no
Origin header) by the browser's `Sec-Fetch-Site: same-origin` on the remote name, and the service
worker never answers the server's or the launcher's paths. Agent HTML under `/api/assets` now
shares the app's origin, so the gate's `sandbox` CSP (an opaque origin) is what keeps it from the
app's storage, and the app's CSP names paths instead of `'self'` (security review of M4): scripts
and styles only from `/assets/`, the worker only `/sw.js`, frames only `/api/assets/`. The mapping is
this install's own (`managed` in remote.json): `openbots url off` and `openbots stop` remove it, so
nothing of ours is missing behind it while the launcher is stopped, and `start` brings it back.

- **Why three origins, not one:** the server's client builds its URLs from the server origin's root
  (`/.well-known/t3/environment`, `/oauth/token`, `/api/auth/websocket-ticket`, `/ws`,
  `/api/orchestration/*`). A path prefix would mean patching the server or its client. Three ports on
  one name keep today's cross-origin bearer model exactly, with CORS between them.
- Ports 443, 8443 and 9443 are the defaults, set with
  `openbots remote enable --ports web=443,server=8443,launcher=9443`. If 443 is already served (the
  user's own T3 may use it for Tailscale HTTPS), the setup refuses that port and suggests another;
  it never changes a mapping it didn't make.
- Everything still binds to 127.0.0.1; `tailscaled` connects to loopback. Every remote request
  arrives from a loopback peer, so **the peer address means nothing remotely**. What tells remote
  from local is the Host, the Origin and the credential, and only the credential is authority
  (§7.6).

### 7.3 Remote config, setup and verification

`<state>/control/remote.json` (0600; the control dir is denied to Bots):

```json
{ "version": 1, "provider": "tailscale-serve", "host": "box.tail1234.ts.net",
  "ports": { "web": 443, "server": 8443, "launcher": 9443 },
  "owner": { "login": "you@example.com" }, "hostHeader": "preserved",
  "enabledAt": "…", "verifiedAt": "…" }
```

**Only the CLI writes it** (`openbots remote enable`), as only the CLI adds bot-web origins today
(`token.mjs:67-72`, "only a local user who can run the launcher can add one"). The web app can read
the status, run a check and **turn remote access off** (it only narrows), never on.

> **2026-11-14 (no-terminal pass): the web app's switch turns it on too.** `POST /v1/remote/on` runs
> this same flow (`remoteCli.mjs` `turnOn`) in the supervisor, with the master token on a local
> request only (`device:mint`, as Add a phone): a phone's device token and any remote request are
> refused, and the checks, the one Serve mapping and the self-test are the CLI's. The CLI-only rule
> was a principle (the browser's credential narrows), not a measured risk, and it had already given
> way for Add a phone; the master token a browser holds can already do more (grants, the sandbox
> option). Turning on lets in only the owner's own tailnet devices, each still needing a claim code
> from this computer. `GET /v1/remote/setup` says what Tailscale still needs first (docs/dev/control-api.md).

`openbots remote enable [--ports …]`:
1. `tailscale status --json`: logged in, MagicDNS on, `Self.DNSName` gives `host`, and the
   self-node's user login gives `owner.login`. If peers owned by other users are on the tailnet, it
   warns: "Other people's devices are on this tailnet. Add an access rule so only yours can reach
   ports 443, 8443 and 9443." It prints the rule.
2. `tailscale serve status --json`: each chosen port is free, or already maps exactly to our target.
   No Funnel anywhere on them.
3. Prints the three commands, and runs them with `--apply` when this user may (an operator, set once
   with `sudo tailscale set --operator=$USER`). The launcher itself never needs root:
   ```
   tailscale serve --bg --https=443  http://127.0.0.1:5174
   tailscale serve --bg --https=8443 http://127.0.0.1:4776
   tailscale serve --bg --https=9443 http://127.0.0.1:4779
   ```
4. **Self-test, through the tailnet name, with no secret sent** (the `verifyPairTargets` idea):
   - `https://host/openbots.json` names this install's server;
   - `https://host:8443/.well-known/t3/environment` returns this install's environment id;
   - `https://host:9443/v1/health/challenge?nonce=…` proves this install's token, bound to the port.

   The challenge answer also says which Host the launcher saw, which settles `hostHeader`:
   `preserved` (Serve passes `box…:9443` through) or `rewritten` (Serve sends `127.0.0.1:4779`).
   **Which one Serve does is to be measured (verify);** the checks below work either way.
5. Writes `remote.json`. The running launcher reads it on each request (as it reads `origins.json`),
   starts the gate and announces the remote URLs.

**Re-verification:** at every start and every 10 minutes, the supervisor re-reads
`tailscale serve status --json`. If a mapped port now has Funnel on, points somewhere else, or
`remote.json` no longer matches it, remote access **turns itself off**. The launcher API stops
honouring the remote Host and Origin, the gate stops, readiness shows "Remote access is off: Funnel
was turned on for port 443", and an ntfy or Web Push goes out if a channel is set up. A Tailscale
logout makes the remote path unreachable, which isn't a security issue, and that's reported too.
If this user can't read `serve status`, remote access can't be verified and isn't turned on (§13 Q13).

`openbots remote status | off | check` print and change the same thing. `off` never edits Tailscale's
config; it prints the `tailscale serve --https=<port> off` lines.

### 7.4 The server gate

A small loopback reverse proxy in the supervisor (`src/remote/gate.mjs`, 127.0.0.1:4776, running only
while remote access is on). Tailscale Serve's `:8443` points at it, never at the server. Per request:

1. **Host** must be the remote name (`box…:8443`), or the forwarded loopback form when
   `hostHeader: "rewritten"`; anything else is `421`.
2. **Owner (mandatory, Fable change 4):** `owner.login` is always set (`remote enable` refuses a
   node whose user it can't name), and `Tailscale-User-Login` must be present, once, and equal it.
   Absent is `403` too (Funnel traffic carries no identity). A tagged device or another user's
   device is `403`. Serve sets this header; **whether it strips a client-sent copy needs
   checking (verify).** Either way it's defence in depth, never the credential.
3. **No browser navigations:** `Sec-Fetch-Dest: document|iframe|frame|embed|object`, or
   `Sec-Fetch-Mode: navigate`, is `403`. So the server's own web UI never loads on the remote origin
   and can't be framed there, and no cookie session is ever created remotely.
4. **Allowed paths only** (fail closed; a constant with a test). The initial list comes from the
   path literals in the server's client runtime; the build confirms it with the phone e2e:
   - `GET /.well-known/t3/environment`;
   - `POST /oauth/token`;
   - `POST /api/auth/websocket-ticket`;
   - `GET /api/auth/session`;
   - `GET /ws` (the upgrade);
   - `GET /api/orchestration/**`;
   - `GET /api/assets/<token>/<file>` (the real path at the pin, Fable change 6);
   - `POST /api/attachments/upload/<token>`.

   As built (phase C, `src/remote/gate.mjs` `GATE_ROUTES`): `GET /api/orchestration/shell` and
   `GET /api/orchestration/threads/<id>[/bounded|/history]` instead of the whole prefix, and a test
   asserts each entry against its literal in the pinned client runtime, contracts or server.

   Everything else is `404` and gets one log line naming the method and path (never the query). That
   covers `/api/auth/browser-session`, `/api/auth/pairing-*`, `/api/auth/clients*`, `/oauth/mcp/*`,
   `/.well-known/oauth-*`, `/mcp`, `/api/hooks/*` (webhooks: a later, explicit opt-in, roadmap item 4),
   `/api/devices*`, `/api/preview-stream`, `/api/screenshot`, `/api/observability/*` and the server's UI.
   The list is what bot-web's phone flows use: the remote e2e (§10.1) fails on any `404` from the gate,
   so a server bump that moves a path shows up there. `t3:bump` reruns it.
5. **Headers:** it drops incoming `X-Forwarded-Host`, `X-Forwarded-For`, `Forwarded` and `Cookie`;
   sets `X-Forwarded-Proto: https`; and keeps `Host`. That covers the server's spoofable
   `X-Forwarded-Host` trust (§3.2) and its issuer logic.
6. **Limits:** bodies up to the upload cap, at most 10 `POST /oauth/token` a minute in total (every
   peer is loopback, so per-IP limits are impossible), 30 s for headers, and WebSockets piped
   byte-for-byte after the upgrade.
7. **Logs:** never a query string (the `wsTicket`), never a header value.

This is the one place the launcher proxies anything. It's about 200 lines of `node:http` with an
`upgrade` handler. The static server keeps "never proxies".

### 7.5 What the launcher API and the web app accept

**Launcher API** (`server.mjs`), on top of today's checks:
- `allowedHosts` = the loopback three, plus the remote launcher Host only while `remote.json` is
  present and verified.
- Allowed origins = `origins.json`'s loopback entries, plus **exactly one** remote origin,
  `https://<host>[:web]`, from `remote.json` only and never from a request. It must be `https:` and
  end in `.ts.net` for this provider.
- **A request is "remote"** if its Host is the remote Host, its Origin is the remote origin, or it
  carries `Tailscale-User-Login`. On a remote request:
  - the **master token is refused** (`403 code: "local_only"`, "This token works only on your
    computer");
  - only a device token is accepted;
  - the owner check (gate step 2) applies.
- A **device token needs the Origin it was bound to** at claim time, on every request. Browsers
  always send Origin cross-origin, and every bot-web call to the API is cross-origin.
- The CLI's challenge stays bearer-less and refuses any request with an Origin (unchanged). The
  self-test uses it.

**Static server** (`static.mjs`):
- Host must be loopback or the remote name, else `421`.
- `/openbots.json` adds `buildId`, plus `remote: { web, server, launcher }` only when the request's
  Host is the remote name. The app then pairs and connects to the remote URLs without trusting
  anything from a link.
- New headers:
  - `Content-Security-Policy` (§7.9);
  - `Referrer-Policy: no-referrer`;
  - `X-Content-Type-Options: nosniff`;
  - `Cross-Origin-Opener-Policy: same-origin`;
  - `Permissions-Policy: camera=(), microphone=(self), geolocation=()` (Dictate may ask for the mic on this origin only);
  - `Strict-Transport-Security: max-age=31536000` on the remote Host only.

**bot-web** (`connection/control.ts`): `loopbackUrl` becomes `allowedControlUrl`: a loopback URL as
today, or exactly the `remote.launcher` URL that this origin's own `/openbots.json` announces.
The code and the config come from the same origin, so a phishing link with `control=https://evil`
is refused.

### 7.6 Device credentials and scopes

Today one bearer can do everything. Remote phones get their own, narrower identity.

**Device records** (`<state>/control/devices.json`, 0600):

```json
{ "id": "dev_7f3a…", "label": "iPhone", "createdAt": "…", "lastSeenAt": "…",
  "origin": "https://box.tail1234.ts.net", "scopes": ["read", "approve", "state", "memory", "limits",
  "push:self", "presence", "device:self"], "tokenHash": "sha256-…", "t3SessionIds": ["…"] }
```

- The token is 32 random bytes, presented as `Authorization: Bearer obd_<id>.<secret>`. Only the
  SHA-256 is stored, so reading the file yields nothing usable. Comparisons are constant-time.
- `lastSeenAt` is written at most every 5 minutes.
- **No fixed expiry while in use.** A device unseen for 60 days is dropped, with its T3 session and
  push subscriptions.
- **Rotation on renew:** each renewal (below) swaps in a new token. If a copied token is used, the real
  phone's next call fails, and the user notices.

**Scopes.** Every route of the API gets exactly one scope in a table (`src/control/scopes.mjs`).
A test fails when a route has none, as `test/t3Tools.test.mjs` does for the server's tools. The
master token holds all of them, including `admin`; a phone holds every scope but `admin` and
`device:mint`. Appendix B lists every route.

| Scope | What it allows |
|---|---|
| `read` | GET Bots, BotState, memory, limits, connectors overview and audit, readiness info, notifications config |
| `approve` | `POST /v1/codex-bots/approval-check` (including `prepare`), `POST /v1/bots/edit-check`: the calls answering a card needs |
| `state` | `PUT /v1/bots/:id/state` for placement (pin, hide, section, tag), the intro status and appending `knownDestinations`; never grants or routine bindings |
| `memory` | `PUT /v1/bots/:id/memory/*` (USER.md, MEMORY.md, `memory/**`) |
| `limits` | `PUT /v1/bots/:id/limits` `{ acknowledge \| resume }` (Keep paused, Raise and resume) |
| `push:self` | this device's Web Push routes; `PUT /v1/notifications` for `events`, `quietHours`, `mutedBots` and `privacy: "title-only"` only |
| `presence` | `PUT /v1/presence` |
| `device:self` | `GET`/`PUT`/`DELETE /v1/devices/self` (`PUT`: its server session id, §7.7), `POST /v1/devices/self/renew` |
| `admin` | everything else: grants and revoke, Executor, `bots-provider` ensure/options/ask-rules, `codex-bots/ensure`, Bot folder create/delete, limits caps and defaults, the notifier's server, topic, token, click origin and channels, other devices, remote status |
| `device:mint` | `POST /v1/devices/codes` (a phone claim code), master token on a local request only |

**The rule behind the table:** the phone may use Bots and answer them; it may make pushes quieter
or say less; it may never widen what a Bot can do, where pushes go, or who else gets in.

**The server-side session** a phone gets is narrowed too. The launcher mints the T3 pairing for a
claim with `auth pairing create --ttl 2m --label openbots-device:<id> --scope orchestration:read
--scope orchestration:operate` (as built: no `filesystem:read`, Fable change 3; §7.10). The build measures the exact minimum by
running the phone e2e with each scope removed (verify). There's no `terminal:*`, `providers:manage`,
`settings:write`, `filesystem:write`, `source-control:write`, `preview:operate` or
`environment:maintain`. A stolen phone can chat and answer cards. It can't open a shell on the host,
re-enable a built-in provider instance on `~/.claude`, or write files around the launcher's guards.

**bot-web on a phone** reads its scopes from `GET /v1/devices/self` and hides what it can't do,
saying **"Change this on your computer."** That covers Connect apps, grants, Set up, creating,
importing, duplicating, editing or deleting a Bot, Bots runtime options, push server settings and
Devices. The adapter's own checks don't change. A missing server scope fails as a refusal, never as
a silent no-op.

### 7.7 Pairing a phone over the remote path

1. **On the computer:** Settings › Devices › **Add a phone** (shown only on a local request, with the
   master token), or `openbots pair --phone [--label "iPhone"]`. The launcher mints a **claim code**:
   - 12 base32 characters shown as `ABCD-EFGH-JKLM` (60 bits);
   - one use, 10 minutes, kept **in memory only** (a restart voids it);
   - 5 wrong tries void every open code.

   The desktop shows a QR code of `https://box.tail1234.ts.net/pair/phone#code=ABCD-EFGH-JKLM`, the
   code itself, and a countdown. The CLI prints the link and the code.
2. **On the phone:** the camera opens the link. The page strips the fragment at once
   (`history.replaceState`, as `/pair` does today).
   - **Android:** it offers "Pair this phone" (and "Install app"). Pairing works in the browser, and
     an installed app shares the browser's storage.
   - **iOS, not yet installed:** it shows **"Add OpenBots to your Home Screen first. Tap Share, then
     Add to Home Screen, then open it from there."** It also shows the code with **Copy code**.
     Storage isn't shared, so the code has to cross by the clipboard or by hand.
   - **The installed app (any platform), unpaired:** it opens on **"Pair this phone"**, with a code
     field, a **Paste** button and the computer's name from `/openbots.json`.
3. **Claim:** `POST https://box…:9443/v1/devices/claim` `{ code, label }`, with no bearer.
   - Requirements: `Content-Type: application/json` (so cross-origin needs a preflight, which CORS
     answers only for the remote origin) and the remote or loopback web Origin. `no-store` on the
     answer.
   - The launcher checks the code (hash, constant time), creates the device, and mints the narrowed T3
     pairing (§7.6).
   - It returns `{ device: { id, label }, controlToken, server: { url: "https://box…:8443",
     pairingCode } }`.
4. **The phone pairs with the server** through the gate with the adapter's existing `t3.servers.pair`
   (`/oauth/token`), then saves the control token for that environment, as `/pair` does. It reports
   its server session id (`PUT /v1/devices/self { t3SessionId }`, read from `GET /api/auth/session`).
   The launcher accepts only a session that `auth session list` shows, created after the claim and
   not a launcher label, so the revoke can find it later. Whether the session keeps the pairing's
   label is to be measured (verify); if it does, that's the simpler match.
5. **Push opt-in,** on the next screen: "Get a push when a Bot needs you" (one tap: the permission
   prompt, the subscription, then **Send a test**).

**Renewal:** a server session lasts 30 days with no refresh (§3.2). When fewer than 7 days are left,
the app calls `POST /v1/devices/self/renew`. The launcher mints a fresh narrowed pairing (2 minutes),
the phone exchanges it, reports the new session, and the launcher revokes the old one and rotates the
device token. The user re-pairs only after a revoke or 60 days unseen.

**Desktop and SSH pairing don't change** (`/pair?…#token=…&controlTicket=…`, a one-time ticket for the master token since P1-2, loopback
origin). Moving local browsers to device tokens too is a follow-up (§13 Q6).

### 7.8 Revoking a device

- `openbots devices` lists label, created, last seen, push state and the server session's
  `connected` flag. `openbots devices --revoke <id>` and Settings › Devices › **Revoke** (computer
  only), or **Sign out this phone** on the phone itself, do all of this at once:
  1. delete the device record, so its next call to the launcher is `401`;
  2. delete its push subscriptions, so nothing more is sent;
  3. `auth session revoke` its server sessions, which also closes its live socket.
- **Revoke all phones** does the same for every device and voids open claim codes.
- `openbots sessions` marks a session that belongs to a device ("phone: iPhone") and points to
  `openbots devices` for it.
- `openbots remote off` stops all remote traffic but keeps the devices. Turning remote back on brings
  them back, unless they were revoked.

### 7.9 The security of leaving loopback, point by point

| Concern | What protects it |
|---|---|
| **TLS** | Tailscale Serve's certificate for the node name, and WireGuard between devices. Nothing is served over plain HTTP remotely: Serve listens on HTTPS ports only, and the setup refuses `--http`. HSTS on the web origin. The certificate is public in CT logs: the node and tailnet names become public, not reachable (§11 R9). |
| **Origin pinning** | Exactly one remote web origin, from `remote.json` (CLI-written, verified, re-verified every 10 min). It's never learned from a request. Device tokens are bound to it. |
| **Host pinning and DNS rebinding** | A rebinding page can't get past TLS: the browser sees Serve's `ts.net` certificate under the attacker's name, and plain HTTP to an HTTPS port fails. Behind that, all three services pin Host exactly (`421`), the gate included, which gives the server the Host check it lacks. |
| **The token in the URL fragment** | The phone link carries only a **one-time claim code**, never the master token or a lasting secret. The fragment never reaches a server or a Referer (and `no-referrer` covers the path). The page strips it at once. A leaked QR code is worthless once used or 10 minutes old. Desktop links keep today's master-token fragment, but only on loopback. |
| **CSRF** | Every credential is a bearer in `Authorization` from localStorage. No cookie is ever accepted: the gate drops `Cookie` and blocks the server's cookie sign-in. Bodies must be JSON, which forces a preflight, and CORS answers only the pinned origin. The claim route (the one call without a bearer) requires JSON and the pinned Origin, and the code itself is the secret. |
| **XSS (what steals bearers)** | CSP on the web origin. `script-src 'self'` plus the hash of the inline theme script in `index.html`. On the remote origin, `connect-src` covers exactly the three remote origins (`https:` and `wss:` for the server). Also `img-src 'self' data: blob: https:` (click-to-load images), `style-src 'self' 'unsafe-inline'`, `worker-src 'self'`, `manifest-src 'self'`, `frame-ancestors 'none'`, `base-uri 'none'`, `form-action 'none'`, `object-src 'none'`. Phase A ships it report-only and gathers violations across every e2e (Shiki, Mermaid, the HTML render frame); phase C enforces it on the remote origin once there are none (§11 R5). On loopback, `connect-src` stays wider in v1 because the connect page may reach another server. |
| **Other tailnet devices** | The owner check (`Tailscale-User-Login`), the bearer on every call, narrow scopes, the setup's warning about other users plus a printed ACL, and no unauthenticated server surface beyond `/oauth/token` and `/.well-known/t3/environment` (gate allowlist). |
| **Public exposure** | Funnel is refused at setup and turns remote off within 10 minutes if it's switched on later. Executor, the server directly, and 3773/3774 are never mapped. |
| **A stolen or unlocked phone** | No admin scope. The server session can't reach terminal, providers, settings or file writes. One-tap revoke from the computer. Device-token rotation on renew. The app is no worse than its own lock screen; an app lock is §13 Q14. |
| **Approving blind** | No notification actions. The card shows its destination and fails closed exactly as on the computer (§8.2). |
| **What a phone can still change (as built)** | A phone may append to a Bot's `knownDestinations` (the `state` scope): a destination it marks known no longer gets a card's "new destination" emphasis on any device. It can't remove one, and the card still asks. |
| **Sessions minted elsewhere (as built)** | The gate checks paths, not a session's scopes: a full-scope server session minted on the computer (a desktop pairing, `openbots token --scope …`) works through the gate if someone carries it to a tailnet device. Phones never get one (their pairing is narrowed); keep desktop tokens off phones, and revoke one that leaked with `openbots sessions --revoke`. Narrowing desktop pairings is Q16. |

### 7.10 Phase C as built: what was measured and decided

Built on `feat/phone-loop-c` (2026-10-16). Fable r1's eight required changes are in; where the
build measured something this doc marked (verify), or found it had to differ, it says so here.

**The gate** (`src/remote/gate.mjs`, `test/gate.test.mjs`, 44 tests; the change-1 and change-2 tests
are the security review's blocking set):
- **Change 1, canonical targets:** origin-form only; refused (400): a `//` start, `\`, `#`, spaces,
  control or non-ASCII bytes, a dot segment raw, decoded once or decoded twice (`%252e%252e`), an
  empty segment, an encoded `/` or `\`, NUL; and any target the WHATWG parse would change (a
  `{`, a `"` in the query). The allowlist is matched on the parsed path, and upstream gets the
  rebuilt path and query, never the raw bytes. The measured bypasses
  (`/api/orchestration/%2e%2e/hooks/x`, `.%2e`, `%2e.`, `%2E%2E`) are in the tests verbatim and in
  the e2e through Serve.
- **Change 2, WebSockets:** an upgrade only on exact `GET /ws` with `Upgrade: websocket`; it goes
  upstream through Node's HTTP client; the sockets are joined only after a `101` with
  `Upgrade: websocket`; bytes the client sent early wait for it. Any other answer is relayed as a
  bare status with `Connection: close`, and both sockets are destroyed: a test pipelines a request
  behind a failed upgrade and proves the server never sees it. Every other request is re-issued
  with `http.request`. Request headers are an **allowlist** (so Cookie, the X-Forwarded-* family,
  Forwarded, Tailscale-* and every hop-by-hop header, and any header `Connection` names, are
  dropped); responses lose hop-by-hop headers, what `Connection` names, and `Set-Cookie`. TE with CL,
  two Hosts, two Content-Lengths, two logins: 400 (Node's parser refuses most first; the gate checks
  the raw headers again, tested both ways).
- **Change 5, Authorization:** required on every route but `POST /oauth/token`,
  `GET /.well-known/t3/environment`, the `/ws` upgrade and `GET /api/assets/**`; the Sec-Fetch
  navigation refusal is the second layer.
- **Change 6, real paths and logs:** the allowlist above; a refusal logs the method and at most two
  path segments, never a query or a header value.
- **Measured (DPoP):** the server builds a DPoP proof's expected URL from the Host header and
  `X-Forwarded-Proto` (Effect's `HttpServerRequest.toURL`). So the gate always sends upstream
  `Host: <name>:<server port>` and `X-Forwarded-Proto: https`, whatever Host Serve passed; pairing
  through the gate works either way.
- **Decided (HTML renders):** bot-web frames agent HTML from `/api/assets/…` (`HtmlRenderDocument`),
  so an asset may load as a document or iframe; the server sends those under a `sandbox` CSP (an
  opaque origin), and the gate adds its own sandbox CSP to any HTML, XML or SVG asset.
- **Decided (CORS):** the gate answers preflights itself, for an allowed route and method and the
  pinned web origin only, with the server's own header list; on answers it replaces the server's
  `*` with the pinned origin.
- Runs only while remote access is on (or pending its self-test, when only the environment
  descriptor passes), on remote.json's port (4776 by default). Turning remote off cuts every live
  WebSocket through it.

**Remote config and verification** (`src/remote/{config,tailscale,manager}.mjs`, `src/remoteCli.mjs`):
- remote.json: `state` (`on` | `pending` | `off` with why), `host`, `ports`, `targets` (this
  launcher's web, gate and API ports), `owner.login`, `hostHeader`, `verifiedAt`. An `on` record not
  verified for 25 minutes reads as off everywhere (a sleeping or stopped verifier fails closed) and
  comes back at the next good check.
- `remote enable`: the owner's login is mandatory (a tagged node is refused); `serve status --json`
  is required; Funnel on any of our ports (also in a foreground session, or on another port that
  reaches one of our targets), a mapping straight to the server, Executor or 3773/3774, plain HTTP
  or a raw TCP forward: refused. A port someone else's mapping holds is never changed: it suggests
  other ports. Without mappings it prints the `tailscale serve` lines and exits 2; `--apply` runs
  them. Then `pending`, then the self-test through the tailnet name (it waits up to a minute for
  Serve's first certificate): the launcher's token challenge (bound to its port; its answer names
  the Host it saw, which sets `hostHeader`), the environment id through the gate, and
  /openbots.json naming the remote server and this build. Only then `on`.
- The supervisor re-verifies at start and every 10 minutes: drift turns remote off (Funnel, a
  mapping moved or removed, another login, another name, another launcher's ports); a Tailscale it
  can't read only stops the refresh. Remote access going off by itself sends one **`remote` push**
  ("Remote access is off: Funnel was turned on for a port it uses. …", fixed words, to every Web
  Push device and ntfy); turned off by a person, none. Either way open claim codes are void.

**Devices** (`src/control/{devices,scopes,stateScope}.mjs`, `src/remote/deviceSessions.mjs`):
- As designed: claim codes, hashed Origin-bound tokens, 60 days unseen, the master token refused
  remotely (403 `local_only`, also when Serve rewrites the Host: a request carrying a Tailscale or
  X-Forwarded header is remote). Every route has a scope (`ROUTE_SCOPES`; a route without one is
  refused; a test fails on a missing or stale entry). Field rules: Bot state (placement, the intro,
  chats, `knownDestinations` appended only), notifications (quieter only; a phone never reads the
  ntfy server, topic or click origin, and sees only its own subscription), limits (`acknowledge`
  or `resume` only). A phone may also revoke or suspend a saved rule (narrowing) and claim cards.
- **Rotation:** a renewal's old token keeps working for 2 minutes or until the new one is used, so
  a lost answer doesn't lock a phone out.
- **Measured (sessions by label):** the server gives the session it exchanges a pairing for the
  pairing's label (`EnvironmentAuth`: `client.label = grant.label`). So a device's sessions are
  found by `openbots-device:<id>` in `auth session list`; there is no `PUT /v1/devices/self
  { t3SessionId }`. Renewal: `POST /v1/devices/self/renew` (a fresh pairing, a rotated token), then
  `POST …/renewed` revokes the sessions from before (only once a newer one exists).
- **Change 3, the phone's server session:** `orchestration:read` and `orchestration:operate`
  only. The e2e showed what broke without `filesystem:read`: the roster's and chat's bot.json read
  and the memory panel's list and reads. Those now come from the launcher for a phone
  (`GET /v1/bots/:bot/spec`, `GET /v1/bots/:bot/memory`, `read` scope): a Bot folder's own regular
  files only, never through a link, never an instruction file. So no arbitrary-file-read primitive
  reaches a phone. Memory search (the server's content search) isn't offered on a phone.
- **What `orchestration:operate` still lets a stolen phone do, plainly:** send messages and answer
  any card, its own Bots' approvals included; launch threads in any folder on the Bots instances;
  switch a thread's model (`provider.switch`, a dearer one too); start delegated tasks; import
  agent sessions. None of that widens what a Bot may do: **the sandbox, approval-first and the
  per-Bot caps are the boundary, not the scope.** The answer to a lost phone is Revoke (or Revoke
  all phones) on the computer.
- **Presence:** a phone's report holds back the push of the moment but never counts as attention
  (Fable r1's suggestion), so no device can mark a card seen and silence its reminders. A page's
  last input starts at none (phase 2's low item): a tab nobody touched neither holds a push back
  nor marks anything seen.
- **Saved rules §16 (device-scoped claims):** a phone claims cards with its device token; each
  claim records its claimant (the computer or the device), and only it renews or releases it. A
  phone's Deny that loses to a rule is caught on the phone as on the computer.

**The static server** (Fable change 7): Host is a loopback name on any port (SSH forwards) or the
remote web name; a remote request needs the owner's login. On the remote name: `remote` in
/openbots.json, and an enforced CSP (connect only to the three remote origins; frames only from the
server origin; `frame-ancestors 'none'`; the inline theme script by hash), HSTS, COOP and a
Permissions-Policy. The phone flows of the e2e run with no CSP violation.

**bot-web:** `/pair/phone` (the code leaves the address bar at once; an iPhone not yet installed is
told to add the app first, with Copy code), the installed app's Pair this phone (code and Paste),
the push opt-in, a device token bound to this origin's own remote launcher (`allowedControlUrl`),
renewal, Settings › Devices (the computer: remote status and Turn off, Add a phone as a QR code,
Revoke, Revoke all phones; a phone: Sign out this phone), and "Change this on your computer." for
New Bot, Import, Edit, Duplicate, Export, Delete, Connect apps, a Bot's apps, Set up and the Bots
runtime.

**Security review of phase C (FIX, two medium; fixed):**
- **The gate's port is part of verification.** The supervisor holds remote.json's gate port for
  its whole life once a record names it (503 while remote is off), so no other program can take
  it between turns. If it can't bind (EADDRINUSE: another program holds it), remote access turns
  off with that reason, `verifiedAt` is never refreshed while the gate isn't listening, and
  `remote enable` waits for the launcher to say its own gate holds the port (a listener there is
  not enough). The supervisor stopping marks an `on` record unverified: it reads as off until the
  next start has checked Tailscale and the gate again.
- **A revoke takes the phone's open pairings too.** Revoke and Revoke all phones also revoke every
  unexchanged pairing labelled `openbots-device:<id>` (`auth pairing list`/`revoke`), and a
  reconciler (at start, then 5 s, 30 s, 2 min and 5 min after a revoke) revokes any
  device-labelled session or pairing no registered phone owns. Renewal is allowed only when it is
  due (about 23 days after pairing) or as a retry with the token a lost answer left, at most 3 a
  day; a retry keeps the first old token valid instead of stranding it.
- Also: `;` refused in paths (raw or encoded: the server's router treats it as a separator); every
  asset but plain media and PDF sandboxed (SVG and `text/xsl` included); the Serve watchdog matches
  a mapping by port whatever its host (`0.0.0.0`, `[::ffff:127.0.0.1]`, `127.0.0.2`, `localhost.`),
  and our own mappings must be exactly 127.0.0.1; phones unseen 60 days are pruned at start and
  every 6 hours; a phone's notification patch is quieter against the current config (events only
  off, more Bots muted, quiet hours only switched on while off).

**Security review of phase C, round 2 (FIX, one medium; fixed):**
- **Reads checked at the fd, not only at the walk.** `readManaged` lstat()s every component but
  opens only the last O_NOFOLLOW, so a folder on the way swapped for a symlink between the walk and
  the open was followed (a phone racing `memory/a` against its own approved Bash loop could read
  `.md` files outside the Bot folder). Now every read (`readManaged`, and the new `statManaged` and
  `readManagedDir`) checks the opened fd is what the walk named: on Linux its `/proc/self/fd` path
  must be the root's real path plus the segments; elsewhere the walk is redone and its last
  component must have the fd's dev and inode. Directories are opened O_DIRECTORY|O_NOFOLLOW, checked
  the same way and, on Linux, listed through the fd itself. Tests stub the swap at the open.
- Also: the memory list is capped (500 files, 500 entries a folder); a revoke takes the sessions
  before it lists pairings (a failing pairing list can't leave them alive); the reconciler reads the
  device list after the server's lists (a phone claimed in between isn't an orphan); a renewal pairs
  only with this origin's own remote server; Add a phone's panel clears once its code is used.

**Security review of phase C, round 3 (FIX, one medium; fixed):**
- **The macOS fallback could be raced too.** Without /proc, the re-walk lstat()s each component
  again, and a folder swapped back and forth between those lstat()s passes it (dir at the walk, link
  at the open, dir at the re-walk's first lstat, link at its last: the final lstat matches the fd).
  So a phone's request (`strictFolders`) never reaches into a folder off Linux: `readManaged` and
  `statManaged` refuse any path with a folder on the way (409 `no_fd_check`), `readManagedDir`
  refuses a listing (it can only list by path there), and the files routes refuse a phone outright
  (files.mjs reaches inside its folders by path off Linux). Root-level MEMORY.md, USER.md and
  bot.json stay readable. The computer's own requests keep the re-walk.
- **On Linux a failed /proc readlink fails closed** (409), never drops to the walk.
- **The memory list's whole walk has one budget** (5,000 entries read or folders visited, empty
  folders included), and every folder is streamed (`opendir`, bounded), never read whole.
- **A renewal checks the server before it renews** (the launcher's `remote` against this origin's
  /openbots.json), so a mismatch can't leave a rotated token and no session.
- **Add a phone clears on its own code only:** a code has an id, and the phone it pairs records it.

**Security review of phase C, round 4 (FIX, one high in older code; fixed):**
- **Writes go through open folders on Linux, for every caller.** `writeManaged` made its temp file
  next to the target by path and checked the folder by realpath, so a folder swapped back and forth
  (a link at the temp open, real at the check, a link at the rename, real at the check after) let a
  phone, driving its Bot's approved shell, plant a file anywhere the user can write. Now the root
  and each folder on the way are opened O_DIRECTORY|O_NOFOLLOW from the one before
  (`/proc/self/fd/N/<name>`, like openat; missing ones made the same way), the parent's fd is checked
  (assertFdIs), the temp file is made O_CREAT|O_EXCL|O_NOFOLLOW inside it (or in a launcher temp dir
  on its filesystem), fsync'ed and renamed to its name inside that same open folder, and the folder
  and the name's inode are checked again after. Every launcher writer uses it: memory, persona
  files, bot.json, .mcp.json, rules and their audit, BotState, connectors, settings, tokens, devices,
  remote.json. A link at the final name is still refused (403). Tests swap the folder at each of
  the four points, and a phone's PUT through the API is raced the same way.
- Off Linux, a phone's write into a folder gets `no_fd_check`; the computer's keeps the path write
  with its checks (a Bot racing the computer's own save there is a pre-existing macOS limit).
- `GET /v1/bots/:bot/folder` (the delete dialog's walk, by path) is the computer's now (`admin`).

**macOS host (wave 2): a phone reads inside folders again.** macOS has no /proc, but its open(2)
takes `O_NOFOLLOW_ANY` (0x20000000, macOS 11+, in place of O_NOFOLLOW: both at once is EINVAL),
which refuses a link anywhere on the path inside the kernel, one lookup per component. fsguard's
reads (`readManaged`, `statManaged`, `readManagedDir`) and files.mjs's opens use it on the root's
real path plus the segments, so a folder swapped for a link at any moment is refused at the open
(403) and the fd needs no re-walk. `readManagedDir` still reads names by path there, so a name is
only a candidate until it is opened (listMemory and the out/ listing open every entry they return).
The phone's out/ listing and downloads and its memory inside folders work on macOS; writes into a
folder (memory saves, inbox uploads) still need Linux's open folders (`fdWritesAvailable`), so a
phone gets `no_fd_check` for those there. Tested with a second process swapping `memory/a` for a
link in a tight loop while strict reads, stats and lists run (fsguard.test.mjs).
- The memory list says `truncated` when a folder is cut at the cap too.

**The macOS limitation, in plain words:** on a Mac running the launcher, a phone can't send or open
files and sees (and edits) only MEMORY.md and USER.md of a Bot's memory, because macOS gives the launcher no
safe way to check a file inside a folder that a Bot could be swapping. Linux has no such limit.

**Files (feat/files, merged after round 2):** its routes join the scope table (`files.mjs`
`FILE_ROUTE_SCOPES` spread into `ROUTE_SCOPES`; a phone now holds `files` and `upload`): a phone
reads what a Bot put in `out/` (list and download: `files`) and sends a file into `inbox/` (`upload`,
under the inbox's quota: what a message attachment carries). Listing, opening or removing `inbox/`
stays on the computer (`admin`), as feat/files decided and its review kept; the phone shows "Change
this on your computer." there, and an attachment card in the chat has no Open on a phone. A phone
also never resumes a saved rule (admin) but may revoke one.

**Computer (feat/computer-use, docs/hld/computer-use.md):** its routes join the scope table
(`computerApi.mjs` `COMPUTER_ROUTE_SCOPES`), and a phone newly paired holds the new `computer` scope:
it watches a Bot's own browser (`read`), takes over to sign in, solve a check or pay, and signs the
Bot out of every site (`computer`). Turning a Bot's computer on or off stays on the computer
(`admin`). A device record keeps the scopes it was claimed with (`devices.json`; a renewal rotates
the token, never the scopes), so a phone paired before this scope existed gets 403 `local_only` on
Take over and Sign out until it is paired again; the page then says "Pair this phone again to take
over." Nothing widens an existing phone by itself, as with `files` and `upload`.

**Not in phase C:** device tokens for local browsers (Q6, the first v1.x item), the narrowed
desktop pairing (Q16), CSP on loopback, a per-device app lock (Q14).

---

## 8. Approval-first on the phone

### 8.1 The loop

1. A card appears (approval, question, secret, or a Codex card with the launcher's verdict).
2. The notifier pushes within the 4 s batch, unless someone is watching that Bot (§6.7).
3. A tap opens the app at `/bots/<slug>?card=<requestId>`. The chat scrolls to the feed row with
   `data-row-key="request:<id>"` (it exists), highlights it for 1.2 s (none with reduced motion) and
   puts focus on its heading.
4. The user reads it on the same card component as the computer. Destinations and the Codex verdict
   show, and "View full request" is required where it is today. On a phone the buttons are at least
   44 px and stay in view: while a pending card is off screen, a pill above the composer says
   **"Waiting for you · 1"** and scrolls back to it.
5. **Allow once / Deny** (and "Allow this session" where policy allows it) go through the adapter's
   `respondToApproval` unchanged. The Codex gate needs `approve` scope on the launcher, which a phone
   has.
6. The run continues. When it ends, "replied" if that's on and nobody's watching.
7. The answering device closes its own notifications for that Bot
   (`registration.getNotifications({ tag })`) and updates its badge. Another device's notification
   stays until tapped or replaced, and a tap then shows the stale state below. iOS can't clear it
   silently: a push must show something.

### 8.2 Why there is no "Approve" button on the notification

Approval-first means the user reads the card: the command, the files, the resolved destination, the
"new destination" flag, the full request when the card can't account for something. A lock-screen
button would approve what the user never saw, and a 120-character notification can't show what the
card's fail-closed rules require. iOS doesn't support web notification actions anyway. So there are
no actions on any platform, and the README says this outright. A later "Snooze 1 h" is possible
(§13 Q9).

### 8.3 When a card can't be reached

**The server never expires a pending card** (§3.3), so OpenBots says so and reminds, and never
answers for the user.

| Situation | What happens |
|---|---|
| Nobody answers | **Reminder 1** at `createdAt + 15 min` and **reminder 2** at `+ 2 h`, each only while the request is still the pending one and nobody has seen it (§6.7: built so that a card seen even once is never reminded about). A reminder found more than 30 min late (the launcher was off) is history, and of two due at once only the later goes. They respect quiet hours: a reminder due during them waits, and at the end the batch sends one push with what is still true. They respect the hourly limit. That's at most 2; after them, only the badge and the roster. The delays are configurable (5, 15, 30 or 60 min for the first; off). |
| The card is shown long after | The card says **"Waiting since 9:14"** (from `createdAt`), so the user knows the Bot has been blocked that long. |
| Answered on another device | The tapped notification opens a chat whose request is no longer pending. A chip at the top says **"Answered on another device."** and there's no actionable card. |
| The run was stopped or the server restarted | The request is `cancelled` or `expired` (§3.3). The chip says **"This request closed when the run stopped."** or **"This request expired when OpenBots' server restarted."**, and reminders stop because `stillRelevant` is false. |
| The phone can't reach the computer | The push may still arrive (the computer reaches the push service). A tap opens the offline banner: **"Chief of Staff is waiting on your computer. Connect to answer."** On `.ts.net`, also "Is Tailscale on for this phone?". Nothing is queued (§5.4). |
| The computer is asleep or the launcher stopped | No push can be sent. The README says it plainly: "OpenBots can't tell you anything while your computer sleeps." Pushes held by quiet hours or retries go out when it wakes, if still true. |
| Push delivery fails | `404`/`410` deletes the subscription. Other failures retry, then show on the computer under Settings › Devices and readiness. ntfy, if set up, still delivers. |
| A routine's card waits overnight | The same reminders. The routines pane's existing Overdue/Missed markers say what didn't run. |

**Auto-deny after N hours is not in v1** (§13 Q8). Answering for the user, even with a deny, is an
action they didn't take, and a deny can steer the Bot down another path. The cost is a Bot blocked
until the user answers, and the reminders and "waiting since" make that cost visible.

---

## 9. User-facing copy (no "T3")

| Where | Copy |
|---|---|
| Install (iOS tab) | "Add OpenBots to your Home Screen: tap Share, then Add to Home Screen. Open it from there to pair and get pushes." |
| Install (Android, account sheet) | "Install app" |
| Pair screen (installed, unpaired) | "Pair this phone" · "Enter the code from your computer (Settings › Devices › Add a phone)." · "Paste" |
| Claim errors | "That code didn't work. Codes work once and for 10 minutes." · "Too many tries. Make a new code on your computer." |
| Push opt-in | "Get a push when a Bot needs you." · "Send a test" |
| Push test | "Test push: your Bots can reach this phone." |
| Reminder | "Chief of Staff is still waiting for you" · "Since 9:14" |
| Reply ready | "Chief of Staff replied" |
| Offline | §5.4 table |
| Stale card | "Answered on another device." · "This request closed when the run stopped." · "This request expired when OpenBots' server restarted." |
| Waiting | "Waiting since 9:14" · pill "Waiting for you · 1" |
| Scope refusal (phone) | "Change this on your computer." |
| Master token remotely | "This token works only on your computer." |
| Update | "Update ready" · "Reload" |
| Remote off | "Remote access is off: Funnel was turned on for port 443." (and the other reasons) |
| Devices (computer) | "iPhone · paired Oct 16 · last seen 2 min ago · pushes on" · "Revoke" · "Revoke all phones" |
| CLI | `openbots remote enable`: "Your Bots will be reachable at https://box.tail1234.ts.net from your tailnet only." · "OpenBots' server stays on 127.0.0.1; its remote door checks every request." |

---

## 10. Tests

### 10.1 Offline, no phone, no model (part of `npm test` or `npm run check` unless marked)

**bot-kit (Vitest):**
- `notify`: `replyReady` (`ok` and no routine → `replied` only when on; quiet, stopped and running
  runs never), reminder schedule from `createdAt` (due times, restart idempotence, quiet-hours hold,
  at most two, stops when not `stillRelevant`), the payload composer (vocabulary, title-only, `path`
  shape, `tag`, badge, ≤ 3 KB with 60-character names and 50 Bots), presence (`watching` with the
  45 s, visible and focused-or-idle rules).
- `pwa/reach.ts`: the offline state machine's transitions and copy.
- `roster` `badgeCount`.

**bot-web (Vitest):** `src/sw/routes.ts` (each request class → strategy; cross-origin never
intercepted; `.map` never cached; `?probe` network-only), the notification `path` check (`//evil`,
`https://…`, `/bots/x/../..`, `javascript:` → `/`), `allowedControlUrl` (loopback, the announced
remote URL, and nothing else), the update decision (waiting worker, `buildId` mismatch, cold start).

**Launcher (`node --test`):**
- `webpush.mjs`: **RFC 8291 Appendix A** encrypt with the RFC's fixed keys and salt gives the exact
  ciphertext; a round trip through a test-only decryptor; **RFC 8292** JWT header and claims, with the
  signature verified by `crypto.verify`; key file 0600, rotation deletes subscriptions.
- Endpoint validation: http, credentials, IP literals, unknown hosts, a known host resolving to
  private, loopback or metadata space (stub `lookup`), redirects not followed, size caps, a bad
  `p256dh` point.
- Sending against a **local fake push service** (the notify tests' fake ntfy pattern, `lookup`
  stubbed): `TTL`, `Urgency`, `Topic`, `Content-Encoding`, the VAPID header, body ≤ 4096; `410`
  deletes, `429` with `Retry-After` reschedules, `413` and `403` don't retry, the body is never echoed.
- The pipeline with a fake shell and clock: one push per batch per device per channel, ntfy plus Web
  Push together, presence holds needs-you and drops a reply, reminders, a restarted worker repeats
  nothing.
- **Control API:**
  - the scope table is complete (every route), and a phone token gets `403` on each `admin` route
    (table-driven);
  - the master token is refused remotely (by remote Host, remote Origin, or the Tailscale header);
  - a device token is refused without its Origin;
  - the remote Host is accepted only with a verified `remote.json`, and a rebinding Host gets `421`;
  - CORS preflight for the remote origin;
  - field-level `PUT /v1/notifications` for phones;
  - presence TTL;
  - claim: one use, expiry, 5 tries voids all, JSON and Origin required, `no-store`;
  - renew rotates the token;
  - revoke removes the record, the subscriptions and the sessions (fake `t3` CLI);
  - `devices.json` holds only hashes.
- **Remote setup:** parses recorded `tailscale status --json` and `serve status --json` fixtures
  (recorded once by hand from a real tailnet, secrets scrubbed): Funnel on, a port taken by another
  target, a mapping to 4773 or 3773, MagicDNS off, other users' peers (warning). Re-verification
  turns remote off on drift.
- **The gate:** Host, owner header, navigation refusal (`Sec-Fetch-*`), path allowlist, header
  stripping, `X-Forwarded-Proto`, the `/oauth/token` rate, WebSocket upgrade piping, no query in
  logs.
- **The static server:** headers (CSP, `Referrer-Policy`, `nosniff`, COOP, HSTS on the remote Host
  only), `/sw.js` and the manifest no-cache with the right types, `/openbots.json` `remote` only on
  the remote Host, `421` on a foreign Host, the kill-switch worker.

**Copy and protection:** `check-no-t3-copy.mjs` scans `src/sw/`, the manifest and the new CLI
output. `checkNotificationsProtection` and the control dir's deny coverage include `vapid.json`,
`webpush.json`, `devices.json` and `remote.json`.

**End to end in headless Chrome (`scripts/qa/`, fake provider, a private throwaway server on its own
ports, never 3773/3774, never the real ntfy.sh or a real push service):**
- `pwa-e2e.ts`:
  - installability (CDP `Page.getInstallabilityErrors` is empty) on the launcher-served build on
    loopback;
  - SW registration;
  - offline reload (CDP network offline) opens the shell with `connection-notice`
    `data-state="computer-unreachable"`;
  - the precache list's contents;
  - update flow (serve build A, then B: "Update ready", Reload, B);
  - kill switch;
  - CSP report-only violations collected (must be zero before phase C enforces);
  - shots at 390×844 and 1440×900 in both themes.
- `webpush-e2e.ts`:
  - subscribe in Chrome against a stubbed `PushManager`, then deliver a real encrypted payload to the
    registration with CDP `ServiceWorker.deliverPushMessage`;
  - assert `getNotifications()` (title, body, tag, `data.path`);
  - run the click handler (a test hook that runs `notificationclick`'s logic) to the card, highlighted;
  - check the badge call.
- **`remote-e2e.ts`, the fake Tailscale Serve:**
  - a local TLS proxy with a throwaway CA trusted through Chrome's `--ignore-certificate-errors-spki-list`
    and `--host-resolver-rules="MAP box.test.ts.net 127.0.0.1"`, mirroring Serve's three ports to the
    static server, the gate (this checkout's) and a control-API sidecar, adding
    `Tailscale-User-Login`;
  - the phone viewport: claim → narrowed pairing → chat → `/script approval` → push (CDP) → tap →
    Allow once → reply;
  - every gate `404` fails the run;
  - the server's own UI by navigation gets `403`;
  - a master-token call through the proxy gets `403`;
  - a phone token on an admin route gets `403`;
  - revoke signs the page out and closes its socket.

  This tests everything but Tailscale itself.

### 10.2 What only real hardware or a real tailnet can show

APNs and FCM delivery and their answers (Apple's VAPID `sub` rule); iOS storage isolation and
install behaviour; Serve's Host-header and identity-header handling; WebAPK minting for a
tailnet-only origin; real certificates and HSTS; Doze and lock-screen delivery; battery cost.
Hence:

### 10.3 Manual phone checklist (an iPhone on iOS 17 or 18, and an Android phone on current Chrome)

1. Tailscale on the phone and the computer. `openbots remote enable` passes, and `openbots remote
   check` shows `hostHeader` and the owner.
2. `https://box…ts.net` loads with a valid certificate and no console errors (CSP clean).
3. **iOS:**
   - Share › Add to Home Screen: icon, name, an opaque icon;
   - opens standalone: status bar in light and dark, safe areas, no zoom on input focus, keyboard
     doesn't cover the composer.
4. **Android:** "Install app" appears; installed or not, the app works; note whether a WebAPK was
   minted.
5. **Pair:**
   - Settings › Devices › Add a phone: QR and code;
   - iOS: scan → Safari shows "Add to Home Screen first" and the code → Copy → the installed app →
     Paste → paired;
   - Android: scan → Pair;
   - `openbots devices` lists it.
6. **Push opt-in** inside the app (iOS: from the tap). The test push arrives locked and unlocked; the
   lock screen shows only the vocabulary.
7. **Needs-you loop** on the fake agent (`/script approval`):
   - a push within about 5 s;
   - a tap opens the card, scrolled into view and highlighted;
   - Allow once; the run continues;
   - with reply ready on, "replied".
8. **Codex card** (fake or stub): the verdict shows; Allow once works with the phone's scopes.
9. **Watching:**
   - the chat open and focused on the computer: no push to the phone;
   - leave the computer for 3 minutes: the reminder arrives at 15 minutes.
10. **Reminders:** a second at 2 h, then none. Quiet hours hold them.
11. **Answered elsewhere:** answer on the computer, then tap the phone's notification: "Answered on
    another device".
12. **Stopped run:** Stop on the computer, tap: "closed when the run stopped". No more reminders.
13. **Offline:**
    - Tailscale off on the phone: "Can't reach your computer · Is Tailscale on?";
    - airplane mode: "This phone is offline";
    - `openbots stop`: no push can come, and the app says the server isn't answering;
    - nothing is answerable; drafts survive.
14. **Update:** rebuild and restart the launcher. The app says "Update ready"; Reload loads the new
    build.
15. **Badges:** the home-screen icon count matches the Bots that need you, and clears at zero. The
    computer's tab title is "(n) OpenBots".
16. **Scopes:**
    - the phone shows "Change this on your computer" for Connect apps, Set up and Bot edit;
    - a forged admin call from the phone's devtools (Android remote debugging) gets `403`.
17. **Revoke:** from the computer. The phone is signed out on its next call, its socket drops, and no
    more pushes arrive. Re-pair works.
18. **Funnel guard:** `tailscale funnel 443 on`. Within 10 minutes remote access is off and says why.
    Turn Funnel off, then `openbots remote enable` again.
19. **Kill switch:** `openbots restart --no-service-worker`. The app unregisters and still loads.
20. **Endurance:** the phone locked for an hour still gets a needs-you push (Android Doze). The iOS
    app is still paired after 8 days unused.

### 10.4 Real-tailnet checklist for phase C (before remote access ships)

What the offline e2e (`scripts/qa/remote-e2e.ts`, a fake Serve) can't show. On a computer and a
phone logged in to one tailnet as you, plus a second device logged in as someone else (or a
tagged node). Record what you see in the PR.

1. **Setup:** `openbots remote enable` without `--apply` prints the three `tailscale serve` lines;
   with `--apply` (an operator) it maps them; the self-test passes. Note the `hostHeader` it
   measured (`openbots remote status --json`): `preserved` or `rewritten`.
2. **`serve status --json` shape:** save the real output (`tailscale serve status --json`) and
   check `checkServe` reads it: our three ports `mapped`, nothing else flagged. Add it to
   `test/remote.test.mjs` as a fixture if it differs from ipn's ServeConfig in any field.
3. **Identity headers:** from the owner's phone, `curl -H 'Tailscale-User-Login: someone@else'
   https://<name>:<server port>/.well-known/t3/environment` answers 200 (Serve replaced the forged
   header); from the other person's device, the same with `Tailscale-User-Login: you@…` is 403
   (Serve strips it and sets theirs). If either differs, stop: the owner check depends on Serve
   stripping client copies.
4. **Funnel carries no identity:** `tailscale funnel <web port> on`; from a phone off the tailnet
   (cellular, Tailscale off) the web app is 403; within 10 minutes `openbots remote status` says
   off because of Funnel, and the `remote` push arrives. Funnel off, then `remote enable` again.
5. **Pairing through the gate with DPoP:** pair the phone (QR from Settings › Devices). It pairs,
   `openbots devices` lists it, `openbots sessions` marks its session `phone dev_…`.
6. **Live chat over the socket:** `/script approval` on the fake agent: the card appears on the
   phone without a reload, Allow once works, the run continues; no `gate: 4xx` lines in
   `openbots logs` for any of it.
7. **What a phone can't do:** New Bot, Connect apps and Set up say "Change this on your computer.";
   with Android remote debugging, a `fetch` to `/v1/bots-provider/ensure` with the device token is
   403, and to the server's `/api/projects` through the gate is 404.
8. **Certificates and HSTS:** a valid Let's Encrypt certificate on all three ports; HSTS on the
   web origin; Safari's Web Inspector shows no CSP violation on the roster, a chat, a card, an HTML
   render and Settings.
9. **Revoke:** from the computer: the phone's next launcher call is 401, its socket drops at once
   (the server session is revoked), no more pushes. Revoke all phones voids open codes.
10. **Renewal:** with the launcher running, set the device's `renewedAt` and `createdAt` in
    `<state>/control/devices.json` back 24 days, reopen the phone app: it renews (a new token, a
    new session; the old session is gone from `openbots sessions`) without a re-pair.
11. **Drift and logout:** change a mapping (`tailscale serve --https=<port> http://127.0.0.1:9`):
    remote turns off within 10 minutes with why. `tailscale logout` on the computer: after 25
    minutes the status says not verified, a push says Tailscale couldn't be checked; log back in:
    it comes back by itself at the next check.
12. **Other people's devices:** with the second user on the tailnet, `remote enable` prints the
    owner-only access rule; with the rule in place their device can't connect at all; without it
    every port answers them 403.
13. **iOS specifics:** Safari shows "Add OpenBots to your Home Screen first" with Copy code; the
    installed app's Paste works (iOS asks once); pushes arrive from the Home Screen app.

---

## 11. Risks, ranked

| # | Risk | Severity × likelihood | Mitigation |
|---|---|---|---|
| R1 | **Exposing the server beyond loopback.** It can't pin Host, check origins for bearers, rate-limit or hide its own UI, and it can't be patched. | High × medium | The gate (Host, owner, no navigations, path allowlist, header scrubbing), tailnet only, Funnel refused and watched, narrowed server scopes for phones. **Residual:** what the gate allows is still the server's code, reachable by tailnet peers that pass the owner check. |
| R2 | **Long-lived credentials on a phone** (theft, an unlocked phone, a shared iPad) | High × medium | Device tokens with narrow scopes, no admin remotely, server sessions without terminal, provider or file-write scopes, rotation on renew, 60-day expiry when unseen, one-tap revoke of token, pushes and sessions together. |
| R3 | **A broken service worker bricks the app** for every installed user | High × low | Network-first navigations, no cross-origin interception, no `skipWaiting` mid-chat, one build of grace, the kill switch, pure route logic under test, the PWA e2e on every build. |
| R4 | **iOS install and push quirks:** separate storage, the gesture requirement, revoked subscriptions after silent pushes, EU policy swings, 16.4+ only | Medium × high | Install-first pairing, a push always shows, re-subscribe on open, honest "not supported here" states, ntfy as the fallback channel, the manual checklist on iOS 17 and 18. |
| R5 | **CSP breaks a feature** (Shiki, Mermaid, the HTML render frame), or ships too weak | Medium × medium | Report-only in phase A across every e2e, enforce on the remote origin in phase C at zero violations, loopback stays wider in v1. |
| R6 | **Presence silences a push the user needed:** a visible, idle tab (focused or not), a dead tab's last report, two people on one account, or a forged report from a token holder | Medium × medium | Built (phase 2, after the security review): watching needs input within 2 minutes whatever the focus and lapses after 45 s, and only holds back the push of the moment; a card is marked seen, which stops its reminders, only on a focused tab's input after the card arrived; hidden and blur are reported at once; nothing persists but the seen mark. Residual: a token holder can forge attention (the token already lets it answer the card). |
| R7 | **Tailscale assumptions are wrong:** Host rewriting, identity-header stripping, `serve status` permissions, WebAPK minting | Medium × medium | Every one is measured by the self-test or the checklist before the docs promise anything. The design works with either Host behaviour; the identity check is defence in depth only. |
| R8 | **SSRF through push endpoints** | Medium × low | Host allowlist, public-only resolution, pinning, no redirects, size caps, device-scoped writes. |
| R9 | **Metadata leaks:** CT logs publish the tailnet name; push services see timing and size; the VAPID `sub`; the per-Bot `Topic` links the pushes about one Bot | Low × high | Documented. Payloads stay encrypted and in the vocabulary. The default `sub` names no host. The Topic is keyed with the install's secret (§6.3), so it links pushes but names no Bot. |
| R10 | **Approval fatigue on a small screen** leads to careless taps | Medium × medium | The same fail-closed cards (destinations, required full request), no notification actions, "Waiting since" instead of urgency theatre, hourly limits. |
| R11 | **The computer sleeps;** the user expects the loop to work anyway | Medium × high | Honest copy in the README and the offline banner. No promise of always on (README "It isn't"). |
| R12 | **The server's paths churn** (about 50 commits a day) and the gate's allowlist breaks the phone | Medium × medium | Fails closed and visible: the remote e2e fails on any gate `404`, `t3:bump` reruns it, and the gate logs the refused path. |
| R13 | **Notification floods and battery** | Low × medium | Batching, the per-Bot and global hourly limits, Web Push `Topic` collapse, at most two reminders, short TTLs for replies. |

---

## 12. Changes by package, phases and effort

**Phase A: the installable app (S to M, about a week; bot-web plus the static server; no remote,
works on loopback and SSH).** Manifest, icons, `index.html` metas; `src/sw/` plus the second Vite
build; registration, update toast, kill switch; `pwa/reach.ts` and the offline notice states;
`badgeCount`, the tab title and favicon dot, `setAppBadge`; static server: headers (CSP
report-only), Host check, `buildId`; `pwa-e2e.ts`.

**Phase B: Web Push and the new events (M, 1 to 1.5 weeks; the launcher's notify, bot-kit
`notify`, bot-web Settings).** `webpush.mjs` (VAPID, RFC 8291, sending), subscriptions and their
routes, the pipeline's `deliver` fan-out, `replyReady`, reminders, presence (route, IPC,
pipeline), the payload composer, the SW push and click handlers, "This device" in Settings (the old
in-browser switches go), Devices push state on the computer; `webpush-e2e.ts`. Testable on a desktop
Chrome on loopback before any remote path exists.

**Phase C: the remote path (M, about 1.5 to 2 weeks; launcher and bot-web).** `remote.json`,
`openbots remote enable|status|check|off`, re-verification; the gate; the control API's remote
Host and Origin, device tokens, the scope table, claim, renew, revoke; `openbots pair --phone`,
`openbots devices`; narrowed server pairing; bot-web `allowedControlUrl`, `/pair/phone`, the
installed-app pair screen, scope-gated UI; CSP enforced on the remote origin; `remote-e2e.ts`;
README sections (Remote access, phones, what stays at the computer, troubleshooting); FOUNDATION.md
§13 (Web Push) and a new §16 (remote access).

**Order:** A, then B and C in two worktrees in parallel. B's security review covers the crypto and
SSRF; C's review is the big one (gate, scopes, claim). Then the manual checklist on real phones.
Research 18 rated the whole item M; with the gate and device credentials it's closer to M to L
(3 to 4.5 weeks for one builder).

**Files (new or changed):**
- `apps/bot-web`: `public/manifest.webmanifest`, `public/icons/*`, `index.html`, `src/sw/{sw,routes}.ts`,
  `vite.config.ts` (manifest) plus `vite.sw.config.ts`, `src/lib/{pwa,push}.ts`,
  `src/connection/control.ts`, `features/connection/{PairPhoneRoute,PairThisPhone}.tsx`,
  `features/settings/{PushSettings,DevicesSettings}.tsx`, `features/chat` (card highlight, the
  waiting pill, stale-card chips).
- `packages/bot-kit/src`: `notify/{compose,events,reminders,presence,webpushPayload}.ts`,
  `pwa/reach.ts`, `roster/badge.ts`, `control/` (new routes' types), `prefs` (the old notification
  keys deprecated).
- `apps/openbots/src`: `notify/{webpush,subscriptions}.mjs`, `notify/{pipeline,notifier,config,control}.mjs`,
  `control/{devices,scopes,presence}.mjs`, `control/server.mjs`, `control/token.mjs`,
  `remote/{config,tailscale,gate,selftest}.mjs`, `static.mjs`, `supervisor.mjs`;
  `bin/openbots.mjs` (`remote`, `devices`, `pair --phone`, `--no-service-worker`,
  `notifications rotate-push-keys`).
- `scripts/`: `check-no-t3-copy.mjs` (new paths), `qa/{pwa-e2e,webpush-e2e,remote-e2e}.ts`,
  `make-icons.mjs`.
- `LAUNCHER_DEFAULT_PORTS` (`egress.mjs`) gains the gate's 4776, so a loopback ntfy can never be
  pointed at it.

---

## 13. Open questions, each with a recommendation

| # | Question | Recommendation |
|---|---|---|
| Q1 | Does Tailscale Serve pass the original Host through, or rewrite it to the target? | **Measure it in the self-test** and store `hostHeader`. The checks work either way. Don't let the docs depend on it. |
| Q2 | Which ports? | **443 for the app** (a clean URL to install), **8443 for the server gate**, **9443 for the launcher**, all configurable. Never reuse a port someone else's mapping holds. |
| Q3 | Ship the gate in v1, or map Serve straight to the server? | **Ship the gate.** Without it the server's own UI, cookie sign-in, MCP OAuth and webhooks all sit on the tailnet with no Host check. It's about 200 lines, and it's the only place we can add checks the server lacks. |
| Q4 | Can a phone change grants, sandbox options or Bots? | **No.** Admin is local only. The phone reads, chats, answers, edits memory and manages its own pushes. Revisit after real use, one capability at a time, each with a reason. |
| Q5 | Reply previews in pushes (encrypted, opt-in)? | **Not in v1.** Encryption protects against Apple and Google, not the lock screen, and a reply can quote an email or a secret. Revisit with an opt-in per Bot if users ask. |
| Q6 | Device tokens for local browsers too, retiring the master token from links? | **Yes, as a follow-up** (v1.x). Then every browser is listed and revocable, and the master token never leaves the CLI. Not needed for the phone loop. |
| Q7 | The VAPID `sub`? | Default **`mailto:openbots@localhost`**, configurable. If Apple refuses it (checklist item 6), use the remote origin as an `https:` subject and say that Apple sees the tailnet name. |
| Q8 | Auto-deny a card after N hours? | **No in v1.** Remind twice and show "waiting since". Measure how often cards wait more than 12 h before designing an expiry, and if one comes, make it an explicit per-Bot rule the user sets. |
| Q9 | Notification actions (Snooze, Open)? | **None in v1.** Never Approve. "Snooze 1 h" (no reminders for that card) is the only candidate later, Android only. |
| Q10 | An offline outbox for messages? | **No.** Drafts already persist. A message sent hours late can trigger stale work, and approvals must never be queued. |
| Q11 | Keep ntfy? | **Yes.** It serves desktops, watches and people who won't install the app, through the same pipeline and vocabulary. Recommend Web Push for phones (encrypted, no topic to guess). |
| Q12 | Support Cloudflare Tunnel or a custom reverse proxy? | **Cloudflare: no** (it terminates TLS and sees everything; public by default). A **custom HTTPS origin** (your own WireGuard plus certificates) later, behind the same `remote.json`, gate and checks, once someone needs it. |
| Q13 | Who runs `tailscale serve`, and must the launcher read `serve status`? | **The user runs it** (printed commands; `--apply` only for an operator). **Reading `serve status` is required:** without it Funnel can't be watched, so remote access stays off. |
| Q14 | An app lock (passcode or Face ID) on the phone app? | **Not in v1.** WebAuthn could gate a session later. The phone's own lock and the one-tap revoke cover v1. Note it in the README. |
| Q15 | Per-device event choices (only needs-you on the computer, everything on the phone)? | **Per-device on or off in v1;** per-device filters later if asked. |
| Q16 | Should desktop pairing drop `terminal:*` and other unused scopes too? | **Yes, as a follow-up:** bot-web never opens a terminal. Measure bot-web's real scope use with the phone e2e's method, then narrow `openbots pair` the same way. |
| Q17 | Default for "reply ready"? | **Off** (opt-in, as asked), offered right after push opt-in: "Also when a Bot replies?" |
| Q18 | Webhook routines through the gate (roadmap item 4 needs ingress)? | **Not here.** When item 4 lands, a separate, explicit opt-in that allows `/api/hooks/*` (the server checks the HMAC) and nothing else. |

---

## Appendix A. Web Push payload (v1)

```ts
interface PushPayloadV1 {
  v: 1;
  kind: "needs-you" | "reminder" | "replied" | "routine" | "failed" | "limit" | "paused" | "summary" | "test";
  title: string;        // ≤ 120 chars, from composePush (vocabulary only)
  body: string;         // ≤ 400 chars, ≤ 4 lines
  tag: string;          // "bot:<slug>" or "bots" (several Bots)
  path: string;         // "/" | "/bots/<slug>" | "/bots/<slug>?card=<requestId>"; the SW refuses anything else
  badge: number;        // Bots needing you at send time
  at: string;           // ISO time of the newest event in the batch
  renotify: boolean;    // true for needs-you and reminders
}
```

The serialized JSON is at most 3 072 bytes; encryption adds 86 + 16 + 1 bytes within the 4 096-byte
record.

## Appendix B. Launcher API routes and their scopes

| Route | Scope |
|---|---|
| `GET /v1/health` | `read` |
| `GET /v1/health/challenge` | none (no bearer, no Origin; unchanged) |
| `GET /v1/bots-provider`, `GET /v1/codex-bots`, `GET /v1/codex-bots/folder/:botId` | `read` |
| `POST /v1/bots-provider/ensure`, `PUT …/ask-rules`, `PUT …/options`, `POST /v1/codex-bots/ensure` | `admin` |
| `POST /v1/codex-bots/approval-check`, `POST /v1/bots/edit-check` | `approve` |
| `GET /v1/executor*`, `POST /v1/executor/*` | `admin` |
| `GET /v1/connectors`, `GET /v1/connectors/:botId`, `…/allowlist`, `…/manifest`, `…/audit` | `read` |
| `PUT`/`DELETE /v1/connectors/:botId*`, `POST /v1/connectors/refresh`, bundle routes | `admin` |
| `GET /v1/bots`, `GET /v1/bots/:botId/state` | `read` |
| `PUT /v1/bots/:botId/state` | `state` (placement, intro, append-only `knownDestinations`; anything else is `admin`) |
| `DELETE /v1/bots/:botId/state`, `POST`/`GET`/`DELETE /v1/bots/:botId/folder` | `admin` (as built: `GET` too, round 4) |
| `GET /v1/bots/:botId/memory/*` | `read` |
| `PUT /v1/bots/:botId/memory/*` | `memory` |
| `GET /v1/notifications`, `GET /v1/notifications/webpush` | `read` |
| `PUT /v1/notifications` | `push:self` for `events`, `quietHours`, `mutedBots` and `privacy: "title-only"`; `admin` for anything else |
| `POST /v1/notifications/test` | `admin` (ntfy goes to a shared topic) |
| `PUT`/`DELETE /v1/notifications/webpush/self`, `POST …/self/test` | `push:self` |
| `DELETE /v1/notifications/webpush/:id` | `admin` |
| `GET /v1/limits`, `GET /v1/bots/:botId/limits` | `read` |
| `PUT /v1/bots/:botId/limits` | `limits` for `{ acknowledge \| resume }`; `admin` for caps |
| `PUT /v1/limits`, `DELETE /v1/bots/:botId/limits` | `admin` |
| `PUT /v1/presence` | `presence` |
| `GET`/`DELETE /v1/devices/self`, `POST /v1/devices/self/renew`, `POST /v1/devices/self/renewed` | `device:self` |
| `GET /v1/bots/:botId/spec`, `GET /v1/bots/:botId/memory` (as built: a phone's bot.json and memory list) | `read` |
| `POST /v1/rules/claims`, `DELETE /v1/rules/claims`, `DELETE /v1/bots/:botId/rules/:rule`, `POST …/rules/:rule/suspend` (as built) | `approve` |
| `GET /v1/bots/:botId/rules`, `POST …/rules/check`, `GET …/rules/uses` (as built) | `read` |
| `POST /v1/bots/:botId/rules`, `POST …/rules/:rule/resume` (as built) | `admin` |
| `POST /v1/devices/claim` | none (the claim code; JSON plus the pinned Origin; rate-limited) |
| `GET /v1/devices`, `DELETE /v1/devices/:id`, `DELETE /v1/devices` | `admin` |
| `POST /v1/devices/codes` | `device:mint` (master token, local request only) |
| `GET /v1/remote`, `POST /v1/remote/check` | `admin` |
| `POST /v1/remote/off` | `admin` |

## Appendix C. Sources

- OpenBots code: `apps/openbots/src/{static,supervisor}.mjs`, `src/control/{server,token,challenge,launcher}.mjs`,
  `src/notify/*`, `bin/openbots.mjs`, `packages/bot-kit/src/notify/*`, `apps/bot-web/src/connection/control.ts`,
  `features/connection/PairRoute.tsx`, `lib/notifications.ts`, `features/settings/SettingsPage.tsx`,
  `packages/t3-adapter/src/{reservedHosts,servers}.ts`; FOUNDATION.md §6, §10, §13; README; research 18
  §0, §3.7, §4.1, §5.
- The server at the pin: the files cited in §3.2 and §3.3 (read-only sweeps of `apps/server/src/auth`,
  `orchestration-v2`, `http.ts`, `ws.ts`, `packages/contracts/src/{auth,orchestrationV2}.ts`,
  `packages/tailscale`, `docs/user/remote-access.md`).
- Standards: RFC 8030 (Web Push: TTL, Urgency, Topic), RFC 8291 (message encryption), RFC 8292 (VAPID).
- Platform behaviour marked (verify) comes from vendor documentation as remembered at design time,
  and is to be confirmed on the §10.3 checklist before the README states it.

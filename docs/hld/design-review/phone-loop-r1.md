# Fable design review: The phone loop, round 1 (2026-10-16)

Reviewed: `docs/hld/phone-loop.md` at `40af57d` (branch `design/phone-loop`), against the pinned
vendor (`7b6d907`, `v0.0.46-nightly.20261012.3021`), PLAN.md (post-MVP roadmap item 1, the pace
reset, "T3 is internal"), FOUNDATION §11 and §13, and research 18 (§4.1 gap 1, §5 row 1). I
independently re-checked the load-bearing claims:

- **The scope table is real and narrowing works.** 17 scopes in `AuthEnvironmentScope`
  (`packages/contracts/src/auth.ts:82-118`); `AuthStandardClientScopes` is everything but
  `access:*` and `relay:write` (`:205-219`), so a standard pairing does carry `terminal:operate`,
  `providers:manage`, `settings:write` and `filesystem:write`. `auth pairing create --scope` exists
  (`apps/server/src/cli/pair.test.ts:220`), and `/oauth/token` `scope=` only filters down
  (`EnvironmentAuth.ts:979-985`, `grant.scopes.includes` — never widens). The design's §3.2 facts
  (origin checked only for cookie credentials, `x-forwarded-host` trusted there
  (`EnvironmentAuth.ts:702-730`), CORS wildcard without credentials in prod, the `GET *` UI
  catch-all, `wsTicket` on the upgrade URL) all check out at the pin.
- **One scope gates almost everything a chat client does.** `RpcAuthorization.ts`: `dispatchCommand`
  (which carries `runtime-request.respond`, `provider.switch`, `delegated_task.request`, …),
  `launchThread`, `projectsCreateNew`, `projectsEnsureScratch`, `agentSessionsImport`,
  `mcpAppsCallTool` and `attachmentsCreateUploadUrl` are all `orchestration:operate`.
  `projectsWriteFile` is `filesystem:write` (good: persona writes stay off the phone), but
  `filesystemBrowse`, `projectsReadFile` and `projectsSearchContents` are `filesystem:read` —
  see required change 3.
- **The server normalizes paths the gate would not.** The server parses via
  `HttpServerRequest.toURL` (WHATWG URL). Measured on this host's Node:
  `/api/orchestration/%2e%2e/hooks/x` → pathname `/api/hooks/x`; `.%2e` the same; backslashes
  become slashes; a leading `//` re-parses as an authority. A raw-prefix allowlist is bypassable —
  required change 1.
- **The real attachment paths differ from the doc's.** Downloads are
  `GET /api/assets/<token>/<file>` (`apps/server/src/assets/AssetAccess.ts:69,831`), uploads
  `POST /api/attachments/upload/<token>` (`AttachmentUpload.ts:35`); both carry a capability token
  **in the path** — required change 6.
- **Launcher citations spot-checked** (`control/server.mjs` loopback peers + Host allowlist +
  bearer-on-everything, `token.mjs` loopback-origin regex and hash compare, `static.mjs` decode +
  no Host check today, `reservedHosts.ts` 3773/3774): all accurate.

No model call; nothing touched 127.0.0.1:3773/3774, `~/.claude`, `~/.codex` or `~/.t3/userdata`.

**Verdict: APPROVE WITH CHANGES.**

This is the right architecture, and it is unusually honest about what it has not measured. The
loop keeps every safety invariant that matters: nothing approves from a lock screen, cards fail
closed with the same components, grants and Executor stay at the computer, the server stays
unmodified on loopback with the gate in front, Funnel is refused and watched, and the master token
never crosses the remote origin. The decision to give phones their own credential with a scope
table on every launcher route (and a test that fails on an unscoped route) is exactly the posture
PLAN demands. The offline rules ("never show a stale card as answerable, never queue an answer")
are the single most important product decision in the doc and they are correct. The changes below
close real holes in the gate and the device-session scopes; none is a redesign.

## Required changes

1. **The gate must canonicalize before it matches, and forward only the canonical form.** As
   written ("allowed paths only", §7.4 step 4) nothing says how the path is read, and the server
   resolves dot segments the WHATWG way (measured: `%2e%2e` and `.%2e` collapse, `\` becomes `/`).
   So `GET /api/orchestration/%2e%2e/hooks/x` passes a raw prefix match and reaches the webhook
   routes — one of the exact surfaces the gate exists to block. Specify: parse the raw
   request-target with `new URL(target, base)`; refuse (`400`) any target that is not
   origin-form, starts with `//`, contains `\`, a `#`, or a dot segment pre- or post-decode;
   match the allowlist against the **parsed** pathname; and send upstream a URL **rebuilt** from
   the parsed pathname and search, never the raw bytes. Add the measured bypass strings to the
   gate's test (§10.1) verbatim.
2. **Pipe the WebSocket only after the server's `101`, and refuse `Upgrade` everywhere else.**
   §7.4 step 6 says "WebSockets piped byte-for-byte after the upgrade", but if the gate switches
   to raw piping when the *client* upgrades and the server answers the forwarded request with a
   non-101 (bad ticket) and keeps the connection alive, the client now holds a raw HTTP/1.1 pipe
   to the server that bypasses every gate check. Specify: `Upgrade` is honoured only on exact
   `GET /ws` (post-change-1 canonical); the gate forwards the upgrade request through Node's
   parser, pipes only after reading a `101` from the server, and destroys both sockets on any
   other answer; non-upgrade requests are re-issued with `http.request` (never raw forwarding),
   hop-by-hop headers (`Connection` and what it names, `Upgrade`, `TE`, `Keep-Alive`) stripped
   both ways, and a request with both `Transfer-Encoding` and `Content-Length`, or a duplicate
   `Host`, refused. That closes the smuggling class; llhttp handles the parsing but the design
   must say the gate never forwards unparsed bytes before a 101.
3. **Drop `filesystem:read` from the phone's server session, or prove it confined.** Measured at
   the pin: `projectsCreateNew` and `projectsEnsureScratch` need only `orchestration:operate`, and
   `filesystemBrowse` / `projectsReadFile` / `projectsSearchContents` need `filesystem:read`. With
   the proposed scope triple, a stolen phone registers any absolute path as a project and reads
   every file the server's user can read — the real `~/.ssh`, the launcher state, anything. That
   contradicts §7.6's "can't … write files around the launcher's guards" framing: writes are
   blocked, reads are wide open. The phone's memory panel already goes through the launcher's
   `memory` routes, and thread read models ride `orchestration:read`, so start the e2e scope
   measurement from `orchestration:read + orchestration:operate` only and add `filesystem:read`
   back only if a phone flow genuinely breaks — and if it must stay, name this read primitive in
   §7.9 and R2 as the cost. Relatedly, §7.6 should state plainly what `orchestration:operate`
   still allows a stolen phone (launch threads in any cwd on the Bots instances, `provider.switch`
   to a dearer model, delegated tasks, `agentSessionsImport`, answering any card including its
   own): the honest line is that the sandbox, approval-first and the per-Bot caps are the
   backstop, not the scope — say it where §7.9's "stolen phone" row now undersells it.
4. **Make the owner check mandatory and absence-fails-closed.** §7.4 step 2 says "if `owner.login`
   is set" and "must equal it". Make `openbots remote enable` refuse when `tailscale status` can't
   name the self-node's user (so `owner.login` is always set), and refuse any remote request where
   `Tailscale-User-Login` is **absent**, not just wrong. That matters because Funnel traffic
   carries no tailnet identity headers: during the up-to-10-minute window between Funnel being
   switched on and re-verification turning remote off, absent-fails-closed means public requests
   die at the owner check on the gate and the launcher API rather than proceeding to bearer checks.
5. **Don't let navigation-blocking fail open on missing `Sec-Fetch-*`.** Old WebViews and
   non-mainstream clients omit those headers, and §7.4 step 3 as written then admits the
   navigation. Make the structural rule primary: every gate path except `POST /oauth/token`,
   `GET /.well-known/t3/environment`, the `/ws` upgrade and `GET /api/assets/**` (capability in
   the path, used by `<img>`) must carry an `Authorization` header or get `401`. A browser cannot
   attach one to a navigation, so page loads are blocked structurally; keep the `Sec-Fetch`
   refusal as the second layer and the `Cookie` strip as the third. (The combination also keeps
   the server's UI shell inert if it ever renders: no cookie can be minted — `/api/auth/browser-session`
   is not allowlisted — and none is forwarded.)
6. **Fix the allowlist to the real paths and keep capability tokens out of the gate's logs.** The
   doc's `GET /attachments/**` and `POST /api/attachments/upload` don't match the pin: downloads
   are `GET /api/assets/<token>/<name>`, uploads `POST /api/attachments/upload/<token>`. Beyond
   correctness this is a logging trap: §7.4 step 4 logs the refused "method and path", so a stale
   allowlist entry would write bearer-equivalent asset and upload tokens into the log on every
   404. Rule: the gate logs at most the first two path segments of a refused request, and the
   allowlist constants are asserted against the client runtime's path literals in the offline
   test, not only in the e2e.
7. **Give the static server the owner check too (or say why not).** On port 443 the web app and
   `/openbots.json` answer any tailnet device: with shared tailnets explicitly contemplated
   (§7.3's warning), another user's device can fetch the shell and `/openbots.json` (install
   names, buildId, the three remote URLs). It's only metadata, but the check is one header
   comparison the gate already does; apply it on the remote Host and the exposure drops to
   nothing. If v1 skips it, add it to R9's residual list explicitly.
8. **Key service-worker registration on a launcher flag, not only `import.meta.env.PROD`.** The
   dev stack currently serves the **built** bundle on :5174 (PLAN, "MVP tagged": Vite can't watch),
   so a PROD-gated register would install the SW on the shared dev origin and start cache-fighting
   every QA agent — the exact situation §5.2's "Vite dev never registers one" is meant to prevent.
   Register only when `/openbots.json` says `serviceWorker: true` (launcher-set, off for the dev
   stack), keep the PROD gate as well, and keep the kill switch.

## Recommended (not blocking)

- `GET /v1/notifications` under the `read` scope should omit the ntfy server and topic (admin
  only): a revoked phone that once read the topic can keep listening to plaintext ntfy pushes
  forever; don't hand the topic to every device as a matter of course.
- Presence is spoofable by any device holding `presence` scope, which can suppress needs-you
  pushes *and* reminders ("nobody is watching") for everyone. A hostile device gains little (it
  can answer cards itself), but note it in R6 and consider counting only the computer's presence
  toward reminder suppression.
- The claim flow's "5 wrong tries void every open code" is right; also void open codes on
  `remote off` and on launcher stop (they're in memory, so stop already does — say so).
- §6.2 key handling, the RFC 8291/8292 test plan, and the SSRF endpoint allowlist are correct and
  well-specified; no changes. Same for the update flow's no-`skipWaiting`-mid-chat and the
  one-build grace.
- Phase B should land the §5.4 "waiting on your computer" banner with the push work, not with
  phase C — it's the honest-failure half of the loop and phase 1 needs it (see phasing).

## (b) The server gate: sound, with changes 1, 2, 5 and 6

The concept is right and necessary (Q3): the server has no Host allowlist, trusts
`x-forwarded-host` for its cookie-origin check, serves its UI from a `GET *` catch-all, and can't
be patched. The gate's five layers (Host pin, owner, no navigations, path allowlist, header strip)
are the correct set, and dropping `Cookie` plus never allowlisting `/api/auth/browser-session`
genuinely kills remote cookie sessions and the DNS-rebinding and framing classes (TLS does the
rest). The owner check is correctly treated as defence in depth, never the credential.

What reaches the server through it, as designed: nothing unauthenticated beyond `POST /oauth/token`
(rate-limited, 60-bit one-use codes) and `GET /.well-known/t3/environment` (environment id, after
the owner check). The server's own UI and cookie sign-in: blocked by the allowlist even before the
navigation check. MCP OAuth, webhooks, devices, preview, observability: not allowlisted. The holes
are in the mechanics, all fixable: raw-prefix matching vs the server's WHATWG normalization
(change 1 — `/api/orchestration/%2e%2e/hooks/x` is a working bypass as written), piping before the
server's `101` (change 2 — a raw unfiltered HTTP pipe on a failed upgrade), `Sec-Fetch` absence
failing open (change 5), and the allowlist naming paths that don't exist at the pin while logging
refused paths that carry capability tokens (change 6). With those four fixed, I find no remaining
route to the unauthenticated surfaces or the UI: smuggling needs raw forwarding the gate no longer
does, and the WS pipe only ever lands on `/ws` with a ticket the server checks.

## (c) Device tokens: achievable, with one scope dropped

Yes — the mechanism is real at the pin: pairing scopes narrow via `--scope` on
`auth pairing create`, `/oauth/token` only filters further, and the three named scopes exist
exactly as cited (`orchestration:read`, `orchestration:operate`, `filesystem:read`;
`contracts/auth.ts:82-118`). Everything a card answer needs is `orchestration:operate`
(`dispatchCommand` carries `runtime-request.respond`), reads are `orchestration:read`, and
`projectsWriteFile` correctly stays behind the absent `filesystem:write`. Excluding `terminal:*`,
`providers:manage`, `settings:write`, `filesystem:write`, `source-control:write`,
`preview:operate` and `environment:maintain` is the right floor and the e2e-measured minimum is
the right method.

But `filesystem:read` must go or be justified (change 3): combined with operate's
`projectsCreateNew` it is an arbitrary-file-read primitive for a stolen phone, far worse than
anything on the launcher's admin list. And the "no widening from a phone" list is complete for the
**launcher** (Appendix B is coherent; the `state` scope's placement-only subset and the
`push:self` field split are well drawn) but silent about the **server**: `orchestration:operate`
alone still lets a phone launch threads in arbitrary cwds on the Bots instances, switch models
(`provider.switch`), create delegated tasks and import agent sessions. None of that widens a Bot's
*permissions* — the sandbox, approval-first and the caps still hold — but §7.6/§7.9 should say
that's the enforcement boundary rather than implying the scope stops it.

## (d) Phasing: a one-week phone loop is real, and safe

Minimum viable: **phase A plus the core of phase B, loopback only** — manifest, icons, SW,
install, badge; Web Push with `needs-you`, the test push and opt-in `reply ready`; the §5.4
offline banner including "waiting on your computer". Defer from B: reminders and presence (the
existing 4 s batch + `stillRelevant` already suppress answered cards; a push while you watch the
desktop chat is an annoyance, not a hazard). Defer all of C: no gate, no devices, no Tailscale —
the master-token model unchanged and never off loopback.

Safe: it adds no listening surface at all. The only new egress is to the four allowlisted push
hosts through the existing pinned egress layer, the VAPID key sits in the already Bot-denied
notifications dir, and payloads are encrypted vocabulary. Useful: push **delivery** needs only the
computer's internet, not the phone-to-computer path, so "a Bot needs you" reaches the phone
anywhere; answering needs the origin, which desktop installs and Android-over-SSH have, and iOS
keeps ntfy until phase 2 (the doc's own §7.1 row is right that iOS-over-SSH is fragile — don't
promise it). One caveat to state in phase 1: subscriptions and pairing bind to the loopback
origin, so phase 2's `.ts.net` origin means re-pair and re-subscribe on every phone — one line of
expectation-setting now saves support pain later. The 3–4.5-week total is credible; C is the long
pole and its security review is correctly flagged as the big one.

## (e) The 18 open questions

- **Q1 (Serve's Host handling):** Agree — measure in the self-test, store `hostHeader`, depend on
  it nowhere.
- **Q2 (ports):** Agree — 443/8443/9443, configurable, never touch a mapping we didn't make.
- **Q3 (ship the gate?):** Emphatically yes — it's the only place the server's missing checks can
  live; ship it with changes 1, 2, 5, 6.
- **Q4 (phone changes grants/Bots?):** Agree — no; admin stays local; revisit one capability at a
  time with reasons.
- **Q5 (reply previews):** Agree — not in v1; the lock screen is the threat encryption doesn't fix.
- **Q6 (device tokens for local browsers):** Agree it's a follow-up, but promote it to the first
  v1.x item — the master token in loopback URL fragments is the weakest remaining credential.
- **Q7 (VAPID `sub`):** Agree — placeholder `mailto:` default; if Apple refuses it, prefer a
  user-supplied `mailto:` over the `https:` origin so the tailnet name isn't leaked by default.
- **Q8 (auto-deny):** Agree — never answer for the user; measure how long cards actually wait
  before designing any expiry.
- **Q9 (notification actions):** Agree — none; "Snooze 1 h", Android only, is the only candidate.
- **Q10 (offline outbox):** Agree — no; a late approval approves something the user no longer
  means, and drafts already persist.
- **Q11 (keep ntfy):** Agree — keep it; it's also the iOS stop-gap in phase 1 and the fallback
  when a push service refuses us.
- **Q12 (Cloudflare/custom proxy):** Agree — Cloudflare no (it reads everything); a custom HTTPS
  origin later behind the same `remote.json`, gate and self-test.
- **Q13 (who runs `serve`; need `serve status`?):** Agree — the user runs it; reading
  `serve status` is non-negotiable because the Funnel watchdog is the public-exposure guard; stay
  off without it.
- **Q14 (app lock):** Agree not v1, but schedule the WebAuthn gate for v1.x rather than "later" —
  R2 is the top residual risk and a 30-day session on a phone deserves more than the OS lock.
- **Q15 (per-device event filters):** Agree — on/off per device in v1; filters only if asked.
- **Q16 (narrow desktop pairing):** Yes — and pull it into phase C rather than after: the
  e2e-measured scope floor and the pairing plumbing are built there anyway; it's nearly free then.
- **Q17 (reply-ready default):** Agree — off, offered right after push opt-in.
- **Q18 (webhooks through the gate):** Agree — not here; a separate explicit opt-in allowing
  `/api/hooks/*` only, when roadmap item 4 lands.

## (f) Top risks the design misses

1. **Gate path canonicalization** — a working allowlist bypass to the webhook surface (change 1).
2. **Raw pipe on a failed WS upgrade** — full gate bypass over one connection (change 2).
3. **`filesystem:read` + `projectsCreateNew` = read any file on the host from a stolen phone**
   (change 3) — worse than everything on the admin list it so carefully fences.
4. **`Sec-Fetch` fail-open** on clients that don't send it (change 5).
5. **Capability tokens written to gate logs** via the stale `/attachments/**` path (change 6).
6. **The Funnel 10-minute window** meets an optional owner check — absence must fail closed
   (change 4).
7. **The SW registering on the shared dev origin** because dev currently serves a PROD bundle
   (change 8).
8. Minor, named: the static server answering all tailnet peers (change 7); the ntfy topic handed
   to `read`-scope devices surviving revoke; presence spoofing silencing reminders.

None of these changes the architecture. Fix the eight, keep the (verify) discipline through the
§10.3 checklist, and build in the doc's own order: A, then B and C in parallel worktrees, with C's
security review treating the gate tests from change 1 and 2 as blocking.

# Connect like T3: the first browser, and a Mac over SSH (design)

*2026-10-20. Owner's ask: "it should work like T3 Code. I can use it as it is on the server, or
from my Mac I can connect my local Mac to the cloud desktop." Today a fresh install shows
"No server yet · Connect a server" until the person finds `openbots pair`. T3 studied read-only at
the pin (`vendor/t3code`); OpenBots facts from `bin/openbots.mjs`, `src/remote/*`,
`docs/guide/install.md`, `docs/hld/phone-loop.md` §7, `docs/research/20-anywhere-url.md`.*

**Decision in one line:** keep tokens, fix delivery. On the server, `openbots start`/`setup` opens
(or prints, headless) an already-paired one-time link, plus a new `openbots open`. From a Mac,
a new `npx openbots connect user@host` does what T3's desktop SSH environment does: one `ssh -L`
tunnel, a one-time pair minted over ssh, the browser opened at the paired link. No bare-loopback
trust, ever. The phone path (Tailscale, `openbots url`) is unchanged.

## 1. How T3 does it (what we copy)

**Local, no manual pairing.** T3's CLI start (not `serve`, which is headless) mints a one-time
bootstrap pairing token and opens `http://localhost:<port>/pair#token=<tok>` in the default
browser (`apps/server/src/serverRuntimeStartup.ts:620-634,330-375`,
`auth/EnvironmentAuth.ts:1207-1217`). The token is 12 CSPRNG chars, single-use (atomic consume),
5-minute TTL (`auth/PairingGrantStore.ts:249,377-435,437-605`). The fragment keeps it out of logs
and Referer. The browser exchanges it at `browserSession` for a 30-day HttpOnly session cookie
(`auth/http.ts:296-349`). `--no-browser` skips the open; `t3 serve` and `t3 pair` print the URL
with a terminal QR instead (`startupAccess.ts:122-148`, `cli/pair.ts:452-514`).

**No loopback trust.** A bare visit to `127.0.0.1:<port>` gets static files and `/pair` only;
every API call needs a credential (`EnvironmentAuth.ts:784-834`). Cookie use is gated by
Origin/`Sec-Fetch-Site` checks against the request Host (`:691-718`), against CSRF and DNS
rebinding. The desktop app is the one exception, and it still uses a credential: Electron hands
the renderer a rotating HMAC bootstrap token over IPC (`packages/shared/src/desktopBootstrapToken.ts`),
never "you're local, come in".

**Remote over SSH (the desktop's Environments → SSH).** All in `packages/ssh/src/tunnel.ts` and
`apps/desktop/src/{ssh,ipc/methods/sshEnvironment.ts}`:
1. The saved target is only `{ alias, hostname, username, port }` (`packages/contracts/src/ipc.ts`);
   identity files stay the user's `~/.ssh/config` business.
2. It spawns the system `ssh` (never a shell) and runs a launch script on the remote's stdin:
   adopt the server `~/.t3/userdata/server-runtime.json` names if it answers on loopback, else
   start `nohup env T3CODE_NO_BROWSER=1 … serve --host 127.0.0.1 --port P --base-dir ~/.t3`,
   and print one JSON line `{"remotePort":P,…}` (`tunnel.ts:551-748,887-946`).
3. One forward: `ssh -o ExitOnForwardFailure=yes -o ControlMaster=no -o ServerAliveInterval=15
   -o ServerAliveCountMax=3 -n -N -L <localPort>:127.0.0.1:<P> -- user@host`
   (`tunnel.ts:1164-1186`); a dead link drops in ~45 s.
4. Credential: a second ssh exec runs `… auth pairing create --base-dir ~/.t3 --json` and captures
   `{credential}` from stdout (`tunnel.ts:948-1001`); the app exchanges it at `/oauth/token` over
   the forwarded loopback port and keeps the bearer encrypted in the Mac's Keychain-backed
   `~/.t3/userdata/connection-catalog.json`. Loopback-only URLs are enforced on every bridge call.
5. No background reconnect daemon: each use re-checks the cached tunnel (2 s probe) and rebuilds a
   stale one; teardown kills ssh and stops only a server it started. Tokens are redacted from ssh
   error output (`packages/ssh/src/command.ts:136-144`).

## 2. A. On the server: open a paired link; never trust bare loopback

- `openbots start` and the end of `openbots setup` already print the pairing link
  (`printPairing`, `bin/openbots.mjs:754-761`: a one-time server pairing from T3's own
  `auth pairing create`, 15 min, plus the control URL in the query and the control token in the
  fragment). New: when a desktop browser is there (`$DISPLAY`/Wayland on Linux, always on macOS,
  not over SSH (`$SSH_CONNECTION`), not `--no-browser`), **open it** with `xdg-open`/`open`, T3's
  `maybeOpenBrowser` shape. Headless: print it with the terminal QR we already render for phones
  (`src/remote/qr.mjs`), so a laptop camera can take it too.
- New `openbots open`: mint a fresh link and open it (print when headless). It's the answer the
  "No server yet · Connect a server" page gives: that copy gains the command.
- The auto-opened link keeps the 15-minute TTL and one-use semantics; `verifyPairTargets` still
  runs first (no secret goes to a port another program holds — serverGuard's premise).
- **No link-free loopback trust.** Decided no, with reasons:
  1. Loopback is every local user's on a shared host (the owner's AL2 desktop is one). "Local"
     is not "the owner".
  2. Pairing also hands over the launcher's control token — today the master token. An
     unauthenticated bootstrap route would hand it to any local process.
  3. CSRF/DNS rebinding: a rebound page passes any "peer is loopback" test. Host checks help but
     must never be the credential (phone-loop §7.2: "only the credential is authority").
  4. T3 itself doesn't do it: even its desktop app presents a token. "Like T3" is an auto-opened
     link, not open doors.

## 3. B. From a Mac: `openbots connect`

The smallest thing on the Mac is Node plus the system `ssh` — no app to install:

```sh
# Mac (one command; Ctrl-C disconnects)
npx openbots connect user@cloud-desktop
# server side: nothing to type; OpenBots installed there already (npx openbots, once)
```

What it does, reusing T3's shape with our pairing primitives:
1. **Remote exec** (system `ssh`, T3's arg hygiene: no shell string, `--` before the host):
   `sh -lc 'openbots start --quiet; openbots pair --json --web-port <W>'`. `start` is idempotent
   ("already running"); **`pair --json` is new**: the link's parts as one JSON line — ports
   (web/server/control), the one-time server pairing token, the control query/fragment params,
   the environment id, versions. Same trust as T3's captured `{credential}`.
2. **One tunnel, same port numbers:** `ssh -o ExitOnForwardFailure=yes -o ControlMaster=no
   -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -n -N -L 5174:127.0.0.1:5174
   -L 4773:127.0.0.1:4773 -L 4779:127.0.0.1:4779 -- user@host` (the remote's recorded ports; the
   README's manual line, automated). Same numbers locally keeps every origin/CORS/`pair` check
   exactly as the manual path today; a busy local port is refused with "stop what holds :5174 or
   pass --local-ports" (rewrite support later). 3773/3774 are refused on both sides, as everywhere.
3. **Open the browser** at the rebuilt local link
   `http://127.0.0.1:5174/pair?host=…&control=…#token=…&controlTicket=…` (a one-time 60 s ticket for the launcher token, never the token: the link sits in the opener's argv); bot-web's `/pair` strips
   the secrets and saves the tokens per environment, as on the server. `--web-port <W>` in step 1
   registered the Mac's origin — with same-numbers it's already allowed.
4. **Stay up:** foreground like `ssh -N`; on a drop, reconnect with backoff (1 s, 3 s, 10 s, 30 s
   cap) and re-exec step 1's `start` probe; print one line per state change; secrets never in
   output (redact like T3). Ctrl-C tears the tunnel down and stops nothing remote.
5. Later, not MVP: one forwarded port through the one-origin router (`src/remote/router.mjs`
   gains a loopback-Host `layout: "ssh"`; needs its own security round), and the Electron app.

**The owner's T3 desktop app:** not a path. Its SSH environment launches or adopts only the
default `~/.t3` server (`tunnel.ts` hard-codes `--base-dir ~/.t3`), so it attaches to the owner's
live T3, never OpenBots' 4773. Even pointed there by hand it would show T3's raw UI with standard
scopes (`terminal:operate`, `filesystem:write`), skip OpenBots' cards, and break the no-"T3" copy
rule (research 20 §3.3, §7.6.1). Keep using it for T3; OpenBots connects with its own command.

## 4. The phone

Unchanged: Tailscale Serve, one origin, `openbots url` with QR and claim code
(`docs/guide/remote-access.md`). `connect` is a laptop path: phones drop SSH tunnels when the SSH
app suspends (phone-loop §7.1). On hosts where Tailscale is blocked, the phone story stays "none"
until the Mac-bridge policy question is settled (research 20 §7.6.2).

## 5. Threat model deltas

- **Auto-open (A):** the link reaches the default browser's command line (`xdg-open <url>`); on
  Linux the URL is briefly visible in the process list to other local users. Accepted: one-use,
  15 min, and the same exposure T3 ships; headless hosts print instead.
- **Secrets over SSH (B):** the pairing token and control token transit the SSH channel and the
  Mac's terminal scrollback is avoided (the link is opened, printed only with `--print`). Same
  trust as the SSH login itself; T3 does the same.
- **The Mac's loopback:** forwarded ports are reachable by the Mac's other local processes — the
  posture of the documented manual forward today. Bearers still guard everything; the control
  token is the master token until browsers get device tokens (phone-loop §13 Q6 — now worth
  doing). A local-port race just kills ssh (`ExitOnForwardFailure`), reported.
- **A malicious remote host** owns everything server-side (as in T3): it sees the tokens it
  minted and serves the web app. `connect` adds no new authority on the Mac: it runs no remote
  code locally and opens only loopback URLs.
- **serverGuard unchanged:** pairing still proves the ports are this install's before any secret
  rides a link; `connect` inherits it because the remote `pair` runs those checks.

## 6. Tests

- Unit: `pair --json` shape and that it mints nothing when `verifyPairTargets` fails; link
  rebuild; busy-local-port and 3773/3774 refusals; secret redaction in `connect` output;
  auto-open gating (headless, `--no-browser`, SSH session).
- e2e (`scripts/qa/connect-e2e.mjs`): a stand-in `ssh` on PATH (the package-e2e pattern) that
  execs remote commands against a throwaway install on private ports and holds real local
  forwards; asserts pair-through, reconnect after a dropped "tunnel", teardown. No real network,
  none of 3773/3774/4773/4779/5174.
- Manual checklist: a real Mac → cloud desktop run (steps and minutes, like research 20 asks).

## 7. Build steps, in order

1. `openbots pair --json` (S): machine-readable pairing; reuse `mintPairing`/`pairingControlParams`.
2. `openbots open` + auto-open in `start`/`setup` + QR on headless + the "No server yet" copy (S).
3. `openbots connect user@host` in the package bin, recognized before an install exists so
   `npx openbots connect` works on a bare Mac (M): T3's ssh flags, same-port forwards, remote
   start+pair, open, backoff, teardown.
4. Tests above (S-M), then README, install.md and remote-access.md: a "From your Mac" section (S).
5. Follow-ups, each its own decision: browser device tokens replacing the master token in links
   (phone-loop Q6); the one-port SSH router mode; the Electron app.

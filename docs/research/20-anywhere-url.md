# 20 - An "anywhere URL" for OpenBots: T3 Connect and the alternatives

*Research date: 2026-10-17. OpenBots at `build/v1` f6ef5ff. T3 pinned at v0.0.46-nightly.20261012.3021
(vendor `7b6d907`). This is read-only research: I read source and docs, ran nothing, and connected to
no local port. The only network reads were two public pages (Tailscale's Funnel docs and ngrok's
free-plan limits). Paths without a prefix are under `vendor/t3code/`.*

The question: the owner wants to install OpenBots on an always-on machine (a cloud VM or a
Mac mini) and get a URL that opens from a phone anywhere, off the home Wi-Fi, "like T3 Code". Today
that takes Tailscale Serve on both devices plus our gate (`apps/openbots/src/remote/`).

---

## 0. Summary

- **T3 Connect** is T3 Tools' hosted service for this. It has three parts: a Clerk account, a
  relay (a Cloudflare Worker at `relay.t3.codes`), and one Cloudflare Tunnel per linked machine,
  run by `cloudflared` on the host. The tunnel is created in T3 Tools' Cloudflare account under
  T3's own domain. The relay isn't in the data path. Phones talk to
  `https://prod-<16 hex>.<T3's tunnel zone>/` directly, but **TLS ends at Cloudflare's edge**, so
  the traffic isn't end-to-end encrypted. The relay can also mint sessions into your machine:
  T3's own docs call it "a trusted broker". It costs nothing today. It needs a T3 account, and
  each account gets 3 tunnels by default.
- **OpenBots can't use it as-is.** The relay sets the tunnel's routing: one hostname goes to
  `http://127.0.0.1:<the T3 server's own port>` and everything else gets a 404
  (`infra/relay/src/environments/ManagedEndpointProvider.ts:627-632`). The server hard-codes that
  origin (`apps/server/src/server.ts:888`). The server has no setting for its static folder and no
  general proxy. So bot-web, the launcher API (4779) and our gate can't be reached through the
  tunnel, and a modified local T3 couldn't add a route either. The clients are T3's own apps,
  signed in with T3's Clerk.
- **Even for T3's own server it falls below our bar.** Every T3 Connect client gets T3's standard
  client scopes (`apps/server/src/cloud/CloudLink.ts:1620`), and those include `terminal:operate`
  and `filesystem:write`. The tunnel skips our gate: T3's UI, cookie sign-in, `/mcp` OAuth and
  webhooks are all on the public internet. There's no owner check on each request, and the copy
  rule (never say "T3" in the UI) breaks.
- **No option has all three:** no app on the phone, nothing in between that can read the traffic,
  and a check on who is asking at the edge. Cloudflare, ngrok and T3 Connect read everything.
  Tailscale Funnel can't read anything but sends no identity. Tailscale Serve meets our bar but
  needs the Tailscale app on the phone.
- **Recommendation (ranked, §6):**
  1. Keep Tailscale Serve as the default and cut its steps (S, no new risk).
  2. Build one opt-in **public link** on Tailscale Funnel. TLS still ends on our machine. In front
     goes an OpenBots front door: one origin, plus an entry cookie that only a paired phone holds,
     checked before anything reaches the server or the launcher (M). This reverses a recorded
     decision ("Funnel refused"), so the owner decides, then Fable and security review it.
  3. Cloudflare Tunnel + Access is the fallback, for an owner who would rather have the edge block
     strangers and accepts that Cloudflare reads everything.
  4. Rejected: ngrok, T3 Connect, Funnel without our check, and running our own relay.
- **A company-managed machine is the hard case.** Assume none of the public options (or
  Tailscale) is allowed there without the security team's approval. Each one makes a corporate
  host reachable from the internet or puts it on an outside network. Ask first. SSH stays the path
  there. Where Cloudflare and Tailscale are blocked outright, the only phone option left is a
  bridge through the owner's own laptop, which is a policy question first (§7.6).
- **T3's own Tailscale option** (`t3 serve --tailscale-serve`, `t3 pair --tailscale`, the desktop's
  Tailscale HTTPS; §7, added later) runs `tailscale serve` for T3's own port and pairs through a
  terminal QR code. It adds no auth. It can't serve bot-web or the launcher, and for us it would map
  the raw server around the gate, so it's not reusable. It deletes none of our security pieces. We
  reuse only its terminal QR renderer, and we fix one gap: OpenBots refuses to run beside T3's own
  Tailscale HTTPS (§7.5). T3 desktop's SSH environments and Routes don't chain to a phone (§7.6.1).
  The ranking below stands.

---

## 1. T3 Connect, end to end

### 1.1 The parts and who runs them

| Part | Run by | Role | Source |
|---|---|---|---|
| Clerk (`clerk.t3.codes`, `pk_live_Y2xlcmsudDMuY29kZXMk`) | Clerk, Inc., for T3 Tools | Cloud identity: desktop and mobile sign-in, and the CLI as a public OAuth client (PKCE, or the device-code grant over SSH) | `.env.example`, `docs/operations/connect-setup.md`, `docs/internals/t3-connect.md` "OAuth traps" |
| Relay (`https://relay.t3.codes`) | T3 Tools: a Cloudflare Worker, with PlanetScale for its database and Axiom for traces | Links machines to accounts, sets up tunnels and DNS, mints short-lived credentials for connecting, sends mobile pushes and Live Activities, and forwards webhooks | `infra/relay/README.md`, `infra/relay/src/http/Api.ts` |
| Managed tunnel | T3 Tools' Cloudflare account and DNS zone (`RELAY_TUNNEL_ZONE_NAME`; the value isn't in source, and a test fixture uses `t3coderelay.com`) | Takes public HTTPS for one hostname to the host's loopback | `ManagedEndpointProvider.ts:1063-1149`, `infra/relay/src/deploymentConfig.ts:88-118` |
| `cloudflared` on the host | The T3 server starts it. It's a pinned release T3 downloads and checksums after asking, or yours on `PATH` | Holds the tunnel open, outbound only | `docs/internals/t3-connect.md` "The relay client follows the server's pin" |
| Clients | T3's apps: desktop, iOS and Android, and the hosted web app `app.t3.codes` | After setup they talk to the tunnel hostname directly | `docs/internals/remote.md` "Hosted web is a client" |

The pinned server is built with all of this switched on. Its binary carries `https://relay.t3.codes`
and the live Clerk key (`apps/openbots/node_modules/@t3code/t3-linux-x64/t3`). While nothing is
linked it calls nothing (`CloudLink.ts:1017-1030` returns `not_linked`). That's why our logs say
"agent activity publishing standby; waiting for T3 Connect link reconciliation". The server also
reads runtime overrides (`T3CODE_RELAY_URL`, `T3CODE_CLERK_PUBLISHABLE_KEY`,
`T3CODE_CLERK_CLI_OAUTH_CLIENT_ID`, `T3CODE_HOSTED_APP_URL`; `apps/server/src/cloud/publicConfig.ts`),
so a self-hosted relay is possible (§3.4).

### 1.2 Linking a host

1. `t3 connect` installs the relay client (it asks first), then signs in. On a desktop that's a
   browser PKCE flow that starts at `app.t3.codes/connect`. Over SSH (`--headless`) it's Clerk's
   device-code page. It saves the wish to link and offers a background service
   (`apps/server/src/cli/connect.ts:452-712`).
2. At startup the server reconciles that wish. It sends the relay a signed link proof for its
   environment key (proofs live 5 minutes at most, with 60 s of clock skew and replay guards;
   `cloud/linkChecks.ts:14-15,133-145`). The origin is always `http://127.0.0.1:<its own port>`
   (`server.ts:888`), and the relay accepts only a loopback origin (`ManagedEndpointProvider.ts:382-390`).
3. The relay checks the account's tunnel limit (3 by default, more only if a database row says so;
   `ManagedTunnelLimits.ts:18`). It creates the tunnel and a DNS record and sets the routing
   remotely (`configSrc: "cloudflare"`): `hostname → http://127.0.0.1:<port>`, then
   `http_status:404`. It returns a connector token, and the server runs `cloudflared` with it.
4. On a normal stop the tunnel is released but the hostname kept. With idle cleanup on (the relay
   default is off, the user docs describe it on), a tunnel down for 5 minutes or more is
   reclaimed and rebuilt when the host comes back. A host on an older T3 loses its tunnel after
   7 days offline (`docs/user/remote-access.md` "Manage or revoke access").

### 1.3 A client connecting

1. The phone signs in to Clerk and swaps the Clerk token for a relay access token bound to its key
   (DPoP) at `POST /v1/client/dpop-token`.
2. `POST /v1/environments/:id/connect`: the relay sends the environment, through the tunnel, a
   mint request it has signed (`/api/t3-connect/mint-credential`).
3. The environment checks the relay's signature, its audience (`t3-env:<id>`), that `sub` is the
   linked Clerk user, that the scope is exactly `environment:connect`, and that it isn't a replay.
   Then it issues a **one-use pairing credential, valid 2 minutes, bound to the phone's key**, with
   subject `cloud-connect` and **scopes `AuthStandardClientScopes`**. Its response is signed and
   tied to the request's nonce (`CloudLink.ts:1586-1650`).
4. The phone trades that credential at the environment's `/oauth/token` with a DPoP proof. It
   gets a **DPoP access token valid 1 hour** (`auth/EnvironmentAuth.ts:979-995`). It can ask for
   fewer scopes there, never more. Then `/api/auth/websocket-ticket` and `/ws`. Renewal repeats
   steps 1-4.

### 1.4 The URL

`https://prod-<h>.<zone>/` with WebSockets at `wss://prod-<h>.<zone>/ws`. Here `<h>` is the first
16 hex characters of SHA-256 of `prod:<clerkUserId>:<environmentId>`
(`deploymentConfig.ts:88-118`, `ManagedEndpointProvider.ts:999-1002`). It stays the same across
restarts and new tunnels. Users never type it: the T3 apps find it through the relay, so the
"one URL" a T3 user sees is really `app.t3.codes` or the app.

### 1.5 The auth model

| | What it is |
|---|---|
| Account | One Clerk user. A link belongs to one user, and the environment only mints for `sub == linked user`. Nobody else can be added to a link. |
| Pairing a device | Nothing per device: signing in to the same account is the pairing. |
| Credentials | Clerk session, then the relay's DPoP token, then a 2-minute bootstrap credential bound to the phone's key, then a 1-hour DPoP environment token. The phone's private key is needed to use any of them, so a copied token alone does nothing. |
| Scopes | Fixed at `AuthStandardClientScopes` (`packages/contracts/src/auth.ts:205-219`): `orchestration:read/operate`, `settings:write`, `providers:manage`, `environment:maintain`, `preview:operate`, `diagnostics:read`, `terminal:read/operate`, `source-control:write`, `filesystem:read/write`, `relay:read`. The host can't narrow them. Only a client can, by choice. |
| Expiry | 2 minutes for the bootstrap credential and 1 hour for the environment token. Renewal goes through the relay, so it needs the Clerk session. |
| Revocation | **Deregister** (account menu › T3 Connect, or mobile Settings › T3 Connect) revokes the link's cloud access, even with the host offline. `t3 connect unlink` turns exposure off and keeps the login, and `t3 connect logout` also clears the login. Revoke a client session in Settings › Connections or with `t3 auth`. Banning the Clerk user stops sign-ins. A token already issued works until it expires (up to 1 hour) unless that session is revoked on the host. |
| Who can reach the URL | Anyone on the internet. There's no Cloudflare Access in front (no such setting in `infra/relay`). Every request is checked by the T3 server's own auth and nothing else. |

### 1.6 What passes through a third party

| Party | Sees |
|---|---|
| **Cloudflare** (edge for T3's zone) | **Every HTTP request and WebSocket frame in plaintext:** chats, cards, approvals, file uploads and downloads, memory, and tokens. The tokens are bound to keys, so they're hard to replay, but what they carry can be read. TLS ends at the edge. The edge-to-`cloudflared` hop is encrypted again. |
| **T3 Tools** (relay operator, owner of the Cloudflare account and zone) | Account details, environment ids, labels, public keys, endpoints, credential hashes, status and versions (privacy policy, `apps/marketing/src/pages/privacy-policy.astro:72-76`). By default, **agent activity** for pushes: project and thread titles, model, status and headline (the onboarding wizard turns publishing on by default; `apps/web/src/components/cloud/ConnectOnboardingDialog.tsx`). **Request spans** for every request on a Connect session (method, path, status, timing) go to T3's Axiom (`auth/http.ts:256`, `cloud/traceRelayRequest.ts`). Held webhooks, opt-in only, are stored with their token for up to 24 hours. And because T3 Tools holds the mint-signing authority and the zone, **it is trusted not to mint into your machine or rewrite traffic on that hostname**. The design doesn't prevent either. |
| Clerk, PlanetScale, Axiom, APNs/FCM | Identity; the relay's database; traces; push delivery. |

**Not end-to-end encrypted.** T3 says so plainly: "The relay holds the signing authority for mint
requests. DPoP protects an honest exchange from credential reuse; it does not make a compromised
relay signing key harmless" (`docs/internals/t3-connect.md` "The relay is a trusted broker").

---

## 2. Turning it on, as a T3 user

**On the host:**
- *Desktop app:* Settings › Connections, sign in, turn on **T3 Connect** for the machine. After
  sign-in a wizard offers to publish this environment ("managed tunnel + agent activity, both
  defaulting on"), then lists the account's machines.
- *Command line:* `t3 connect`. It installs `cloudflared` (it asks first), signs in, offers the
  background service, and otherwise says to run `t3 serve`. The other commands are
  `t3 connect status|login|link [--publish-only]|publish [--disable]|unlink|logout`.

**On the phone:** install the T3 Code app (or open `app.t3.codes`), sign in to the same account,
and pick the machine. On the same network the app also learns the machine's LAN and Tailscale
routes and prefers them when they answer.

**Price:** free today. "T3 Code is currently offered without a T3 Tools subscription fee unless
we clearly state otherwise for a feature" (`terms-of-service.astro` §07). T3 pays Cloudflare for
each tunnel, which is why idle tunnels are reclaimed and why the limit is 3 per account.

**Account requirements:** a T3 account (Clerk). Which sign-in methods are allowed is set in Clerk,
not in source. T3 can restrict or ban sign-ups (`connect-setup.md` "Restricting sign-ups"). The
terms make you responsible for anything done through linked machines.

**Errors you meet:** `environment_link_limit_exceeded` (deregister one); `auth_invalid` (log in
again); clock-skew proof errors; a Cloudflare 403 with a Ray ID.

---

## 3. Could OpenBots use it?

### 3.1 It exposes T3's server and nothing else

- **Routing:** one hostname goes to `http://127.0.0.1:<T3 port>`, and everything else is
  `http_status:404`. The relay writes this rule (`ManagedEndpointProvider.ts:627-632,1144-1149`)
  and the server reports only its own port (`server.ts:888`). The tunnel is managed remotely, so
  the host's `cloudflared` follows the relay's rules, not a local config.
- **Static files:** `staticDir` is always the bundled client next to the binary (`cli/config.ts:401`,
  `config.ts:255-275`). No flag or environment variable points it anywhere else. `--dev-url`
  redirects only loopback Hosts. A tunnel Host still gets the bundled client (`http.ts:578-597`).
- **No general proxy:** the server's routes are its API, `/ws`, `/mcp`, assets and uploads, an
  OTLP traces proxy, the device hub proxy (allowlisted to the hub), the preview stream, and
  `GET *` for its UI.

### 3.2 Why bot-web and the launcher can't use it

1. bot-web (served on 5174) isn't on the server's origin and can't be put there.
2. The launcher API (4779) and our gate (4776) aren't routed. Without the launcher a phone has no
   pairing, device token, memory, files, rules, handoffs or pushes.
3. The clients are T3's. Getting a Clerk token for T3's instance from our origin would mean
   passing as T3's apps or T3's public CLI OAuth client (`hzxSgY2cH10sDU2r`). That's
   impersonating their client, and not something to build on.
4. Only T3 Tools can change the routing rule. Even a patched T3 server couldn't add our ports.

### 3.3 Using T3's own apps against our server

It would work technically (`t3 connect --base-dir <isolated home>`, then the server links on its
next start). But it gives the phone T3's raw UI, which we tell users not to use: answering a card
there skips OpenBots' checks (`docs/guide/safety.md` "The server's own web UI"). It also gives the
phone `terminal:operate` on the host, no launcher features and a "T3" brand. It uses one of the
owner's 3 tunnels. Not an option.

### 3.4 Every lever we found, and why each is out

| Lever | Works without modifying T3? | Verdict |
|---|---|---|
| Replace the files in `node_modules/@t3code/t3-linux-x64/client/` with bot-web's build | It changes the installed package. `npm run setup` and every bump undo it | Out: it modifies T3, and the launcher stays unreachable |
| **Shadow the port:** run T3 on `127.0.0.2:P` and put our front door on `127.0.0.1:P`, which the tunnel targets (`server.ts:888` always writes `127.0.0.1`) | Probably, on Linux (not measured) | Out: it turns T3's tunnel into a public, identity-free front door for our app, on T3's paid infrastructure (against the spirit of their terms), with Cloudflare and T3 Tools still able to read everything. That's worse than our own Cloudflare tunnel |
| Self-host T3's relay (`infra/relay`, MIT) with the runtime overrides, in a fork whose routing adds our ports | T3 unmodified, the relay forked | Out: you'd run a Worker, Clerk, PlanetScale and a zone to end up where a plain `cloudflared` gets you (§5.3) |
| T3's remote browser (`/api/preview-stream`, "localhost addresses reach servers on the host") streams bot-web to a T3 client | Yes | Out: a video of a browser in T3's app, needing `preview:operate` |
| `t3 connect link --publish-only` or a `manual` endpoint | Yes | Out: discovery and T3 mobile pushes only. It makes nothing reachable |

**Verdict: no extension point.** T3 Connect exposes T3's own server and app only. The changes that
would make it serve OpenBots belong to T3 Tools: a second routing target or a configurable static
folder, and narrower Connect scopes.

---

## 4. Against our security bar

Our bar is `docs/hld/phone-loop.md` §7.4-7.10, Fable round 1 (`docs/hld/design-review/phone-loop-r1.md`)
and the phase C security rounds 1-5, which are recorded in §7.10 and in commits d099e13, ded4063,
8f0fed6, c718867 and 70c3277; there are no separate review files. Also `serverGuard.mjs`.

| Property | Our Tailscale path | T3 Connect |
|---|---|---|
| Who can reach the server | Only the owner's tailnet devices | Anyone on the internet with the hostname |
| Where TLS ends | On our machine (Serve); WireGuard between the devices | Cloudflare's edge, which sees plaintext |
| Gate: canonical targets, path allowlist, no navigations, header allowlist, no cookies | Yes (`gate.mjs`, 44 tests) | None. T3's UI, cookie sign-in, `/mcp` OAuth, `/api/hooks/*`, `/api/devices*` and `/api/preview-stream` are all public |
| Owner check | `Tailscale-User-Login` on every request, failing closed | Clerk identity at mint time only. After that the credential is the only check |
| A phone's server scopes | `orchestration:read` and `orchestration:operate` only | All standard client scopes, `terminal:operate` and `filesystem:write` included |
| Launcher device scopes, master token refused remotely | Every route scoped, failing closed | Not applicable: the launcher can't be reached |
| `serverGuard`: no bearer to a port our server doesn't hold | Yes, in the gate and every worker | `cloudflared` sends phone traffic to whatever holds `127.0.0.1:<port>`. T3's binding protects the mint step only |
| Drift and Funnel watchdog | Re-checked every 10 minutes; drift turns remote off | Not applicable: public by design |
| Revoke | One tap: device, server sessions and pushes | Deregister, plus a session revoke on the host (tokens live up to 1 hour) |
| Approval checks | OpenBots' cards | T3's UI skips them |
| Third parties reading content | None (Tailscale sees metadata) | Cloudflare and T3 Tools, plus T3's traces and activity titles |
| "No T3 in the UI" | Kept | Broken: a T3 account and the T3 app |

**What we would lose:** every layer of the gate, the owner check, the narrowed server scopes, the
launcher altogether, `serverGuard` on the remote path, and privacy of content. What we'd gain
(sign in once, no VPN on the phone, T3's mobile pushes) is UX that §6 gets another way.

---

## 5. Alternatives with the same "one URL" simplicity

### 5.1 Tailscale Serve (what ships today)

- **Trust:** reachable only on the tailnet. TLS ends on our node with a Let's Encrypt certificate
  issued through Tailscale. Content runs over WireGuard between the devices. Tailscale's
  coordination servers see metadata and hand out keys. If they were compromised they could add a
  node to the tailnet, and Tailnet Lock is the defence.
- **Steps today:** Tailscale on the host and the phone, signed in as the same user. In the admin
  console turn on MagicDNS and HTTPS. Once, `sudo tailscale set --operator=$USER`. Then
  `openbots remote enable --apply`, and pair the phone by QR.
- **"Anywhere":** yes, already, as long as the phone runs Tailscale. The address the user opens is
  one URL (`https://box.<tailnet>.ts.net/`); the app finds 8443 and 9443 through `/openbots.json`.
- **Limits:** iOS runs one VPN at a time, so it clashes with a work VPN on the phone. It needs an
  app and an account on the phone. Company machines often forbid it.

### 5.2 Tailscale Funnel (refused today)

- **Trust:** the public internet reaches the node's `*.ts.net` name. Tailscale's relays pass
  encrypted TCP and **TLS ends on our node**, so Tailscale can't read the content (Tailscale's
  Funnel docs). Requests **carry no tailnet identity**, so there's no `Tailscale-User-Login`. Only
  ports 443, 8443 and 10000 are allowed, with bandwidth limits you can't change. It needs MagicDNS,
  HTTPS and a `funnel` node attribute in the tailnet policy. The phone needs nothing.
- **Why we refuse it** (`phone-loop.md` §7.1, §7.9, R1; `phone-loop-r1.md` change 4): the owner
  check is mandatory, and with Funnel it can't pass. Funnel would also put the gate's open routes
  (`/oauth/token`, `/.well-known/t3/environment`, `/ws`, `/api/assets/**`), the claim route, the
  static app and the server's own pre-auth code in front of the whole internet. The name is in
  Certificate Transparency logs, so scanners find it. So the refusal is about **public reach with
  no identity**, not about plaintext. The table in §7.1 marks it "no" for "no vendor sees
  content", but on that point Funnel is as private as Serve.
- **What would make it acceptable:** an owner check of our own in front of everything (§6, option 2).

### 5.3 Cloudflare Tunnel, in the owner's own account (+ Cloudflare Access)

- **Trust:** public unless Access is put in front. **TLS ends at Cloudflare**, which sees
  everything (the same as T3 Connect, minus T3 Tools). With Access (Zero Trust, free for up to 50
  users), the edge requires a login (an email one-time PIN or an identity provider) before any
  request reaches us. Each request then carries `Cf-Access-Jwt-Assertion`, an RS256 JWT the gate
  can verify against `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` by `aud`, `iss`,
  `exp` and `email == owner`. That's a **signed** owner check, stronger than a header Tailscale sets.
- **Steps:** a Cloudflare account and **a domain on Cloudflare** (it costs money and the DNS moves;
  without one there are only throwaway `trycloudflare.com` quick tunnels, with a random URL, no
  Access, for testing). Then `cloudflared tunnel login`, `create`, `route dns`, a config with
  hostname-to-port rules (rules can match paths too), run it as a service, and create an Access
  application with an owner-only policy.
- **Phone:** no app. Open the URL, enter the emailed PIN, install. The Access cookie expires on a
  schedule (configurable), and the app has to notice an expired one: an API call gets the login
  redirect back. Whether an iOS Home Screen app survives the Access login redirect needs checking
  on a real device.
- **Fits our bar?** Identity yes, confidentiality no. `docs/guide/remote-access.md` and Q12 refuse
  it today for that reason.

### 5.4 ngrok

- **Trust:** TLS ends at ngrok's edge (only paid TLS endpoints with your own certificate pass
  through, and then there's no edge auth). Edge OAuth/OIDC comes from Traffic Policy rules. The
  identity reaches us as headers ngrok adds, not signed ones, so the gate would have to trust a
  loopback peer.
- **Free plan** (ngrok's limits page): one assigned dev domain, **1 GB a month and 20,000 HTTP
  requests a month**, a warning page before HTML loads in a browser (a cookie skips it for 7 days),
  and 3 OAuth users a month. A chat app with assets, threads and uploads uses up 20,000 requests in
  days. Paid plans lift all of that.
- **Verdict:** Cloudflare's trust model with a weaker identity and a capped free tier. Not worth a
  provider.

### 5.5 An outbound relay

- **What it is:** OpenBots keeps an outbound connection to a relay, and the phone opens the
  relay's URL. That's T3 Connect's design: either we become the trusted broker (we run it, pay for
  it, and handle abuse and uptime, with Cloudflare or ourselves reading traffic), or we build real
  end-to-end encryption. Real E2E needs the phone's code to come from somewhere other than the
  relay: a page the relay serves can be swapped for one that steals keys. That means a pinned,
  installed client or TLS passthrough by name with certificates on the host (Funnel's model).
- **Verdict:** XL, and an operational commitment. Revisit only if OpenBots grows hosted accounts
  (Bot sharing or group chats need a meeting point anyway). Self-hosting T3's relay (§3.4) is a
  version of this.

### 5.6 Compared

| | Reach | Who can read content | Identity at the edge | Phone needs | Host needs | Cost | Our bar |
|---|---|---|---|---|---|---|---|
| **Tailscale Serve** | tailnet | nobody in between | yes (tailnet user) | Tailscale app | Tailscale | free (personal) | **meets** |
| **Funnel + our front door** (§6.2) | internet | nobody in between | ours (paired-device cookie) | nothing | Tailscale, Funnel attribute | free | meets, if review passes |
| **Cloudflare Tunnel + Access** | internet, blocked at the edge | **Cloudflare** | yes, signed JWT | nothing (email PIN) | `cloudflared`, domain on Cloudflare | domain fee | identity yes, privacy no |
| ngrok + OAuth | internet | **ngrok** | yes, unsigned headers | nothing | ngrok agent | paid in practice | no |
| T3 Connect | internet | **Cloudflare, T3 Tools** | at mint only | T3 app, T3 account | `cloudflared` from T3 | free | no, and can't serve us |
| Funnel alone | internet | nobody in between | **none** | nothing | Tailscale | free | no |
| SSH forward | whoever holds a login | nobody | SSH | an SSH app in front | sshd | free | yes, but phones drop it |

### 5.7 Managed machines (a work machine)

Every public option, T3 Connect included, opens an internet path into the host. Tailscale joins
the host to a network outside the company's control. On a company-managed machine, assume all of
them need the security team's approval and are likely not allowed. OpenBots shouldn't promise or encourage any of them there. The docs should say "on a work
machine, ask first", and SSH stays the documented path. That makes **the always-on Mac mini, or
any personal Linux box, the real target** for an anywhere URL. On a Mac the phone has fewer file
abilities (phase C's macOS limit).

---

## 6. Recommendation

The simplest secure path depends on which property the owner gives up. Ranked:

### Option 1, now: keep Tailscale Serve and cut its steps (S, no new risk)

The secure default stays as it is. Make it close to one command:
- `openbots remote enable` finds and explains each missing piece in turn: HTTPS certificates off
  (print the admin-console link and re-check), operator not set (print the one `sudo` line),
  then apply, self-test, and **print the phone QR in the terminal** (a cloud box has no browser).
- One printed checklist for the phone: "Install Tailscale, sign in as `<login>`, scan this."
- Measure it: count the steps and minutes from a fresh tailnet to a paired phone, on a real Mac
  mini and a real Linux box.

### Option 2, next: a "public link" on Tailscale Funnel behind an OpenBots front door (M; owner decision, then Fable and security rounds)

This gives "install, get a URL, open it on any phone" with TLS still ending on our machine and no
domain to buy.
- **One origin, one Funnel port (443).** A front door on loopback sends `/v1/*` to the launcher,
  T3's paths (`/.well-known/t3/environment`, `/oauth/token`, `/api/auth/*`,
  `/api/orchestration/*`, `/api/assets/*`, `/api/attachments/upload/*`, `/ws`) through today's gate
  logic, and everything else to bot-web's static files. None of bot-web's routes collide with
  these (checked). The server still sees its own paths at the root, so T3 stays unmodified, and
  CORS between origins goes away (CSP becomes `connect-src 'self'`).
- **An entry cookie checked before anything else:** `__Host-` prefix, `Secure`, `HttpOnly`,
  `SameSite=Strict`. It's set when a phone claims its code and revoked with the device. Without it
  the front door serves only a "Pair this phone" page and `POST /v1/devices/claim`. Nothing else
  reaches the gate, the launcher or T3. The cookie only lets a request in. Authority stays with
  the bearers in `Authorization` as today, so CSRF gains nothing. It also replaces the owner check
  that Funnel can't provide: strangers on the internet reach only our small entry code.
- **What carries over unchanged:** device tokens, scopes, the narrowed server session, the gate's
  checks, `serverGuard`, revoke and renewal. The Funnel watchdog flips: Funnel is allowed only on
  the front door's port, and still refused anywhere else (the server, the launcher, Executor,
  3773/3774).
- **Changes:** `remote/config.mjs` (provider `tailscale-funnel`), `remote/tailscale.mjs` (read
  Funnel status), a new `remote/frontDoor.mjs` (or the gate gains routing), `control/devices.mjs`
  (the entry cookie), `static.mjs`, and `remoteCli.mjs` (`remote enable --public`). In bot-web: a
  same-origin `remote` in `/openbots.json`, and a service worker that never intercepts API paths.
  Plus docs, and the remote e2e on a fake Funnel.
- **Risks to review:**
  1. It reverses the "Funnel refused" decision, and the front door's pre-auth code faces the
     internet (CT logs make the name findable).
  2. Same-origin agent HTML: assets must stay in an opaque-origin sandbox, which the gate does
     today. Keep that and test it, because bot-web's `localStorage` bearers would share the origin.
  3. Claim-code abuse: 60 bits, one use, 10 minutes, so it can't be brute-forced. But five wrong
     tries void every open code, so a stranger could block pairing; count tries per code instead.
  4. iOS Home Screen cookie behaviour needs checking on a real iPhone.
  5. Funnel's bandwidth limits and its macOS app-variant rules.

### Option 3, fallback: Cloudflare Tunnel + Access (M)

For an owner who wants strangers stopped at the edge, or who already has a domain on Cloudflare,
and who accepts in an explicit consent step that **Cloudflare reads every chat and approval**. It
uses the same front door and one hostname, plus Access. The gate verifies the Access JWT (signature,
`aud`, `iss`, `exp`, the owner's email) as its owner check and fails closed if Access is
misconfigured. Ship it only if a user asks after option 2.

### Not recommended

- **T3 Connect:** it can't serve bot-web or the launcher, it gives full scopes, and Cloudflare and
  T3 Tools read everything (§3-4).
- **ngrok:** caps and unsigned identity (§5.4).
- **Funnel without our entry check:** no identity.
- **Our own relay:** XL; revisit with hosted accounts.

### Decisions to record in PLAN.md

1. T3 Connect is not a remote path for OpenBots. Ask T3 upstream only if it gains a second
   routing target and narrower Connect scopes.
2. Option 1 goes into the next backlog.
3. Option 2 needs the owner's yes, then a design doc (`docs/hld/public-link.md`), Fable, a build,
   and security rounds.
4. The docs say plainly that on a company-managed machine you ask before using any of this.
5. (Added with §7.) T3's `--tailscale-serve` and `pair --tailscale` are not a remote path for
   OpenBots. The launcher keeps scrubbing `T3CODE_*` and never passes the flag. Option 1 gains
   T3's terminal QR and the §7.5 coexistence fix. On a locked-down work machine, the laptop bridge
   (§7.6.2) waits for a security ruling.

---

## Appendix: sources

**T3 docs:** `docs/internals/t3-connect.md`, `docs/internals/remote.md`,
`docs/internals/environment-auth.md`, `docs/user/remote-access.md`,
`docs/operations/connect-setup.md`, `infra/relay/README.md`,
`docs/operations/relay-observability.md`, `.env.example`, `apps/marketing/src/pages/{terms-of-service,privacy-policy}.astro`.

**Server code (`apps/server/src/`):**
- `server.ts:888` (the tunnel origin)
- `cloud/CloudLink.ts:628-680` (link proof), `:1014-1030` (unlinked), `:1586-1650` (mint)
- `cloud/linkChecks.ts:14-15,87-101`
- `cloud/publicConfig.ts` (runtime overrides)
- `cli/connect.ts:452-712`, `cli/config.ts:401`
- `config.ts:255-275`, `http.ts:578-597,701`
- `auth/EnvironmentAuth.ts:700-730,979-995`
- `auth/http.ts:256`, `cloud/traceRelayRequest.ts`

**Contracts:** `packages/contracts/src/auth.ts:205-225`, `packages/contracts/src/relay.ts:1111-1160`.

**Relay (`infra/relay/src/`):**
- `environments/ManagedEndpointProvider.ts:367-390,627-632,999-1002,1144-1149`
- `deploymentConfig.ts:88-118` (test fixture `deploymentConfig.test.ts:82`)
- `environments/ManagedTunnelLimits.ts:18`
- `http/Api.ts:127-150` (CORS: any origin)

**The pinned binary:** `apps/openbots/node_modules/@t3code/t3-linux-x64/t3` (strings only:
`relay.t3.codes`, `pk_live_…`, `app.t3.codes`).

**OpenBots:**
- `docs/hld/phone-loop.md` §7.1-7.10, §11 R1, §13 Q3/Q12/Q16
- `docs/hld/design-review/phone-loop-r1.md`
- `docs/guide/remote-access.md`, `docs/guide/safety.md`
- `apps/openbots/src/remote/gate.mjs:1-63`, `apps/openbots/src/serverGuard.mjs`

**Outside:** tailscale.com/kb/1223/funnel (ports, TLS on the device, requirements),
ngrok.com/docs/pricing-limits/free-plan-limits (caps, warning page, OAuth users).

---

## T3's own Tailscale option

*Added 2026-10-17, after the owner pointed out that T3 Code has its own Tailscale option and that
§1-6 didn't cover it. The rules were the same: source only (`vendor/t3code` at `7b6d907`), nothing
run, no local port touched. §7.6 also covers a case §0 only touched on: a locked-down work
machine where **Cloudflare and Tailscale are both blocked**, reached from the T3 desktop app on a
Mac as an SSH environment. Paths without a prefix are under `vendor/t3code/`.*

### 7.0 Summary

- **What it is:** a convenience that runs `tailscale serve --bg --https=443 http://127.0.0.1:<T3's
  own port>` for you, then pairs through `https://<machine>.<tailnet>.ts.net/pair#token=…` with a
  terminal QR code. It uses Serve, never Funnel. TLS ends on the host. It adds **no auth of its
  own**: no identity headers, no owner check and no drift watch. It's in the server CLI we run
  (`t3 serve --tailscale-serve`, `t3 pair --tailscale`) and in the desktop app (Settings ›
  Connections › Tailscale HTTPS).
- **OpenBots can't use it unmodified.** It maps only T3's own port, so for us that's
  `443 → 127.0.0.1:4773`: the raw server, around the gate. It can't reach bot-web or the launcher,
  and `pair --tailscale` mints T3's standard scopes. Our watchdog already treats that mapping as
  drift and turns remote access off.
- **It deletes nothing of ours.** Every security piece we have (owner check, gate, device scopes,
  `serverGuard`, the Funnel and drift watch, the self-test) has no equivalent in T3. What we can
  reuse is small: T3's 20-line terminal QR renderer, and two UX choices it confirms (apply the
  mapping without a flag; one origin, one mapping).
- **One coexistence gap to fix (S):** today OpenBots refuses to turn remote access on, and turns
  it off, while T3's own Tailscale HTTPS is on for a T3 on 3773 or 3774 on the same machine (§7.5).
- **T3 desktop's SSH environments and Routes don't chain.** An SSH environment attaches to the
  remote `~/.t3` server and forwards that one port. Routes are alternative ways to reach the same
  server, not port forwards. The Mac's Tailscale HTTPS exposes only the Mac's own backend. So
  "phone, then Tailscale, then the Mac, then SSH, then the work machine" doesn't work with T3's
  pieces. Built by OpenBots it's workable but a policy question first (§7.6.2).
- **The recommendation (§7.7):**
  - **Mac mini or personal server:** today's Tailscale Serve path, cut to one command that ends on
    a terminal QR code, with T3's QR renderer and the coexistence fix (S), then one origin (M).
  - **Locked-down work machine:** SSH from the laptop now (computer only). The Mac bridge is held
    back until security rules on reaching the work machine from a personal tailnet.

### 7.1 What it does, exactly

Three entry points share one mechanism in the private workspace package `@t3tools/tailscale`
(`packages/tailscale/src/tailscale.ts`). It isn't on npm; it's bundled into the binary. The pinned
binary carries the `--tailscale-serve` flag (strings in
`apps/openbots/node_modules/@t3code/t3-linux-x64/t3`).

| Entry point | Surface | What it does |
|---|---|---|
| `t3 serve --tailscale-serve [--tailscale-serve-port N]`, or `T3CODE_TAILSCALE_SERVE=1`, `T3CODE_TAILSCALE_SERVE_PORT=N` | **server CLI** (`apps/server/src/cli/config.ts:75-85,159-166,385-400`) | Once the listener is up, it runs `tailscale serve --bg --https=<N, default 443> http://127.0.0.1:<the server's own port>`. On a normal stop it runs `tailscale serve --https=<N> off`. If setup fails, it logs a warning and the server starts anyway. **It doesn't look at what's already on port N first** (`apps/server/src/server.ts:801-850`, `tailscale.ts:341-363`). |
| `t3 pair --tailscale [--tailscale-serve-port N] [--base-dir D] [--scope S]… [--ttl] [--label]` | **server CLI**, for a server that's already running (`apps/server/src/cli/pair.ts:363-543`) | It finds the server from its `server-runtime.json`: the pid must be alive and the descriptor must answer. It reads the MagicDNS name from `tailscale status --json`, then probes `https://<name>[:N]/.well-known/t3/environment`. If the same environment answers, the mapping is reused. Another T3, or something that isn't T3, is refused. If nothing answers, or the answer is a 502-504 (a stale mapping), it runs the `serve --bg` line above, and that mapping persists. Then it mints a one-time pairing credential (standard scopes and a 5-minute TTL by default) and prints the URL, the token and a QR code. |
| Desktop: **Settings › Connections › Tailscale HTTPS** (Setup/Disable) | **desktop app** (`apps/desktop/src/settings/DesktopAppSettings.ts:34-35,83-84`, `ipc/methods/serverExposure.ts`, `backend/DesktopServerExposure.ts`) | It saves `tailscaleServeEnabled` and the port, then relaunches the bundled backend with them in its bootstrap. That's the server flag above. The UI lists the HTTPS endpoint once a probe of `/.well-known/t3/environment` returns 2xx (`backend/tailscaleEndpointProvider.ts`). It caches `tailscale status` for 60 s, because each spawn of the Mac App Store CLI raises a macOS permission prompt (`DesktopServerExposure.ts:29,538-575`). |

The answers to the owner's questions:

- **Serve or Funnel?** Serve only. The word "funnel" appears nowhere in `apps/` or `packages/`.
- **Does it bind to the tailnet IP?** Not in Serve mode: the server stays on 127.0.0.1 and
  `tailscaled` proxies to it. Separately, the desktop's **Network access** mode binds `0.0.0.0` and
  lists `http://100.x.y.z:<port>` as "Tailscale IP". That's **plain HTTP** over WireGuard
  (`tailscaleEndpointProvider.ts:27-59`), and a server bound off loopback reports its tailnet
  address to clients the same way (`apps/server/src/environment/DirectEndpoints.ts:86-112`).
- **HTTPS?** Yes, with Tailscale's certificate for the MagicDNS name. TLS ends in `tailscaled`
  on the host.
- **Ports:** one HTTPS port, 443 by default (any port with `--tailscale-serve-port`). One mapping
  is enough because T3 is a single origin.
- **Pairing:** `buildPairingUrl` gives `https://<name>[:N]/pair#token=<credential>`, with the token
  in the fragment (`apps/server/src/startupAccess.ts:92-98`). It's printed as a half-block terminal
  QR code from the Nayuki encoder in `@t3tools/shared/qrCode` (`startupAccess.ts:100-120`). The
  page is T3's own web UI at `/pair`.
- **Desktop only?** No: the server CLI has both the `serve` flag and `pair --tailscale`.
- **Discovery:** with the flag on, the server lists the HTTPS tailnet URL among its direct
  endpoints once it answers. T3 clients connected some other way then save it as a route
  (`DirectEndpoints.ts:127-150`).
- **What it reads from Tailscale:** only `Self.DNSName` and `Self.TailscaleIPs`
  (`tailscale.ts:129-139`). It doesn't read the user, tags, MagicDNS or certificate settings,
  `serve status` or Funnel. Errors from the CLI become one of four labels, and raw stderr is never
  logged, because it can contain `tskey-…` auth keys (`tailscale.ts:24-55`).

### 7.2 What auth and owner checks it adds: none

T3's position is that Tailscale "supplies an endpoint for ordinary pairing, so it needs no
separate environment type. Authentication remains the environment's responsibility for every
route" (`docs/internals/remote.md` "Access and process ownership are different"). Concretely:

- There's no `Tailscale-User-Login`, WhoIs or tailnet-identity check anywhere in the source. Device
  trust is the pairing credential and nothing else.
- The credential is one-use and short-lived. It becomes a session: a cookie in a browser, or a
  bearer or DPoP token in the apps. Its scopes are whatever the pairing delegated. By default
  that's `AuthStandardClientScopes`, which includes `terminal:operate` and `filesystem:write`
  (`pair.ts:479-486`, `cli/authScopes.ts`).
- Cookie requests pass the Origin check when Origin matches `Host` or `X-Forwarded-Host`
  (`apps/server/src/auth/EnvironmentAuth.ts:700-731`).
- Every tailnet device the ACL lets in reaches T3's whole surface: its UI (`GET *`), `/pair`,
  cookie sign-in, `/mcp` OAuth and `/api/hooks/*`. Nothing watches for drift or Funnel, and there's
  no ACL advice.

For T3 that's a coherent model: the tailnet plus T3's own tokens. It's §4's T3 Connect row minus
the third parties, and still short of our bar on the gate, the owner check and the scopes.

### 7.3 Can OpenBots use it unmodified?

**No.** The `serve` flag exposes the wrong port, and `pair --tailscale` mints the wrong credential.

- **It maps only the T3 server.** The target is the server's own listening port, with the host
  fixed at `127.0.0.1` (`server.ts:808-817`). No flag points it anywhere else. For us that's
  `https=443 → 127.0.0.1:4773`: the raw server, **around the gate**. bot-web (5174), the gate
  (4776) and the launcher API (4779) stay unreachable, so a phone gets no pairing, device, memory,
  files or pushes.
- **Our watchdog already refuses it.** `forbidden` includes the server's port
  (`remoteCli.mjs:181`; the supervisor passes the same). `checkServe` reports "served straight to
  127.0.0.1:4773, around the gate", and remote access turns off (`remote/tailscale.mjs:121-131`).
- **It can't be switched on by accident.** The launcher drops every `T3CODE_*` variable before it
  starts anything (`src/env.mjs`), and starts the server with only
  `serve --host 127.0.0.1 --port … --base-dir …` (`bin/openbots.mjs:720`). Keep both.
- **`t3 pair --tailscale --base-dir <isolated home>`** would find our server, make the same raw
  mapping, and print T3's `/pair` link with **standard scopes**. bot-web can take a `/pair#token=`
  (doc 06), but the phone would hold far more than a device's `orchestration:read` and
  `orchestration:operate`. No launcher device record would exist either, so there'd be no device
  token, revoke or push binding. We already use the server half of pairing without the mapping:
  `t3 auth pairing create --scope …` (`remote/deviceSessions.mjs:38`).
- **Flags or env we'd set:** `--tailscale-serve` and `--tailscale-serve-port N` (or the two
  `T3CODE_` variables). **Recommendation: set none of them.**

### 7.4 Ours compared with T3's: what we could delete, simplify or keep

| Piece | T3's option | Ours | Verdict |
|---|---|---|---|
| Setup steps (MagicDNS, HTTPS certificates, operator) | Checks none of them. It runs `serve` and probes; the desktop says "Configure Tailscale Serve" if the probe fails. It needs the same operator rights on Linux (it labels the error `permission-denied`). | `readTailnet` explains each missing piece; `remote enable` prints the lines and `--apply` runs them | **Keep ours.** Adopt T3's default: when the user is an operator, `remote enable` applies the mapping without `--apply`. It still never changes a mapping it didn't make. **S** |
| Tailscale CLI wrapper | Reads two fields | Reads the owner, tags, MagicDNS, certificate domains, `serve status` and Funnel, including foreground sessions | **Keep ours** (T3's is a subset). Copy T3's habit of turning stderr into a label, so raw stderr never reaches logs or pushes. **XS** |
| Self-test | Compares the environment id (pair) or expects a 2xx (desktop) through the tailnet name | Also checks the launcher's token challenge bound to its port, the web build id, and how Serve passes the Host header | **Keep ours.** T3's "a 502-504 means a stale mapping" rule is useful in error messages only. |
| Drift and Funnel watch | None | Every 10 minutes; drift turns remote off; 25 minutes stale reads as off | **Keep** |
| Gate (canonical targets, allowlist, no navigations, header allowlist, no cookies) | None | `remote/gate.mjs` | **Keep** |
| Owner check on every request | None | `Tailscale-User-Login` must equal the owner, failing closed (`remote/requests.mjs`, the gate) | **Keep.** It also stops Funnel traffic, which carries no identity. |
| Device scopes, a narrowed server session, the master token refused remotely | Standard client scopes | Phones get `orchestration:read/operate`; every launcher route is scoped | **Keep** |
| `serverGuard` | None | Gate and workers | **Keep** |
| Refusing Funnel | Never turns it on, never checks for it | Refused at enable; turns remote off if it appears | **Keep** |
| Pairing | One-use token in the URL fragment plus a **terminal QR code** | Claim code, device record, server session minted by T3's CLI; QR on the computer screen only | **Keep ours, and reuse T3's terminal QR**: `renderTerminalQrCode` (`startupAccess.ts:100-120`) over the encoder our adapter already re-exports (`@open-bots/t3-adapter/shared/qrCode`). Print it from `openbots pair --phone` and at the end of `remote enable`. **S, half a day** |
| Origins | One origin, one mapping | Three (web, gate, launcher) | T3 confirms the shape of install-v04 §5.4's router: one Serve mapping instead of three. The code isn't reusable. **M**, already planned |

**Net:** reusing T3's option deletes nothing of ours. It gives us about 20 lines (the QR renderer)
and confirms two UX choices.

### 7.5 A gap: living next to T3's own Tailscale HTTPS

**Today OpenBots can't turn remote access on while T3's own Tailscale HTTPS is on for a T3 on 3773
or 3774 on the same machine. If T3's is switched on later, OpenBots turns its own remote access
off.** T3's toggle creates `https=443 → 127.0.0.1:3773` (3773 is the default port for T3's server
and desktop: `apps/server/src/config.ts:23`, `apps/desktop/src/app/DesktopApp.ts:40`). Our
`checkServe` counts any mapping that reaches 3773 or 3774 as drift and says "around the gate.
Remove that mapping". Tests pin this (`apps/openbots/test/remote.test.mjs:96-98,112`).

- On a machine where the user runs their own T3 beside OpenBots that's intended: we never touch
  the user's ports.
- On a Mac mini where the owner also uses T3's phone app over Tailscale, it forces them to turn
  T3's feature off. That goes against "reuse T3 first", and against phone-loop §2's own note: "the
  user's own T3 may already use Tailscale HTTPS on 443". The message is also wrong in this case,
  because that mapping doesn't go around our gate.
- **Proposed:** treat a mapping to the user's own T3 as someone else's mapping, a conflict on that
  port (pick another), not drift. Keep refusing mappings to our server, Executor, and raw TCP
  forwards. T3 removes its own mapping whenever its server stops, and we never sit on a port we
  didn't map, so neither side breaks the other.
- **Review point:** the two would share one host name, and cookies aren't scoped by port, so
  T3's session cookie would ride along to our ports. Today the gate drops `Cookie`, the launcher
  doesn't use cookies, and bot-web's bearers are in storage scoped to its origin. A security
  reviewer should confirm that before we change the rule. **S** (a day, plus the review).

### 7.6 A locked-down work machine (Cloudflare and Tailscale blocked)

The block rules out T3 Connect, Cloudflare Tunnel, Tailscale Serve and Funnel on that host. Two
paths are left: SSH from a laptop, and a bridge through the owner's Mac.

#### 7.6.1 T3 desktop's SSH environments and Routes

1. **How an SSH environment works.** The desktop runs the system `ssh` with the user's config and
   the alias. Over SSH it launches or reuses **the default T3 server in `$HOME/.t3`** on the
   remote host. If the port named in `~/.t3/userdata/server-runtime.json` answers, it reuses that
   server ("external"). Otherwise it picks a free port from 3773 up and starts
   `t3 serve --host 127.0.0.1 --port P --base-dir "$HOME/.t3"` ("managed";
   `packages/ssh/src/tunnel.ts:543-722`). It pairs with `t3 auth pairing create --base-dir
   "$HOME/.t3"` (`tunnel.ts:724-735`). Then it opens **one forward**:
   `ssh -N -L <random Mac loopback port>:127.0.0.1:<P>`, with `ExitOnForwardFailure` and
   `ServerAliveInterval=15` × 3, so a dead link drops in about 45 s. It reopens the forward the next
   time the environment is used (`tunnel.ts:1101-1160,1606-1641`). An SSH target is only
   `{ alias, hostname, username, port }`, and the port is SSH's
   (`packages/contracts/src/ipc.ts:388-393`). There's no remote server port and no base
   directory. **On the work machine it attaches to the owner's live T3 on 3773, never to
   OpenBots' isolated server on 4773.**
2. **What Routes are.** They aren't port forwards. A saved environment holds an ordered list of
   ways to reach **the same server**: loopback, LAN, tailnet, VPN, a public URL, SSH and T3 Connect
   (`packages/client-runtime/src/connection/routes.ts:17-31,117-125`). The client uses the first
   one that answers as that environment's id. Routes are saved in the client's connection catalog,
   for each client profile. The user adds them ("Add route"), or they're learned from the LAN and
   tailnet addresses the server reports (`docs/internals/remote.md`). They can't forward 5174, 4779
   or 4773.
3. **Can the Mac's Tailscale exposure pass them on?** No. Tailscale HTTPS maps the desktop's own
   backend port and nothing else (`DesktopServerExposure.ts:538-575`). The SSH forward's local
   port stays private to the desktop app. Nothing in `apps/desktop` or `packages/ssh` proxies a
   remote environment onward.
4. **So the chain doesn't work with T3's pieces**, not even for T3 itself. A T3 phone app that
   reaches the Mac over Tailscale gets the Mac's local environment, not the SSH one. T3's remote
   browser could stream `http://127.0.0.1:5174` from the work machine as video (§3.4), but that
   runs inside the owner's live T3 and isn't a product path.

#### 7.6.2 The same chain, built by OpenBots (a "Mac bridge")

It's workable with plain `ssh` and Tailscale on the Mac:

```
phone ─ Tailscale ─▶ Mac: tailscale serve --https=443 → 127.0.0.1:R
                          ssh -N -L 127.0.0.1:R:127.0.0.1:4778 <work>     (kept open by the bridge)
                                              └▶ work: the router (install-v04 §5.4) → web, gate → server, launcher
```

What OpenBots would add:

1. **One origin on the work machine** (the router, install-v04 §5.4). That means one `-L` and one
   Serve mapping. It's already planned.
2. **An `openbots bridge <ssh-alias>` mode on the Mac.** It holds the forward open and restarts it
   with backoff, makes the one Serve mapping, runs today's `verifyRemote` there (owner, tags,
   Funnel, drift), and runs the self-test through the Mac's tailnet name.
3. **A way for the work machine to trust the Mac.** The work machine can't run `tailscale`,
   so today's `remote.json` can't be verified there. The Mac would send a short-lived attestation
   over the same SSH every 10 minutes, such as `ssh <work> openbots remote attest` with the
   host, the owner's login and `verifiedAt`. The work machine's launcher would honour a `tailscale-bridge`
   record only while it's fresh (25 minutes, as today), so it fails closed when the Mac sleeps.
4. **Unchanged:** the gate's owner check (the Mac's `tailscaled` sets `Tailscale-User-Login`,
   replacing any copy the client sent, and the header survives the forward), device tokens and
   scopes, the narrowed server session, `serverGuard`, and refusing Funnel (checked on the Mac).

**A new weakness:** loopback trust now covers two machines. Any process on the Mac can connect to
R and send a `Tailscale-User-Login` header of its own choosing. Bearers still guard everything, as
on one machine today, but the owner check is weaker than it looks. A review must weigh that.

**What breaks:**

- **The Mac sleeps, logs out or goes offline:** the phone reaches nothing, and bot-web's offline
  copy says the computer doesn't answer. The attestation goes stale, and the work machine turns
  remote off within 25 minutes. A MacBook that sleeps is a poor relay; a Mac mini is fine.
- **SSH drops:** Tailscale Serve answers 502 until the bridge reconnects. Where SSH uses
  short-lived certificates, the link also lapses whenever the certificate does, until the owner
  renews it on the Mac.
- **Policy:** it makes the work machine reachable from a personal tailnet and a personal phone,
  which is probably what the Tailscale block exists to prevent. **Ask security first, and don't
  build it before a yes.**

**Effort:** M-L, about 6-9 days on top of the router, plus a design review and a security round.
**Verdict:** it doesn't hold up as a way to reuse T3. As our own build it's workable, but it's
probably a policy problem, so it waits for a security ruling.

#### 7.6.3 SSH from a laptop

This works today, on a computer only. The README's line is
`ssh -N -L 5174:127.0.0.1:5174 -L 4773:127.0.0.1:4773 -L 4779:127.0.0.1:4779 <host>`. After the
router it's one port. The Mac's T3 desktop SSH environment can sit next to it, but it reaches the
live T3 rather than OpenBots.

### 7.7 Recommendation: the simplest flow, reusing T3 where it fits

**On a Mac mini or a personal Linux server (the "anywhere on your tailnet" case):**

```
$ npx openbots            # install-v04: install, set up, service
  …
  Phone URL   https://mini.tail1234.ts.net/   (private to your tailnet; checked just now)
  ▄▄▄▄▄▄▄ ▄ ▄▄ ▄▄▄▄▄▄▄
  █ ▄▄▄ █ ▀█▄▀ █ ▄▄▄ █     Scan with your phone's camera. It needs Tailscale, signed in as you@….
  █ ███ █ ▄▀▀▄ █ ███ █     One use, 10 minutes. Then turn on pushes when it asks.
```

- **Reused from T3:** the pinned server; its `auth pairing create --scope …` for the phone's narrow
  server session; its QR encoder and terminal renderer; and its shape, one origin on one Serve
  mapping that's applied for you.
- **Not reused:** `--tailscale-serve` and `pair --tailscale`. They map the raw server and hand out
  standard scopes (§7.3).

| # | Gap | Work | Effort |
|---|---|---|---|
| 1 | No QR code in the terminal | Copy `renderTerminalQrCode` over the adapter's `qrCode`; print it from `pair --phone` and at the end of `remote enable` | S (0.5 d) |
| 2 | `remote enable` stops at printed lines | Apply them without `--apply` when the user is an operator; walk through the missing MagicDNS, certificate and operator steps (doc 20 option 1) | S (1-2 d) |
| 3 | Refuses to coexist with T3's own Tailscale HTTPS | Count a mapping to 3773/3774 as a conflict, not drift (§7.5) | S (1 d) + review |
| 4 | Three origins, three mappings | The router (install-v04 §5.4). It's also the prerequisite for the bridge | M (3-5 d) + security review |
| 5 | Raw tailscale stderr in messages | Turn it into labels, as T3 does | XS |
| 6 | Not measured | Steps and minutes from a fresh tailnet to a paired phone, on a real Mac mini and a Linux box | S |

**On a locked-down work machine:** SSH from the laptop today, with no work. Raise the Mac bridge
(§7.6.2) only if security approves reaching the work machine from a personal tailnet. Building it
costs another 6-9 days on top of the router.

### 7.8 Sources for this section

**T3 (`vendor/t3code/`):**
- `packages/tailscale/src/tailscale.ts:24-55,129-139,217-271,341-381` and `packages/tailscale/package.json` (private)
- `apps/server/src/server.ts:753,801-850,1079,1096`
- `apps/server/src/cli/config.ts:75-85,159-166,385-400`
- `apps/server/src/cli/pair.ts:1-140,363-543`, `cli/authScopes.ts`, `startupAccess.ts:92-120`
- `apps/server/src/environment/DirectEndpoints.ts:86-150`, `environment/RemoteOpenTargets.ts`
- `apps/server/src/auth/EnvironmentAuth.ts:700-731`, `config.ts:23`
- `apps/desktop/src/backend/{tailscaleEndpointProvider,DesktopServerExposure,DesktopBackendConfiguration}.ts`
- `apps/desktop/src/settings/DesktopAppSettings.ts`, `ipc/methods/serverExposure.ts`, `app/DesktopApp.ts:40`
- `apps/desktop/src/ssh/DesktopSshEnvironment.ts`, `packages/ssh/src/tunnel.ts:49,543-735,1101-1160,1331-1641`
- `packages/contracts/src/ipc.ts:388-427`
- `packages/client-runtime/src/connection/routes.ts:17-125`
- `docs/user/remote-access.md` ("Tailscale HTTPS", "Desktop-managed SSH", "Reach one machine several ways")
- `docs/internals/remote.md`

**OpenBots:**
- `apps/openbots/src/remote/{tailscale,config,gate,requests,manager,deviceSessions}.mjs`
- `apps/openbots/src/remoteCli.mjs:175-300`, `src/env.mjs`, `bin/openbots.mjs:720`
- `apps/openbots/test/remote.test.mjs:90-130`
- `docs/hld/phone-loop.md` §2, §7.2, `docs/design/install-v04.md` §5.4, `README.md:90`

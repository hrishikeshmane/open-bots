# Install v0.4: one command, then a URL and a QR code (design)

> **2026-11-09:** Setup has changed since this draft. OpenBots installs neither Claude Code nor
> Codex. The Claude Bots use the owner's own Claude Code login, so there is no Bots' sign-in step
> (S6) and no `--no-sign-in`. Apps are on by default: the launcher gets Executor ready as it starts.
> See `docs/guide/install.md` "What `openbots setup` asks".

Status: draft for review. Read-only research, 2026-10-17, on `build/v1` after f6ef5ff (OpenBots
0.2.0, server pin `t3@0.0.46-nightly.20261012.3021`). Nothing here is built yet.

The owner's asks, in their words:

- "install OpenBots on my cloud machine, it gives me a URL I can use everywhere on my phone";
- "a user should also be able to simply install it on their machine and use it";
- the best setup is to "run it on a remote machine or a Mac mini that is always running and has a URL
  endpoint that can be accessed everywhere: always-on agents";
- "the first thought should be what can I reuse from T3 Code, no need to reinvent the wheel."

Inputs read: AGENTS.md, README.md, docs/guide/{install,sandbox-without-root,remote-access}.md,
scripts/setup.mjs, apps/openbots/bin/openbots.mjs and src/{supervisor,remoteCli,runtime,paths}.mjs,
docs/build/{FOUNDATION,PLAN}.md, docs/hld/phone-loop.md §7, docs/launch/SETUP_PROMPT.md. On the
T3 side: README, docs/user/{install,background-service,remote-access,welcome-wizard,providers-*}.md,
scripts/install.sh, apps/server/src/{cloud/bootService.ts,cli/service.ts,startupAccess.ts},
apps/web/src/onboarding/providerReadiness.logic.ts.

The parallel URL study (`docs/research/20-anywhere-url.md`) landed as this was finished, and §5
has been reconciled with it (§5.2). The two agree on T3 Connect (out), Tailscale Serve (the
default), and one origin (doc 20 calls it the "front door"). This doc adds what doc 20
doesn't cover: packaging, setup, the service, and a generic custom-origin provider for hosts where
Tailscale isn't an option.

Each fact is marked **measured** (on this host, today), **read** (in code or docs, with the file),
or **verify** (from memory or inference, to check in milestone M0).

---

## 0. Summary

1. **Today it takes about 23 steps and 35 to 50 minutes on a friendly Linux box**, for someone
   who knows Node, Tailscale and SSH (§2.1). There are ten places where a newcomer stalls. Nothing
   keeps OpenBots running across a reboot. **On an Amazon Linux 2 host where Tailscale isn't an
   option (a managed machine, say), the phone part isn't possible today**: remote access supports
   only Tailscale (§2.2).
2. **The target is `npx openbots`** (or `curl -fsSL …/install.sh | sh` on a host without Node).
   It installs a versioned copy into `~/.openbots/app`, checks and installs prerequisites (it asks
   before every `sudo`), sets the Bots up and signs them in, installs an always-on service, turns on
   the phone URL, and ends on a URL and a QR code. After that, `openbots status` and
   `openbots url` (§3).
3. **Reuse first** (§1). As-is: the pinned server binary; its CLI for pairing codes and sessions;
   its QR encoder; its provider probes, vendor installer commands and login commands; Claude's own
   sign-in; Tailscale Serve. Copied as patterns: T3's service unit and plist renderers and their
   linger handling, the `install.sh` layout, and the `update`/`uninstall` UX. We can't run
   `t3 service install` itself: it writes the fixed `t3code.service` /
   `com.t3tools.t3code.service` into the user's home, which would overwrite the user's own T3
   service (AGENTS.md "Don't disrupt the user's T3", rule 3). It also runs T3's launcher, not ours,
   and on Amazon Linux 2 there is no systemd user manager at all (**measured**). T3 Connect isn't
   reusable either: it tunnels the raw server to T3's own apps through a T3 account and Cloudflare's
   edge, which skips the gate and OpenBots' approval checks.
4. **We need four new pieces of our own**: a release package (the launcher loads TypeScript from
   the checkout at runtime today, §3.8), `openbots setup`, an `openbots run` foreground mode that a
   service manager can supervise, and **one remote origin**: a single path router in front of the
   web app, the gate and the launcher API. One origin makes "one URL, one QR" true. It's also a
   prerequisite for any cookie-gated edge (Cloudflare Access, for example) (§5.4).
5. **The URL**, in line with doc 20: Tailscale Serve stays the default on personal machines
   (already built, private, end-to-end TLS, verified offline), with its steps folded into setup
   (doc 20's option 1). Doc 20's Funnel "public link" (option 2) is a later provider and needs the
   owner's yes. On a company-managed machine, doc 20 says "ask first, SSH stays the path". For
   hosts where Tailscale isn't an option, this doc adds a generic **custom HTTPS origin**
   provider: the owner names a command that publishes one local port behind an identity edge they
   already trust, and the supervisor runs it. It needs the front door and an M0 spike, and a work
   machine's own guidance comes first (§5.3).
6. **The always-on host should be a personal Linux box or a Mac mini.** On Linux that's a systemd
   user unit with lingering; on macOS a LaunchAgent wrapped in `caffeinate`, plus `pmset` settings
   and the FileVault caveat. A host without a systemd user manager (Amazon Linux 2) also
   works: a system unit via `sudo`, or a cron watchdog without it (§4).
7. **Idle cost, measured on the dev stack: 563 MB RSS** (server 373 MB plus supervisor 190 MB) and
   under 1% of one core, averaged over 17 hours (§4.6).
8. **Cut from the first run:** Codex Bots, apps and Executor, ntfy, routines, the intro model call,
   the sandbox-from-source path, git, pnpm, the submodule and the build (§6).
9. **The v0.4 plan: about 33 to 46 engineer-days in ten milestones**, with a critical path of 16 to
   22 days. Packaging, setup and the one-origin URL are on it; the service runs beside it, and
   macOS bring-up needs a real Mac (§7).
10. **Decisions for the owner** (§8): whether the first phone gets owner powers (recommendation:
    no, setup creates a first Bot instead); the shape of the custom-origin provider and who checks
    the owner there; whether to trust prebuilt
    sandbox tools; the one-origin change; and when to take up doc 20's Funnel public link.

---

## 1. Reuse from T3 Code first

| Piece | What T3 has | Use as-is? | What OpenBots does | Why |
| --- | --- | --- | --- | --- |
| The server | npm `t3` with a per-platform single executable | **Yes**, already | Keep. The release package depends on the exact pin. | Unmodified server, lockstep (PLAN "Runtime decision"). |
| Pairing codes, sessions | `t3 auth pairing create`, `auth session issue/list/revoke` | **Yes**, already | Keep (`mintPairing`, `sessions`, `token`). | It's T3's own auth store. |
| QR code | `@t3tools/shared/qrCode` (encoder) and `renderTerminalQrCode` in `apps/server/src/startupAccess.ts` (about 20 lines) | Encoder **yes** (bot-web already uses it through the adapter); terminal renderer **copy** | Launcher prints a terminal QR through the adapter's `shared/qrCode` and a copied renderer (record it in `SYNC.md`). | The renderer lives in `apps/server`, not in a package we may import. |
| Provider probes | Provider status (installed, authenticated, models), `refreshProviders` | **Yes**, already | `openbots setup` reads the same probe that Get ready shows. | One truth for "signed in". |
| Provider installers | `NATIVE_INSTALL_COMMANDS` in `providerReadiness.logic.ts`: `curl -fsSL https://claude.ai/install.sh \| bash`, `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` | **Yes**, the same commands | Setup offers them (it asks first). | The vendors' installers keep their own updaters working. |
| Provider sign-in | `claude auth login`, `codex login`, run with the instance's environment; the welcome wizard opens an agent terminal bound to that instance | Commands **yes**; agent terminal **yes**, later | Setup runs `CLAUDE_CONFIG_DIR=<state>/claude-bots claude auth login` in its own terminal. Later, Get ready's "Sign in here" can reuse the server's instance-bound terminal (`terminal:operate`, computer browser only). | Claude's own flow, with no secret handling of ours. |
| Service install | `t3 service install/status/restart/uninstall` (`cloud/bootService.ts`): systemd user unit plus `loginctl enable-linger`, launchd LaunchAgent, a problem vocabulary (`linger-disabled`, `user-manager-unavailable`, …) | **No. Copy the renderers and probes.** | `openbots service install` writes `openbots.service` / `dev.openbots.service.plist`, running `openbots run`. | It's hard-wired to `~/.config/systemd/user/t3code.service` and `com.t3tools.t3code.service`, so it would overwrite the user's own T3 service. It runs T3's `__service-launcher`, not our supervisor. And it can't work on Amazon Linux 2, where `user@.service` doesn't exist (**measured**). |
| Installer script | `scripts/install.sh`: staging dir, `SHA256SUMS`, `.install-complete`, `versions/<v>`, a symlink in `~/.local/bin`, a PATH hint | **No. Copy the shape.** | `install.sh` provisions Node if needed, then runs the same `openbots setup`. | It installs `t3` into `~/.t3`, the user's T3 home. |
| Update, uninstall | `t3 update` (asks before a restart, `--yes`, channels, pins), `t3 uninstall` (lists, asks once, keeps userdata) | **No. Copy the UX.** | `openbots update`, `openbots uninstall` (§3.6, §3.7). | They manage T3's own versions in `~/.t3`. OpenBots must move the T3 pin only with an OpenBots release. |
| Admin setup step | `sudo t3 browser setup`: without sudo it reports what it would change | **Copy the pattern** | `sudo openbots sandbox setup` (bubblewrap, socat, Ubuntu's AppArmor) | The same need: one root step, explained first. |
| Tailscale | `t3 serve --tailscale-serve`, `t3 pair --tailscale`, `@t3tools/tailscale` | **No** | Keep `openbots remote …` (already built, behind the gate) | T3's maps its server straight to `:443`. OpenBots must never expose the server without the gate (phone-loop R1). |
| T3 Connect | A managed Cloudflare Tunnel (`cloudflared`, `ManagedEndpointRuntime.ts`) behind a T3 account, for T3's web and mobile apps | **No** | See §5.3 | It exposes the raw server to T3's clients, skipping the gate and the approval checks (README "Can I use the chat server's own web page?"). TLS ends at Cloudflare's edge, and it needs a T3 account in front of users (PLAN "T3 is internal"). |
| Supervisor | T3's service launcher (version handoff) | **No** | Keep ours | Ours is the product: the control API, the web app, the remote gate, pushes, limits, handoffs, the sweep. |
| Phone pairing | T3's pairing grants T3's standard client scopes | **No** | Keep the launcher's device codes | Phones get narrow scopes and device tokens (phone-loop §7.6). |

So the new pieces are packaging, setup, `run` and service management written in our launcher's
style, and the one-origin router. Everything else either exists or is a copy of T3's pattern.

---

## 2. Today's path, from nothing to a Bot replying on the phone off Wi-Fi

### 2.1 Host A: a personal Linux box with sudo, where Tailscale is allowed (Ubuntu 24.04 as the example)

Times are estimates, except where FOUNDATION.md measured them.

| # | Step | Commands, prompts | Time | Where a newcomer gets stuck |
| --- | --- | --- | --- | --- |
| 1 | Node 24.13.1 or newer | nvm, NodeSource or similar | 3–5 min | **S1** Ubuntu's own `nodejs` is too old; the README says 24, `package.json` says `>=22.16`. |
| 2 | Claude Code | `curl -fsSL https://claude.ai/install.sh \| bash` | 1 min | |
| 3 | The sandbox tools | `sudo apt install bubblewrap socat` | 1 min | **S2** The README asks for bubblewrap 0.10+. Ubuntu 24.04 ships 0.9.0 and Debian 12 ships 0.8.0 (**verify**). The launcher doesn't enforce a version, and nobody recorded why 0.10 is needed. Ubuntu 24.04 also restricts user namespaces through AppArmor, so the docs' `unshare -Urn true` check can fail even where the distro's bwrap works (**verify**). |
| 4 | The code | `git clone <url> openbots && cd openbots` | 1 min | **S3** There's no published URL or release; it's a checkout. |
| 5 | Install | `npm run setup` | 4–6 min the first time, about 30 s after that (FOUNDATION "Exact commands") | Downloads from GitHub (the submodule) and npm; it needs git. |
| 6 | Build | `npm run build` | about 1 min | "Warnings during the build are expected" makes failures hard to spot. |
| 7 | The command | `npm run install-cli`, then add `~/.local/bin` to PATH and open a new shell | 1–3 min | **S4** PATH. |
| 8 | Start | `openbots start` | about 1 min the first time (it copies a 300 MB runtime) | Prints a secret link. |
| 9 | Pair this browser | Open the link within 15 minutes, on this machine. Headless: first `ssh -N -L 5174:… -L 4773:… -L 4779:… host` | 1–3 min | **S5** Three forwarded ports on a headless box; the link expires; "treat it as a password". |
| 10 | Get ready › **Set up** | click | 30 s | One more step that only the browser can do. |
| 11 | Sign the Bots in | In a terminal: `CLAUDE_CONFIG_DIR=~/.openbots/claude-bots claude`, type `/login`, finish in a browser, quit | 2–3 min | **S6** A second, separate login (by design, `~/.claude` is never read); easy to sign in the wrong config dir. API key or Bedrock users must export variables in "the shell you run start from" and restart. |
| 12 | **Re-check**, read every row | click | 1 min | |
| 13 | First Bot | New Bot › template › Create (a real model call for the intro) | 1–2 min | |
| 14 | Tailscale on the computer | install, `sudo tailscale up`, browser login | 3 min | **S7** A new account and app, twice. |
| 15 | Tailscale on the phone | App Store or Play, log in as the same person | 2–3 min | |
| 16 | Tailnet settings | Admin console: turn on MagicDNS and HTTPS certificates | 2 min | **S8** Hidden settings in a web console. |
| 17 | Operator | `sudo tailscale set --operator=$USER` | 30 s | Only one operator per machine. |
| 18 | Remote on | `openbots remote enable`, read three `tailscale serve` lines, then `openbots remote enable --apply` | 1–2 min (the first certificate can take a minute) | Three ports (443, 8443, 9443); refuses ports that are already mapped. |
| 19 | Access rule | Only if someone else is on the tailnet: paste the printed rule into the policy file | 0–10 min | **S9** Tailnet policy file syntax. |
| 20 | A phone code | `openbots pair --phone` or Settings › Devices › Add a phone | 30 s | |
| 21 | Pair the phone | Scan the QR. On an iPhone: Add to Home Screen first, open it from there, type the code (within 10 minutes) | 2 min | **S10** The iPhone order of steps (Safari's storage isn't the Home Screen app's). |
| 22 | Pushes | Allow notifications when asked | 30 s | |
| 23 | The test | Wi-Fi off, send, get a reply | 1 min | |

**23 steps: about 16 commands and 10 browser, console or phone actions. 35–50 minutes for
someone fluent in these tools; 1–2 hours with a Node or Tailscale detour.**

**Always-on, today:** nothing. `openbots start` detaches, so it survives logout, and the supervisor
restarts a crashed server with backoff (1 s to 30 s). Nothing restarts the supervisor itself or
brings it back after a reboot. FAQ: "Does it work when my computer is off or asleep? No."

### 2.2 Host B: an Amazon Linux 2 host where Tailscale isn't an option (measured on one today)

| Prerequisite | On this host |
| --- | --- |
| OS, C library | Amazon Linux 2, glibc 2.26 (the server needs 2.28; the launcher patches it on its own, FOUNDATION §5) |
| Node | 24.15.0 through a mise-managed build: a wrapper that sets `LD_LIBRARY_PATH` on AL2. Official nodejs.org builds don't run on glibc 2.26. |
| Claude Code | on PATH; Bots reach Bedrock through the variables of the shell that ran `start` |
| bwrap, socat | **missing**. AL2's repositories have no bubblewrap; socat is in the base repository. |
| sudo | **passwordless** (`sudo -n true` exits 0) |
| User namespaces | work (`unshare -Urn true`) |
| systemd | 219, **no user manager**: `systemctl --user` fails ("Failed to get D-Bus connection"), `/usr/lib/systemd/system/user@.service` doesn't exist, `Linger=no`, and `loginctl` has no `--value` |
| tailscale, cloudflared | missing, and assumed not allowed (a managed machine) |

The path differs from host A in three places:

- **Step 3 becomes the build-from-source page**: about 15 commands (gcc, libcap-devel headers from
  an RPM, meson and ninja in a venv, `sha256sum -c`), 15–30 minutes, then `openbots tools record`.
  It's the hardest step for a newcomer (**S2+**).
- **Step 9 always needs the three-port SSH forward** from the laptop.
- **Steps 14–23 can't be done**: `openbots remote enable` needs `tailscale`, and Tailscale isn't
  an option. There's no supported path from the phone. Always-on is also missing: managed hosts
  reboot for patching, and even T3's own `t3 service install` would stop at
  `user-manager-unavailable` on this host.

### 2.3 The stuck points, ranked, and how the target removes each

| # | Stuck point | Severity | Target fix (§3) |
| --- | --- | --- | --- |
| S2, S2+ | bubblewrap and socat: missing, too old, AppArmor, or built from source | High (blocks Bots) | Setup installs the distro packages (it asks before `sudo`). Where there's no package (AL2), it downloads OpenBots' prebuilt, pinned bwrap and socat and records them. It names Ubuntu's AppArmor case and offers `sudo openbots sandbox setup`. |
| no URL | Phone access on a host where Tailscale is blocked | High (blocks the owner) | URL providers, plus one origin (§5). |
| S7, S8, S9 | Tailscale: two installs, admin console settings, the operator, the access rule | High | Setup detects a logged-in Tailscale and runs the mapping itself (one mapping instead of three). It prints the one `sudo` line, links straight to the admin console page, and asks for the rule only when others are on the tailnet. |
| S6 | The Bots' second login | Medium | Setup runs `claude auth login` with the Bots' config dir. It detects API key or Bedrock variables and saves them for the service. |
| S5 | Pairing a browser on a headless host | Medium | The phone pairs with a QR; the laptop uses the remote URL or one `ssh -L` (one origin means one port). |
| S1 | Node | Medium | `install.sh` provisions Node where it can (§3.1). |
| S3, S4 | A checkout instead of a release; PATH | Medium | An npm package and a versioned install; setup fixes PATH or prints the line to add. |
| S10 | The iPhone order of steps | Low | The QR's page detects iOS Safari and shows the order, with the code in large type. |
| — | Nothing keeps it running | High for "always on" | `openbots service install` (§4). |

---

## 3. The target: one command, then a URL and a QR code

### 3.1 What the user types

```sh
npx openbots@latest              # Node 22.18+ on PATH (most dev machines, every Mac with Node)
curl -fsSL https://<openbots-site>/install.sh | sh    # no Node: installs one, then the same setup
```

- `npx openbots` with nothing installed runs `openbots setup`. With an install present, it runs
  that install's `openbots` (like T3's `npx t3@latest` for trying it once). `npm i -g openbots`
  also works. The npm name `openbots` was unclaimed today (`npm view openbots` returns E404,
  **measured**); register it early. `<openbots-site>` is a placeholder for whatever domain (or
  GitHub raw URL) the project uses.
- `install.sh` copies T3's script shape (§1). It finds Node 22.18 or newer, or downloads the
  official Node 24 into `~/.openbots/node/v24.x`, verified against nodejs.org's `SHASUMS256.txt`,
  on macOS and on glibc 2.28 or newer. On an older glibc **without** a usable Node, it stops and
  names a fix (a Node build patched for old glibc, such as a mise-managed one, or a newer OS). A patched Node for that
  case is deferred (§6). Then it runs `openbots setup`.
- Afterwards: `openbots status`, `openbots url`, and everything that exists today.

### 3.2 What the user sees (Ubuntu with Tailscale already on, one `sudo`)

```
$ npx openbots@latest
Need to install the following packages:
openbots@0.4.0
Ok to proceed? (y) y

OpenBots 0.4.0 setup. It asks before anything that needs sudo or signs in.

  ✓ This computer   Ubuntu 24.04 x64, Node 24.13.1, 41 GB free
  ✓ Installed       ~/.openbots/app/0.4.0, command: ~/.local/bin/openbots
  ✓ Ports           server 4773, web app 5174, launcher 4779 (this computer only)

Sandbox: Bots run their commands inside bubblewrap.
  bubblewrap and socat aren't installed. Install them now?
    sudo apt-get install -y bubblewrap socat
  [Y/n] y
  ✓ Sandbox         bubblewrap 0.9.0 and socat 1.8.0 passed the sandbox check

Claude for your Bots. They sign in on their own, apart from your Claude Code.
  ✓ Claude Code     2.1.296 at ~/.local/bin/claude
  ✓ Bots set up     ~/.openbots/claude-bots
  Bots aren't signed in yet. Sign in now? This opens Claude's sign-in. [Y/n] y
    (Claude's own sign-in runs here; finish it in your browser)
  ✓ Signed in       Claude Max (you@example.com)

Keep OpenBots running when you log out and after a restart?
  It installs a user service (systemd) and turns on lingering for your user. [Y/n] y
  ✓ Always on       openbots.service, starts at boot, restarts if it stops

Your phone. Tailscale is on here (box.tail1234.ts.net, logged in as you@example.com).
  Turn on your phone URL? It's private to your tailnet. [Y/n] y
  ✓ Phone URL       https://box.tail1234.ts.net (checked through your tailnet; no Funnel)

A first Bot to talk to? Chief of Staff plans your day; its routines start paused. [Y/n] y
  ✓ Chief of Staff  ready

Done in 4 min 12 s.

  On your phone:   https://box.tail1234.ts.net

      █▀▀▀▀▀█ ▀▄█▄ ▀ █▀▀▀▀▀█
      █ ███ █ ▄▀▀█▄▀ █ ███ █
      █ ▀▀▀ █ █▀▄ ▀█ █ ▀▀▀ █
      ▀▀▀▀▀▀▀ █▄▀ █▄ ▀▀▀▀▀▀▀
      … (the real code is about 33 × 17 characters)

  Scan it with your phone's camera. It pairs one phone, once, until 14:32 (10 minutes).
  iPhone: open it in Safari, Share › Add to Home Screen, open OpenBots from the Home Screen,
  then enter 482 913.

  On this computer: http://127.0.0.1:5174 (opening it in your browser now)

  Later: `openbots status` · `openbots url` (a new phone code) · `openbots help`
```

**One command and five Y/n prompts (sandbox, sign-in, service, phone URL, first Bot), each with a
safe default. About 4–6 minutes on host A** (estimate: npm downloads the package and the server's
platform package, about 100 MB compressed, **verify**). After that, the phone takes about a minute.

`openbots setup --yes` answers every question with its default, and the `--no-*` flags turn each
one off (`--no-service`, `--url none`, `--no-first-bot`, `--no-sign-in`). Run without a terminal
(`--yes` implied), setup never signs in and never runs `sudo`: it prints those steps as "next" lines.

### 3.3 The same command on an Amazon Linux 2 host without Tailscale

```
$ npx openbots@latest
OpenBots 0.4.0 setup. It asks before anything that needs sudo or signs in.

  ✓ This computer   Amazon Linux 2 x64, Node 24.15.0
  ✓ Server          compatible C library prepared (this OS's is older; about 7 MB, checked by sha256)
  ✓ Installed       ~/.openbots/app/0.4.0, command: ~/.local/bin/openbots

Sandbox: Bots run their commands inside bubblewrap.
  This OS has no bubblewrap package. Download OpenBots' build (bubblewrap 0.11.0 and socat
  1.8.0, 1.9 MB, sha256 pinned in this release)? [Y/n] y
  ✓ Sandbox         passed the sandbox check (~/.openbots/tools/bin)

Claude for your Bots.
  ✓ Claude Code     ~/.local/bin/claude
  ✓ Signed in       Amazon Bedrock (us-west-2, profile from this shell). The service will use the
                    same settings: CLAUDE_CODE_USE_BEDROCK, AWS_REGION, AWS_PROFILE (saved to
                    ~/.openbots/config/service.env; no secrets).

Keep OpenBots running after you log out and after a restart?
  This OS has no per-user services. Install a system service that runs as you?
    sudo tee /etc/systemd/system/openbots-sam.service   (shown: openbots service show)
    sudo systemctl enable --now openbots-sam.service
  [Y/n] y
  ✓ Always on       openbots-sam.service

Your phone. Tailscale isn't available here.
  No private URL is set up. On a work machine, check your company's guidance first; then
  `openbots url set custom` (§5.3). Meanwhile, from your laptop:
  ssh -N -L 4778:127.0.0.1:4778 <this host>
…
```

Assumptions to check in M0: that a custom origin's edge proxies the gate's requests and WebSockets
unchanged on one origin (§5.4), and what PWA install and Web Push do behind its sign-in.

### 3.4 What `openbots setup` does, in order

Each step can be run again; setup checks before it changes anything, so running it twice repairs
instead of duplicating. `openbots setup --check` only reports.

1. **Install itself.** Copy the package from the npx cache into
   `~/.openbots/app/versions/<version>/`. Install the exact server package there with the same
   install-or-skip logic as `scripts/setup.mjs` `installLauncher`, never a second `npm install` on
   top of an existing tree (FOUNDATION §4). Point `~/.openbots/app/current` at it and link
   `~/.local/bin/openbots` to `current/bin/openbots` (the `install-cli` rule: never replace a file
   it didn't write). If `~/.local/bin` isn't on PATH, add it to the shell's rc file after asking,
   or print the line.
2. **Preflight**, before anything starts: OS, arch, Node, disk, the existing isolation checks
   (`assertIsolated`: refuse `~/.t3`, refuse ports 3773 and 3774), and ports. On a shared host,
   taken default ports are replaced by a per-user block (§4.8) and recorded in `run/ports.json`,
   as `start` does today.
3. **Sandbox** (Linux):
   - Probe on the Bots' built PATH (`sandbox.mjs` `botsPath`) with the existing trial, which is
     more than a `command -v`.
   - Missing, and sudo works: offer the distro's packages (`apt-get`, `dnf`, `yum`, `zypper`,
     `pacman`).
   - No package for this OS (AL2), or no sudo: offer OpenBots' prebuilt bwrap and socat (M5),
     downloaded, checked against this release's sha256, then `openbots tools record`.
   - Ubuntu's AppArmor refusing an unprofiled bwrap: say so and offer `sudo openbots sandbox setup`.
   - User namespaces off: say what that means (Bots don't start, apps stay read-only) and stop at
     the opt-out question.
4. **Providers**:
   - `claude` not on PATH: offer Claude's installer (T3's command, §1).
   - Then **Set up without a browser**: the launcher writes the Bots' config dir as
     `ensureBotsProvider` does now, and registers the `claude-bots` instance in the server's
     `settings.json` before start (`writeT3Settings` already owns that file and writes the
     built-in instances off).
   - Start the server and read the instance's probe.
   - Signed in: done. If not:
     - API key, Bedrock or Vertex variables in this shell: show their names and offer to save them
       for the service (§3.5; an API key only if the user says yes, 0600).
     - Otherwise run `CLAUDE_CONFIG_DIR=<state>/claude-bots claude auth login` in the foreground.
       It's Claude's own flow: a browser on a desktop, or a URL and a code over SSH. Then probe
       again.
   - Codex: offered only when `codex` is found, and "later" is the default.
5. **Service** (§4.1): render the unit or plist, show it with `openbots service show`, install it,
   start it, and wait until healthy (the existing `waitForStart` checks, with the server's socket
   held by our process group).
6. **URL** (§5.5): pick the first available provider: Tailscale logged in, then a custom origin
   (only with `--url custom`, §8 Q8), then none. Run the existing enable flow with its self-test. "None" leaves the computer-only URL
   and tells you how to add one later.
7. **First Bot**: offer to create one from a template with routines paused, no apps, and the intro
   skipped. Creating Bots is computer-only (remote-access.md), so a phone-first owner would
   otherwise reach an empty roster. It needs a small `openbots bots create --template <id>` in the
   launcher, built on the adapter's script client, which already has `withRoutinesSession`.
8. **Finish**: mint a phone code (the existing `/v1/devices/codes`, 10 minutes, one use), print
   the URL, the QR (the phone link `…/pair/phone#code=…`) and the short code. On a desktop session,
   open the computer's pairing link in its browser (as `t3` opens its web app); otherwise print an
   `ssh -L` line for one port (§5.4).

### 3.5 Files written

| Path | What | Mode |
| --- | --- | --- |
| `~/.openbots/app/versions/<v>/` | the package: launcher, bundled kit, web app `dist/`, `node_modules/t3` and its platform package | read-only after install (0555 dirs) |
| `~/.openbots/app/current` | symlink to the active version | |
| `~/.local/bin/openbots` | symlink to `current/bin/openbots` | |
| `~/.openbots/node/v24.x/` | only when `install.sh` provisioned Node | |
| `~/.openbots/config/install.json` | `{ version, previous, channel, installedAt, service: "systemd-user"\|"systemd-system"\|"launchd"\|"cron"\|"none", url: "tailscale-serve"\|"custom"\|"none", nodePath }` | 0600 |
| `~/.openbots/config/service.env` | what the service runs with: `PATH` (built, as `botsPath` builds the Bots' PATH: node's dir, claude's dir, `tailscale`, system dirs) and the provider variables setup was told to keep (`CLAUDE_CODE_USE_BEDROCK`, `AWS_REGION`, `AWS_PROFILE`, `AWS_CONFIG_FILE`; `ANTHROPIC_API_KEY` only with a yes) | 0600, denied to Bots like the rest of `config/` |
| `~/.config/systemd/user/openbots.service` | Linux with a user manager (§4.1), plus `loginctl enable-linger` | 0644 |
| `/etc/systemd/system/openbots-<user>.service` | Linux without one, with sudo (AL2) | root 0644 |
| crontab lines tagged `# openbots` | Linux without a user manager or sudo | |
| `~/Library/LaunchAgents/dev.openbots.service.plist` | macOS (the label's domain is a placeholder) | 0644 |
| `~/.openbots/tools/bin/{bwrap,socat}`, `tools/sandbox-tools.json` | prebuilt tools only (existing layout) | 0555, 0444 |
| `~/.openbots/claude-bots/` | the Bots' Claude config and login (existing) | 0700 |
| `~/.openbots/control/remote.json` | the URL provider's record (existing; gains `"custom"` and `"origin": "single"`) | 0600 |
| `~/.openbots/logs/service.log` (+ `.1`, `.2`) | the service's stdout and stderr; rotated (§4.3) | 0600 |
| Tailscale's own Serve config | one mapping `https:443 → 127.0.0.1:<router port>` | Tailscale's |

The installed copy must be write-denied to Bots like the checkout is today. `control/config.mjs`
lists `REPO_ROOT/apps/openbots` among `launcherDirs`; it gains `~/.openbots/app`, and the bots
settings deny writes there (a Bot that could write the launcher's code would own the next start).

### 3.6 `openbots status` and `openbots url`

```
$ openbots status
OpenBots 0.4.0 is running. Always on: user service, starts at boot.
  Phone URL       https://box.tail1234.ts.net (Tailscale, your tailnet only; checked 4 min ago)
  This computer   http://127.0.0.1:5174
  Bots            3, signed in (Claude Max) · sandbox on (bubblewrap 0.9.0)
  Up              3 days 4 h · server restarts 0 · memory 610 MB
  Sleep           this Mac won't sleep while OpenBots runs        (macOS only)
  Data            ~/.openbots · logs: openbots logs · 2 phones (openbots devices)
  Update          0.4.1 is out: openbots update                    (only when there is one)
```

When something is wrong, `status` leads with it and its fix, using T3's problem style (§1):
`linger is off: OpenBots stops when you log out. Run: sudo loginctl enable-linger "$(id -un)"`,
or `Phone URL is off: the custom origin's command exited. Run: openbots url check`. `status --json` gains
`service`, `url` and `update`. Today's `status` lines stay underneath, so nothing depends on their
order changing.

```
$ openbots url
https://box.tail1234.ts.net
[QR]
Scan it with your phone's camera: it pairs one phone, once, until 14:32. Code: 482 913.

$ openbots url --plain        # just the URL, no code: for scripts and agents (SETUP_PROMPT's guardrail)
$ openbots url set tailscale | custom | none         # = remote enable / off, with the provider
$ openbots url check                                 # = remote check
```

`openbots remote …` and `openbots pair --phone` keep working as aliases.

### 3.7 Updates

- `openbots update [<version>] [--channel stable|next] [--yes]` downloads the release
  (`npm pack openbots@<v>`, checked against the npm registry's integrity hash), installs it into
  `versions/<v>/` beside the current one, runs that version's `setup --check`, and asks before
  switching: "Restarting stops replies that are in progress and reconnects phones. Restart now?"
  (T3's `update` wording, §1). Then it switches `current`, restarts the service, waits until
  healthy, and **rolls back** to `previous` if the new one doesn't come up within 2 minutes. It
  keeps two versions.
- The server pin moves only inside an OpenBots release (the lockstep stays), so `update` never
  calls `t3 update`.
- No auto-update in v0.4. The supervisor checks the registry once a day, only when
  `install.json` allows it (on by default, one GET with no identifiers). It shows "Update ready"
  in `status` and Settings and can push it.
- Data migrations stay as they are now (each start migrates what it owns, e.g. `migrateServerLog`).
  A version that can't read newer state refuses to start, and says which version can.
- A checkout (contributors) keeps `git pull && npm run setup && npm run build && openbots restart`.

### 3.8 What has to change in the code

1. **Packaging (the largest gap).** The launcher imports TypeScript from the checkout at runtime:
   `limits/kit.mjs` (bot-kit `limits`, `routines/outcome`, `routines/clock`, `bots/refresh`, and the
   adapter's `script.ts`), `handoffWorker.mjs` (`delivery.ts`), `rulesAnswerer.mjs` (`policy.ts`),
   `ruleDestination.mjs`, `handoffs.mjs`, and Executor's `connectors-mcp/src/cli.ts`, all through
   `REPO_ROOT`. The adapter's modules pull in `@t3tools/client-runtime` from the overlay. A
   `scripts/pack.mjs` bundles each entry with the toolchain we already have (Vite's Rolldown via
   `vp`) into `apps/openbots/dist/kit/*.mjs`, with node built-ins external. `paths.mjs` resolves
   `KIT_ROOT`: `dist/kit` when present, the checkout otherwise. The web root defaults to the
   package's `web/` instead of `REPO_ROOT/apps/bot-web/dist`. The package leaves out the fake agent
   and the dev-only code paths (`fakeAgentPath`, `devBotWebDirs`), and drops source maps from the
   web app. The import boundary still holds: only the adapter imports `@t3tools/*`, and the bundle
   is an artifact of it.
2. **`openbots run`**: the supervisor in the foreground, without the detach. It writes the same
   pidfile and `state.json`, so `status`, `pair` and `logs` don't change. `start`, `stop` and
   `restart` act through the service manager when a service is installed (`systemctl --user
   start|stop|restart openbots`, `launchctl kickstart -k` or `bootout`). Otherwise they keep today's
   detached path. A stop through the service manager has to stick (no `Restart=always` fighting it).
3. **Supervisor exits after repeated uncaught errors** (PLAN backlog "Launcher"), so the service
   manager restarts a broken supervisor instead of one that ignores its errors. **Log rotation**
   (§4.3).
4. **Set up in the launcher** (setup step 4), so a CLI install doesn't need a browser to click Set
   up. bot-web's Set up keeps working and becomes a no-op on an install that's already set up.
5. **The QR** in the launcher (§1) and `openbots url`.
6. **The one-origin router** (§5.4), behind a security review.
7. **`openbots bots create --template`** (setup step 7).
8. Runtime copy: an installed version dir is already immutable, so the server can run from
   `versions/<v>/node_modules/@t3code/…` without the 300 MB copy into `runtime/`. The copy stays
   for patched binaries (old glibc) and for checkouts.

---

## 4. Always-on

### 4.1 The service, per platform

The same renderers for every platform, copied from T3's `renderBootServiceUnit` and
`renderBootServicePlist` and renamed. `ExecStart` runs the installed Node on `current/bin/openbots
run`.

**Linux with a user manager** (most distros; T3's path): `~/.config/systemd/user/openbots.service`

```ini
[Unit]
Description=OpenBots
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
Type=simple
WorkingDirectory=%h
EnvironmentFile=%h/.openbots/config/service.env
ExecStart=/home/sam/.openbots/node/v24.13.1/bin/node /home/sam/.openbots/app/current/bin/openbots.mjs run
KillMode=mixed
TimeoutStopSec=30
Restart=always
RestartSec=5
OOMPolicy=continue
StandardOutput=append:/home/sam/.openbots/logs/service.log
StandardError=append:/home/sam/.openbots/logs/service.log

[Install]
WantedBy=default.target
```

Then `systemctl --user daemon-reload && systemctl --user enable --now openbots`. Lingering works
the way T3 does it: probe `loginctl show-user`, try `loginctl enable-linger --no-ask-password`, and
if that needs an administrator, print `sudo loginctl enable-linger "$(id -un)"` and ask before
running it. `KillMode=mixed` lets the supervisor stop the server cleanly before systemd cleans up
the cgroup. T3's agent-scope settings (`CPUWeight`, `ManagedOOMPreference`) are left out until we
measure that we need them.

**Linux without a user manager** (Amazon Linux 2, systemd 219, **measured**):

- With sudo: `/etc/systemd/system/openbots-<user>.service`, the same unit plus `User=<user>`,
  `Environment=HOME=<home>`, and absolute paths instead of `%h`. Drop `OOMPolicy` (unknown to 219:
  harmless, but it logs a warning). Setup shows the unit and the two sudo commands, and asks.
- Without sudo: cron, which is best effort.
  ```
  @reboot $HOME/.local/bin/openbots start --quiet >> $HOME/.openbots/logs/service.log 2>&1   # openbots
  */5 * * * * $HOME/.local/bin/openbots start --if-stopped --quiet >> $HOME/.openbots/logs/service.log 2>&1   # openbots
  ```
  A supervisor that dies comes back within 5 minutes. `status` says "always on: cron (restarts
  within 5 minutes)".
- Either way, a reboot or patching window costs the routines due during it (§4.5).

**macOS** (LaunchAgent, from T3's plist: `RunAtLoad`, `KeepAlive`, `ThrottleInterval 5`,
`ExitTimeOut 90`, `ProcessType Interactive`, the PATH baked in, stdout and stderr to
`service.log`). One addition: `ProgramArguments` starts with `/usr/bin/caffeinate -i -s --`, so the
Mac doesn't idle-sleep while OpenBots runs (§4.5). Install with
`launchctl bootstrap gui/$(id -u) <plist>`. A LaunchAgent runs only while you're logged in at the
Mac (T3's background-service.md says the same).

`openbots service install | status | show | restart | uninstall` manages it directly. `setup` and
`uninstall` call these.

### 4.2 Restart on crash and at boot

| Failure | Today | v0.4 |
| --- | --- | --- |
| The server crashes | the supervisor restarts it, 1 s to 30 s backoff | the same |
| The supervisor crashes or hangs on errors | down until someone runs `start` | the service restarts it after 5 s (5 tries in 5 minutes, then systemd stops and `status` says so). Cron: within 5 minutes. |
| Reboot | down | starts at boot (systemd plus linger, or a system unit), at login (macOS), or `@reboot` (cron) |
| Logout | stays up (detached) | stays up (linger or system unit). macOS: a LaunchAgent stops at logout, so keep the Mac logged in (§4.5). |
| Port taken by another program at boot | `start` refuses and names it | the same. The service retries every 5 s within its start limit and `status` names the holder. |

### 4.3 Logs

Today `supervisor.log` and `server.log` grow without limit: the supervisor opens them in append
mode. The dev stack's logs are 476 KB after days (**measured**), but an always-on install with
routines will grow. v0.4 changes:

- The supervisor rotates `supervisor.log`, `server.log` and `service.log` at 10 MB, keeping 2 old
  copies, at start and every hour (copy-truncate for the server's file, which it doesn't own).
  The copy reads the live file until a read comes back empty and truncates it at once, so lines
  written while it copies are kept: the bulk a chunk at a time up to twice the file, then one last
  pass that keeps the thread (at most one chunk more past wherever the bulk stopped) and the
  truncate. Only a line written between the last read and the truncate can be lost. Measured under
  a stress writer (400,000 numbered 100-byte lines, rotation at 200 KB tried every 2 ms, about 95
  rotations, load about 22 on a busy 48-core host, six runs each, alternating): 83 to 125 lines lost
  in all, about 1 a rotation; 912 to 2,073 when the last pass shared the bulk's bound (it then
  copied nothing once a writer had outpaced the bulk), the same as with no last pass at all
  (949 to 20,527, five runs); a plain copy then truncate lost 7,663 to 8,956. Closing that gap needs every writer
  to reopen its file, and the service manager's and the server's descriptors never do.
- The existing redaction stays the only way logs are shown (`openbots logs`). The server prints its
  startup secrets into its log (FOUNDATION "Known fragility"), so rotation must keep 0600 on every
  copy.
- `openbots logs --service` adds `service.log`. On systemd, `journalctl --user -u openbots` holds
  only start and stop events, since output goes to the file, as T3 does it.

### 4.4 Updates while always on

`openbots update` (§3.7) restarts the service once, after asking. Routines due during the restart
are delayed by seconds, not missed (the 10-minute grace, FOUNDATION §14). A failed update rolls
back by itself. The daily check never installs anything.

### 4.5 Sleep, especially on a Mac mini

A routine slot that's more than 10 minutes late is skipped and shows as Missed (FOUNDATION §14,
`MISSED_FIXED_TIME_GRACE_MS`). Sleep therefore costs routines directly, and a sleeping host can't
answer the phone.

- **macOS, from OpenBots itself:** the `caffeinate -i -s` wrapper holds "prevent idle system sleep"
  for as long as OpenBots runs. `-s` only works on AC power, which a Mac mini always is. It doesn't
  stop a sleep you ask for, a closed laptop lid, or a sleep forced by low battery. `status` reads
  `pmset -g assertions` and says whether the hold is in place.
- **macOS, guidance setup prints once** (it changes none of it):
  - System Settings › Energy: "Prevent automatic sleeping when the display is off" on, "Wake for
    network access" on, "Start up automatically after a power failure" on.
  - Or in one line: `sudo pmset -a sleep 0 womp 1 autorestart 1` (and `displaysleep 10` is fine).
  - After a power failure, a Mac with FileVault on waits at the unlock screen. No user logs in, so
    the LaunchAgent doesn't start until someone unlocks it (newer macOS versions may allow unlocking
    over SSH, **verify**). Without FileVault, automatic login brings OpenBots back. This is the
    user's security trade-off; setup states it and doesn't choose for them.
  - The Bots' Claude login lives in the login keychain, which is unlocked while you're logged in.
    Over SSH only, the keychain may be locked (**verify** in M8).
- **Linux:** servers don't sleep. A desktop distro running GNOME may suspend on idle:
  `status` warns when `systemctl is-enabled sleep.target` isn't masked and a GNOME session is
  present, and points to `sudo systemctl mask sleep.target suspend.target`.
- **A laptop** is "on while it's open". `status` says so instead of claiming always on.

### 4.6 Resource use while idle

**Measured** on the dev stack (`ps`, process group of the supervisor, up 17 h, no Bot session
open): **563 MB RSS** (server 373 MB, supervisor 190 MB) and **0.8% of one core** on average.

- Each Bot that's working, or sits in an open session, adds a `claude` process. Its size wasn't
  measured here; it's likely a few hundred MB (**verify** in M0). Sessions end on their own; the
  limits and session-restart workers don't keep any open.
- Network while idle: the Tailscale re-check every 10 minutes (one local CLI call), the daily
  update check, and pushes only on events.
- Disk: the installed version is about 350 MB (the server's platform package is 300 MB unpacked,
  **measured** in `apps/openbots/node_modules`; the web app's `dist/` is 48 MB with source maps,
  less without). Two versions are kept, plus `~/.openbots` data. That's down from about 1.8 GB for a
  checkout, and it avoids the second 300 MB runtime copy (§3.8 item 8).
- A small host (2 GB RAM) can run it; 4 GB is comfortable with two working Bots (estimate).

### 4.7 Credentials while nobody's watching

- **A Claude plan login** (OAuth in the Bots' config dir) refreshes by itself. It's the best fit
  for always on.
- **An API key** saved in `service.env`: it works until revoked. It's a secret at rest in a 0600
  file that Bots are denied. Setup says that before saving it.
- **Short-lived cloud credentials** (Bedrock through an SSO-backed AWS profile, for example): they
  last only as long as the sign-in session (**verify** on the host). After that, Bots fail. A push
  already goes out when "a Bot ran into an error". v0.4 adds a specific readiness line and push:
  "Bots can't reach the model. Sign in again on the computer." So such a host is "always on with a
  periodic sign-in", and the docs say exactly that.
- The service doesn't inherit your shell, which is why setup saves the variables it was told to
  keep in `service.env` and builds `PATH` explicitly. Today, by contrast, `start` reads "the shell
  you ran `openbots start` from" (README).

### 4.8 Several people on one shared host

- **State is per user already** (`~/.openbots`, 0700) and so is the service (a user unit, or
  `openbots-<user>.service`).
- **Ports collide**: everyone defaults to 4773, 5174 and 4779. Today the second person's `start`
  refuses and names the holder. v0.4 setup picks a per-user block when the defaults are taken:
  `base = 20000 + (uid mod 2000) × 8`, giving server `base`, web `base+1`, launcher `base+2`, gate
  `base+3`, router `base+4`. It skips reserved ports (3773, 3774, 4312, 4399) and anything busy,
  and records the choice in `ports.json`. The port-squatter guard (`listener.mjs`, `serverGuard.mjs`)
  already keeps credentials away from another user's listener.
- **Loopback ports are visible to every local user.** Nothing on them works without a bearer or a
  device token, the launcher API proves it's ours (the challenge), and pairing checks who holds each
  port. That's unchanged and already reviewed.
- **Tailscale is per machine, not per user.** There's one node name and one Serve config, and
  `tailscale set --operator` takes **one** user. A second person on the same host needs sudo for
  Serve and different ports (`--ports`), and the owner check then tells them apart by tailnet
  login. Setup detects an operator who isn't you and says so. On shared hosts, prefer a per-user
  provider (a custom origin, §5.3).
- **Sandbox tools** are per user (`~/.openbots/tools`), or the system's.

### 4.9 The sandbox on each platform

- **Linux**: bubblewrap and socat are required. Setup installs or downloads them (§3.4 step 3).
  **Prebuilt tools (M5)**: CI builds bubblewrap from the upstream tarball, pinned by the sha256 that
  sandbox-without-root.md already uses, and socat from its upstream release, both on a glibc 2.17
  builder (manylinux2014, for example). The bubblewrap built on this host links only
  `libcap.so.2` and glibc 2.16 symbols (FOUNDATION §5a), so the result runs on AL2 and newer. A
  static musl build is the alternative if `libcap` varies. CI publishes them with `SHA256SUMS` and
  build provenance, and each OpenBots release pins their hashes. The trust moves from "you checked
  the tarball yourself" to "you trust this OpenBots release", which you already do by running it.
  The launcher's trial and its sha256 pin still apply.
- **The 0.10 floor**: decide in M0 by running the trial and `verify:bots-offline` against
  Ubuntu 24.04's and Debian 12's packaged bwrap. Then either enforce a floor in code with a recorded
  reason, or drop it from the README.
- **macOS**: Claude Code's built-in sandbox, untested, and readiness doesn't check it today (README
  "Requirements"). Before we tell anyone a Mac mini is the best always-on host, M8 adds a macOS
  trial: a sandboxed command can write in the Bot folder, can't write outside it, can't read a
  planted secret, and the Bots' rules bind. That's the macOS half of `verify:bots-offline`, and
  readiness gets a real "Sandbox" row there. The known macOS gaps (phone file access limited,
  phone-loop's fd-safe writes) stay as documented.

---

## 5. The URL

### 5.1 What it must be

- **HTTPS with a stable name**: needed for the installable app, Web Push, and a QR or bookmark that
  keeps working.
- **An identity gate in front of ours**: only the owner's devices reach it at all. OpenBots'
  device tokens, the gate and the scopes stay behind it (phone-loop §7).
- No inbound port and no router change; it works on cellular.
- TLS ends at the owner's own machines, or at infrastructure the owner already trusts with this
  host (the employer's, on a work machine). Never at a third party that sees chats in plaintext:
  that's the existing rule for Cloudflare and Funnel (remote-access.md, "Not Tailscale?").
- A self-test through the public name before it's announced, and a watch for drift (the existing
  `remote enable` and 10-minute re-checks).

### 5.2 Reconciled with doc 20

Doc 20 (`docs/research/20-anywhere-url.md` §0, §6) ranks:

1. Tailscale Serve, with its steps cut and the phone QR printed in the terminal;
2. an opt-in **public link** on Tailscale Funnel, behind an OpenBots front door with one origin
   and an entry cookie only a paired phone holds (owner decision, then Fable and security rounds);
3. Cloudflare Tunnel plus Access as a fallback, with explicit consent that Cloudflare reads
   everything.

It rejects T3 Connect, ngrok, Funnel without the entry check, and a relay of our own. On a
company-managed machine it says to ask first, and that SSH stays the path.

This design adopts that ranking:

- **Setup step 6 is doc 20's option 1.** It folds every Tailscale step into setup and ends on the
  terminal QR (§5.5).
- **The front door (§5.4) is the same piece doc 20 option 2 needs.** It's built in v0.4 because
  the custom origin and the one-QR flow need it too. Option 2's entry cookie and the Funnel provider wait for
  the owner's yes.
- **One addition for hosts where Tailscale isn't an option.** A generic custom HTTPS origin
  (§5.3) lets the owner plug in an identity-gated edge they already trust, ideally with TLS ending
  at infrastructure that already runs the host. Doc 20's "ask first" still applies on a work
  machine: an agent control surface is more than a demo page.

### 5.3 Providers

| Provider | When setup offers it | Identity gate | TLS ends at | Status |
| --- | --- | --- | --- | --- |
| **Tailscale Serve** | `tailscale status` says logged in | tailnet membership, then the owner check (WhoIs), the ACL rule | this machine | **default**; built, offline e2e, real-tailnet checklist (phone-loop §10.4) |
| **Custom HTTPS origin** | only with `url set custom` and a command the owner supplies | the edge's own sign-in on every request, plus our device tokens | the owner's chosen edge | **new**; needs the front door (§5.4), the M0 spike, and a security check |
| Tailscale Funnel public link | only after `url set public`, once the owner says yes | OpenBots' entry cookie at the front door (doc 20 option 2) | this machine | **later**: owner decision, design doc, reviews |
| Cloudflare Tunnel + Access | only on request, with a consent step | Cloudflare Access, its JWT verified by the gate | Cloudflare's edge | **fallback** (doc 20 option 3), not in v0.4 |
| T3 Connect | never | T3 account | Cloudflare's edge | not reusable (§1, doc 20 §3) |
| ngrok, Funnel without our check | never | none, or a third party's | a third party | refused |
| SSH forward | the hint for a computer browser | SSH login | n/a (loopback) | documented, computer only |

The custom origin in detail: `openbots url set custom --origin https://… --command '…'` names
the public origin and a long-running command that publishes the router's port there, owner-only
(phone-loop §13 Q12, `provider` in `remote.json`). **The supervisor runs the command as a child**
(like Executor's sidecar), so it knows the exact arguments and restarts it with backoff. The
self-test runs through the public name the same way Tailscale's does, minus the owner WhoIs: the
launcher can't see the edge's identity unless the edge passes a signed header we can verify. §8
records who checks the owner here. When the command exits or its self-test fails, the supervisor
marks the URL off, pushes once, and retries every 10 minutes.

### 5.4 One origin (doc 20's "front door"): the change that makes "one URL" true

Doc 20 option 2 checked the same split independently and found no collision with bot-web's
routes. The two designs describe one component; build it once.

Today remote access uses three origins on one name, `https://host` (web), `:8443` (the gate) and
`:9443` (the launcher API), because the server's client builds its URLs from the server origin's
root (phone-loop §7.2). One origin is possible because the three path spaces don't overlap
(**read**: the gate's allowlist in `remote/gate.mjs` plus the control API's routes):

| Path | Goes to |
| --- | --- |
| `/.well-known/t3/*`, `/oauth/token`, `/api/*`, `/ws` | the gate, then the server (unchanged allowlist, canonicalization, owner check) |
| `/v1/*` | the launcher API (unchanged scopes; the master token stays local-only) |
| everything else | the web app's static server (unchanged headers, CSP) |

A new loopback listener, the **router** (`127.0.0.1:4778` by default), dispatches by path to the
existing three. It's the only thing the URL provider maps. On the remote origin `/openbots.json`
names the same origin for the server and the launcher, the CSP's `connect-src` becomes `'self'`
(tighter than today's three origins), and CORS between remote origins goes away.

Why this matters:

1. **"One URL, one QR."** `https://box.tail1234.ts.net/` with nothing else to know, one Serve
   mapping instead of three (fewer port conflicts, S7), and one `ssh -L` port for a laptop.
2. **Cookie-gated edges.** An identity edge such as Cloudflare Access authenticates with a cookie
   per origin. The web app's cross-origin bearer fetches to a second and third URL wouldn't carry
   it, so they'd get a redirect to the sign-in page and fail CORS (**inference; verify in M0**). With one origin, every request is
   same-origin and carries the cookie.
3. **The PWA**: one origin to install, cache and push from.

It needs a security review of its own: the router's dispatch must match the gate's canonicalization
exactly (no `/v1/../api` tricks; the gate already refuses dot segments). The `Host` the gate
forwards stays the remote authority (the server's DPoP check reads it). The launcher API's
"exactly one remote web Origin" rule becomes same-origin. And phones' narrow scopes don't change.
Loopback use from a computer browser keeps its three ports, since nothing changes there.

### 5.5 How the install flow presents the URL

- **Tailscale found, you're the operator**: one question ("Turn on your phone URL? It's private to
  your tailnet."). The self-test runs, then a ✓ with the URL (§3.2).
- **Tailscale found, not the operator**: "One step needs sudo once:
  `sudo tailscale set --operator=$USER`. Run it? [Y/n]".
- **Tailscale found, MagicDNS or HTTPS certificates off**: "Turn on MagicDNS and HTTPS
  certificates for your tailnet here: https://login.tailscale.com/admin/dns, then press Enter." The
  self-test runs again.
- **Others on the tailnet**: "Other people's devices are on your tailnet. They're refused here
  anyway; to keep them off the port, add this rule: …". It doesn't block.
- **A custom origin configured** (`url set custom`): the same self-test, then the URL (§5.3).
- **Neither**: "No private URL is available on this computer yet. Install Tailscale on it and your
  phone (https://tailscale.com/download), then run `openbots url set tailscale`. Until then, use
  this computer's browser: http://127.0.0.1:5174." Setup still finishes, with a QR only for the
  computer link when it's on a desktop.

### 5.6 The phone side

- **QR → pairing.** The camera opens `https://<url>/pair/phone#code=…` (the existing device code:
  one use, 10 minutes, five wrong tries void every open code). Android Chrome pairs and offers
  "Install app".
- **iPhone**: Safari and the Home Screen app keep separate storage. So the page detects iOS Safari
  outside standalone mode, says "Share › Add to Home Screen, then open OpenBots there", and shows
  the code in large type to enter in the installed app. That's today's flow (remote-access.md);
  only the presentation changes.
- **Behind a custom origin's sign-in**: pairing should work, since it's ordinary storage. Add to
  Home Screen and Web Push are unknown (**verify** in M0). Without Web Push, ntfy remains the way
  pushes reach that phone; push setup is deferred from the first run anyway (§6).
- **What a phone can't do** stays as it is (remote-access.md). Setup's first Bot keeps a
  phone-first owner from facing an empty roster (§8 Q1).

---

## 6. What to cut or defer to make the first run fast

**Out of the first run** (each still one command or click away afterwards):

- Codex Bots (offered only when `codex` is found; "later" is the default);
- Connect apps and Executor (the npx fetch of Executor, its keys, the read-only default);
- ntfy and push settings (Web Push is offered on the phone when it pairs, as today);
- routines (template routines start paused, as today);
- the Bot's intro model call (setup's first Bot skips it; a first message is the user's choice);
- the `verify:*` suites (contributors only);
- the Tailscale access rule (asked only when others are on the tailnet);
- port flags (picked automatically).

**Gone from the user's path entirely:**

- git, pnpm and corepack, the T3 submodule, the overlay, `npm run build`;
- the glibc toolchain shim (that's for building; the server's runtime patch stays automatic);
- the 1.8 GB checkout;
- the browser-only Set up click;
- the three-port SSH forward.

**Deferred past v0.4:**

- a Node patched for glibc older than 2.28 when no Node exists (such hosts usually bring their own);
- a single-executable OpenBots launcher;
- auto-update;
- signed releases beyond npm's integrity hash plus CI provenance (sigstore attestations come in a
  later release);
- Windows and WSL;
- Intel Macs (the server has no Intel Mac executable either, per T3's install.md);
- Headscale and custom domains;
- several owners on one install (the README's "one owner per install" stands);
- an owner-level phone (§8 Q1);
- Get ready's "Sign in here" through the server's instance-bound terminal (§1; the CLI covers it
  first);
- the macOS fd-safe writes from the phone-loop backlog.

---

## 7. v0.4 milestones

Effort is in engineer-days for one builder, including that milestone's review round and tests
(PLAN's "one review round per branch"). Security-sensitive items carry one extra round.

| # | Milestone | Contents | Effort | Depends on |
| --- | --- | --- | --- | --- |
| M0 | Spikes and measurements | a custom origin on one origin through a hand-made router (WebSocket, DPoP Host, uploads, pairing behind its sign-in, PWA, Web Push); the prebuilt bwrap on AL2, AL2023, Ubuntu 24.04 and Debian 12, plus whether distro bwrap 0.8 and 0.9 pass the trial; the AL2 system unit and a reboot; a `claude` session's idle RSS; short-lived Bedrock credential expiry. A short findings note per item. | 2–3 | — |
| M1 | Release package | `scripts/pack.mjs` (bundled kit, web assets, no fake agent), `KIT_ROOT`/web-root resolution, the versioned install, `npm pack` in CI plus a smoke test that runs the packaged launcher's `start`, `status` and `stop` on a scratch home, the launcher test suite against the bundle, and claiming the npm name | 4–6 | — |
| M2 | `openbots setup` | preflight, ports, Set up in the launcher, sign-in detection and `claude auth login`, `service.env`, the prompts, `--yes`/`--check`/`--no-*`, the output above | 4–5 | M1 |
| M3 | Always on | `openbots run`, `service install/status/show/restart/uninstall` (systemd user plus linger, AL2 system unit, cron fallback, launchd plus caffeinate), `start`/`stop` through the service manager, the supervisor's exit after repeated errors, log rotation | 4–5 | M1 |
| M4 | One origin and the URL | the front door (router; the same piece doc 20 option 2 needs), `/openbots.json` and CSP on one origin, `url` and `url set/check/--plain`, the terminal QR, the Tailscale flow on one mapping, a security review (2 rounds), remote e2e updated | 5–7 | M0, M2 |
| M5 | Sandbox tools | the CI build of bwrap and socat with provenance, setup's download and `tools record`, distro package install, AppArmor detection, `sudo openbots sandbox setup`, a decision on the 0.10 floor | 3–4 | M0 |
| M6 | First Bot from the CLI and phone-first copy | `openbots bots create --template`, the QR page's iOS guidance | 2–3 | M2 |
| M7 | Custom origin provider | the supervised command child, self-test, exit detection and push, readiness copy, a recipe in the docs (§8 Q2) | 3–4 | M0, M4 |
| M8 | macOS bring-up | the sandbox trial and readiness row, LaunchAgent, caffeinate, keychain under the service, a fresh install on a real Mac (Apple Silicon) | 3–5 | M3; **needs a Mac** |
| M9 | `update`, `uninstall`, docs, fresh-install QA | update with rollback, uninstall (§7.1), the README's Install section rewritten around one command, the install guide; a fresh-install QA from nothing on four hosts (Ubuntu 24.04 with Tailscale, AL2 with a custom origin, AL2023, a Mac mini), timing every step against §2's table | 3–4 | all |

**Total: about 33–46 engineer-days.** The critical path is M1 → M2 → M4 → M9, about 16–22 days.
M3, M5, M6 and M8 run beside it in their own worktrees, so the calendar time is closer to two or
three weeks at the current pace, with M8 waiting on hardware.

**Exit criteria for v0.4:**

- On a clean Ubuntu 24.04 box with Tailscale on both devices: `npx openbots` to a reply on the
  phone off Wi-Fi in under 10 minutes with at most 6 answers.
- It survives a reboot with no command typed.
- On an AL2 host without Tailscale: the same command reaches a reply through a custom origin.
- `uninstall` leaves nothing but `~/.openbots`, unless `--purge` is given.

### 7.1 Uninstall

`openbots uninstall` lists what it will remove and asks once (`--yes` for scripts), like T3's
`uninstall`:

- the service (and lingering only if setup enabled it);
- the remote URL: it turns it off, and for Tailscale it runs the `tailscale serve … off` lines
  `remote off` prints today, after asking;
- `~/.local/bin/openbots`;
- `~/.openbots/app` and `~/.openbots/node`.

**It keeps the data** (`~/.openbots`: Bots, chats, the Bots' logins) and says how to remove it.
`--purge` also deletes `~/.openbots` (the `chmod -R u+w` the tools dir needs included) and
`~/.cache/openbots`. Either way it reminds you to revoke connected apps at each service, and on
macOS to remove the Bots' keychain entry. It never touches `~/.claude`, `~/.codex` or `~/.t3`.

---

## 8. Open decisions, each with a recommendation

1. **Can the first phone be an owner device?** Setup runs on the computer, so a QR shown there
   could pair a phone with full powers. **Recommendation: no.** Keep phones narrow (a lost phone
   can't change rules or grants, phone-loop §7.6), create a first Bot in setup, and make more Bots
   from a computer browser or `openbots bots create`. Revisit with a "confirm on the computer"
   step-up if owners ask.
2. **The custom origin's shape.** **Recommendation:** build the generic "custom HTTPS origin
   behind an identity gate" provider in the product (`url set custom --origin …
   --command '…'`, with the supervisor running the command). Ship no vendor presets in v0.4;
   document recipes instead.
3. **Who checks the owner on a custom origin?** We may not see the edge's identity.
   **Recommendation:** verify a signed identity header when the edge offers one (as with
   Cloudflare Access's JWT). Otherwise accept an owner-only edge that our own supervisor starts,
   plus our device tokens behind it, and record the residual risk (the edge's gate is the only one
   in front of the pairing page).
4. **Prebuilt sandbox tools.** **Recommendation: yes**, built in CI from pinned upstream sources
   with provenance, used only when the OS has no package or no sudo, and still pinned and tried by
   the launcher.
5. **One origin.** **Recommendation: yes** for every remote provider, including Tailscale. Keep
   the three-origin path only during the transition, then remove it after one release.
6. **The "always on" claim** (PLAN: launch copy doesn't claim it). **Recommendation:** say what's
   true per host: "keeps running when you log out and after a restart" with a service, and "while
   this Mac is awake and logged in" on macOS. On a host with short-lived cloud credentials, add
   "sign in again when they lapse".
7. **Doc 20's public link (Funnel and an entry cookie).** It gives "any phone, no app" on personal
   machines, but it reverses "Funnel refused". **Recommendation:** decide after v0.4 ships the
   front door and Tailscale-in-setup, using M9's timings. If the Tailscale app on the phone is the
   step people still drop at, write `docs/hld/public-link.md` as doc 20 proposes. The front door
   built here is the piece it reuses.
8. **A custom origin on a work machine.** **Recommendation:** the owner checks their company's
   guidance for agent tools before using one there. Setup never picks a custom origin by itself:
   it's only behind an explicit `openbots url set custom`, and SSH stays the documented path, as
   doc 20 says.

## 9. Risks

| Risk | Likelihood × impact | Mitigation |
| --- | --- | --- |
| The bundled kit drifts from the sources (one implementation is the reason it's loaded from source today) | medium × high | the bundle is a build artifact of the same sources; the launcher tests run against both; CI fails if they disagree |
| A custom origin's edge doesn't carry the server's WebSocket or DPoP flow on one origin | medium × high for the owner | M0 spike before M7; the fallback is a laptop browser over `ssh -L` |
| Ubuntu's AppArmor or old distro bwrap breaks the "apt install" promise | medium × medium | M0 measurements; `sudo openbots sandbox setup`; prebuilt tools |
| A service that dies quietly | low × high | `status` reads the service manager, not only the pidfile; problem lines with fixes; a push when the supervisor restarts more than N times an hour |
| Secrets in `service.env` | low × medium | names only by default; an API key only with a yes, 0600, denied to Bots, listed by `status` |
| One Tailscale operator per machine on shared hosts | high on shared hosts × low | detect it and say so; prefer a custom origin there |
| A short-lived credential lapse read as "OpenBots is broken" | high on hosts with SSO credentials × medium | a specific readiness line and push; the docs say "a periodic sign-in" |

## Appendix A. Evidence from this host (2026-10-17)

```
Amazon Linux 2, glibc 2.26, systemd 219, 48 cores, 184 GB RAM
node v24.15.0 (mise-managed wrapper; sets LD_LIBRARY_PATH on Amazon Linux), npm 11.12.1
bwrap, socat, tailscale, cloudflared: missing · claude, codex (vendor wrappers), git, curl, crontab: present
systemctl --user show-environment → "Failed to get D-Bus connection"; user@.service: not installed
loginctl show-user $USER -p Linger → Linger=no (no --value flag on 219)
unshare -Urn true → ok · sudo -n true → exit 0
dev stack, process group of the supervisor, up 17 h: server 373 MB, supervisor 190 MB, cpu 0.7% + 0.1%
apps/openbots/node_modules (t3 + platform package): 300 MB · apps/bot-web/dist: 48 MB · dev logs: 476 KB
npm view openbots → E404 (unclaimed)
```

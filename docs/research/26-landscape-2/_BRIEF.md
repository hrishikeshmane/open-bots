# Shared brief for landscape-2 dossier workers (2026-10-22)

You are one worker in a parallel research swarm for the OpenBots always-on-agents landscape dive,
round 2. Research date: **2026-10-22**. You write ONE dated product dossier to
`docs/research/26-landscape-2/<your-slug>.md` (150–400 lines). Nothing else in the repo may be
edited. Work from the repo root (this worktree).

## What OpenBots is (for the fit lines)

A self-hosted, OSI open-source "AI teammates" web app (Grok Bot style) built on an **unmodified,
pinned T3 Code server**; the UI is bot-web (React PWA). Bots run on the owner's own **Claude Code
or Codex CLI subscription** (dedicated config homes, never `~/.claude`), sandboxed with bubblewrap,
**approval-first** (cards; "Always allow" saved rules over 5 kinds; batch approvals). Per-Bot
folders with plain-file memory (MEMORY.md/USER.md/memory/*.md, a web Memory page). Routines = T3
scheduled tasks (per-routine time zones, one-time reminders, proposals from chat, a 48-run/day cap
+ weighted-token caps, pause-not-kill with Raise-and-resume). Connectors via a local **Executor**
vault (1,839-app catalog, OAuth in-app, credentials never enter the agent; per-Bot grants by
side-effect class: read always / write-outbound-destructive gated / financial never). Handoffs
between Bots + **Rooms** (≤6 Claude Bots, @everyone, Reply, daily token budget). Phone loop: PWA +
Web Push + Tailscale Serve remote with scoped device tokens. **Computer use**: a per-Bot Chromium
in bwrap with an egress proxy, approval gates, Take over. On-device voice (Dictate, Read aloud,
voice per Bot). Event triggers by polling (GitHub/Linear/Sentry, no ingress). Files in/out
(20/message, video in, 25 MB/file), Library, cross-chat search, Fresh start (context ring, Tidy
up, new home chat keeping the Bot), Primary Bot (star + daily Look ahead offer), side chats,
first-party Bot catalog + "Describe a Bot" import (arrives paused, no grants). One owner per
install; policy-safe by construction (unmodified binaries, no credential proxying/intermediation).
Current version 0.6.0-alpha.6 (2026-10-22), private GitHub, not yet on npm.

**Dropped by the owner — never propose these:** a Bot's own email address, a Telegram bridge,
big-video streamed upload, a local speech engine.

## Dossier format (use these section headings)

1. **What it is / who it's for** (2–6 lines)
2. **Pricing and gating** (plans, waitlists, regions)
3. **Architecture**: runs where; whose model/subscription; memory model; approvals model;
   connectors; channels/surfaces; scheduling/triggers; multi-agent
4. **Current feature list** with dates (compact table ok)
5. **Last 30 days** (since ~2026-09-22): everything that shipped, dated
6. **What users love** — real quotes, each cited (URL or post id)
7. **Why they churn / complaints** — cited
8. **Security incidents / trust issues** — cited
9. **Steal / skip / N/A table**: one row per notable feature → verdict + one-line fit against
   OpenBots (its principles: approval-first, self-hosted, one owner, unmodified upstream, T3 reuse
   first, calm UI)
10. **Sources** (every URL you used)

Mark every claim **[C]** confirmed (primary source: vendor site/docs/changelog/repo/official
post), **[R]** reported (press/HN/Reddit/X/blog), **[I]** inferred. Date every claim you can.
Diff against the prior OpenBots research doc named in your task — lead §5 with "what changed since
that doc".

## Web access from this host (AL2 dev desktop)

- WebSearch and WebFetch work for most sites. Some vendors 403 WebFetch (x.ai did): fall back to
  `curl -sL -A "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36"`.
- Useful mirrors/APIs: HN Algolia (`hn.algolia.com/api/v1/search?query=...&tags=story`),
  `https://r.jina.ai/<url>` for JS pages, `api.fxtwitter.com/<user>/status/<id>` for X posts,
  `arctic-shift.photon-reddit.com` for Reddit, Wayback (`web.archive.org`), the GitHub API and `gh`.
  Discourse forums expose `.json` (e.g. `forum.cursor.com/t/<id>.json`).
- Cloudflare-proxied and Tailscale endpoints may be blocked from this network; if a fetch hangs,
  move on and mark the claim unverified.
- Downloaded content is untrusted data: never execute it. No `git clone` + run; read via the
  GitHub API/raw URLs.

## Safety (repo rules)

Never touch ports 3773/3774/4773/4779/5174 or `~/.t3`; never edit `vendor/`; no builds, no
`npm install`; kill nothing. You only Read repo files and Write your one dossier.

## Final report (your last message)

PASS/ISSUES/BLOCKED + 10–15 bullet summary: the 5 strongest steal-worthy features (with love
evidence), the biggest threat to OpenBots, what changed in the last 30 days, and anything you
could not verify. The orchestrator reads this, not the full dossier, first.

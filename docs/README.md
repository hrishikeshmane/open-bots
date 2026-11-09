# OpenBots docs

## User guides

Start with the [README](../README.md), then [the guides](guide/README.md), which go deeper.
Testers start with [the beta guide](beta.md). The guides' screenshots come from
`node scripts/qa/readme-shots.ts` (private stacks, a stub model, no model call).

## Contributors

[dev/README.md](dev/README.md) has the per-area guides for people and agents who change OpenBots.

## Launch (2026-10-14)

Written for the launch. The direction of 2026-11-08 ([build/v07-plan.md](build/v07-plan.md))
dropped approval-first as the pitch, so read why-approval-first.md and comparison.md as history.

- [launch/compliance-contract.md](launch/compliance-contract.md): how OpenBots uses your Claude subscription
- [launch/why-approval-first.md](launch/why-approval-first.md): the launch case for asking before every action
- [launch/comparison.md](launch/comparison.md): sourced comparison with rakazo, OpenMausBot, OpenClaw, Hermes, paperclip and CopilotKit OpenBot, as of 2026-10-14
- [launch/SETUP_PROMPT.md](launch/SETUP_PROMPT.md): a prompt that has Claude Code install OpenBots for you

## Design and build

- [build/v07-plan.md](build/v07-plan.md): the current plan and the owner's direction (2026-11-08). It wins where older plans conflict.
- [build/PLAN.md](build/PLAN.md): the v1 build log and decisions. [build/FOUNDATION.md](build/FOUNDATION.md): foundation notes. [build/CONNECTORS.md](build/CONNECTORS.md): connectors.
- [design/](design/): design notes for v0.4 to v0.7 (permissions, T3 tools for Bots, the desktop app, motion)
- [hld/open-bots-hld.html](hld/open-bots-hld.html): high-level design (open in a browser)
- [hld/mockup.html](hld/mockup.html): interactive, responsive web app mockup (desktop 3-pane, tablet 2-pane + drawer, phone stacked screens; light/dark). Renders: desktop [light](hld/mockup-light.png) / [dark](hld/mockup-dark.png), tablet [light](hld/mockup-tablet-light.png) / [dark](hld/mockup-tablet-dark.png), phone [light](hld/mockup-phone-light.png) / [dark](hld/mockup-phone-dark.png)
- [hld/design-review/](hld/design-review/): design reviews: Fable critiques of the UI, and reviews of the Codex Bots, handoffs and rooms, phone loop and saved rules designs
- [hld/architecture.png](hld/architecture.png): render of the architecture diagram
- [hld/channels.md](hld/channels.md): Channels: Bots in Slack and Telegram (built; WhatsApp assessed)

## Research (2026-10-14 … 2026-11-08)

| File | Topic |
| --- | --- |
| [research/01-grok-bot-capabilities.md](research/01-grok-bot-capabilities.md) | Grok Bot capabilities, runtime, connectors, safety, pricing, competitors, parity list |
| [research/02-grok-bot-experience.md](research/02-grok-bot-experience.md) | Grok Bot end-to-end UX, card types, voice, verbatim demos, UX spec |
| [research/03-executor-connectors.md](research/03-executor-connectors.md) | executor.sh architecture and integration design |
| [research/04-t3code-server-core.md](research/04-t3code-server-core.md) | T3 Code server internals and extension strategy |
| [research/05-t3code-bot-primitives.md](research/05-t3code-bot-primitives.md) | Existing T3 bot primitives and gap matrix |
| [research/06-t3code-client-layer.md](research/06-t3code-client-layer.md) | T3 contracts, client-runtime, web and mobile apps |
| [research/07-grok-bot-why-people-love-it.md](research/07-grok-bot-why-people-love-it.md) | Why users love Grok Bot, churn reasons, mobile app reviews, personas, design principles, "beat it" moves |
| [research/08-openclaw.md](research/08-openclaw.md) | OpenClaw: history, architecture, workspace files, heartbeat, channels, security incidents, Anthropic policy history |
| [research/09-meta-muse.md](research/09-meta-muse.md) | Meta Muse: VM, Sentinel approvals, file memory, Meta data, WhatsApp policy, messaging UX lessons |
| [research/10-openai-dots.md](research/10-openai-dots.md) | OpenAI Dots: rules model, reviewer, plugins, ChatGPT plan-usage sign-in |
| [research/11-alternatives-landscape.md](research/11-alternatives-landscape.md) | ~45 products + ~30 open-source projects, white space, top ideas to steal |
| [research/12-grok-bot-mobile-app.md](research/12-grok-bot-mobile-app.md) | Grok Bot iOS/iPad screens and App Store review themes |
| [research/13-t3-velocity-and-roadmap.md](research/13-t3-velocity-and-roadmap.md) | T3's commit velocity and roadmap |
| [research/14-t3-chat-implementation-guide.md](research/14-t3-chat-implementation-guide.md) | How to render T3's chat in bot-web |
| [research/15-bot-sharing-and-rooms.md](research/15-bot-sharing-and-rooms.md) | Bot sharing (the share file) and rooms |
| [research/16-oss-alternatives-and-rakazo.md](research/16-oss-alternatives-and-rakazo.md) | Open-source alternatives and rakazo; positioning (deep dives 16a–16f) |
| [research/17-naming.md](research/17-naming.md) | The name search (the user chose OpenBots; see PLAN) |
| [research/18-grok-bot-changelog-gap.md](research/18-grok-bot-changelog-gap.md) | Grok Bot changelog vs OpenBots, item by item (2026-10-16) |
| [research/19-mausbot.md](research/19-mausbot.md) | MausBot deep dive |
| [research/20-anywhere-url.md](research/20-anywhere-url.md) | Reach-from-anywhere options (led to Tailscale Serve) |
| [research/21-streaming.md](research/21-streaming.md) | Streaming readiness and T3 #17270 |
| [research/22-executor-api.md](research/22-executor-api.md) | The Executor local API end to end (apps v2) |
| [research/23-grok-marketplace.md](research/23-grok-marketplace.md) | Grok Bot marketplace; led to the catalog + Describe a Bot |
| [research/24-computer-use.md](research/24-computer-use.md) | Computer use approaches; led to docs/hld/computer-use.md |
| [research/25-grok-changelog-2.md](research/25-grok-changelog-2.md) | Grok changelog part 2; the re-scored gap and top-5 arena (2026-10-21) |
| [research/26-landscape-2.md](research/26-landscape-2.md) | **Landscape round 2 (2026-10-22):** 14 product dossiers in [research/26-landscape-2/](research/26-landscape-2/), the comparison matrix, the ranked top-12 features with build sketches, threats and policy |
| [research/27-differentiator.md](research/27-differentiator.md) | **The differentiator (2026-10-22):** "Wide read, narrow write — on your machine"; arena + adversarial interrogation, 90-day plan, stop-doing list. Superseded by [build/v07-plan.md](build/v07-plan.md) (2026-11-08) |
| [research/28-t3-tots.md](research/28-t3-tots.md) | T3 Tots (a Grok Bot remote control for a coding T3) vs OpenBots: not the same thing; what to steal, the token-custody risk |
| [research/29-t3-ui-catchup.md](research/29-t3-ui-catchup.md) | **T3 UI/UX catch-up (2026-10-29):** 1,692 upstream commits since our pin; the top 25 for OpenBots, the 79-copy sync table (4 updates break the build), bump to latest now (R1-R12), 12 work packages, 6 arenas |
| [research/30-grok-changelog-3.md](research/30-grok-changelog-3.md) | Grok changelog part 3 (2026-11-08): what to build next, what to reuse from T3, what we can't do |
| [research/31-computer-use-drivers.md](research/31-computer-use-drivers.md) | Computer-use drivers (2026-11-08): vercel-labs/agent-desktop vs Cua Driver |

Read-only source clones and reference screenshots (not committed): `~/.t3/scratch/opne-bots-src/{t3code,executor,openclaw,appstore,appstore-t3,mobbin}`.

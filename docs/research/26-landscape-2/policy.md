# Subscription and policy landscape: 2026-10-22

Research date: **2026-10-22**. Slug: `policy`. Diff baseline: `docs/research/11-alternatives-landscape.md` §5.
Tags: **[C]** confirmed from a primary source fetched today; **[R]** reported (HN, Reddit, X, press);
**[I]** inferred. Quotes are verbatim from pages fetched on 2026-10-22 unless a date says otherwise.

> **2026-11-09:** Claude Bots no longer sign in in a dedicated home. They use the owner's own Claude Code login through the unmodified CLI (`CLAUDE_SECURESTORAGE_CONFIG_DIR`), and only Codex Bots still sign in once on their own `CODEX_HOME`. This affects §9's "dedicated homes" row and the bottom line; see `docs/dev/provider-instances.md`.

## 1. What it is / who it's for

This dossier covers the rules that decide whether OpenBots can keep running Bots on the owner's own
Claude Code or Codex subscription through unmodified binaries. It covers Anthropic, OpenAI and Google,
recent enforcement, and where comparable projects stand. It is written for the owner deciding what
to build next and what to leave out.

**Verdict:** the current architecture is **still clearly allowed** for a single owner who self-hosts.
Since research 11, no governing sentence has changed at Anthropic or OpenAI. What has changed: the
economics (headless metering, Pro 200 halving), first-party competition (Claude Duet), and the
evidence that credential-holding services get breached.

## 2. Pricing and gating (as of 2026-10-22)

| Plan | Subscription use by OpenBots | Extra lane | Tag |
|---|---|---|---|
| Claude Pro ($20) | 5-hour session limit plus a weekly limit. Fable models are pay-as-you-go only | No API credits | [C] |
| Claude Max 5x / 20x | Same structure. Up to 50% of the weekly limit can go to Fable | **$100 / $200 monthly API credits**, no rollover, claimed into one Console org | [C] |
| Claude Team | Standard and Premium seats | $20 / $100 per seat, pooled, capped at $500 | [C] |
| ChatGPT Plus ($20) | Codex local messages per 5 hours (GPT-6.1 Sol: 15–160) | Credits | [C] |
| ChatGPT Pro 100 / 200 / 500 | "Pro plans currently have no five-hour limit." Pro 200 drops to a lower allowance from **2026-10-30** | Credits. Ultrafast on Pro 500 only | [C] |
| Google AI Pro / Ultra | Gemini CLI: 1,500 / 2,000 requests per user per day | — | [C] |

## 3. Architecture: how each vendor treats "unmodified CLI, owner's own login"

### 3.1 Anthropic: governing text, re-verified today [C]

Source: `code.claude.com/docs/en/legal-and-compliance`, fetched as `.md` today. I diffed it against
the Wayback snapshots of 2026-09-28 and 2026-10-12. The only change is in the **BAA/HIPAA section**
(it now covers a "HIPAA configuration"). Every sentence below is identical across all three versions.

- **The carve-out still stands:**
  > "Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their
  > own Claude subscription, including where a platform hosts Claude Code as described under *Can
  > customers offer Claude Code in their products?* above."
- **The prohibition:**
  > "Anthropic does not permit third-party developers to offer Claude.ai login into their own
  > applications, or to route requests through Free, Pro, or Max plan credentials on behalf of their
  > users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or
  > session tokens — sign-in to a Claude account must complete through Anthropic's own flow."
- **Hosted products** need the Commercial Terms, and:
  > "The Claude Code binary must not be modified… customers may not remove, disable, or restrict any
  > authentication method built into it"

  > "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf."
- **Usage assumption:**
  > "Advertised usage limits for Pro and Max plans assume ordinary, individual usage of Claude Code
  > and the Agent SDK."
- **Enforcement:**
  > "may do so without prior notice."
- **Naming:** you may say your product "runs Claude Code", but you "can't use the Claude Code or
  Anthropic names or logos as part of your own product, feature, or company name". OpenBots already
  complies. **[C]**

**Consumer Terms** (`anthropic.com/legal/consumer-terms`): effective **Oct 8, 2025**, unchanged. **[C]**
- > "You may not share your Account login information… You also may not make your Account available
  > to anyone else."
- It prohibits automated access "Except when you are accessing our Services via an Anthropic API Key
  **or where we otherwise explicitly permit it**".

The support article is that explicit permission for the SDK, `-p` and third-party apps. Routines
therefore depend on that article staying as it is. **[C/I]**

### 3.2 Anthropic: subscription limits and API credits [C]

`support.claude.com/en/articles/15036540` shows "Updated over 2 weeks ago", consistent with 2026-10-07:

> "**Update October 7, 2026:** Claude Max and Team plans now include monthly API credits, which cover
> the Claude Agent SDK, `claude -p`, the Claude API, and Claude Managed Agents. You can still use the
> Claude Agent SDK, `claude -p`, and third-party apps with your subscription limits."

The June 15 note is still on the page: "nothing has changed: Claude Agent SDK, `claude -p`, and
third-party app usage still draw from your subscription limits."

**The article was rewritten three times on 2026-10-07 [R]:**
1. The first version said "The Agent SDK monthly credit announced in June is no longer available…
   Claim them into a Claude Console organization and use them with an API key" (HN 49997654).
2. Users read this as the SDK moving off subscriptions.
3. HN user `luketaylor` (apparently Anthropic staff, unverified) wrote: "Sorry that that help center
   article was misleading; we've updated it to clarify that `claude -p` has not been removed from
   subscriptions" (HN 49999702). `cjav_dev` posted a similar note (HN 49999756).

The way this was handled is itself a whiplash signal.

**API credits** (`/articles/17154008`, "Updated this week") **[C]**:
- **Covers:** "The Claude API (Messages API and Message Batches API)… Claude Managed Agents… The
  Claude Agent SDK".
- **Does not cover:** "Interactive Claude Code in the terminal, IDE, desktop, or web".
- **Mechanics:** "Doesn't roll over." It is "Separate from your plan limits."
- The @ClaudeDevs announcement (2026-10-07) adds: "Works on any model… in your code or third-party
  harnesses." That makes an **API-key lane funded by Max credits** for unattended routines officially
  supported. **[C]**

**Limit mechanics added since research 11:**
- **Opus 5.5 is the default** (2026-09-22). "It's priced lower than Opus 5, so your 5-hour and weekly
  limits go 25% further." The same post offered a one-time limit reset, "Apply it any time until
  Oct 22", which expires today (@ClaudeDevs 2026-09-22). **[C]**
- **Wrap-up allowance** (`/articles/17040437`, Claude Code 2.1.277+): when the 5-hour limit hits
  mid-response, Claude Code may "keep working briefly" ("Usage limit reached · wrapping up").
  - Pro gets this once per week; Max gets it at each 5-hour limit.
  - It is "not a guaranteed part of any plan". **[C]**
- **Fable cap on Max:** "once you use up to 50% of your weekly usage limits on Fable models" you
  switch models or pay with credits (`/articles/15424964`, 2026-09-02). **[C]**
- **Claude Code changelog** (2.1.301–2.1.306):
  - New unattended retry mode, `CLAUDE_CODE_RETRY_WATCHDOG`, with `…_USAGE_LIMIT_RECHECK_MS` and
    `…_MAX_USAGE_LIMIT_WAIT_MS`.
  - A new warning on Pro/Max when resuming an inactive conversation "would use a noticeable share of
    your 5-hour usage limit". **[C]**
  - Anthropic is building first-party support for unattended runs that wait out limits.

### 3.3 Headless metering: the real cost of `-p` and the Agent SDK [R]

T3 drives Claude through `@anthropic-ai/claude-agent-sdk` (`docs/research/04-t3code-server-core.md`
§providers), so every OpenBots Claude turn counts as **SDK/headless** traffic.

- **Reddit r/ClaudeAI 1wsijnv** (2026-09-28, u/Bitter-Truck1049) ran the same task six ways on Pro
  with Opus 5:
  - Interactive (VS Code, CLI): about **1.7% of the 5-hour limit per $1** of API-equivalent tokens.
  - Headless (`sdk-py`, `claude -p` = `sdk-cli` entrypoints): about **5.2% per $1**.
  - That is "Same tokens, roughly 3x more of the limit."
- Commenters reported about 1.9× and about 1.5×.
- Research 11 cited about 1.7× from Hermes.

No Anthropic document states a headless multiplier. **[I]:** the penalty is real but undocumented,
somewhere between 1.5× and 3×.

### 3.4 OpenAI / Codex [C]

**Pro 200 allowance cut** (`help.openai.com/en/articles/9793128`, "Updated: 14 hours ago"):

> "Grandfathering applies if you had an active Pro 200 subscription at any point from September 22,
> 2026 through 10 a.m. Pacific Time on September 29, 2026. Eligible customers can use the previous
> included allowance through October 29, 2026 while their Pro 200 subscription is active. After that
> date, your subscription will move to the lower included usage allowance. Your subscription price
> stays at $200/month."

So the cut lands on **2026-10-30**. **[C]**

The size of the cut is **not on any OpenAI page**:
- Press quoted on HN: "In Codex and Work, $200 Pro subscribers will see their included usage decrease
  from 20x of what the company offers to Plus users, down to 10x" (HN 49897756).
- HN user `sheepscreek` quoted the OpenAI email: "$200 pulled down to 10x quota… 5 hour quota limits
  removed" (HN 49903926).
- **Halving: [R].** The removal of the 5-hour limit is **[C]** on the Codex pricing page.

**Account rules** (same help page):

> "Sharing account credentials, reselling access and automatically extracting data are prohibited."

The ROW Terms (effective 2026-01-01) say: "You may not share your account credentials or make your
account available to anyone else." **[C]**

**Codex auth docs** (`developers.openai.com/codex/auth`) **[C]**:
- `codex login` is "the default authentication path".
- Device-code login (`codex login --device-auth`, beta) is preferred for headless machines.
- The documented fallback is still "Copy ~/.codex/auth.json to ~/.codex/auth.json on the headless
  machine."
- There is new soft guidance: "Use API key authentication for programmatic Codex CLI workflows, such
  as CI/CD jobs. Don't expose Codex execution in untrusted or public environments."
- **[I]:** this is advice, not a ban on subscription-authenticated app-server use.

**Sign in with ChatGPT / token sharing** (`help.openai.com/en/articles/20001542` and
`developers.openai.com/siwc`) **[C]**:
- > "These docs explain ChatGPT plan usage for open-source and locally hosted apps. If you're
  > interested in offering it in a paid or remotely hosted app, complete the interest form."
- > "Supported open-source tools remain available to all ChatGPT users."
- Users get a **per-app weekly usage limit** in ChatGPT Settings > Usage.
- The OSS flow requires a stable `ext_agent_host_id` per host. App-server `clientInfo.name` is "used
  as the request originator for attribution".
- **Self-hosted VMs page:** "Complete OAuth locally… Transfer the selected registration's protected
  credential file… over a secure channel such as SSH."

**What doesn't change, and what to watch:**
- OpenBots uses **"existing" mode**: `CODEX_HOME=<dir> codex login`. The binary owns auth, and
  OpenBots only checks whether `auth.json` exists without reading it
  (`packages/bot-kit/src/control/codexBots.ts:21-23`). SIWC does not change that.
- T3's "managed" Codex mode (T3 runs its own ChatGPT OAuth) is the SIWC-shaped path. Stay off it
  unless OpenBots registers as an OSS client. **[I]**
- **GPT-5.5 retired** from ChatGPT-sign-in Codex on **2026-10-14** (Codex pricing page). **[C]**

There is still **no OpenAI equivalent of Anthropic's third-party-harness rule**. OpenAI now *invites*
open-source apps onto plan usage. **[C/I]**

### 3.5 Google [C]

The Gemini CLI terms (`docs/resources/tos-privacy.md`, last edited 2026-04-10) still say:

> "Directly accessing the services powering Gemini CLI (for example, the Gemini Code Assist service)
> using third-party software, tools, or services (for example, using OpenClaw with Gemini CLI OAuth)
> is a violation of applicable terms and policies. Such actions may be grounds for suspension or
> termination of your account."

- **What's allowed:** spawning the unmodified `gemini` binary is not "directly accessing the services"
  **[I]**. Reusing its OAuth token is explicitly banned.
- **AI Pro / Ultra quotas:** 1,500 / 2,000 model requests per user per day, shared between agent mode
  and the CLI (`gemini-code-assist/resources/quotas`, "Last updated 2026-10-20"). **[C]**
- **New:** the **Gemini API CLI** (`gemini-api`, experimental, 2026-10-19) uses API keys for agents.
  It is not a subscription path. **[C]**
- **Fit:** N/A today. OpenBots has no Gemini provider.

## 4. Policy timeline: everything dated

| Date | Event | Tag |
|---|---|---|
| 2025-10-08 | Anthropic Consumer Terms in force (still current) | [C] |
| 2026-01-01 | OpenAI ROW Terms of Use in force (still current) | [C] |
| 2026-04-10 | Last edit to the Gemini CLI ToS (the OpenClaw-OAuth sentence) | [C] |
| 2026-06-15 | Anthropic pauses the Agent SDK credit change | [C] |
| 2026-09-02 | Fable on-plan rules: Max up to 50% of weekly; Pro pays | [C] |
| 2026-09-22 | Opus 5.5 default ("limits go 25% further"); one-time reset valid until Oct 22 | [C] |
| 2026-09-28 | Reddit measures headless at about 3× interactive per token | [R] |
| 2026-09-29 | OpenAI: Pro 500 launch; Pro 200 to a lower allowance; Sign in with ChatGPT + OSS token sharing | [C] |
| 2026-10-07 | Anthropic: Max/Team monthly API credits; 15036540 rewritten during the day; subscription use reaffirmed | [C] / [R] |
| 2026-10-08 | Anthropic Usage Policy update announced, **effective 2026-11-12**. No harness or subscription changes. Adds a "Deceptive Campaigns or Artificial Activity" section, controls for physical actions, a high-risk human-in-the-loop rewrite, and an abuse-toward-models clause | [C] |
| 2026-10-14 | GPT-5.5 retired from ChatGPT-sign-in Codex | [C] |
| 2026-10-17 | OpenCode Console breach (stored provider keys; see §8) | [C] |
| 2026-10-21 | **Claude Duet** research preview (US Pro/Max, waitlist) | [C] |
| **2026-10-30** | Pro 200 grandfathering ends | [C] |
| 2026-11-12 | New Anthropic Usage Policy takes effect | [C] |

## 5. Last 30 days

### 5.0 What changed since research 11 §5

1. **Anthropic governing text: no change.** The carve-out, the "on behalf of their users" ban, the
   ban on collecting credentials, and "ordinary, individual usage" are word-for-word the same. I
   checked against Wayback snapshots of 2026-09-28 and 2026-10-12. Only the BAA paragraph changed. **[C]**
2. **15036540: no change since 2026-10-07.** Research 11 captured the final wording. What it missed:
   the same-day rewrites, and staff having to correct the article on HN. **[R]**
3. **API credits are now documented in detail.** They cover the Agent SDK and API with an API key, not
   interactive Claude Code. They expire monthly. Anthropic says they work "in… third-party harnesses". **[C]**
4. **Headless penalty revised up.** Research 11 had about 1.7×. Today's best public measurement is
   about **3×**, with a 1.5–3× spread. **[R]**
5. **Pro 200 cut confirmed for 2026-10-30.** The help page confirms the date and "lower allowance".
   The halving (20× to 10×) is press- and email-reported only. Pro plans lost the 5-hour limit. **[C/R]**
6. **OpenAI's direction is now explicit.** Open-source and locally hosted apps are welcomed onto plan
   usage. Hosted or paid apps need partnership. Codex docs nudge programmatic use towards API keys. **[C]**
7. **New first-party competitor on the same subscription.** Claude Duet (2026-10-21): proactive,
   approval-first, "checks your connected accounts every few hours, because checking nonstop would use
   up your plan's limits much faster." **[C]**
8. **Enforcement news is about credentials, not wrappers.** In the window I found no reported ban of
   a project that spawns the unmodified CLI. The incidents were the OpenCode credential breach and
   account pooling (§8). **[R]**
9. **Anthropic Usage Policy refresh** (effective 2026-11-12) touches nothing about harnesses. **[C]**
10. **Google: no change.** The OAuth-reuse ban stands; quotas are restated. **[C]**

### 5.1 Ecosystem: where the projects stand now

| Project | Pattern today | Change since research 11 | Enforcement seen |
|---|---|---|---|
| **T3 Code / OpenBots** | Agent SDK spawns the unmodified `claude`; `codex app-server` with the CLI's own login | None | None **[C/I]** |
| **Hermes Agent** (256k★) | Moved past the "loopback relay": now a **direct Anthropic OAuth provider** with credential **pools**. Its login runs Hermes's own PKCE flow (`hermes_pkce`); another entry uses `claude setup-token`. UI label: "Anthropic OAuth: Required Extra Usage Credits to Use Subscription" (`hermes_cli/web_server_oauth.py:172`). PR #140432 (2026-10-17) splits subscription and API providers | **Worse than gray.** It collects and stores session tokens | No bans reported. Issue #133328 (2026-10-05) says usage still hit the plan quota, not extra usage. Hermes's own billing code expects "out of extra usage" 400s (commit e00800fc89, 2026-07-01), which suggests Anthropic **meters third-party OAuth as extra usage rather than banning it** **[C code / I meaning]** |
| **Rakazo** (5.2k★) | Pi harness with stored OAuth; added Stripe seat billing and monthly credits (PRs #1227, #1908, Oct) | Moving towards a paid hosted product. Issue #1379 asks for native CC/Codex harnesses per Bot | None found **[C/I]** |
| **NoClick** (OSS AGPL, hosted noclick.com) | Hosted harness nodes run the real CLIs "signed in as… a ChatGPT or Claude subscription sign-in (Connect in the node's credential panel)" | OSS runtime shipped 2026-09-28 | None found. The hosted service collecting subscription sign-ins is the risky part **[C/I]** |
| **Lobsteady** | Hosted 24/7 assistant on Telegram, Discord and Slack ("Claude · Gemini · OpenAI"); site live today | None | None found **[C/I]** |
| **jaynshare** (36★, new 2026-09-29) | A proxy that pools friends' Claude and Codex subscriptions. Its own README says "Pooling Claude subscriptions conflicts with Anthropic's terms… Same for OpenAI" | New | None yet. It is the clearest example of what to avoid **[C]** |
| **OpenCode** | Console stored external provider keys | Breached 2026-10-17 | Some users' OpenAI accounts were **banned and later reinstated** (HN 50148946) **[R]** |

## 6. What users love (about the current regime)

- "PSA: Anthropic's October 7 update is actually good news — Claude Agent SDK and claude -p still
  work with subscription limits, PLUS you now get API credits" (r/ClaudeAI 1x0j9g9, 72 points, 2026-10-08). **[R]**
- "I've been using `claude -p` for personal use for a long time without issues. I do mean actual
  irregular, personal use though." (HN 50001679, deaux, 2026-10-08). **[R]**
- OpenAI per-app weekly caps and "Supported open-source tools remain available to all ChatGPT users"
  were welcomed as a contrast to Anthropic. One HN commenter noted the timing: "coincident with OpenAI
  adding 'Sign in with OpenAI'" (HN 49997746). **[R]**
- "Show HN: Atticus – Hold-to-talk voice assistant for macOS that runs on Claude -p" (HN 50049588,
  117 points, 2026-10-12). Personal `-p` tools are mainstream and not being hit. **[R]**

## 7. Why they churn / complaints

- "Oh, for goodness sake, can these people just make up their minds?" (HN 49998983, 2026-10-07). **[R]**
- "Anthropic playing whack-a-mole with people using Claude Code plans for subsidized Openclaw agents"
  (r/ClaudeAI 1x4bgr9 comment, 2026-10-12). **[R]**
- On the Pro 200 cut: "Half the usage for the same price. This is the same nonsense Anthropic got
  burned for" (HN 49900877); "Literally just downgraded to the $20 a month one" (HN 49897913). **[R]**
- Headless penalty: "I've been racking my brain trying to figure out why the CLI uses 3x more"
  (r/ClaudeAI 1wsijnv, u/MinnowAI). **[R]**
- A whole cottage industry of limit-pacing tools appeared in the window: Peras (HN 50180215), Fuel
  Gauge (50086277), cc-limit-pacer (49974889), agent-limit-retry (49831324), Codex Reset Radar
  (49989940). Limits are the top pain. **[R]**

## 8. Security incidents / trust issues

- **OpenCode Console breach (2026-10-16/17).** The OpenCode account on X: "a security breach last
  night related to a large scale distillation attack that impacted 1.4% of OpenCode Console users… a
  subset of users who had external providers linked… working with Anthropic, OpenAI, and Google to
  remediate."
  - A follow-up email quoted on HN: "We've worked with OpenAI to revoke all of them… if your account
    was banned as part of this process it should be reinstated" (HN 50148946).
  - **Lesson:** a service that stores provider credentials becomes the attack surface, and **the
    provider bans the victim's account**. **[C tweet / R email]**
- **Claude Enterprise suspension** (2026-10-13, @heinenbros: "I just got our entire company's Claude
  Enterprise account suspended"). Cause not stated; HN 50078285. Treat it as a reminder that
  "without prior notice" happens. **[R]**
- **Hermes duplicate credential pools** (issue #133328): re-login adds a new OAuth credential instead
  of replacing the old one. Credential sprawl in a third-party store. **[C]**
- **jaynshare's own risk page** (reviewed 2026-09-17): "the server is able to read and alter routed
  traffic." **[C]**

## 9. Steal / skip / N/A

| Item | Verdict | Fit against OpenBots |
|---|---|---|
| Sign-in only through the unmodified CLI (`claude auth login`, `codex login`) in dedicated homes | **Keep** | This is the carve-out exactly. Already done (`apps/openbots/src/setup.mjs:302-308`) |
| Max API-credit lane for unattended routines (`ANTHROPIC_API_KEY` from the linked Console org, per-Bot or per-routine) | **Steal (v1.1)** | Anthropic explicitly sanctions it for "third-party harnesses". It takes the headless penalty off the weekly cap. Credits stop at $0 and never bill the plan. T3 already supports API-key instances |
| Duet's cadence norm ("every few hours") as the default routine floor | **Steal** | Anthropic itself names the line between ordinary use and abuse. Already compatible with the 48-run/day cap. Make **watchers/polling ≥ 2–3 h by default**; one-off reminders are exempt |
| A per-Bot weekly share of the subscription (OpenAI's "app limit" idea, done locally) | **Steal** | Matches the weighted-token caps. Show "this Bot used X% of the weekly window" using official signals only (rate-limit headers or RPCs that T3 surfaces) |
| `CLAUDE_CODE_RETRY_WATCHDOG` (unattended wait-at-limit) | **Steal (T3-first)** | First-party unattended retry fits pause-not-kill. Check whether T3 sets it before adding anything ourselves |
| Hide the credential file from tools inside bwrap | **Steal** | The CLI reads its token before tools run. A prompt-injected Bot shouldn't be able to `cat` its config-dir credentials. Check the bwrap deny list (OpenCode lesson) |
| Sign in with ChatGPT OSS registration (`ext_agent_host_id`, clientInfo attribution) | **Skip for now** | OpenBots doesn't do OAuth itself, and `codex login` is enough. Revisit only if OpenAI requires attribution for app-server |
| T3 "managed" Codex OAuth mode | **Skip** | It would make OpenBots the OAuth client: intermediation-shaped, and needs SIWC registration |
| Hermes-style direct OAuth or credential pools | **Skip** | It stores tokens and appears to be metered as extra usage. That is the "collect, store, or intermediate" pattern |
| Account pooling or rotation (jaynshare, claude-nonstop) | **Never** | Violates both vendors' terms; the projects admit it themselves |
| Hosted OpenBots for others on their consumer plans | **Skip** | Needs the Commercial Terms plus per-user sign-in. One owner per install keeps us clear |
| Gemini CLI provider | **N/A** | No Gemini provider. If added: spawn the unmodified binary only, never reuse its OAuth |
| "Claude Code" in product names or logos | **Never** | Trademark clause. Plain-text "runs Claude Code" is fine |

## 10. Bottom line for OpenBots

### 10.1 Is the current architecture still clearly allowed? **Yes. [C/I]**

- One owner signs in to the unmodified `claude` and `codex` binaries in dedicated config homes.
  OpenBots never reads, copies, stores or proxies tokens, and never overrides base URLs.
- Usage is billed to that owner. That matches the carve-out sentence word for word.
- Agent SDK and `-p` use on subscription limits is explicitly permitted (15036540).
- Codex has no harness rule, and OpenAI is courting open-source local apps.
- **The weak points are not the letter of the rules.** They are "ordinary, individual usage", the
  undocumented headless metering, and Anthropic's habit of rewriting the rules.

### 10.2 Top 5 risks, ranked (likelihood × impact)

1. **Headless metering drains the cap (high likelihood, medium impact).** Every OpenBots Claude turn
   is SDK traffic, measured at about 1.5–3× the interactive cost per token. Routines and Rooms (up to
   6 Bots) compound it. Owners hit the weekly limit and blame OpenBots. **[R/I]**
2. **Anthropic reverses SDK/`-p` subscription use (medium likelihood, high impact).** The text was
   rewritten three times on 2026-10-07. A credits rail now exists to move SDK traffic onto. Duet is a
   first-party proactive agent that reduces Anthropic's reason to subsidise third-party ones. **[I]**
3. **"Ordinary, individual usage" enforcement against always-on patterns (low–medium likelihood, high
   impact).** 24/7 watchers, many Bots and Rooms look like the OpenClaw pattern. Enforcement can come
   "without prior notice", and the Consumer Terms' automated-access exception rests on a support
   article. **[C/I]**
4. **Codex economics shift (certain, medium impact).** Pro 200 is cut on 2026-10-30 (about half,
   [R]). GPT-5.5 is gone from ChatGPT sign-in. The docs nudge programmatic use towards API keys, and
   SIWC host attribution could later become mandatory for app-server clients. **[C/I]**
5. **Scope creep into "on behalf of users" (low likelihood if disciplined, high impact).** Rooms with
   other people, "Bot sharing", or someone hosting OpenBots for friends would route others' requests
   through one owner's plan. Add the OpenCode lesson: any future feature that stores tokens becomes a
   breach-and-ban vector. **[C/I]**

### 10.3 Concrete mitigations

1. **Billing lanes.** Interactive chat stays on the subscription. Offer an optional "Routines run on
   API credits" switch for Max owners (Console key in T3's `ServerSecretStore`, on a separate
   instance). Credits never bill the plan and stop at $0, so the failure mode is "paused", which fits
   pause-not-kill.
2. **Cadence defaults that match Anthropic's own norm.** Pollers and watchers default to every 2–3 h
   or more, with optional quiet hours. Keep the 48-run/day cap, and show a "this looks like heavy
   automated use" hint above about 24 runs/day.
3. **Usage meter from official signals only.** Show the 5-hour and weekly windows per Bot, using what
   T3 already gets from Claude rate-limit events and Codex rate-limit RPCs. Warn before a routine
   would push the weekly window past 80%.
4. **Provider-agnostic Bots stay a hard requirement.** Have a one-click "move this Bot to Codex" (or
   the reverse) ready for a policy flip.
5. **Credential hygiene as a test.** Assert in CI that OpenBots never opens `auth.json` or
   `.credentials.json`, that bwrap hides credential files from Bot tool processes, and that no
   base-URL variables are set for subscription instances.
6. **Keep one owner per install, written into the docs.** Every Room member must be a Bot of the same
   owner. Any future multi-human feature requires each human to bring their own login (Type.com's
   model). Never offer a hosted OpenBots on consumer plans.
7. **Watch list (re-check monthly):** `code.claude.com/docs/en/legal-and-compliance` (Wayback-diff
   the auth section), `support.claude.com/en/articles/15036540`, `help.openai.com/en/articles/9793128`,
   `developers.openai.com/siwc/token-sharing-open-source/preview-limitations`, and the Anthropic
   Usage Policy on 2026-11-12.

### 10.4 Not verified

- The exact Pro 200 multiplier (20× to 10×): no OpenAI page states it.
- Whether HN users `luketaylor` and `cjav_dev` are Anthropic staff.
- The cause of the Claude Enterprise suspension.
- Whether Anthropic bills third-party OAuth as "extra usage". This is inferred from Hermes code, and
  contradicted by one user report.
- Lobsteady and NoClick enforcement: none found, but absence is not proof. I didn't check whether
  T3 sets `CLAUDE_CODE_RETRY_WATCHDOG`. The ChatGPT pricing page was login-walled through every mirror.

## Sources

- **Anthropic:** https://code.claude.com/docs/en/legal-and-compliance.md (Wayback `20260928215929`, `20261012130524`) · support.claude.com/en/articles/ 15036540, 17154008, 11145838, 11647753, 15424964, 17040437, 12138966 · https://www.anthropic.com/legal/consumer-terms · https://www.anthropic.com/news/2026-usage-policy-update · https://claude.com/resources/articles/claude-duet · https://claude.com/product/claude-duet · x.com/ClaudeDevs/status/2102438803013333469 and /2107895957933408429 · x.com/claudeai/status/2112984664256241837 · https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md
- **OpenAI:** https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers · help.openai.com/en/articles/20001410, /20001542 · https://openai.com/policies/row-terms-of-use/ · https://developers.openai.com/siwc and /siwc/token-sharing-open-source (+ /codex-app-server, /self-hosted-vms, /preview-limitations) · https://developers.openai.com/codex/auth · https://developers.openai.com/codex/pricing
- **Google:** raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/resources/tos-privacy.md and quota-and-pricing.md · https://developers.google.com/gemini-code-assist/resources/quotas · https://aistudio.google.com/learn/introducing-the-gemini-api-cli
- **HN items** (news.ycombinator.com/item?id=): 49896975, 49897756, 49900877, 49897913, 49903926, 49997654, 49999508, 49997143, 49999702, 49999756, 50001679, 49997746, 49998983, 50049588, 50078285, 50133584, 50139083, 50148946, 50186037, 50180215, 50086277, 49974889, 49831324, 49989940
- **Reddit r/ClaudeAI:** comments/1wsijnv, comments/1x0j9g9, comments/1x4bgr9
- **X:** x.com/opencode/status/2111519637049319818 · x.com/heinenbros/status/2110081812169162923
- **GitHub:** NousResearch/hermes-agent (#133328, #135359, #140432, #128670; `hermes_cli/web_server_oauth.py`; commit e00800fc89) · elie222/rakazo (#1379, #984, #1227, #1908) · noclickapp/noclick (README, docs/self-hosting.md) · jaynlabs/jaynshare (README, is_this_safe.md) · https://lobsteady.com · https://noclick.com
- **Repo:** `docs/research/11-alternatives-landscape.md` §5 · `docs/research/04-t3code-server-core.md` · `apps/openbots/src/setup.mjs` · `packages/bot-kit/src/control/codexBots.ts`

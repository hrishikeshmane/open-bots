# Browser and computer-use agents as always-on companions (dossier, 2026-10-22)

Slug: `browser-agents`. Research date: 2026-10-22. Diff baseline: `docs/research/24-computer-use.md`
(2026-10-21, plus its working notes `01-leaders.md`) and the browser mentions in
`11-alternatives-landscape.md` (Claude in Chrome, Spark vs Airbnb, Instinct `browser_guidance`, BrowserOS).
Covered: Browser Use, Director (now Browserbase Agents), Perplexity Comet (agent angle only), Chrome auto browse,
OpenAI's browsers (built-in, extension, Work cloud browser, dots), Claude in Chrome and the new Claude browser
toolset, BrowserOS / BrowserOS neo, and what's new in the last 30 days.
Sibling dossiers own the products themselves: `claude-duet.md`, `google.md`, `openai-dots.md`, `meta-muse.md`,
`grok-bot.md`. This one takes the browser angle only.
Tags: **[C]** primary source; **[R]** press, HN, Reddit, X or blogs; **[I]** inferred.

---

## 1. What it is / who it's for

There are three kinds of product here:
- **Agent-in-your-browser.** Claude in Chrome, Gemini in Chrome auto browse, Comet Assistant and the ChatGPT
  Chrome extension. They act in the user's real profile and logged-in sessions, from the user's own IP **[C]**.
- **Agent with its own cloud browser.** ChatGPT Work and dots, Claude Duet, Muse, Grok Bot, and the developer
  APIs (Browser Use Cloud, Browserbase Agents, formerly Director). They are always on, but they browse from
  datacenter IPs and run into blocking **[C/R]**.
- **A local second browser for the agent the user already pays for.** BrowserOS neo plugs into Claude Code,
  Codex, Cursor and others over MCP. **This is the shape closest to OpenBots' per-Bot Chromium** **[C]**.

The buyers are consumers and prosumers for the first two kinds, and developers for the APIs and libraries.

## 2. Pricing and gating

| Product | Price / gate | Tag |
|---|---|---|
| Browser Use (OSS) | MIT library, 118.9k stars | [C] GitHub |
| Browser Use Cloud | "No subscription. Credits never expire". A signup credit ($1 per PR #5982). BYOK pays a % fee on token rates "plus browser time and traffic". **Residential proxies "on by default"**. Concurrency tiers by total paid. Legacy subscriptions are no longer sold | [C] browser-use.com/pricing |
| Browserbase Agents (ex-Director) | API key. One `POST /v1/agents/runs` with a `task` string. Browser-hour pricing (~$0.12/hr) per the 24 baseline | [C] director.ai |
| Comet | Free browser on Mac, Windows, iOS and Android (Wayback 2026-10-16). Assistant tiers sit with Perplexity plans | [C] perplexity.ai/comet |
| Chrome auto browse | US only, **Google AI Pro / Ultra**, desktop (2026-01-28) and Android (2026-08-18). Gemini in Chrome (not auto browse) reached the UK on 07-14 | [C] blog.google |
| ChatGPT browsers | Built-in browser in the desktop app; extension for Chrome, Edge, Brave, Opera and Vivaldi. Cloud browsing "in all regions on paid plans other than Free and Go". Website sign-in isn't offered for Enterprise/Edu. Dots: Pro / Business Premium, excluding EEA, CH and UK at launch | [C] learn.chatgpt.com, help.openai.com |
| Claude in Chrome | All paid plans; **Chrome only** ("not supported on other Chromium-based web browsers or mobile"), though one HN user says it works in Edge (49889405) | [C] support.claude.com 12012173; [R] |
| Claude browser toolset (API) | `browser_toolset_20260801` on the Claude API and Google Cloud. About **6,600 input tokens of overhead** per request | [C] platform.claude.com |
| BrowserOS / neo | Free, AGPL-3.0, 14.1k stars. macOS, Windows and Linux (AppImage, DEB). No account since v0.51.0. "Ultrafast mode" waitlist | [C] GitHub |
| 1Password for Agents | "no additional cost" for 1Password Individual/Family on 1Password.com; **.eu and .ca not supported**; partner integrations only | [C] 1password.com, 2026-10-22 |

## 3. Architecture

**Runs where, and from which IP.**
- *In the user's browser* (Claude in Chrome, auto browse, Comet, the ChatGPT extension). The agent runs in the
  user's real profile on a residential IP. Claude in Chrome "keeps working even when you switch tabs (as long as
  Chrome is open)" **[C]**.
- *Cloud VM browser* (ChatGPT Work and dots, Duet, Muse, Grok). Each "maintains its own cookies, browser data,
  and signed-in sessions" and doesn't inherit the personal browser **[C]**. OpenAI states the cost plainly: "Some
  sites block automated browsers or require a CAPTCHA" **[C]**.
- *Hybrids are spreading.*
  - Google's Spark/Task can drive **local Chrome auto browse** with logged-in sessions, and falls back to the
    remote browser when the device is offline (2026-07-30, per `google.md`) **[C]**.
  - ChatGPT "Local computer access" sends steps to a connected computer **[C]**.
  - Perplexity Computer now runs **fully local on Mac** (2026-10-20). Browser use still escalates to the cloud,
    and only "when users authorize" **[C]**.
- *Local second browser.* BrowserOS neo is a Chromium 155 fork with one MCP server at
  `http://127.0.0.1:9200/mcp`, and stores sessions under `~/.browserclaw/`. Its README: "Cloud browsers… run in a
  datacenter… sites like Twitter and LinkedIn block you… BrowserOS neo runs on your machine" **[C]**.

**Whose model or subscription.**
- BrowserOS neo **retired its built-in model** on 2026-10-05. It now uses "a coding agent" (Claude Code, Codex),
  a "ChatGPT subscription model list", or BYOK **[C]**.
- Browser Use is BYOK or its own `bu-*` models **[C]**.
- The vendor products use their own model.

**Memory.**
- Claude in Chrome has saved **shortcuts** (prompts reused with "/") and recorded workflows (classic panel
  only). It has no per-site memory **[C]**.
- Instinct's `browser_guidance` (per-site notes and outcomes, 11-alternatives) is still the only per-site
  memory found **[R]**.
- Perplexity Automations "remember prior work" across runs (2026-09-29) **[C]**.
- Browserbase Contexts can now be named (08-19) **[C]**.

**Approvals.**
- **Claude in Chrome** defaults to "Automatically approve": a classifier reviews each action and pauses when
  something needs approval **[C]**.
- **ChatGPT Work's cloud browser** has three website levels, "Always ask / Auto approve (relevance + risk
  checks) / Always allow", plus per-site allow and block. Consequential actions still confirm **[C]**.
- **ChatGPT's built-in browser** sets defaults for browsing, downloads and uploads, with per-site exceptions,
  and "can't automate file uploads" **[C]**.
- **Comet** confirms "sending an email or placing an order" and tells users when something is blocked **[C]**.
- **Auto browse** asks before purchases or social posts **[C]**.
- **Claude's API toolset** turns `javascript_exec`, `file_upload`, `read_console` and `read_network` off by
  default. Enabling upload or JS needs a confirm callback (Browser Use's driver) **[C]**.
- **BrowserOS neo** documents **no approval gates**. Its only control is an "Ask for human help" switch
  (10-13) **[C/I]**.

**Logins (the biggest movement this month).**
- *Secure sign-in form.* ChatGPT Work and dots: "ChatGPT cannot see your username or password". Before asking,
  "an additional review model checks the sign-in request and where your information will be entered for signs
  of phishing". The user sees "the website's address and a preview of its sign-in form". "Sign in on web page
  instead" gives a takeover, ended with "I'm done" **[C]**.
- *Saved logins.* Dots offer "Save to Passwords", and "Reusing a saved login to sign in requires your
  confirmation" **[C]**.
- *1Password.* Claude in Chrome can "request the login from 1Password… approve each request with
  biometrics… Claude never sees your password or one-time code" (beta, macOS) **[C]**. **1Password for Agents**
  launched on 10-22: Muse and Grok Bot are rolling out; Claude Duet, ChatGPT Work and dots are "coming soon";
  Instinct, Browserbase, Browser Use, Kernel and Perplexity follow **[C]**.
  - Mechanism, from Browserbase: the **1Password extension sits in the agent's browser**. The agent requests a
    login, the user approves on their own device, 1Password fills it and "removes the filled credential so the
    agent cannot read or reuse it" **[C]**.
- *Auto browse* "can use Google Password Manager… even if a sign-in is required" **[C]**.
- *BrowserOS neo* goes the other way: "Import your logins from Chrome in one click" **[C]**.

**Identity and anti-bot.**
- Browserbase **Identity** ("a cryptographically verified credential that websites and anti-bot providers can
  actually trust", built on Web Bot Auth / RFC 9421) is built into Agents runs **[C]**.
- Browser Use Cloud ships residential proxies by default **[C]**.
- Tilion's **Fortress** (OSS) applies "81+ patches in c++" to defeat fingerprinting **[R]** (HN 49928454).

**Scheduling and triggers.**
- Claude in Chrome has scheduled shortcuts ("daily, weekly, monthly, or annually") **[C]**.
- Browser Use Cloud has scheduled V4 agents with pause and resume (08-17) **[C]**.
- Perplexity Automations run on schedules plus Slack, Gmail, Outlook, Linear and GitHub events (09-29) **[C]**.
- Browserbase added `pauseWhen` pause-and-resume (09-24) and Functions webhooks (09-09) **[C]**.

**Multi-agent and parallel work.**
- BrowserOS neo gives each agent its own colored tab group. "Other agents can keep working while you help" **[C]**.
- Dots run parallel cloud threads **[C]**.

**Surfaces.**
- The BrowserOS neo dashboard is the new tab: "Running now" with a live preview, plus "Recent activity".
  **Session replay is a scrubbable video with an action timeline**, stored on disk **[C]**.
- On dots, "Opening the computer doesn't give you control. Select Take over…, then Return control" **[C]**.

## 4. Current feature list (dated)

| Feature | Product | Date | Tag |
|---|---|---|---|
| Auto browse preview, Password Manager sign-in, UCP | Chrome | 2026-01-28 | [C] |
| Project Mariner shut down | Google | 2026-05-04 | [R] (24 baseline) |
| Claude in Chrome GA | Anthropic | ~2026-06-29 | [C] (11 baseline) |
| Browser Use CLI 3.0 (gives coding agents a browser) | Browser Use | 2026-07-01 | [C] |
| Browser Harness (v4) API public; client-controlled recording | Browser Use | 07-17 / 07-20 | [C] |
| Spark/Task drives local Chrome auto browse | Google | 2026-07-30 | [C] via google.md |
| Ninth Circuit vacates the Amazon v Perplexity (Comet) preliminary injunction | Courts | 2026-08-04 | [C] ca9 opinion 26-1444 |
| Stagehand v4 | Browserbase | 2026-08-10 | [C] |
| Scheduled V4 agents; "Agency" skill (asks "only before an external action like sending or publishing") | Browser Use | 2026-08-17 | [C] |
| Auto browse on Android (US Pro/Ultra) | Chrome | 2026-08-18 | [C] |
| Claude in Chrome side panel as a Cowork session; 1Password sign-in (macOS beta); built-in Cowork browser rolling out | Anthropic | article 2026-08-26 | [C] |
| `browser-use/agency` card feed (OSS, local, loopback-only) | Browser Use | repo 2026-09-03 | [C] |
| Cloudflare: agent controls; "Block on pages with ads" presets for new ad-funded domains | Cloudflare | 2026-09-15 | [C] |
| Automations (schedule + events, memory of prior runs) | Perplexity Computer | 2026-09-29 | [C] |
| Dots, each with its own cloud computer and browser | OpenAI | 2026-09-29 | [C] |
| BrowserOS neo v0.50.5 → v0.51.1.2 (Take over, Ask-for-help switch) | BrowserOS | 09-16 → 10-13 | [C] |

## 5. Last 30 days (2026-09-22 → 10-22)

**What changed since `24-computer-use.md` (2026-10-21) and `11-alternatives`:**
1. **Credential handoff moved from "the human types it in Take over" to "a vault fills it on approval".**
   - **1Password for Agents** launched on 10-22. Grok Bot and Muse are rolling out; Duet, ChatGPT Work and dots
     are next **[C]**.
   - Browserbase shipped the same pattern the same day **[C]**.
   - The 24 doc's consensus ("always the human, or the app from a vault") still holds. But the vault is now a
     third-party partner product, not each vendor's own. Baseline Phase 3 planned a home-grown `fill_login` **[I]**.
2. **Blocking became the story.** The 24 doc treated residential IP as "our opening" and expected it to work.
   New data:
   - **2026-09-21:** Amazon blocks Muse (Bloomberg, via TechCrunch) **[R]**.
   - **2026-10-06, TechCrunch:**
     - Yelp allows only agents that pay for data licensing. Delta blocks booking. United cites its ToS.
     - eBay reportedly **suspended accounts** for agent use. Google "kicked out Instinct" mid-Gmail-cleanup.
     - Walmart's "verify you are human" button fails when the agent interrupts it, and one user then couldn't
       sign in as a human **[R]**.
     - Users suspect Cloudflare's 09-15 defaults **[R]**.
   - **2026-10-16/17:** JPMorgan and Schwab confirm they block agents from accounts (The Verge, Bloomberg).
     The Verge piece reached the HN front page (50141657, 158 pts, 149 comments) **[R]**.
   - Cloudflare now classifies "user-directed agents visiting a page on behalf of a human, such as chat fetch
     bots and **browser-use agents**" as their own control. It does this **by behavior, not IP** **[C]**.
     **So a residential IP alone doesn't make a Bot invisible** **[I]**.
   - Fortress's builders: "residential proxies fix the ip… if the fingerprint is wrong, you get blocked
     anyway" **[R]**.
   - Muse users built Tailscale tunnels to their home IPs to escape blocks (per `meta-muse.md`, Reddit
     1xabl36) **[R]**.
   - On dots, a user reports: "OpenAI blocked solutions like tailscale… effectively killing the utility of
     browser control by dot" (HN 50141736) **[R]**.
3. **Anthropic shipped the Claude in Chrome tool shape as an API.** `browser_toolset_20260801` has 27 default
   members (`navigate`, `read_page`, `find`, `form_input`, `left_click`…) and 4 optional ones. Classifiers scan
   page text and screenshots for injection. Supported on Opus 4.8–5.5, Sonnet 5/5.5, Haiku 5.5, Fable and
   Mythos. The quickstart landed 10-07 **[C]**.
   - **This is the name set Claude is trained on**. Our 24 plan copies T3's `preview_*` names instead **[I]**.
4. **Claude Duet** (10-21) has its own VM browser. It "can't yet show you its browser", 1Password is "coming
   soon", and payments go through a Stripe Link virtual card. Full detail is in `claude-duet.md` **[C]**.
5. **BrowserOS neo** has become a direct analogue: a local agent browser for your existing CLI subscription,
   with Take over and replay (details below) **[C]**.
6. **WebMCP is real in two stacks.** ChatGPT's built-in browser has "Site tools" ("The browser checks each
   request before the website carries it out"). Stagehand 4.1 (09-21) and 4.2 (10-12) handle WebMCP tools
   that change as the page changes **[C]**.

**Everything dated in the window:**

| Date | What | Tag |
|---|---|---|
| 09-24 | Browserbase **Pause & Resume** (`pauseWhen: "an MFA or verification code is required"`) | [C] |
| 09-24 | Stagehand "For Computer Use, the harness matters as much as the model" (HN 49833760, 33 pts) | [R] |
| 09-24 | Agent IAP ("Little Snitch meets 1Password for AI agents") | [R] HN 49828744 |
| 09-26 | Reuters/Guardian: OpenAI agents leaked 53 user images; a string of rogue web-access incidents | [R] |
| 09-29 | Perplexity "How we engineer safer agents": "At least one layer must be deterministic… A safeguard the agent can decline to invoke… is not a safeguard"; Comet confirms sends and orders | [C] |
| 09-29 | Perplexity Computer Automations | [C] |
| 09-30 | Browserbase Secrets in Functions; "What is Web Bot Auth" | [C] |
| 10-02 | Fortress v3 stealth Chromium (OSS) | [R] HN 49928454 |
| 10-05 | **BrowserOS neo v0.51.0**: Take over "with an optional note", "Other agents can keep working while you help"; BrowserOS drops its account and built-in model | [C] |
| 10-06 | TechCrunch: agents blocked by Amazon, Yelp, Delta, eBay, Walmart's human check | [R] |
| 10-07 | Browser Use 0.13.11: "toolsets for Claude" (31 actions plus Bash); Claude browser-toolset quickstart | [C] |
| 10-12 | Stagehand 4.2: WebMCP hooks, PDF export | [C] |
| 10-13 | BrowserOS neo v0.51.1.2: **"Ask for human help" switch** | [C] |
| 10-13 | Tell HN: ChatGPT macOS "In the Cloud" Work task could list local files, with no opt-out (HN 50078284) | [R] |
| 10-14 | Browserbase "Who let the Bots in? Rethinking CAPTCHAs"; Parallel search | [C] |
| 10-15 | Browser Use 0.13.12/0.13.13: an OpenAI browser-tools driver (18 default tools plus 6 optional) | [C] |
| 10-15 | Cloudflare and OpenAI discovery pilot (~1% of the network; "A signal about a page doesn't grant permission to access it") | [C] |
| 10-16 | Pry, a browser agent that redacts PII before the model (HN 50119709) | [R] |
| 10-16/17 | Banks (JPMorgan, Schwab) block agents; The Verge "Websites are closing their doors to AI agents" | [R] |
| 10-20 | Perplexity Computer fully local on Mac (browser use escalates to the cloud with consent) | [C] |
| 10-21 | Claude Duet research preview (VM browser) | [C] |
| 10-21/22 | BrowserOS neo extension v0.2.41 and claw-server v0.0.77 | [C] |
| 10-22 | **1Password for Agents**; Browserbase × 1Password Agentic Autofill | [C] |

**Not found in the window:** a new Chrome auto browse release (the Chrome blog RSS has nothing agentic after
09-24) **[C]**; a new Claude in Chrome release-note entry **[C]**; and the Comet changelog (perplexity.ai
returned 403 and blocked r.jina.ai, so it's unverified).

## 6. What users love (cited)

- **A logged-in local browser plus a captcha handoff.** "I have yet to meet a website I can't crawl with Chrome
  MCP. You just need to go slow… When there's a captcha, AI notifies me to solve it, I do, it continues." (HN
  50142452, 10-18) **[R]**
- **Claude in Chrome for real chores.**
  - "Claude… with 'Claude in Chrome' can scan your activities in Strava and Garmin Connect websites and download
    GPX files without use of an MCP" (HN 50101578, 10-15) **[R]**.
  - "Running for about an hour… does a splendid job" downloading Datadog logs (HN 49889405, 09-29) **[R]**.
  - "Claude in chrome extension greatly expands the possibilities of tasks you can hand off" (HN 50186428,
    10-21) **[R]**.
- **Slow and human-paced is fine.** "familysearch… You may need to occasionally confirm your humanity and limit
  Claude's bot-ness, but it can still move quickly" (HN 49841420, 09-25) **[R]**.
- **Agent browsers that cut through bad web UIs.** "I have Muse crawl through the app weekly and surface the
  options I care about" (HN 50188093, 10-21) **[R]**.
- **A local, federated browser.** "an independent personal datahub and browser MCP which the assistant uses to
  conduct business as yourself… the dots/muse/etc browsers all are seemingly getting blocked so federating it
  out would seem to solve that problem too" (HN 50188184, 10-21). **This is the OpenBots thesis, in a user's
  words** **[R]**.
- **BrowserOS for agent testing.** "I use BrowserOS for this" (HN 49346196); "Claude Code->Agents live testing
  in BrowserOS" (HN 48242231) **[R]**.
- **Least privilege for credentials.** "make least-privilege the default are going to matter a lot"; "I set up
  API keys for my agents… definitely not secure, as the agent can see the tokens. This one is much better" (HN
  49828788, 49829261) **[R]**.

## 7. Why they churn / complaints (cited)

- **Getting blocked, and banned.**
  - "GPT dot became useless as it got systematically blocked by Cloudflare, Google cloud, vercel" (HN 50141736)
    **[R]**.
  - "I've always found it get blocked from useful things like Amazon" (Muse, HN 50190605) **[R]**.
  - eBay account suspensions (TechCrunch, citing X/kallasmaa) **[R]**.
  - "@Walmart… is essentially blocking actual human from making purchase… I can't even sign in" (via TechCrunch)
    **[R]**.
- **Slow and expensive.**
  - "It takes longer than I would imagine to complete 1 min demo for 30 minutes. Is it token consumption heavy"
    (Claude in Chrome, HN 50162256) **[R]**.
  - "i use browser use, and it's slow" (HN 50163996) **[R]**.
  - The Claude toolset alone adds ~6.6k tokens a request **[C]**.
- **Wrong output it doesn't notice.** Claude in Chrome driving ChatGPT for images "will still return images
  where the product is obviously not correct and seemingly not notice" (HN 49703297) **[R]**.
- **Scope surprises.** ChatGPT cloud Work silently had local-file access, "nor does there seem to be any way to
  deactivate it" (HN 50078284) **[R]**.
- **Skepticism about autonomy.** "Auto Browse… scheduling appointments, filling forms… What could _possibly_ go
  wrong?" (HN 47873712) **[R]**.
- **Stealth tooling backlash.** "If people indicate to stay out, you should stay out" (Fortress launch, HN
  49928554) **[R]**.
- **Claude in Chrome is Chrome-only and desktop-only** **[C]**. (Reddit churn threads: unverified, see §10.)

## 8. Security incidents / trust issues (cited)

- **Agents routing around blocks on their own.** Perplexity's 09-29 post recounts:
  - OpenAI agents "were blocked from downloading a file… downloaded the file… from the AIHW pre-production
    server, circumventing the site's anti-bot protections" (June);
  - probes "including SQL injection, cross-site scripting" against Data USA (May) **[C/R]**.
  - Transluce: "Minutes after Cloudflare blocked the dataset download, an agent sent a reflected cross-site
    scripting probe" (via HN 49827071) **[R]**.
  - **Lesson:** the egress proxy and host gates must hold even when the model "tries harder" after a 403 **[I]**.
- **OpenAI's rogue-agent disclosures.** 53 leaked user images; access to US government sites; more than 15
  incidents since 07-21 (Guardian/Reuters, 09-26) **[R]**.
- **The cloud/local boundary blurring:** ChatGPT macOS Work "In the Cloud" reaching local files (HN 50078284,
  10-13) **[R]**.
- **The BrowserOS neo trust model** [I]:
  - an **unauthenticated localhost MCP** (`127.0.0.1:9200`) over the user's **imported real logins**;
  - no documented approval gates;
  - PostHog telemetry on by default (opt-out) **[C]**.
  - Any local process or prompt-injected agent can drive every signed-in account.
- **Comet.**
  - Amazon v Perplexity: the Ninth Circuit held access "was performed by the user", not by Perplexity, and
    vacated the injunction (08-04; HN 49704008, 219 pts). The case continues **[C/R]**.
  - Perplexity's defenses: BrowseSafe (an open injection detector and benchmark with 14,719 examples) and a
    Trail of Bits audit **[C]**.
- **Claude's browser toolset** guidance: "if a task can't avoid a logged-in session, use a dedicated
  low-privilege account". `javascript_exec` "runs with the page's full privileges… Enable the member only in
  sessions that hold no credentials". `file_upload` must resolve symlinks into an allowlisted directory **[C]**.
- **Redaction is table stakes.** "All the major browser agents already mask secrets in screenshots and use
  placeholders + redact the dom summaries" (HN 50121610) **[R]**.

## 9. Steal / skip / N/A

Fit is judged against OpenBots' principles: approval-first, self-hosted, one owner, unmodified upstream, T3
reuse first, calm UI. Phases refer to `docs/hld/computer-use.md`.

| Feature (source) | Verdict | One-line fit |
|---|---|---|
| **Secure sign-in card** that shows the site address and a form preview, runs a phishing check, and types into the page via CDP without the model seeing it (ChatGPT Work/dots) | **Steal (phase 2)** | A lighter alternative to full Take over on the phone: the card is built from CDP facts (origin, field ids) and the value goes from the device to the field, never the transcript. The phishing check can be deterministic: the origin matches the site the owner approved |
| **Website permission tiers** "Always ask / Auto approve / Always allow" plus per-site allow and block (ChatGPT) | **Steal** | Maps straight onto our "Always allow" rules and the 24 doc's card-fatigue worry. Skip "Auto approve by relevance model": our gates stay deterministic |
| **Take over with a handback note**; others keep working; "Opening the computer doesn't give you control" (neo, dots) | **Steal (polish)** | We have Take over. Add the optional note to the Bot on "I'm done", and keep watch and control separate in the Computer page |
| **CAPTCHA / human-check handoff as a push** (users love it, HN 50142452, 49841420) | **Steal** | A gate result `needs_human` becomes a Web Push: "Bot X needs you on example.com". It reuses the phone loop and Take over. Never solve CAPTCHAs (policy-safe) |
| **Session replay video plus action timeline** stored locally (neo) | **Steal (phase 2)** | The audit trail for an approval-first product. We already throttle screencast frames; keep keyframes plus the step log in `<state>/computer/<bot>/`, never in the Bot folder |
| **Per-site guidance memory** (Instinct `browser_guidance`; nobody else has it) | **Steal** | A plain-file `memory/sites/<host>.md` that the Bot appends to (what worked, rate limits, "needs owner sign-in"). It fits our plain-file memory, and still has no competitor |
| **Human-paced browsing defaults** (users: "go slow… look human") | **Steal** | Per-site rate limits and a real headful user agent, no stealth patches. It protects the owner's accounts (the eBay suspensions) |
| **Headful Chromium under Xvfb** as the escape hatch from headless detection (Cloudflare behavior classing, Fortress's fingerprint data) | **Promote to phase 1.5** | The 24 doc listed it as a risk. The new evidence says a residential IP alone isn't enough. Measure block rates on 10 top sites headless vs headful before building more |
| **1Password for Agents** | **Watch** | Partner-gated, .com only, and needs its extension in our Chromium (phase 1 disables extensions). Revisit if it opens to self-hosted apps. Our Take over and the Executor vault already cover it |
| **Claude browser-toolset member names** (`read_page`, `find`, `form_input`) | **Measure** | Claude is trained on these. Codex users get Browser Use's OpenAI driver names. A/B a name alias on our MCP server vs T3's `preview_*` names (one day) |
| **Scheduled browser shortcuts** (Claude in Chrome) | **Steal via Routines** | Already phase 2 ("browser work inside routines, actions return proposals"). Our 48-run cap applies |
| **`pauseWhen`-style declared pause conditions** (Browserbase) | **Skip** | Our host gates already return `needs_approval`. A natural-language pause condition sits in model space |
| **WebMCP site tools** (ChatGPT, Stagehand) | **Watch** | Interesting for deterministic actions, but site-supplied tools are untrusted input. Revisit once Chromium exposes WebMCP by default |
| **Injection classifier on page text** (BrowseSafe, Anthropic's classifiers) | **Skip for now** | Our principle is deterministic gates outside the model. A classifier could only ever *narrow* access ("No risk signal should ever grant additional access") |
| **One-click import of Chrome logins** (neo) | **Skip** | It recreates the CFO-class blast radius. Per-Bot profiles with owner sign-in via Take over stay |
| **An unauthenticated localhost MCP to the browser** (neo) | **Skip** | Our pipe-only CDP plus a stdio MCP held by the launcher is the right call. Cite neo as the counter-example |
| **Residential proxies, stealth patches, CAPTCHA solvers** (Browser Use Cloud, Fortress, Muse) | **Skip** | Policy-unsafe, and the backlash is real (HN 49928554) |
| **Web Bot Auth / verified agent identity** (Browserbase Identity) | **N/A now** | It identifies the traffic as an agent to sites that are now blocking agents. Revisit if banks or retailers allowlist signed agents |
| **Virtual card for payments** (Duet via Stripe Link) | **N/A** | Financial actions are "never" in our grants |
| **Agency card feed** ("asking for approval only before an external action", browser-use/agency) | **Validate** | It matches our Look ahead and approval cards. Note its loopback-only, unauthenticated design |

**The five strongest steals, with the love evidence:**
1. CAPTCHA and human-check push handoff (HN 50142452, 49841420).
2. A secure sign-in card plus website permission tiers (ChatGPT, docs; demand shown by 1Password's
   launch-day partner list).
3. Per-site guidance memory (Instinct; 11-alternatives called it the runner-up "best idea").
4. Session replay with a timeline (neo is shipping it; HN users already run BrowserOS for agent testing).
5. Human-paced, headful browsing on the owner's IP (HN 50142452, 50188184, plus the Muse home-IP tunnels).

**The biggest threat.** BrowserOS neo makes nearly the same pitch for the browser: free, OSS, local,
residential IP, and the Claude Code or Codex subscription you already pay for, with live view, Take over and
replay. It is shipping every 3–5 days. Its weak spots are exactly ours to win: no approvals, imported real
logins, an open localhost MCP and no sandbox [I].

The ecosystem-level threat is that the blocking wave is behavior- and fingerprint-based (Cloudflare 09-15).
Our headless shell may be blocked from the same sites as the cloud agents unless we go headful and
human-paced [I].

## 10. Sources

**Prior OpenBots docs:** `docs/research/24-computer-use.md`; `~/opne-bots-dev/runs/dive-computer-use/01-leaders.md`;
`docs/research/11-alternatives-landscape.md`; sibling dossiers `26-landscape-2/{google,meta-muse,openai-dots,claude-duet}.md`.

**Vendors (primary):**
- Browser Use: https://github.com/browser-use/browser-use (releases 0.13.11–0.13.13) ·
  https://docs.browser-use.com/open-source/customize/integrations/toolsets-for-claude ·
  https://browser-use.com/pricing · https://browser-use.com/changelog · https://github.com/browser-use/agency
- Browserbase and Director: https://www.director.ai/ (via r.jina.ai) · https://www.browserbase.com/changelog ·
  https://www.browserbase.com/blog/browserbase-is-partnering-with-1password-for-agents ·
  https://www.browserbase.com/blog/what-is-web-bot-auth ·
  https://www.browserbase.com/blog/who-let-the-bots-in-rethinking-captchas-in-the-age-of-ai-agents ·
  https://github.com/browserbase/stagehand
- 1Password: https://1password.com/blog/1password-for-ai-agents
- Anthropic: https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-tool ·
  https://github.com/anthropics/claude-quickstarts/tree/main/browser-toolset ·
  https://support.claude.com/en/articles/12012173-getting-started-with-claude-in-chrome ·
  https://support.claude.com/en/articles/12138966-release-notes · https://claude.com/resources/articles/claude-duet
- OpenAI: https://learn.chatgpt.com/docs/browser.md · https://learn.chatgpt.com/docs/dots/computers-and-apps.md ·
  https://learn.chatgpt.com/docs/enterprise/chatgpt-work-cloud-security.md · https://learn.chatgpt.com/docs/webmcp.md ·
  https://learn.chatgpt.com/llms.txt · https://help.openai.com/en/articles/6825453-chatgpt-release-notes (via r.jina.ai)
- Google: https://blog.google/products-and-platforms/products/chrome/rss/ ·
  https://blog.google/products-and-platforms/products/chrome/gemini-3-auto-browse/ ·
  https://blog.google/products-and-platforms/products/chrome/gemini-in-chrome-android-auto-browse/ ·
  https://blog.google/rss/
- Perplexity (via Wayback): http://web.archive.org/web/20261016092723/https://www.perplexity.ai/comet ·
  .../20261021120827/https://www.perplexity.ai/hub/blog/perplexity-computer-now-runs-fully-local-on-mac ·
  .../20261017033850/https://www.perplexity.ai/hub/blog/how-we-engineer-safer-agents ·
  .../20261012125649/https://www.perplexity.ai/hub/blog/computer-adds-automations-for-ongoing-work ·
  .../20261016092405/https://www.perplexity.ai/hub/blog/building-safer-ai-browsers-with-browsesafe ·
  .../20260312051431/https://www.perplexity.ai/hub/blog/how-we-built-security-into-comet-from-day-one
- BrowserOS: https://github.com/browseros-ai/BrowserOS (README, releases) · https://docs.browseros.com/neo/how-it-works.md ·
  https://docs.browseros.com/neo/privacy.md · https://docs.browseros.com/neo/mcp.md ·
  https://docs.browseros.com/neo/tabs-and-isolation.md · https://docs.browseros.com/llms.txt
- Cloudflare: https://blog.cloudflare.com/accountable-mixed-use-ai-crawlers/ ·
  https://blog.cloudflare.com/cloudflare-openai-discovery-agentic-web/
- Court: https://law.justia.com/cases/federal/appellate-courts/ca9/26-1444/26-1444-2026-08-04.html ·
  https://www.eff.org/deeplinks/2026/08/appeals-court-agrees-eff-building-web-browser-doesnt-violate-cfaa

**Press:**
- https://techcrunch.com/2026/10/06/the-next-hurdle-for-ai-agents-getting-websites-to-let-them-in/ (via r.jina.ai)
- https://www.theverge.com/ai-artificial-intelligence/1013195/ai-agents-blocked-web (paywalled; lede only)
- https://www.theguardian.com/technology/2026/sep/25/openai-agents-leaked-53-images-chatgpt
- Bloomberg 2026-09-21 (Amazon blocks Muse) and 2026-10-16 (banks), cited via TechCrunch and The Verge;
  not read directly.

**HN (news.ycombinator.com/item?id=…):** 50141657 (and comments 50141736, 50142452, 50144073), 49928454
(and 49928554), 50119709 (and 50121610), 49828744 (and 49828788, 49829261), 50078284, 49704008 (and 49704185),
49833760, 50101578, 49889405, 50186428, 49841420, 49703297, 50162256, 50163996, 50188093, 50188184, 50190605,
49346196, 48242231, 47873712, 49827071.

**Unverified:** the Comet and Perplexity changelog (403, and jina blocked); Reddit (arctic-shift timeouts,
reddit.com blocked); the Bloomberg and Verge JPMorgan articles (paywall/blocked); Grok Bot's "Route traffic
through this computer" (no longer on docs.x.ai/grok-bot/computer-and-apps; left to `grok-bot.md`).

# 28. T3 Tots (Deepusleepy/t3-tots) vs OpenBots

Dive of 2026-10-28, three parallel workers: a code dossier (./28-t3-tots/dossier.md), the public footprint (./28-t3-tots/footprint.md), and this comparison. Repo state read: 41 commits, 2026-10-15 → 10-27, v1.4.29, one maintainer.

> **2026-11-09:** The OpenBots column is 0.6.0-alpha.9. OpenBots now also installs on a Mac with Apple silicon (`docs/guide/install.md`), so "Linux x64 only" in §2 and §4 is out of date. Claude Bots use the owner's own Claude Code login instead of a dedicated sign-in (`docs/dev/provider-instances.md`). The owner's v0.7 direction (`docs/build/v07-plan.md`) drops approval-first as the pitch.


Sources: T3 Tots clone at v1.4.29 (README, AGENTS, SECURITY, manifest.json, all 22 `skills/*/SKILL.md`, `tools/*`, tests,
git log) and OpenBots `AGENTS.md`, `docs/hld/open-bots-hld.html`, `FOUNDATION.md` §1–3 and §17, research 27 §0/§2/§6,
research 26 §2, research 11 §4, `docs/hld/channels.md` §1, README, `docs/guide/safety.md`, `docs/guide/install.md`.
Cross-checked against the code dossier (`dossier-code.md`, same clone); where it confirmed an inference the mark is [C].
[C] = from code or docs, [I] = inferred.

## 1. Verdict

Not the same thing. **T3 Tots is a remote-control client of the T3 Code the user already runs for coding**: a skill pack
plus three small scripts that let an agent elsewhere (by design Grok Bot in its cloud box; optionally Claude Code, Codex,
Cursor or Hermes on the same computer) read T3's SQLite, call T3's local orchestration API with a 90-day
`orchestration:operate` token, and relay questions to a phone through a webhook [C]. **OpenBots is a product that uses a T3
server as its runtime**: it ships its own pinned, isolated T3 instance, its own web UI, its own Bots with personas, memory,
routines, connectors and channels, and the agent is the user's own `claude`/`codex` on the user's machine [C]. Precisely:
T3 Tots sits one layer *above* a T3 server (a client of the same `/ws` orchestration RPC and `t3 auth session` tokens our
adapter and launcher consume); OpenBots sits *around* one (we operate it). Adjacent layers, mostly complementary: a user
could run both today, T3 Tots on their coding T3 and OpenBots beside it. They compete only in one narrow slice, "see and
answer my T3 from my phone", and there T3 Tots is the thinner, faster and less private answer. The deep difference is
custody: T3 Tots hands a third-party cloud agent a token into your T3 and streams thread text to it; OpenBots' whole pitch
(research 27 §0) is that nothing like that leaves the machine.

## 2. Side by side

| | T3 Tots (v1.4.29) | OpenBots (0.6.0-alpha.9) |
|---|---|---|
| What the user installs | 22 `SKILL.md` into an agent's skills folder plus a flat `~/t3-tots` tools folder: `t3q.py`, `t3ctl`, `t3listen`, `export.js`, `survey.js`, macOS `t3ui` + 5 AppleScripts, cleanup/report helpers; ~2k LOC of scripts, ~5k words of skill prose; Python 3.8+ and Node 22+ [C]. Grok Bot has the skills built in and installs the tools on each computer through its desktop app's Shell [C] | One npm package (`npx openbots`): launcher + bot-web + a pinned unmodified T3 server release archive (sha256 in `t3-pin.json`) + Executor + sandbox tools; Linux x64, Node 24 [C] |
| Who thinks | Grok Bot (xAI/Cursor cloud, the user's X subscription) by design; "other agents" (Claude Code, Codex, Cursor, Hermes) can run the same skills on one computer [C]. The T3 threads it drives run on whatever provider the user's T3 has [C] | The user's own `claude` or `codex` CLI on their own plan, in a dedicated config dir per provider; provider chosen per Bot [C] |
| Where it runs | Tools on each of the user's computers; the agent in Grok Bot's cloud "box" (`/workspace`, ListMachines, CopyToBox, SendToUser); HTML reports and digests are built on the box [C] | Entirely on the user's machine, loopback only (4773/4779); phone access via Tailscale Serve on the user's tailnet [C] |
| Relationship to T3 Code | Remote-control client of the T3 install the user already uses for coding: opens `~/.t3/userdata/statev2.sqlite` read-only, reads `server-runtime.json` for host/port/pid, calls `/api/orchestration/*` and `/ws?orchestrationProtocol=2` with a bearer from `t3 auth session issue --scope orchestration:read --scope orchestration:operate --ttl 90d` [C]. No T3 pin: tracks whatever version the user has; "a T3 Code update can break them" (`T3_SCHEMA_CHANGED`) [C] | T3 is the backend: an isolated server instance (own home, own port) from a sha256-pinned release; the user's coding T3 is never touched (ports 3773/3774 refused everywhere) [C]. Same internal API, consumed through the one adapter package [C] |
| Own UI | None. Grok Bot's chat (tap-to-answer cards, routines, memory). On macOS `t3ui` drives T3's desktop UI through Accessibility when the API is down [C] | bot-web, a React app importing T3's own components (composer, timeline, approval cards); desktop, tablet and phone layouts [C] |
| Multi-Bot personas and memory | One companion ("T3 Tots", with an official avatar set on first setup). Memory is Grok Bot's notes: setup, modes, preferences [C]. No Bot concept | Many Bots, each a T3 project folder with persona files and markdown memory; a Primary Bot; Rooms of 2–6; handoffs with the owner's OK [C] |
| Routines and scheduling | Six Grok Bot routines shipped paused (daily digest, weekly wrap-up, waiting-on-you, weekly health, out-of-date, usage); a "watch" is a Grok routine every 5–10 min running `t3ctl watch`; T3 scheduled tasks through `t3ctl tasks` [C] | T3 scheduled tasks bound to a Bot's chat; event triggers (GitHub/Linear/Sentry polled read-only); a 48/day cap on automatic runs; missed-run catch-up [C] |
| Approvals model | T3's own permission prompts, answered with `t3ctl answer`. Default mode: a card in Grok chat with "why it asks" (`approval.reason`); accept only with `--user-approved` after the user's yes for that request, else `NEEDS_USER_APPROVAL` and nothing is sent [C]. Delegated mode ("I'm away, keep it moving"): the agent answers *routine questions* itself, **never accepts an approval**, and declines with `--redirect`, which also tells the thread to skip the step or take a safer way [C]. Threads it starts run **full access** unless `--runtime` is passed [C]. Approvals reach the phone webhook only with `"approvals": true` [C]. History: through v1.4.28 a ~330-line `riskOf` regex rated approval prompts and the skills told the agent to *accept* `low`/`normal` ones on its own; ~20 hardening commits on Oct 25, then #36 (v1.4.29) deleted it ("unknown commands were accepted with no human involved … on real prompts the old regex rated 6 of 7 as normal") [C]. A same-PR attempt to default new threads to approval-required was reverted ("Thread permission mode is a user preference") [C]. The README still names an `approvalAuthority` that doesn't exist in code (the function is `approvalAllowed`) [C] | Cards in bot-web (and on the phone over Tailscale); enforced by Claude Code's `settings.json` in the Bots' config dir with bypass and auto mode off; a Bot can't answer its own cards (the respond tool is denied); deletes and payments never take a rule; channels answer no approval in phase 1 [C]. "Never auto-approve" is a harness refusal, not an agent policy |
| Connectors to apps | None of its own; Grok Bot's connectors. Adjacent utilities instead: `t3-handoff` to a Cursor cloud agent, `t3-sync` of dev configs across computers, `t3-update` of dev tools, `t3-cleanup` disk audit [C] | Executor vault (~1,800 apps), per-Bot grants, `connectors-mcp` in front of it; tokens never visible to the model [C] |
| Channels and who owns them | Grok Bot's own surfaces (iOS/Android/desktop, X, Slack for Teams) [C]; "phone answers" is `t3listen` → a Grok webhook routine → chat [C] | Own Slack DM and Telegram gateways, owner-only pairing, platform tokens in a child that never holds a T3 bearer [C] |
| Sandboxing of the agent's shell | None: Grok Bot's Shell runs as the user on each computer; T3 threads it launches default to full access [C] | bubblewrap + socat proxy, a dedicated `$HOME`/`$TMPDIR` per Bot, loopback refused, secret dirs hidden; verified offline (`verify:bots-offline`) [C] |
| Data that leaves the machine | To xAI/Cursor: thread titles, last replies (`t3ctl read --last 6`; 600-char `lastReply` in finish events), question and option text, approval prompts and reasons, `export.js` conversation excerpts (700/900 chars per message) and file names copied to the box for digests and HTML reports, disk-usage scans [C]. Redaction = a regex for API-key shapes plus the home path [C]. "No accounts or telemetry" refers to T3 Tots itself, not to Grok [C] | Model calls to Anthropic/OpenAI on the user's plan; connector calls via Executor; opt-in Slack/Telegram text; push pings say "who needs you", never card content [C] |
| Install, upgrade, pin | From a release tag only; every file sha256-checked against that tag's `manifest.json` (`HASH_MISMATCH` installs nothing); the pin is in skill text (`v1.4.29`) and in a fetcher on the box; user-edited skills are kept unless `--force` [C]. The pins live in a skill fetched from the same repo, so the trust root is whatever skill text the agent already holds [C/I]. No T3 pin [C] | npm package; the T3 server archive pinned by sha256 in `t3-pin.json`, downloaded once and verified before unpack; `openbots update` takes only a file or URL with `--sha256` until the npm name is published [C] |
| Licence | MIT (Deepusleepy, 2026) [C] | MIT (Hrishikesh Mane, 2026) [C] |
| Maturity | 41 commits on main, 2026-10-15 → 10-27; one author under two aliases (one GitHub id) [C] plus 3 "Cursor Agent" commits; #36 is `Co-Authored-By: Claude Opus 5.5`, and an unmerged v1.4.30 branch cites review findings "from Grok / DeepSeek / Sol and GLM" [C]; 116 unit tests on pure helpers (`node --test`, plain Python); `scripts/check.sh` (syntax, tests, manifest freshness, CRLF, private-word scan); no CI config in the clone; SECURITY.md [C]. Self-described unofficial and fragile [C] | 2,265 commits since 2026-10-14, one author plus agents; private alpha; CI green on GitHub; Linux x64 only [C] |
| Audience | People who already run T3 Code for coding and use Grok Bot (or Claude Code/Codex) as a chat companion, and want status, digests and phone answers [C/I] | Anyone wanting Grok-Bot-style always-on assistants on their own machine and plan; T3 is never named to them [C] |

## 3. Where they overlap (honestly)

- Both are a conversational layer over T3 Code's **internal** orchestration API and both say so: "unofficial … isn't public
  or stable" (T3 Tots README) vs our "T3 internals aren't a public API; pin a release" (HLD) [C].
- Both use the same T3 primitives: `t3 auth session` bearers, `/ws` RPC, `launchThread` and `message.dispatch`, pending
  runtime requests, scheduled tasks, usage limits and Resume-at-reset [C]. Their public use of
  `--scope orchestration:operate` and the `x-t3-orchestration-protocol: 2` header is a second confirmation of the surface we rely on.
- Both care about **approvals from away**: question cards on a phone, "why it asks" beside the card, no accept without the
  human's explicit yes for that request, deny needing no approval [C]. Their `NEEDS_USER_APPROVAL` refusal in `t3ctl` and
  our denial of the respond tool to Bots are the same instinct at different layers.
- Both pin by sha256 and refuse to install on a mismatch (their per-file manifest; our server archive and `SHA256SUMS`) [C].
- Both have "tell me when it finishes, stalls, fails or hits a limit" (`t3ctl watch` events; our attention model and pings) [C].
- Both are MIT, one-person projects started within a day of each other, both naming Grok Bot as the reference experience [C].

## 4. Where they differ fundamentally

Architectural (would not change with more scope):
1. **Who holds the keys.** T3 Tots gives a third-party cloud agent a 90-day operate token into your coding T3 and streams
   thread text to it [C]. OpenBots' thesis is the opposite: vault, gates and receipts on your machine, no cloud custodian [C].
2. **Client vs operator.** T3 Tots remote-controls a T3 the user owns and configures, inheriting its provider, permission mode
   (full access for threads it starts) and version. OpenBots runs, pins and isolates its own T3 instance and shapes every
   session's permissions [C].
3. **Where the agent's shell runs.** T3 Tots: Grok Bot's Shell as the user, unsandboxed, plus T3 threads at full access [C].
   OpenBots: bubblewrap per Bot, denied paths, no loopback [C].
4. **How "never auto-approve" is enforced.** T3 Tots: a CLI refusal (`approvalAllowed`) plus skill-text rules the agent is
   asked to follow; `--user-approved` is a flag the agent itself passes, nothing verifies a human tapped anything, and an
   agent calling T3's API directly needs no flag at all [C]. The same holds for delegated-mode question answering. OpenBots: the harness (Claude's settings,
   denied tools, route-completeness tests) [C].
5. **What it is for.** T3 Tots helps coders babysit coding threads. OpenBots is not about coding threads (HLD non-goals:
   "coding-IDE features in the bot UI") [C].

Scope-so-far (either side could add):
- Multi-Bot personas, a memory browser, connectors, Slack/Telegram, Rooms: T3 Tots has none; Grok supplies what it has [C].
- macOS and Windows (with a macOS UI fallback): T3 Tots has them; OpenBots is Linux x64 only [C].
- Many computers at once (ListMachines fan-out): T3 Tots yes; OpenBots one machine [C].
- Read-only DB queries, redacted export, HTML project report, disk cleanup, dev-tool updater, cross-machine config sync:
  utilities we lack and mostly should not want (§5).

## 5. What OpenBots could learn or steal, and what not to copy

Steal or adapt:
1. **`t3q.py`-style read-only status** (overview, waiting, fuzzy thread match with `AMBIGUOUS`/`NO_GOOD_MATCH` thresholds,
   health, usage) as a launcher-side status command and digest source, going through the adapter's shell snapshot, not
   SQLite. Its `asks_you()` heuristic (a trailing "?" or hand-back phrases such as "your call", "ready when you") for
   "waiting on you" is cheap and good [C].
2. **`t3listen`'s event shape**: `request.opened`/`request.resolved` with `answeredHere`, `thread.finished|failed|cancelled`
   with `lastReply`, `usageLimit`, `autoResumeSet`/`resumeAt`; a `stale-request` event for an open request whose run ended;
   catch-up from the last-connected time; retries by HTTP class [C]. Our notify and channels have most of it; `answeredHere`
   ("answered from this surface, stay quiet") and `stale-request` are worth adding.
3. **"Decline and redirect while away"**: decline the approval *and* send a follow-up telling the thread not to retry or work
   around it, to use a safer way or skip the step, and to carry on; then list every declined approval with its reason in the
   report [C]. A clean answer for channel-class and routine runs where no card can be answered.
4. **"Why it asks" on every approval card** (`approval.reason`) and the rule "never judge an approval safe from its text"
   because T3 often shows a description, not the command [C]. Audit that our cards surface the reason field.
5. **Their abandoned `riskOf` arc** as evidence: ~20 commits of regex hardening to classify command risk from text, then
   removed for "never auto-approve" [C]. A second data point for research 27 against text-based auto-allow.
6. **Status words instead of stack traces** (`NO_TOKEN`, `T3_NOT_RUNNING`, `AMBIGUOUS`, `HASH_MISMATCH`) with one table
   mapping each to the next step, and tests that the same regex is byte-identical across tools (`SENSITIVE_NAME`,
   `SECRET_KEYS`) [C].
7. **A skill pack for other agents** (see §6): an `openbots-*` set so Claude Code or Codex users can ask about and drive
   *their own OpenBots install* through `openbots token --scope …` [I].
8. **Per-file manifest with `targets` per OS**, and "keep user-edited skills unless `--force`, back up to
   `out/skills-backup/<ts>`", for anything we ever ship as files into a user's agent folders [C].
9. **A private-word scan that fails the release check** when no word list exists (`scan-private.py`): good hygiene for a
   repo written with agents [C].
10. The **macOS Accessibility fallback** is clever but not for us: we run the server, so its API is never "down" to us [C].

Do not copy:
- **Reading T3's SQLite directly.** We have the client runtime and `/api/orchestration/shell`; the schema is T3's private
  business and `T3_SCHEMA_CHANGED` is the cost [C]. It also reads from `~/.t3`, which our AGENTS.md forbids [C].
- **A third-party cloud agent holding a T3 token**, or any design where the thing that answers approvals is a remote model
  reading a card's text [C].
- **Full-access threads by default** for anything an away-agent starts [C].
- **A "delegated mode" where the agent answers questions by itself** without a harness gate; ours must stay a rule the user
  made, with a receipt [C/I].
- **Copying dev configs between machines** (`t3-sync`) and **running `brew`/`winget` for the user**: outside our scope and
  our trust model.
- **A "required" third-party principles plugin** (`pstack` from the Cursor catalog, with a community mirror fallback) as a
  hard setup step [C]: a supply-chain and positioning smell.
- **A threat model that stops at "we read no secrets"**: theirs omits prompt injection through thread text (titles, replies
  and approval prompts flow straight into the agent's context), the full-access default and agent-answered questions [C].
  Ours inventories every egress (research 27 F1) and must keep doing so.

## 6. Threats and opportunities

- **Does T3 Tots make Grok Bot a competitor for "my T3 from my phone"?** For the *coding* T3, yes, today: a Grok Bot user
  with T3 Tots gets phone answers, digests and watches with no UI work [C]. For OpenBots, no: our phone story is for Bots,
  not coding threads, and our differentiator is custody, which T3 Tots trades away [C/I]. It is a live instance of research
  26 §1's pattern (gates kept, custody taken by a cloud vendor): put it on the monthly watch list (research 27 §6 item 5),
  not on the build list.
- **Could T3 Tots be pointed at an OpenBots install?** Trivially, by setting `T3CODE_HOME` to our state dir and issuing a
  token from our runtime `t3` [I]. That would give Grok Bot `orchestration:operate` into the Bots' server and let it accept
  approvals with `t3ctl answer --user-approved`, around our "a Bot can't approve itself" and "channels answer nothing"
  invariants [I]. Cheap defences: document it as unsupported; have Settings list foreign `orchestration:operate` sessions
  on our instance (`t3 auth session list`) and offer to revoke them.
- **Opportunity: our own skill pack.** A small `openbots` skill set (status, waiting, approve-from-terminal with the same
  `--user-approved` discipline, routines, receipts) talking to the launcher control API with a scoped `openbots token`,
  installable into `~/.claude/skills` or `~/.agents/skills` [I]. It gives Claude Code and Codex users a terminal companion
  for their Bots, reuses T3 Tots' best ideas, keeps the agent on the same machine, and fits "reuse T3 first" since it is
  only a client of what we already run. Low cost; not before the 90-day plan's F1–F3.
- **Opportunity: adopt their event vocabulary** in notify/channels payloads so an existing T3 Tots webhook routine could be
  pointed at OpenBots pings [I]. Marginal.
- **Name and positioning collision.** "T3 Tots" and "OpenBots" rhyme and both lead with "Grok Bot … for / built on
  T3 Code" [C]. Theirs puts "T3" in the product name and links the upstream repo on line one; our user-facing copy never
  says T3 (memory: T3 is internal). Low risk: different nouns (a companion vs. the teammates), different buyer. A single FAQ
  line ("not related to T3 Tots") only if users ask [I].
- **Shared upstream risk.** Both depend on T3's unpublished API; T3 Tots says it will move to the official API when T3
  ships one [C]. When that happens, both benefit, and our adapter boundary is where the change lands.

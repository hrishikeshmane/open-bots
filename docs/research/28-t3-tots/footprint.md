# T3 Tots public footprint (researched 2026-10-28, WebFetch only; no clone/run)

Legend: [C] confirmed from primary source, [R] reported secondhand, [I] inferred.
Reachability from this host: GitHub HTML+API ok (API budget exhausted at end; stargazer list not retrieved), docs.x.ai ok,
HN Algolia ok, Bing ok but useless for this query. Blocked/unusable: x.com (syndication empty; xcancel 451), reddit (host
block), Bluesky API 403, YouTube (JS-only), DuckDuckGo (CAPTCHA), Brave (429), Mojeek (ECONNREFUSED), Lobsters (Anubis),
x.ai/bot and x.ai/bot/templates (403/404), x.ai/news index (403; individual post ok).

## 1. Repo: https://github.com/Deepusleepy/t3-tots
- Description "Grok Bot companion for T3 Code." MIT. Language JavaScript (tools are Node+Python). Topics: ai-agents,
  developer-tools, t3code. Default branch main. [C api]
- created 2026-10-15T09:00:29Z; pushed 2026-10-28T04:51Z. Stars 92 (93 by end of session), forks 8, subscribers 0,
  open_issues_count 1 (= the one open PR; zero actual issues, ever). [C api, html]
- 41 commits, single contributor Deepusleepy (41). Co-authored-by trailers "Cursor Agent" (v1.4.3+) and "Claude Opus 5.5"
  (#36). All 37 PRs authored by the owner; no outside PRs, no reviews, "The repo has no CI" (PR #37 body). [C]
- First commit 7b9a733 "T3 Tots tools v1.0.0" 2026-10-15T09:00:08Z. Pre-tag history in commit titles: v1.1.0-1.1.2 (10-15,
  "answer T3 questions from your phone"), v1.2.0 (10-20), v1.3.0/1.3.1 (10-24). [C commits api]
- Tags/releases: v1.4.0 (2026-10-24T17:26Z, "skills in the repo, one manifest, skills installer") .. v1.4.29
  (2026-10-27T10:43Z). 30 releases, none draft/prerelease, no binary assets (source archives only). 14 published by
  cursor[bot], 16 by Deepusleepy. 23 of them on 2026-10-25 alone, each "fixes from an independent review" of the `riskOf`
  approval-risk regex (reviews credited to grok-4.7). v1.4.26 2026-10-26T15:51Z body: "Public launch." [C releases api]
- Visibility: PR #33 (merged 10-26) "for the MIT launch ... drop the 'while private' wording"; all 8 forks created
  2026-10-27..28. [C] -> repo was private until ~2026-10-26, public ~2 days before this research. [I]
- Open PR #37 (2026-10-27, 17 commits): "Independent reviews of T3 Tots found bugs that someone could hit once more people
  read the code" (file copy escaping project, parallel workers, --effort ignored, webhook retries, redaction gaps). [C]
- README (verbatim disclaimer): "T3 Tots is unofficial. `t3ctl` and `t3listen` use T3 Code's internal local websocket API,
  which isn't public or stable, and `t3q.py` reads its database read-only. A T3 Code update can break them. T3 Tots will
  move to the official API when T3 ships one." No social links, no credits section, no mention of OpenBots. [C]
- Layout: tools/ (t3q.py read-only sqlite, t3ctl ws client + skills installer, t3listen webhook pusher, export.js,
  survey.js, t3ui+AppleScripts macOS fallback, cleanup/, report/), skills/ (22 SKILL.md), manifest.json (sha256 per file,
  per-OS targets macos/linux/windows/box), AGENTS.md, SECURITY.md (GitHub private vuln reporting, no email). [C]
- Forks: 8. Active: SamirCarneiro/getter-tots (rebranded "Getter Tots local agent companion for Getter Code, based on T3
  Tots", keeps MIT + credits Deepusleepy), Magorx/t3-tots (pushed, no visible delta). 6 untouched. [C forks api]
- Author: login Deepusleepy, name "Deepu", bio "Figuring out life.", account created 2024-09-09, 12 public repos, 28
  followers, no company/location/blog/twitter; profile clock UTC+05:30. Other repos: fork of pingdotgg/t3code (2026-08-14,
  idle), portme (Claude Code skill), ponytail-benchmark (4 stars), opus5-vs-sol, jeff, ParCoar, RupeeLens, clipbubble fork.
  Profile README: "most of the good stuff is private." No stated affiliation with T3 Tools/Ping Labs/xAI/Cursor anywhere
  (README, AGENTS.md, SECURITY.md, profile). [C] Independent hobbyist, India-timezone. [I]
- Awesome lists: NOT in RongleCat/awesome-grok-bot (460 stars, full 577KB README grepped), ZeroPointRepo/awesome-grok-bot
  (88), majiayu000/awesome-grok-bot (84). No awesome-t3code list exists on GitHub (search total 0). [C]

## 2. Announcement / discussion
- HN (Algolia): 0 hits for "t3-tots"/"t3 tots"; 0 for "T3 Code" grok since Oct 2025. [C]
- pingdotgg/t3code Discussions search tots|Deepusleepy|"t3-tots": "There are no matching discussions." Issues/PR search:
  no mention. [C]
- X/Twitter (author or t3dotgg), Reddit, YouTube, Bluesky, Lobsters: unreachable from this host; not verified either way.
  Bing quoted-phrase search returns only thyroid-hormone/T3-Micro pages, i.e. no indexed web page about the project. [C]
- Inbound references found (all 2026-10-27/28, i.e. post-public): nsoliven/grok-bot-setup README thanks T3 Tots "for
  showing what a T3 companion for Grok Bot can look like" [C]; arul28/ADE PR #1945 (10-28) is on branch
  "ade/t3-tots-vs-ade-mcp-server" (ADE, 127 stars, built a one-account MCP server; branch name implies they benchmarked
  against T3 Tots; body never names it) [C name / I comparison]; getter-tots fork credit [C]; one 🎉 reaction on PR #37.
- What it is for (README + skills): thread status, waiting items, new threads, answers, reports, watches, updates;
  "phone answers" (t3listen webhook -> Grok routine; request.opened/resolved, thread.finished/failed/cancelled); default
  mode shows questions as tap-to-answer cards; "delegated mode" answers routine questions but "never approves
  safety-flagged commands" (v1.4.29: `t3ctl answer` requires --user-approved, else NEEDS_USER_APPROVAL). [C]
- Maintainer reaction to T3 Tots: none found. Closest: issue #22031 (ElierHG, 2026-10-20, "Support remote/cloud
  assistants as MCP clients", explicitly about Grok Bot) -> juliusmarminge ("Grok responding on behalf of Julius") and
  t3dotgg ("Claude Opus 5.5 responding on behalf of Theo") redirected to Ideas; closed not-planned 10-21, purely procedural.
  Ideas #16536 Telegram channel (10-06), #24793 t3.bot (10-25), #8801 Grok Bot/Hermes tentacles (08-30), #23644 (10-22):
  zero maintainer replies. [C]
- Internal-API risk is live: t3dotgg PR #26238 (merged 2026-10-28) deleted "11 WebSocket methods and 3 HTTP routes that no
  client calls today"; issue #26446 (10-28) shows a Swift TestFlight client breaking on `server.getSettings`. [C]
- Official outside-agent path (docs/user/outside-agents.md): environment MCP server at https://<env>/mcp, OAuth + pairing
  code, levels Read only (default)/Supervised/Full; "Agents without OAuth support cannot connect"; hosted agents need T3
  Connect; Grok Bot not named. grok-bot-setup README: "Command approvals can't be granted over MCP." [C/R]
  T3 Code README: "We are (mostly) not accepting contributions yet." [C]

## 3. Grok Bot context (docs.x.ai/grok-bot/*, x.ai/news/introducing-grok-bot 2026-08-11; HN 351 pts 2026-08-11)
- Product: "AI teammates"; "Your Bots work from a persistent cloud computer with a browser, command line, and filesystem";
  "The computers Bots work on run in Cursor's cloud"; one computer per user account, shared by all that user's Bots,
  "shared workspace at /workspace"; "hardware-isolated" between users. Billing via Cursor account (X Premium/Super/Ultra,
  SuperGrok, Cursor plans). [C docs] Firecracker microVMs, Temporal workflows (Peter Piekarczyk write-up of Lee Robinson
  talk, 2026-10-14). [R]
- "box" is T3 Tots' word, not xAI's: docs never use it. In T3 Tots skills the box = the cloud computer (`/workspace`,
  `/workspace/t3-tots-tools`, live skills at `/home/box/agent-data/workflows`); "computers"/"machines" = the user's own
  desktops ("Install the Grok Bot desktop app on the computer that runs T3 Code, sign in"; "Use desktops only (phones
  can't run the tools)"). [C skills]
- Local execution (docs approvals-security-and-privacy): "Access to the Mac or Windows computer in front of you is a
  separate capability"; Settings > Computer > Your computer > "Execution on this computer": Ask every time (default) /
  Always allow / Never allow; first prompt "Allow Grok Bot and all Bots to run commands on your local computer?"; "Each
  listed desktop has its own setting" (multiple desktops). Approvals render as "an approval card in your chat". [C]
- Skills (docs skills-routines-and-automations): "A skill is a reusable set of instructions for how to do a task";
  "Private skills are one library shared by all your Bots"; created by chat ("Save the process we just used as a skill")
  or "Teach a task" demonstration; invoked by name; team publish only; "Skills that came with the app or with a Bot's
  template can't be published"; "Use Connect apps in the sidebar to discover and install supported apps and packaged
  skills." No SKILL.md format, upload, or GitHub import is documented. [C]
- Templates (docs bots): Share > Create a copy -> "The Bot builds a template and posts it in the chat. Choose Publish on
  the template card, then Copy link. The recipient opens a preview on x.ai and can choose Add to Grok Bot"; "A new
  template link is public"; copy carries identity, skills, routines, avatar, "never ... your computer, logins, or
  conversation history"; gallery = Connect apps > Bot templates (x.ai). [C] T3 Tots' "Skills are built in. Say 'set up T3
  Tots'. ... The template card uses a geometric mark" therefore means: T3 Tots ships as a Bot template whose 22 skills
  arrive with the copy; first run downloads assets/avatar.png from the pinned tag and calls UpdateAvatar. [I] No public
  x.ai/bot/<id> template link for T3 Tots was found (README has none; x.ai gallery 403 from here). [C]
- Tool names used by the skills but absent from public docs: ListMachines, CopyToBox/CopyFromBox, SendToUser, UpdateSkill
  ("creates or rewrites live Grok Bot skills ... main agent only"), UpdateAvatar, routines, cards, memory. [C skills]
  Note: v1.4.27 "update T3 Tots" uses UpdateSkill to overwrite the Bot's own live skills after one "yes".

## 4. Related / competing (GitHub API; created >= 2026-10-18 unless dated otherwise)
- nsoliven/grok-bot-setup (2026-10-28, 0 stars): Grok Bot <-> T3 on a Linux box; watcher reads statev2.sqlite read-only
  every 30s -> Grok routine webhook; replies via T3's own /mcp over Cloudflare Access tunnel. Credits T3 Tots. [C]
- rizaardiyanto1412/t3-bridge (2026-10-22, 0): Slack/Discord/Telegram <-> one T3 thread; "speaks T3 Code's WebSocket
  protocol using T3 Code's own contract definitions, copied into vendor/t3code". [C]
- boundsj/t3-fleet-gateway (2026-10-08, 6): MCP gateway so hosted agents (Grok Bot, Notion) drive T3 on many machines;
  Grok routine webhook "doorbell". [C]
- Ranvier-Technologies/t3-lab-grok (0; tested Nightly 2026-10-04..09): Cursor/Grok Bot -> T3 Nightly via stdio MCP server
  speaking protocol-2 HTTP + /ws?orchestrationProtocol=2. Listed in RongleCat/awesome-grok-bot. [C]
- m-check1B/t3-code-tentacles (disc. 2026-08-30; 4 stars, 301 commits): CLI so a "chair" (Grok Bot/Hermes) drives T3 via
  loopback orchestration API. Waishnav/devspace (5.3k): generic MCP coding harness for ChatGPT/Claude/Hermes/Grok Bot. [C]
- Monitor/notify companions: dakdevs/tot (10-21, macOS overlay reading statev2.sqlite), JosueRhea/t3code-notch (10-27),
  Nsttt/t3-even (10-26, 15), xrehpicx/t3-g2 (10-26), joaopcm/t3-cardputer (10-20), snowopsdev/t3-things (10-22),
  HenkDz/t3-map (10-24), xxfast/t3-jetbrains-plugin (10-19, 6), marctheshark3/shark-harness-public (10-28). [C]
- Skill packs for T3 threads (not Grok Bot): SasaSlivova-IS/SwarmStack-T3 (10-20), sanztheo/t3-orchestration (10-28),
  thenitai/task-router (10-18), pjmuller/skills, gabimoncha/oh-my-t3code. [C]
- Query totals: "t3code telegram" 1 (t3-bridge); "t3code websocket" 0; "companion for t3 code" 8; "t3code grok
  created:>2026-10-18" 2 (grok-bot-setup, coincide). T3 Tots at 92 stars is the most-starred T3 Code companion by ~6x
  (next: t3-even 15, godspeed-code 11, goat 10). [C]

## 5. Name collisions
- OpenBots: openbots.ai = "OpenBots | AI-First Healthcare RCM Automation Platform" (long-standing RPA vendor; only title
  fetched). GitHub: r2hu1/openbots (2026-09-30, 9 stars, topics grok-bot-alternative, "AI coworkers", openbotss.vercel.app)
  is a direct conceptual collision; abcampbel/open-bots (2026-10-20, 90 stars, "Open-source AI agents"); LorenzoColombani/
  openbots (Claude teammates on macOS); OpenBots-Discord org; schifflee/OpenBots.Studio (RPA mirror). Singular "openbot":
  CopilotKit/OpenBot 7.6k ("Show HN: Open Bot - an open-source Grok Bot", 2026-08-19), nightly-labs/openbot 3.07k,
  milind-soni/OpenMausBot 6.3k ("Open-source Grok Bot alternative"), ob-f/OpenBot 3.6k (robotics), plus ~10 more
  Aug-Oct 2026 "self-hosted Grok Bot alternative" repos. The name is crowded and already means "open-source Grok Bot". [C]
- T3 Tots never mentions OpenBots and nothing links the two. [C] Our risk is OpenBots vs the openbot(s) cluster, not vs
  T3 Tots. [I]
- T3 Tots vs T3-adjacent names: dakdevs/tot (T3 overlay, 10-21) near-homonym; "tots" sounds like "T3 Tools" (T3 Tools
  Inc. is the legal entity on t3-lab-grok's logo attribution and t3-bridge's "not made or supported by T3 Tools"; GitHub
  org is pingdotgg; Theo's older brand is T3 Stack/create-t3-app); getter-tots rebrand. Web search for "T3" is owned by
  the thyroid hormone, T3 Micro hair tools and t3.com, so "T3 Tots" is effectively unfindable outside GitHub. [C]

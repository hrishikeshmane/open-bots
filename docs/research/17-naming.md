# 17 - Naming: a coined name to replace "open-bots"

> **2026-11-09:** The owner chose **OpenBots**, not this note's Botfolk, on 2026-10-14; see `docs/build/PLAN.md` "Name: OpenBots" and AGENTS.md "The name".

- **Date:** 2026-10-14. All checks ran between about 19:05Z and 19:45Z.
- **Scope:** pick a name for the product now called "open-bots", keeping "open bots" as a descriptive tagline. Research 16 §6.4 found five same-category projects named OpenBot/openbots, plus an "OpenBots" RPA vendor. I screened 52 names (and rejected about 20 more on sight), then vetted 10 finalists, including the three that 16 §6.4 pre-screened: Homeroom, Bothouse and Crewroom.
- **Inputs:**
  - 16 §6.3 (positioning) and §6.4 (the collision);
  - `docs/build/PLAN.md` (v1 is Claude-only; launch copy leads with safety);
  - the repo's current rename surface (§7).
- **Method:** all checks were scripted with `curl`, `gh`, `dig` and `jq`. Raw responses are in a 0700 scratch dir, `/tmp/naming17/`, outside the repo.

  | Check | How | How to read the result |
  |---|---|---|
  | npm name | `registry.npmjs.org/<name>` | 404 means free. I also checked the punctuation variants (`a-b`, `a_b`, `a.b`), because npm refuses new names that differ from an existing one only by punctuation. |
  | npm scope | `registry.npmjs.org/-/org/<name>/package` | 200 means a user or org already owns `@<name>`. Positive and negative controls passed. |
  | GitHub | `gh api search/repositories` (top 100 name matches by stars); descriptions filtered for agent, LLM, Claude, Codex, AI, MCP and teammate terms; `users/<name>`; repo, README and code search for the top 3 | "Same-category" means a repo whose description is an AI agent or teammate product. |
  | Domains | RDAP. `.com` via Verisign, `.dev`/`.app` via Google Registry, `.sh` via Identity Digital. Cross-checked with `dig NS`, and homepage titles fetched for registered names. | A 404 with no NS records means unregistered. Premium pricing is unknown. |
  | Trademark | USPTO data via the Trademarkia mirror (`trademarkia.com/search/trademarks?q=`, all result pages up to 50 marks). | **A signal, not legal clearance.** US only. I couldn't script tmsearch.uspto.gov (behind AWS WAF), EUIPO, WIPO or TMview from this host. |
  | X handle | `api.fxtwitter.com/<handle>` | 200 means the account exists. 404 means not found: likely free, but suspended and reserved handles also return 404. |
  | Same-name software | Hacker News (Algolia), the App Store and Mac App Store (iTunes Search API), PyPI, crates.io, Homebrew formula and cask, Debian source packages (Homebrew and Debian are a proxy for CLI binary collisions); DuckDuckGo for one query | DuckDuckGo then served a bot challenge, and Bing and Brave returned irrelevant results or 429s, so open-web search was spot-checked, not systematic. |
  | Meaning | Wiktionary REST definitions across languages; Russian Wikipedia for Botkin | |

- **Tags:** **[C]** confirmed by a check above (date: 2026-10-14). **[I]** inference or judgement.
- **Safety:** read-only. Nothing was registered, claimed, published or installed, and I didn't touch ports 3773/3774 or `~/.t3/{userdata,runtime,worktrees}`.

---

## 0. TL;DR

1. **Recommended: Botfolk.** "Your bot folk": a crew of Bots that are yours. "Folk" means *people* in English and *a people* in Danish, Norwegian and Swedish. It also carries the communal, of-the-people feel that suits "open bots".
   - **It is the only finalist that is unclaimed on every channel checked [C]:**
     - npm `botfolk` (and its punctuation variants) and the `@botfolk` scope;
     - the GitHub user/org `botfolk` (only 2 dead 0★ repos use the name);
     - X `@botfolk`;
     - `botfolk.dev`, `botfolk.app` and `botfolk.sh`;
     - zero USPTO marks.
   - **No same-name software [C]:** nothing on HN, the App Store, PyPI, crates.io, Homebrew or Debian.
   - `botfolk.com` is registered (2022) but its registrar shows an "expired" page, so it may drop. **Uncertain.**
2. **Runner-up: Nodhouse.** "Nothing runs without your nod." It carries the headline differentiator, *asks before it acts*, in the name itself.
   - npm, the npm scope, GitHub, `.dev`, `.app` and `.sh` are all free, and USPTO has no NODHOUSE mark. **[C]**
   - **But [C]:**
     - an artist's studio called "NODhouse" owns `nodhouse.com` (since 2010) and `@nodhouse`;
     - **NOD** is a crowded mark in software classes 009/042 (at least 6 live registrations, including Nod, Inc. and Hopelab);
     - there's a `node`/`nodehouse` typo neighbour.
   - **Pick it if the trust story matters more than clean availability, and get a lawyer's view on NOD first. [I]**
3. **Third: Botkin.** Bot + kin. It sounds like a teammate's surname. npm, the npm scope, `.dev`, `.app` and `.sh` are free, with no live USPTO marks. **[C]** But:
   - in Russian, "болезнь Боткина" (Botkin's disease) is the everyday name for hepatitis A;
   - "botkin" is also a variant of "bodkin" (a dagger or awl);
   - Botkin.AI is a medical-imaging AI company;
   - the GitHub user and X handle are taken (both dormant). **[C]**
4. **The three names from research 16 don't survive vetting [C]:**

   | Name | Why it fails |
   |---|---|
   | **Homeroom** | Crowded with AI and edtech: onhomeroom.com ("AI App-Building, Now Multiplayer"), Homeroom.AI and HomeRoom (YC W22); a software-class HOMEROOMHUB mark; `@homeroom` taken on npm, GitHub and X; `.com`/`.dev`/`.app` taken |
   | **Bothouse** | bothouse.app ("Rebrandable Bots"), a Bothouse company and a `$BOTHOUSE` memecoin; reads as "boathouse" |
   | **Crewroom** | A same-category repo from 2026-09-28 ("AI coding agents (Claude Code, Cursor, Codex…) coordinate"); `crewroom.dev` registered on 2026-09-25; `crewroom.app` is a workplace chat app |

5. **The bigger finding: the "bot/crew + place" namespace is filling up weekly.** In this run alone, 7 natural compounds turned out to be live 2026 AI-agent projects:
   - Botstead and Crewhouse, both pushed today;
   - Botel, a live agent-hosting product on `botel.dev`;
   - Bunkhouse, Botyard and Crewhaus;
   - Bothy, whose npm name was claimed on 2026-09-26 by a coding-agent multiplexer.

   **Whatever the user picks, claim npm, GitHub, X and the `.dev` domain the same day (§8). [I]**

---

## 1. Criteria

| Criterion | How I applied it |
|---|---|
| Short, pronounceable | Two syllables at most and one obvious reading. Names that read two ways were marked down (both-ouse, both-old). |
| Evokes teammates, a crew, a home or workshop, or trust | It must fit "a team of Bots on your machine that ask first" |
| Not "AI"/"agent" soup | No `-ai`, `-agent`, `-gpt` or `-ly`. "Bot" is allowed because it is our product noun (Bots). |
| Works as a CLI and npm package | `<name> start` reads well. Unscoped npm free (so `npx <name>` works), the `@<name>` scope free, and no Homebrew or Debian binary with the same name. |
| At home next to T3 Code | Lowercase, terse, developer-native, no mascot energy |
| No negative meanings | Wiktionary across languages, plus known slang |
| Collision-free | No same-category GitHub repo or product, and no live software-class (009/042) US mark |

---

## 2. Finalists

Domains: "free" means RDAP 404 with no NS records; "taken" means registered (year). Handle: X / GitHub user.

| Name | Rationale | GitHub | npm | Domains | Trademark signal (USPTO, not clearance) | Handle | Risks | Verdict |
|---|---|---|---|---|---|---|---|---|
| **Botfolk** | Your bot folk: the crew of Bots that are yours. "Folk" = people, communal, open. | 2 repos, both 0★ with no description (2015, 2021); user/org **free** | `botfolk` **free**; `@botfolk` **free**; variants free | com: taken (2022; registrar "expired" page; registry expiry 2027-09-22; **may drop, uncertain**). dev / app / sh: **free** | 0 BOTFOLK marks. A "bot folk" query only surfaces FOLK (041/009), FOLKS (042, a 1996-era filing) and FOLKMA (009). | X `@botfolk` **not found**; GitHub **free** | Slightly whimsical; "folk" has a silent L; "bot" means "blunt" in Dutch and Afrikaans (true of every bot- name) | **Recommend** |
| **Nodhouse** | The house where nothing runs without your nod; the posture as a name | 0 repos; user/org **free** | `nodhouse` **free**; `@nodhouse` **free**; variants free | com: taken (2010; live "NODhouse" artist studio). dev / app / sh: **free** | 0 NODHOUSE marks. But NOD has at least 6 live 009/042 marks (Nod, Inc. 98188766 and 90016500; Now On Deck 88956558; Hopelab 88409784 and 88499551; NOD Global 97676362) and Marpac 90889192 (009). | X `@nodhouse` taken (the same artist); `@nodhousedev` and `@nodhousehq` not found; GitHub **free** | Shares its name with an active non-software studio; NOD needs legal review; "nod off" and "Land of Nod" suggest sleep; `node` typo (`nodehouse` GitHub org and X account exist) | Runner-up |
| **Botkin** | Bot + kin; sounds like a teammate's surname | 127 name matches (mostly "botking"); Botkin-AI org (medical imaging, last push 2021); user `botkin` taken (0 repos) | `botkin` **free**; `@botkin` **free** | com: taken (1996). dev / app / sh: **free** | 2 results, 0 live | X `@botkin` taken (dormant, 2009, 1 post); GitHub taken | Russian: Botkin's disease = hepatitis A; "bodkin" (dagger); Botkin.AI; a well-known surname | Third |
| **Homeroom** (16 §6.4) | Where your teammates live; fits rooms later | Org `homeroom` taken (2017); 301 name matches; 3 AI ones, e.g. an AI workspace for K–12 students (2026-08) | `homeroom` free; **`@homeroom` taken** | com (1999), dev (2019), app (2021) taken; sh **free** | 38 results, 11 live: HOMEROOM in classes 35, 36 and 43; HOMEROOMHUB (042, registered); EDUPHORIA HOMEROOM (042, pending); MS. KING'S HOMEROOM (009, pending) | X taken; GitHub taken | onhomeroom.com ("AI App-Building, Now Multiplayer"), Homeroom.AI, AI Homeroom, HomeRoom (YC W22), App Store "Homeroom" apps; a US-school word | Reject |
| **Bothouse** (16 §6.4) | A house for your Bots | 14 repos; anneml825/BOTHOUSE ("Bot house", 2026, has a `claude/` branch) | `bothouse` free; `@bothouse` free | com (2002), dev (2026-04-01), app (2023) taken; sh **free** | 0 | X taken (a UT99 server bot); GitHub user taken (2 repos) | bothouse.app ("Rebrandable Bots", per search title); a Bothouse company (bothou.se, hiring); a `$BOTHOUSE` memecoin and X community; reads as "boathouse" or "both-ouse" | Reject |
| **Crewroom** (16 §6.4) | Crew plus rooms | **ptrip3/crewroom** (created 2026-09-28: "a local chatroom where AI coding agents (Claude Code, Cursor, Codex, Antigravity) coordinate…"); user `CrewRoom` exists | `crewroom` free; `@crewroom` free | com (1997, "Crew Room"), **dev (2026-09-25)**, app (2022: "Crew Room - A Discussion Platform App for the Workplace") taken; sh **free** | 0 | X taken (a UK apparel brand, 2.7k followers) | A direct same-category repo; recent `.dev` registration; a workplace chat app; App Store "Crew Room: Town Hall"; an aviation term | Reject |
| **Bunkroom** | Crew quarters | 0 repos; user **free** | free; scope free | com taken (2004); dev / app / sh **free** | 0 | X taken (a Chester hostel) | "Bunk" = nonsense, broken, skipping school (Wiktionary) | Reject |
| **Botel** | A hotel for Bots (a real word: boat hotel) | 1,071 name matches (mostly "botella") | free; scope free | com taken (parked); **dev taken (2026-08-11)**; app / sh free | BOTEL live in 010, 025 and 039 (not software) | X taken (dormant) | **botel.dev is a live same-category product:** "Your own AI agent in a Linux room that keeps its memory, sleeps when idle and wakes on a message" | Reject |
| **Bothy** | An unlocked mountain hut anyone may use: open, plus it contains "bot" | 116 name matches | **taken**: claimed 2026-09-26 by "Harmux: a harness multiplexer that gives every coding agent its own machine"; `@bothy` taken | All four taken | GIN BOTHY (033) only | X taken (dormant) | Same-category npm squat; misreading it "bot-ee" gives "botty" (British slang for bottom); the variant "Bothie" is Nokia's dual-camera selfie term | Reject |
| **Crewhouse** | A house for your crew | **umeranjum17/crewhouse** (pushed 2026-10-14: "local-first, open-source crew of persistent AI teammates… on your own signed-in agent CLIs"); org `crewhouse` exists | free; scope free | com, dev, app taken; sh free | 1 result, dead | X taken | Our exact pitch, published today | Reject |

Fallback with Nodhouse's profile but no artist collision: **Nodroom**. npm, the npm scope and the variants are free; GitHub has 0 repos and no user; `.dev`/`.app`/`.sh` are free; `.com` is parked (registered 2025-07-19); USPTO shows 0 NODROOM marks; `@nodroom` is not found. It has the same NOD caveat and reads less naturally than Nodhouse. **[C]**

---

## 3. Full candidate list

"Same-category" counts repos among the top 100 name matches whose description mentions agent, LLM, Claude, Codex or AI terms (some are false positives). Domains marked free are the ones that came back RDAP 404.

| # | Name | Idea | Screen result | Verdict |
|---|---|---|---|---|
| 1 | Botfolk | Your bot folk | Clean on every check (§2) | **Pick** |
| 2 | Nodhouse | Waits for your nod | Clean except `.com` and X, plus the NOD marks | Runner-up |
| 3 | Botkin | Bot + kin | Clean except the meanings and dormant handles | Third |
| 4 | Nodroom | Nod + rooms | Clean; reads awkwardly | Fallback for 2 |
| 5 | Homeroom | Where teammates live | AI and edtech collisions; `@homeroom` taken; only `.sh` free | Reject |
| 6 | Bothouse | A house for Bots | bothouse.app, memecoin; only `.sh` free | Reject |
| 7 | Crewroom | Crew + rooms | Same-category repo; new `.dev`; only `.sh` free | Reject |
| 8 | Crewhouse | A crew's house | Same-category repo pushed today | Reject |
| 9 | Botel | A hotel for Bots | The botel.dev agent-hosting product | Reject |
| 10 | Bothy | An open hut | npm claimed by an agent multiplexer; all domains taken | Reject |
| 11 | Bothie | Bothy variant | npm and `.dev`/`.sh` free; GitHub user taken; Nokia "bothie"; "botty" risk | Reject |
| 12 | Bunkroom | Crew bunks | Clean, but "bunk" is negative | Reject |
| 13 | Bunkhouse | Crew quarters | braedonsaunders/bunkhouse: "open-source AI employees" (2026-09) | Reject |
| 14 | Botstead | A homestead for Bots | DanilaZanin/botstead: "self-hosted AI bots… invite your team" (pushed today) | Reject |
| 15 | Botyard | A shipyard for Bots | Botyard-AI: agents and workforces, Terraform provider (2026-10-08) | Reject |
| 16 | Crewhaus | A crew house | The crewhaus org: an AI-agent compiler (pushed today); npm taken | Reject |
| 17 | Bothaus | A bot house | USPTO BOTHAUS pending in 035, 041 and 042 (Sudo Holdings, 99585783) | Reject |
| 18 | Teamhouse | A team's house | npm free, `.dev`/`.sh` free; generic | Reject |
| 19 | Botwright | A maker of Bots | npm free, only `.sh` free; spelling friction | Reject |
| 20 | Bothold | A bot's hold | Clean, but reads "both old" | Reject |
| 21 | Crewnest | A crew's nest | npm free; NodeNestor/CrewNest; weak | Reject |
| 22 | Botroom | A room for Bots | npm taken | Reject |
| 23 | Muster | Assemble the crew; "pass muster" | npm and all domains taken; MUSTER live in 042 ×2; giantswarm/muster | Reject |
| 24 | Sayso | Acts on your say-so | npm and all domains taken | Reject |
| 25 | Roost | A home for the flock | npm taken; ROOST live in 009 ×4 | Reject |
| 26 | Hutch | A small home | npm taken; HUTCH live in 009/042 (Hutch Games, Hutch Technologies) | Reject |
| 27 | Hearth | Home | npm taken; 7.6k repos (Hearthstone) | Reject |
| 28 | Dugout | The team bench | npm and all domains taken | Reject |
| 29 | Bosun | The crew chief | npm taken; bosun-ai (Swiftide 791★, kwaak 334★: AI agent tooling); Bosun monitoring 3.4k★ | Reject |
| 30 | Troupe | A company of players | npm taken; microsoft/TinyTroupe (LLM multi-agent, 7.6k★) | Reject |
| 31 | Kith | Friends ("kith and kin") | npm taken; Kith (streetwear) | Reject |
| 32 | Pitcrew | A crew working on your call | npm taken; 19 agent-ish repos | Reject |
| 33 | Deckhand | Does the work on deck | npm taken; 29 agent-ish repos; Airship Deckhand | Reject |
| 34 | Shipmate | A teammate | npm taken; 14 agent-ish repos | Reject |
| 35 | Quarters | Crew quarters | npm taken; generic | Reject |
| 36 | Cohort | A group | npm taken; 51k repos | Reject |
| 37 | Heed | Bots that heed you | npm taken; meilisearch/heed 921★ | Reject |
| 38 | Steward | Trust | npm taken; Steward-AI and others | Reject |
| 39 | Squire | An attendant | npm taken; Squire (barbershop SaaS); fastmail/Squire | Reject |
| 40 | Askfirst | The posture, literally | npm taken; 14 matches | Reject |
| 41 | Signoff | Waits for sign-off | npm taken; basecamp/gh-signoff 2k★ | Reject |
| 42 | Cubby | A small home | npm taken; AI-Cubby 374★ | Reject |
| 43 | Burrow | Home | npm taken; linkedin/Burrow 4k★ | Reject |
| 44 | Lares | Roman household guardians | npm taken; Ksenia Lares (alarm panels) | Reject |
| 45 | Tomte | A Nordic farm guardian | npm free; all domains taken | Reject |
| 46 | Bottega | An Italian master's workshop | npm taken; Bottega Veneta | Reject |
| 47 | Cadre | A trained core team | npm taken; cadre-devkit-claude; political connotation | Reject |
| 48 | Croft | A small farm | npm free; all domains taken | Reject |
| 49 | Roomies | Roommates | npm taken; cutesy | Reject |
| 50 | Wardroom | An officers' room; "ward" = guard | npm taken | Reject |
| 51 | Cuddy | A small cabin on a boat | npm taken; "cuddly" | Reject |
| 52 | Greenroom | Where performers wait to be called | npm and all domains taken; Spotify Greenroom | Reject |

**Rejected on sight (not screened) [I]:**

| Name | Reason |
|---|---|
| Crew | CrewAI |
| Smithy | The AWS Smithy IDL |
| Valet | Laravel Valet |
| Sentry | Sentry.io |
| Clubhouse | The Clubhouse app |
| Nest | Google Nest |
| Hive | Many existing products |
| Kobold | KoboldAI |
| Yeoman | `yo` |
| Cosign | Sigstore |
| Keel | keel.sh |
| Huddle | Slack huddles |
| Foundry | Palantir |
| Tinker | An ethnic slur in the UK and Ireland |
| Rota | Spanish "broken" |
| Robota | Czech "forced labour" |
| Mayi | 蚂蚁, Ant Group |
| Warden | Prison connotation |
| Butler | Many existing products |
| T3 Bots | Implies T3 endorsement (16 §6.4 option C) |

---

## 4. Pronunciation and meaning (top 3)

| Name | Says as | Meaning checks (Wiktionary; ru.wikipedia for Botkin) |
|---|---|---|
| Botfolk | /ˈbɒt.foʊk/ "BOT-fohk". Saying the L is also fine. | **folk:** EN people; DA/NO/SV "a people, the people"; Old Norse "troop". **bot:** EN robot (also a botfly larva, and slang for bottom); NL/AF "blunt". No combined meaning anywhere. **[C]** |
| Nodhouse | /ˈnɒd.haʊs/ "NOD-house" | **nod:** EN agreement; RO and Aromanian "knot"; Welsh "aim, goal; node"; Irish "hint". Idioms: "nod off", "Land of Nod" (sleep). **[C]** |
| Botkin | /ˈbɒt.kɪn/ "BOT-kin" | **botkin:** EN alternative form of "bodkin" (a blunt needle or small dagger). **ru:** "вирусный гепатит A (также называемый болезнью Боткина)", i.e. viral hepatitis A, also called Botkin's disease; also Botkin Hospital in Moscow. **[C]** |

---

## 5. Tagline pairing

PLAN.md makes v1 **Claude-only** (Codex Bots stay disabled until a hardened `codex-bots` instance exists) and has launch copy lead with safety. So the line has a v1 form and a later form. **[C]** for the plan, **[I]** for the copy.

| Use | Copy |
|---|---|
| Wordmark line, v1 | **Botfolk: open bots for your Claude Code.** |
| Wordmark line, once Codex Bots ship | **Botfolk: open bots for your Claude Code and Codex.** |
| Posture line (launch lead) | *Open bots that ask before they act.* |
| One-liner (16 §6.3) | *Your Claude Code, as a team of Bots that ask before they act. On your machine, on the official CLI, with connectors only you can widen.* |
| README H1 / npm description | `botfolk`: open bots for your Claude Code. Self-hosted, ask-first, on the official CLI. |
| GitHub topics | `open-bots`, `claude-code`, `ai-teammates`, `self-hosted` (this keeps "open bots" findable as a description, not a brand) |

The same lines with the alternatives:
- "Nodhouse: open bots that wait for your nod."
- "Botkin: open bots for your Claude Code."

---

## 6. CLI and package naming plan (for Botfolk; substitute the name if another is picked)

| Thing | Today | New | Notes |
|---|---|---|---|
| Launcher package and bin | `openbots` (bin `openbots`) in `apps/openbots` | `botfolk` (bin `botfolk`) in `apps/botfolk` | `npx botfolk start`, `botfolk status`, and so on. Publish unscoped. No short alias: npm `bf` is taken, and two-letter commands collide easily. |
| Scoped workspace packages | `@open-bots/{bot-web,bot-kit,bot-ui,connectors-mcp,fake-agent,t3-adapter}` | `@botfolk/{…}` | Most stay private (mounted into T3's workspace). Reserve the `@botfolk` npm org even if nothing is published under it. `@botfolk/cli` isn't needed because the unscoped name is free; keep it as the fallback if the unscoped publish is ever disputed. |
| Root package | `open-bots` | `botfolk-monorepo` (private) | |
| Fake-agent bin | `open-bots-fake-agent` | `botfolk-fake-agent` | |
| Env vars | `OPEN_BOTS_*` (22 names) | `BOTFOLK_*` | Read `OPEN_BOTS_*` as a deprecated alias for one release. Only the dev setup uses them today. |
| Prod state dir | `~/.openbots` (`$OPEN_BOTS_HOME`) | `~/.botfolk` (`$BOTFOLK_HOME`) | No users yet, so no migration needed. Keep every `~/.t3` (and `OPEN_BOTS_LIVE_T3_DIRS`) refusal. |
| Dev state dir | `~/opne-bots-dev` (`$OPEN_BOTS_DEV_DIR`) | `~/botfolk-dev` | If only the old dir exists, print a one-line move hint and keep using the old dir. Never auto-move the user's Bots. |
| Per-Bot hidden dir | `.openbots/` (`state.json` is already legacy, plus `audit/`), `.openbots-creation`, `.openbots-runtime.json` | `.botfolk/`, `.botfolk-creation`, `.botfolk-runtime.json` | Keep reading `.openbots/` as legacy. |
| Portable Bot file | `<id>-<version>.openbot.json`, top-level key `"openbot": 1` | `<id>-<version>.botfolk.json`, key `"botfolk": 1` | The importer accepts both through v1.x. Don't use a generic `.bot.json`: `bot.json` is already a harness file name in `lint.ts`. |
| MCP server identity | `open-bots-connectors`; `_meta` keys `open-bots/{class,app,tool}` | `botfolk-connectors`; `botfolk/{class,app,tool}` | Change the gateway, policy and e2e tests together. |
| Browser storage | `openbots:*`, `openbots.*` keys | `botfolk:*`, `botfolk.*` | A one-time copy on boot. The launcher-control key would otherwise force a re-pair. |
| Repo | Local dir `opne-bots`, no git remote yet | GitHub `botfolk/botfolk` (org) | See §7 item 13 on the local path. |

---

## 7. Migration checklist

**Scope.** 368 of 653 tracked files outside `vendor/` contain a name form. The main forms:

| Form | Hits | Files |
|---|---|---|
| `open-bots` | 947 | 296 |
| `@open-bots/` | 503 | 200 |
| `openbots` | 462 | 118 |
| `OPEN_BOTS_*` | 158 | 47 |
| `opne-bots` | 107 | 56 |
| `.openbots` | 87 | 24 |
| `.openbot.json` | 33 | 15 |

**Effort.** XS < 30 min, S 30–90 min, M 2–4 h. In total about **1–1.5 engineer-days**, done as one branch before the first public push. **[C]** for the counts, **[I]** for the effort.

| # | Item | What changes (where) | Back-compat | Effort |
|---|---|---|---|---|
| 1 | Unmount first | Run `node scripts/overlay.mjs unlink` before renaming. The overlay's `MARKER` (`.open-bots-overlay`) and the `info/exclude` block markers change name, so either unlink first or teach `removeStaleShadows`/`writeExcludes` the old markers. | Old markers recognised once | S |
| 2 | Packages | `@open-bots/*` → `@botfolk/*` in package.json files, imports and `INSTALL_FILTERS`; the root name; regenerate the lockfile with `npm run setup` | None needed | S–M |
| 3 | Launcher and CLI binary | `apps/openbots` → `apps/botfolk`; package and bin `botfolk`; `bin/botfolk.mjs`; help text; `npm run t3` wiring | None (no users) | S |
| 4 | Env vars | `OPEN_BOTS_*` → `BOTFOLK_*` in `env.mjs`, `paths.mjs`, scripts, QA tooling and tests | Read old names for one release | S |
| 5 | State dirs (safety-critical) | `~/.openbots` → `~/.botfolk`; `~/opne-bots-dev` → `~/botfolk-dev`; `.openbots*` in Bot folders → `.botfolk*`. Keep the state-dir refusals for `~/.t3` and any `OPEN_BOTS_LIVE_T3_DIRS` entries and add tests for the new defaults. Add `\.botfolk` to the `HARNESS` regex in `packages/bot-kit/src/bots/lint.ts` and keep `\.openbots`. | Legacy reads; a move hint for the dev dir | M |
| 6 | `.openbot.json` extension | `OPENBOT_EXTENSION`, `OPENBOT_FORMAT` and the key in `bot-kit/src/bots/bundle.ts`; the `"not-openbot"` reason; fixtures; the import UI copy | Import both formats through v1.x | S |
| 7 | MCP identity | `SERVER_INFO.name`, `_meta` keys in `connectors-mcp` (gateway, server, e2e) and their readers in the launcher's MCP policy | None (internal) | S |
| 8 | Launcher internals | `SCRIPT_LABEL` (`openbots-scripts`), `NO_STDIO_SERVER` sentinel, temp-dir prefixes (`openbots-*`), log prefixes `[open-bots]` | None | XS |
| 9 | Browser storage | `openbots:*` / `openbots.*` keys in bot-web, bot-ui and bot-kit prefs | Copy once on boot | S |
| 10 | UI copy | `<title>`, shell header, empty states, "Open in T3" copy, the theme pre-paint script | — | S |
| 11 | Name gate | Add a check in `scripts/check.mjs` that fails on `open-bots`, `openbots`, `OPEN_BOTS` or `.openbot.json` outside an allowlist (legacy shims, `docs/research/`) | — | XS |
| 12 | Docs | README, AGENTS.md (63 hits, including the "Don't disrupt" rules and the dev-dir path), `docs/README.md`, PLAN, FOUNDATION, CONNECTORS, HLD (`open-bots-hld.html`, whose open repo-rename question this closes), mockups, `docs/design/`. Leave research 01–16 as dated records. | — | M |
| 13 | Repo | Create the GitHub repo as `botfolk/botfolk` (there's no remote today). **Don't move the local checkout without the user**: their live T3 tracks this project path and keeps `refs/t3/*` here. Renaming the directory is the user's call, made with T3 aware of it. | — | XS |
| 14 | Verify | `npm run check`, `npm run test`, `verify:bots-permissions`, `verify:bots-offline`, `smoke:fake`, a headless browser pass on the isolated server (4773 / 5174) | — | S |

---

## 8. Claim order (for the user; nothing was claimed here)

The namespace is moving weekly (§0.5). On the day the name is chosen, in this order:

1. **npm:** create the `@botfolk` org. Then publish the real launcher as `botfolk` at the first public push. An empty placeholder can be reclaimed under npm's squatting policy.
2. **GitHub:** create the `botfolk` org.
3. **X:** register `@botfolk`.
4. **Domains:** `botfolk.dev` (docs and home) and `botfolk.sh` (an install one-liner, if we ever ship one). `botfolk.app` is optional. Watch `botfolk.com`, which may drop after its registrar grace period (uncertain).
5. **Before launch:** get a real trademark search (USPTO, EUIPO and WIPO) in classes 009 and 042. This research is only a US signal.

---

## 9. Sources (all accessed 2026-10-14)

- **npm:**
  - `https://registry.npmjs.org/<name>` for every candidate and its variants;
  - `https://registry.npmjs.org/-/org/<name>/package`;
  - `https://registry.npmjs.org/bothy` (Harmux, modified 2026-09-26);
  - `https://registry.npmjs.org/-/v1/search?text=<name>`.
- **GitHub:**
  - `gh api search/repositories` (name, any field, readme and topic), `search/code`, `users/<name>`;
  - same-category repos: `ptrip3/crewroom`, `umeranjum17/crewhouse`, `DanilaZanin/botstead`, `braedonsaunders/bunkhouse`, `Botyard-AI/terraform-provider-botyard`, `crewhaus/factory`, `mattwheeler/homeroom`, `anneml825/BOTHOUSE`, `bosun-ai/swiftide`, `microsoft/TinyTroupe`, `giantswarm/muster`.
- **RDAP:**
  - `https://rdap.verisign.com/com/v1/domain/<d>`, `https://pubapi.registry.google/rdap/domain/<d>`, `https://rdap.identitydigital.services/rdap/domain/<d>` (bootstrap: `https://data.iana.org/rdap/dns.json`);
  - `dig NS`.
- **Sites:**
  - https://botel.dev (meta description quoted)
  - https://onhomeroom.com
  - https://crewroom.app
  - https://nodhouse.com
  - http://botfolk.com (registrar expired page)
  - DuckDuckGo results for `"bothouse" AI` (bothouse.app "Rebrandable Bots", bothou.se, remoteok.com/company/bothouse, the `$BOTHOUSE` post and X community)
- **Trademark signal:** `https://www.trademarkia.com/search/trademarks?q=<name>&page=N` (USPTO data; serial numbers quoted in §2).
- **X:** `https://api.fxtwitter.com/<handle>`.
- **Same-name software:**
  - `https://hn.algolia.com/api/v1/search`
  - `https://itunes.apple.com/search?entity=software|macSoftware`
  - `https://pypi.org/pypi/<n>/json`
  - `https://crates.io/api/v1/crates/<n>`
  - `https://formulae.brew.sh/api/{formula,cask}/<n>.json`
  - `https://sources.debian.org/api/src/<n>/`
- **Meaning:**
  - `https://en.wiktionary.org/api/rest_v1/page/definition/{nod,folk,kin,bot,botkin,bothy,bunk,botel,homeroom,crew}`
  - `https://ru.wikipedia.org` (Гепатит A, Боткин)
- **Internal:**
  - research 16 §6.3–6.4
  - `docs/build/PLAN.md` (v1 scope items 6 and 8)
  - `docs/hld/open-bots-hld.html` (repo-rename question)
  - `packages/bot-kit/src/bots/bundle.ts`, `packages/bot-kit/src/bots/lint.ts`
  - `apps/openbots/src/paths.mjs`
  - `scripts/overlay.mjs`

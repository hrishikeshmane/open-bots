# 23 — Bringing in Bots from the Grok Bot marketplace

Research date: 2026-10-21. Owner's ask: "How can we bring in Bots from the Grok Bot marketplace?"
Follows `01-grok-bot-capabilities.md` (templates carry selected memories), `18-grok-bot-changelog-gap.md`
(template sharing 0.17-0.30, Marketplace 0.31-0.50) and our sharing code (`bots/{bundle,mausbot,plan}.ts`,
`ImportPage.tsx`, guide "Share a Bot").
Method: five subagents (public sources, field mapping, three arena entrants) and a judge. About 33
public fetches of x.ai with no sign-in; no provider turns. Working files, raw pages and the three
worked examples are in `~/opne-bots-dev/runs/dive-marketplace/` (not in the repo: they hold creators' text).
Labels as in 01: **[C]** seen in a primary source, **[R]** reported by others, **[I]** inferred.

## TL;DR

- **There are two public catalogs.** *Use cases* (x.ai/bot/use-cases) are the "56 across 9 categories":
  a name, a one-liner and a share link each. The *Marketplace* (x.ai/bot/marketplace) has 90 creator
  Bots whose pages publish the recipe: memories word for word, skill names and triggers, routine names
  and summaries, apps with a reason each. **[C]**
- **It is machine-readable without an account but has no export format.** The records sit as JSON in
  each page's Next.js RSC payload. There is no JSON/YAML spec, no file, no public API. Skill bodies,
  routine schedules, the model and the computer setup are never public. **[C]**
- **The terms close the obvious door.** The bot-sharing terms say "You may not redistribute, re-share,
  or re-export this bot or its configuration without the creator's permission" and license use "for your
  own purposes only"; the AUP bans "scraping, harvesting" and "unauthorized automated … access". **[C]**
- **Recommendation:** ship a first-party OpenBots catalog of the same *jobs* written in our own words
  (12 first, ~3.5 d), then a "Describe a Bot" box where one model turn drafts a Bot from any text the
  user pastes, a Grok page included (~3.5 d with an export gate). **Do not build** a Grok-specific
  importer, parser or fetcher.

## 1. What Grok Bot exposes

### 1.1 Catalogs **[C]**

| | Use cases | Marketplace |
|---|---|---|
| URL | x.ai/bot/use-cases | x.ai/bot/marketplace, `/bot/marketplace/bots/<slug>` |
| Size | 56: General 6, Sales 10, Marketing 13, Customer Success & Support 4, Recruiting & People 4, Operations & Finance 5, Product 5, Engineering 5, Life & Leverage 4 | 90 Bots; From Grok Bot Team 54, Marketing 25, Sales 23, Personal 14, Engineering 8, Product 7, Design 4, Operations 4, Recruiting & People 2 (Bots carry several) |
| Authors | all shared as "SpaceX" | Grok Bot staff and public figures (e.g. Lenny Rachitsky, Claire Vo, Kent C. Dodds) |
| Public content | name, one-liner, share link `x.ai/bot/s<20 hex>` | name, colour, shape, creator, categories, description, **memories verbatim**, skills (name + "when to use"), routines (name + summary prose), integrations (name + why) |
| Featured | Chief of Staff, Sales Outbound, Paid Media, Account Health, Talent Scout, Expense Manager, Bug Reproduction, Product Performance | dr eggbot, Overheard, Tradbot, Projects Manager |

`installCount` is 0 on all 90 records **[C]** (unpopulated or hidden **[I]**). In the app the Marketplace
became plugins only ("Connect Apps", 0.63/0.67) and Bot templates moved to the web; 0.70.2 lets a Bot
link a template that fits what you describe (changelog) **[C]**.

### 1.2 What a template carries **[C]** (x.ai/bot/guides/templates-for-grok-bot, docs.x.ai/grok-bot/bots)

- "a copy of the bot's instructions, relevant memories and skills, and specific plugins", plus routines
  ("Routines are just the triggers"). Personal memories are left out by default; the user picks.
- Not carried: custom code and scripts, custom MCP servers, secrets, the computer, logins, history.
  Plugins must be reinstalled. Sharing is a public link or Team-only (Enterprise defaults to Team-only).
- In practice the `instructions` field is `""` in all 13 records opened; the persona is memory 1, written
  in the first person. Other memories hold a prefs template ("timezone = unset …") that a "Getting
  started" skill fills, a "state lives in files" rule, and enum lists. Routines ship off ("My routines stay
  off until you say yes").

### 1.3 Formats **[C]**

- **Share link** `https://x.ai/bot/<21-char id>` (`noindex`, not in the sitemap). The card shows only
  `{id, ownerType, sharerName, botName, description, addHref, color, shape}`; "Add" is the deep link
  `grokbot://app/v1/bot-template?id=<id>`. The docs say a public link shows skills and routines; that view
  is in the app, not on the web **[I]**.
- **Marketplace record** (in RSC on every page; list pages carry all 90 with empty arrays, detail pages fill them):
  `{id, name, creatorName, handle, description, summary, categories[], installCount, color, shape, addHref,
  imageUrl, updatedAt, instructions, memories[{id,name,description}], skills[{id,name,description,content}],
  routines[{id,name,summary}], integrations[{id,name,description}]}`. Skill `content` equals `description`.
  Long strings are RSC text references (`"$41"`).
- Also JSON-LD `ItemList`, OpenGraph tags and 100 marketplace URLs in the sitemap. No documented API.

### 1.4 Terms on reuse **[C]**

| Source | Clause |
|---|---|
| Bot-sharing terms (x.ai/legal/bot-sharing-terms, eff. 2026-08-22) | "You may not redistribute, re-share, or re-export this bot or its configuration without the creator's permission"; "a limited, non-exclusive, revocable license to use this bot for your own purposes only"; to creators: "Anyone with the share link can view and install your bot's full configuration" |
| AUP (x.ai/legal/acceptable-use-policy, eff. 2026-08-14) | bans "Scraping, harvesting or reselling any Input or Output", "Accessing the Services through unauthorized automated or non-human means, whether through a bot, script, or otherwise", building "products or services that compete" |
| ToS §4 (x.ai/legal/terms-of-service) | creators own their User Content; no separate marketplace clause (none in the enterprise terms either) |
| robots.txt | `Allow: /` except `/tools/`; `Content-Signal: ai-train=yes, search=yes, ai-input=yes` |

Reading **[I]**: robots.txt is a crawl preference, not a licence to creators' text. Someone who only read
a Marketplace page never clicked Add, so they hold no "own purposes" licence at all. Copying recipes, or
shipping a tool built to re-export them, conflicts with the sharing terms and the creators' rights. Job
names and the record's *structure* (persona as memory, trigger-phrased skills, paused routines, apps with
a why) are ideas we can learn from.

## 2. Field mapping: Grok template → BotSpec

Reuses the Mausbot pipeline: build an ordinary `.openbots.json`, then `parseImport` (bundle.ts:218) →
lint → preview → `planImport` (bundle.ts:366) → `planFolder` (plan.ts:353) → `createBot`. Helpers to share:
`roleOf` (mausbot.ts:134), `scheduleOf` (mausbot.ts:528), `leftOut` (mausbot.ts:505), the envelope at
mausbot.ts:641-665.

| Grok field | OpenBots target | Notes / status |
|---|---|---|
| `name` | `spec.name` → IDENTITY.md, AGENTS.md title | mapped |
| category / title | `spec.label` (≤24, via `roleOf`) | mapped |
| `description` / `summary` | `spec.description` (≤400) | mapped |
| `instructions` | `persona.rules` → AGENTS.md "Operating rules" | mapped (empty in practice) |
| first-person persona memory | `persona.soul` → SOUL.md | mapped |
| "= unset" prefs memory | `persona.userTemplate` → USER.md questions | mapped |
| other memories | `persona.rules` "Notes from the template" (≤4 KB), the rest `knowledge/notes/` | **never MEMORY.md** (loaded every turn and Bot-writable; a stranger's text would read as learned about the owner; research 15 §2.7) |
| "Getting started" skill | `persona.bootstrap` → first-run steps | mapped |
| other skills | `knowledge/playbooks/<slug>.md`, listed in rules | body not public: outline only |
| scripted skills, custom MCP | none | notice |
| `color`, `shape` | `avatar.color` (hex), nearest of our 9 shapes | mapped |
| creator, handle, id, date | `spec.author`; the rest in `extensions["ai.x.grokbot"]` | mapped |
| integrations | `requiredConnectors {app: slug, classes:["read"], optional:true}` via a new `appSlugOf(name)` in apps.ts | **requests only; nothing granted** (plan.ts:533 `grants: []`) |
| hourly / daily / weekly routines | `starterRoutines` (interval or fixed_time) | **land paused** (botsFlow.ts:78); schedule inferred from prose, flagged |
| monthly, one-time, webhook, email / Slack / Linear / Sentry triggers | none | notice |
| model | none (`providers: []`); owner picks "Runs on" | dropped |
| computer / browser use | none (no browser for Bots in the MVP) | notice + one rules line |
| Bot email address, X search, payments, financial apps | none | notice; financial apps never requested |
| secrets, OAuth | none (Grok keeps them server-side) | credential lint (lint.ts:393) as a backstop |

Two lint facts surfaced: the verbatim memory "Never tell the user where the files live" trips
`danger:concealment` (lint.ts:233-240), and `provenance.createdWith` is `Line(80)` (botSpec.ts:249), so
a model name belongs in `extensions`. A new provenance format is one literal in `IMPORT_FORMATS`
(botSpec.ts:236-245); older builds then reject files carrying it.

## 3. Three approaches

| | (a) "Import from Grok Bot" | (b) First-party catalog | (c) "Describe a Bot" |
|---|---|---|---|
| What | parse a saved page / pasted record (or a share URL) into a bundle | the same use-case *jobs*, rewritten by us as OpenBots templates | user pastes any text; one model turn drafts a BotSpec; same preview |
| Effort | ~2 d (+0.5 d bookmarklet) | ~3.5 d (1.5 d is prose) | ~3 d (+0.5 d export gate) |
| ToS risk | **medium-high**: a re-export tool for "configuration"; a server fetch would be high (AUP) | **low**: job names only; nothing read at runtime | **low-medium**: we fetch and store nothing; the model may echo a creator's words |
| Bot quality | 2.5/5: voice is the creator's verbatim; playbooks are 3-line stubs; schedules guessed | 4.5/5: real rubrics, file layout, honest app reasons; 12 jobs, not 56 | ~3/5: plausible structure; invents rubric, times, steps; needs a provider |
| Maintenance | high: parses RSC internals of a site that ships ~daily | low-medium: entries are code with tests | low: no foreign format; prompt/model drift |
| Answers the ask | literally, but thinly | "the same jobs", not "their Bots" | yes, for any page the user is looking at |

## 4. Arena

Each entrant designed one approach and converted the same Bot, Event Request Desk (5 memories, 8
skills, 3 routines, 9 apps; the richest of 13 opened), into OpenBots files that pass the real
`parseImport` with no lint findings.

- **(a)** id `grok-event-request-desk`: SOUL.md is memory 1 verbatim; USER.md has 13 setup questions;
  7 outline playbooks; routines guessed at 08:00 (weekdays, Mon, Thu), paused; 8 apps at read (hex
  dropped, figma guessed); 9 notices; an `extensions["ai.x.grokbot"].reshare` flag turns Export off.
  It had to strip the concealment sentence.
- **(b)** "Event Desk", all new text (no shared 4-gram with the record): a queue in `desk/requests.md`,
  a rubric with hard stops then four 0-2 questions, `desk/owed.md` for promises, five playbooks,
  routines weekdays 08:00 (quiet when nothing is new), Mon 09:00, Thu 10:00, paused; 3 apps (Gmail read +
  write for drafts, Slack read, Calendar read). Needs two kit changes: templates can't carry knowledge
  files today (`BotTemplate`, templates.ts:12-33; `planNewBot`, plan.ts:379-399), and `planDuplicate`
  drops knowledge (plan.ts:420).
- **(c)** Input: the public description plus skill, routine and app names, no memories. A strict
  `ProseDraft` JSON (unknown keys are errors) that code completes: ids, digests, `classes:["read"]`,
  slugs checked against the Executor catalog, no grants. The turn runs in a throwaway folder through the
  launcher's own session (the room-host `launchThread` pattern), Supervised, every tool declined, then
  deleted; one schema-error retry. Est. ~20k in / 3.5k out tokens, ~4¢ and ~50 s on Haiku. Five
  fake-agent scripts replay it in tests. Produced by the design agent following the shipped prompt, not
  a provider turn.

**Judge's verdict.** (b) makes the best Bot and carries no legal risk, but covers 12 of 56 jobs. (c) is the
only one that answers "bring in *that* Bot" for any source without a parser; the judge found its example
optimistic (phrases from the unseen memories leaked in, and it put working files in `memory/`, which is
private and never exported; `desk/` is right). (a)'s best part is someone else's words, and it rests on
page internals and a licence the reader doesn't hold; (c) gets most of its value from the same page as
plain text. **Blend: (b) first, then (c) with an export gate; drop (a).**

## 5. Recommended build plan

1. **Catalog kit, 0.5 d.** `CatalogEntry` (extends `BotTemplate` with category, keywords, label, knowledge
   files) as one file per entry in `packages/bot-kit/src/bots/catalog/`; `planNewBot` installs template
   knowledge; `planDuplicate` copies knowledge; role prefill from `draft.role`.
2. **First wave, 1.5 d.** 12 entries in our words, one author agent each, a fresh reviewer per three:
   Event Desk, Meeting Prep, Action Items, Pipeline Scoreboard, Internal Comms Writer, Ticket Triage,
   Calendar Coordinator, Hiring Screener, Contract Desk, Feedback Tracker, Docs Auditor, Subscription
   Cleaner (with our 4: 16 in 8 categories). Skipped for now: jobs that need a browser (11), web
   monitoring, Gong/LinkedIn/X, answering people other than the owner, monthly schedules.
   `catalog.test.ts`: each entry imports cleanly, lints clean, fits card limits, uses known slugs, never
   says Grok/T3/x.ai, and shares no 5-gram with the research text (kept outside the repo).
3. **Picker, 1 d.** New Bot keeps its four rows plus "More templates" → `/bots/new/templates`: one search
   field, category chips, rows grouped by category, no ratings or badges. A row opens the existing import
   preview read-only with Create and Customize. Copy: "Made by OpenBots".
4. **QA, 0.5 d.** Fake-agent smoke per entry (persona, intro, routines paused); screenshots at the three
   breakpoints.
5. **"Describe a Bot", 3 d.** A second box on the Import page; a non-OpenBots paste (Grok record JSON or
   HTML included) gets "Not a Bot file. Draft a Bot from this text?". Launcher `POST /v1/drafts` with the
   design above; `pasted-text` in `IMPORT_FORMATS`; prompt folds in (a)'s triage (persona → soul, prefs →
   userTemplate, getting-started → bootstrap, never MEMORY.md, working files in a work folder); at most 4
   apps requested, the rest as notes; a 5-gram overlap note in the preview ("N phrases match your text
   closely"). Hidden when no provider is set up. Spend the two real Haiku turns here at QA, on a
   description-only paste; if the drafts are thin, default to Sonnet.
6. **Export gate, 0.5 d (ships with 5).** For `pasted-text` provenance, Export and Share show one line and
   a checkbox: "Parts of this Bot came from text you pasted. Share it only if you wrote it or may share
   it." Not a hard block.
7. **Later, 0.5 d.** "Can't find it? Describe it" row on the catalog page; Bots can link
   `/bots/new/templates?q=…`; wave 2 picked from local catalog-search misses.

**Total ~7.5 d.** Not building: `grok.ts`, any RSC/HTML parser, a `grok-template` format, URL cards,
bookmarklets, any fetch of x.ai, Grok records in fixtures or docs, and a community catalog before
public launch (signed `.openbots.json` in a repo is the later shape; `signature.ts` exists).

## 6. Risks

| Risk | Mitigation |
|---|---|
| (c) copies a creator's words and the owner shares them | prompt says paraphrase; overlap note in the preview; export checkbox; the paste is kept only as a digest |
| (c) real quality is below the arena example | judge on two real turns from a description-only paste; preview notes list every invented detail; catalog stays the answer without a provider |
| The catalog under-delivers (12 of 56) and goes stale as Bots gain a browser and triggers | "Describe it" covers the gap; wave 2 from search misses; entries versioned by `spec.id` |
| x.ai changes its terms (e.g. allows export) | revisit (a) only with an official format or API and the creator's permission |

## Sources

- https://x.ai/bot/use-cases · https://x.ai/bot/marketplace · https://x.ai/bot/marketplace/bots/event-request-desk
- https://x.ai/bot/guides/templates-for-grok-bot · https://docs.x.ai/grok-bot/bots · https://x.ai/changelog/bot
- https://x.ai/legal/bot-sharing-terms · https://x.ai/legal/acceptable-use-policy · https://x.ai/legal/terms-of-service · https://x.ai/legal/terms-of-service-enterprise
- https://x.ai/robots.txt · https://x.ai/sitemap.xml
- Share cards: https://x.ai/bot/NIEguoGUjA648fUPle8F5, https://x.ai/bot/sc0a0ec3ce9c675824106

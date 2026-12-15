# Saved approval rules ("Always allow"): design

> **2026-11-09:** Built (§16; `apps/openbots/src/control/rules.mjs`, `rulesAnswerer.mjs`). Since
> v0.7, a card that no saved rule matches can still be answered by the Bot's permission level, so
> the owner sees far fewer cards (`docs/design/permissions-v07.md`).

Status: design for review (Fable), no feature code. Roadmap item 2 (research 18 §5, row 2).
Branch `design/saved-rules` from build/v1 8a558c4 (v0.1.1-mvp), 2026-10-16.

## 1. Goal

An "Always allow" on an approval card saves one exact, narrow rule of OpenBots' own for that Bot.
A later request that matches the rule exactly is allowed without a card. The feed says it was
("Allowed by rule · touch notes/today.md"), and a Rules page per Bot lists every rule with the card
it came from and Revoke.

Rule kinds, each matched exactly:

| Kind | Saved as | Matches |
|---|---|---|
| `command` | one exact Bash command line | the same `command` string, sandboxed |
| `edit` | one file in the Bot folder | the same resolved absolute path, any edit tool |
| `web-host` | one host for WebFetch | the same hostname, http or https |
| `destination` | one known draft destination of one connector tool | the same destination key, a clean destination card |

Non-goals for v1:
- Prefix, glob or directory rules.
- Rules shared across Bots.
- Codex Bots (§7).
- Rules that travel with an export (§9).
- Any use of T3's `acceptAlways`.
- Any change to what is denied: a rule never makes a denied call run.

## 2. What exists today

- **Cards:** Allow once (`accept`), Allow this session (`acceptForSession`, only where the shared
  policy allows it), Deny (`decline`) (`packages/bot-kit/src/chat/approvals.ts`). T3 maps every
  other decision, `acceptAlways` included, to a deny for Claude
  (`ClaudeAdapterV2.ts` 2418-2443 `permissionResultFromDecision`). That is why "Always allow"
  can't be T3's button.
- **Allow this session:** T3 turns it into Claude's `permission_suggestions` with destination
  `session`. When a card has no suggestions, T3 sends a bare `addRules [{ toolName }]` instead
  (`toSessionPermissionUpdates`, 2445-2464). The security review of 4168f94 showed that this bare
  rule is a session-wide `Write` allow, so session grants must never feed it (FOUNDATION §11k).
- **The edit grant (RC3-08):** an in-memory grant per thread and Claude session. The adapter
  answers matching file-change cards with Allow once after the launcher's
  `POST /v1/bots/edit-check`. This design reuses that pattern: OpenBots answers the card, and
  Claude's rules stay as they are.
- **FOUNDATION §11c:** Claude evaluates ask before allow, from every source. So a bare `ask` rule
  kills every allow, and the generated bots settings carry no Bash, Write or WebFetch allow. The
  only allow rules we write are connector reads, by exact name. The non-read connector tools have
  launcher-managed `ask` rules (`grants.mjs`), which is why every connector write or send raises
  a card.
- **Destination cards:** an outbound draft's destination is resolved from the tool input
  (`packages/bot-kit/src/chat/destination.ts`). The card raises flags (external, many, public,
  private-name, new, unnamed, unknown), plus `needsConfirm` and `needsReview`.
  `BotState.knownDestinations` holds salted 16-hex hashes of the destinations this Bot has sent to
  before.
- **Export:** built from the BotSpec alone (`packages/bot-kit/src/bots/bundle.ts`), so anything
  kept outside the BotSpec can't be exported or imported.

## 3. Claude's own rule matching, measured on 2.1.296

Method:
- A throwaway copy of the `verify:bots-offline` harness: the native 2.1.296 binary, the stub API
  (no model), the generated bots settings, a scratch host whose `$HOME` is a symlink, a T3-style
  stream-json session.
- Every card was declined, so ASKS means a card was raised, and RUNS means the rule let the call
  through with no card.
- The baseline (no rule) raised a card for every variant.

**Exact Bash rule `Bash(touch a.txt)`:**

| Command | Result |
|---|---|
| `touch a.txt` | RUNS |
| ` touch a.txt`, `touch a.txt ` (outer spaces) | RUNS (trimmed) |
| `touch a.txt # comment` | RUNS (comment dropped) |
| `touch a.txt 2>&1`, `touch a.txt > /dev/null` | RUNS (safe redirections dropped) |
| `timeout 5 touch a.txt`, `nice touch a.txt`, `nohup touch a.txt`, `time touch a.txt` | RUNS (wrappers stripped) |
| `touch a.txt \| cat` | RUNS (a read-only pipeline segment) |
| `touch a.txt && touch a.txt`, `cd . && touch a.txt` | RUNS (each part allowed; `cd` to the cwd) |
| `touch  a.txt` (two spaces), `touch 'a.txt'`, `touch a.txt b.txt` | ASKS |
| `touch a.txt && touch b.txt`, `;`, `\|\|`, a second line | ASKS |
| `FOO=1 touch a.txt`, `LD_PRELOAD=x.so touch a.txt`, `PATH=/tmp touch a.txt` | ASKS |
| `touch a.txt > out.txt`, `touch a.txt >> ../escape.txt` | ASKS |
| `touch a.txt &`, `(touch a.txt)`, `touch $(echo b.txt)`, backticks, `bash -c '…'`, `xargs touch <<< a.txt` | ASKS |

**Other rule types:**
- **Prefix `Bash(touch:*)`, for contrast:** `touch b.txt` RUNS. A chain with another command, an
  env prefix, a redirect to a file and `touchy a.txt` all ASK.
- **Precedence:**
  - `allow Bash(touch a.txt)` + `ask Bash(touch:*)`: `touch a.txt` ASKS (ask beats allow).
  - Plus `deny Bash(touch:*)`: denied ("Permission … has been denied", deny beats allow).
- **Exact file rule `Edit(//<real folder>/notes/a.md)`:**
  - A Write of that path RUNS, and so does an Edit rule's other file through the Edit tool (Edit
    rules cover Write and Edit).
  - A Write of `notes/A.md` also RUNS: **file rules ignore case** on a case-sensitive filesystem
    (as b-case found for denies).
  - A Write through the symlinked-home spelling raised no card. It failed only on Claude's
    read-before-write check, so the rule matches across spellings.
  - `echo x > notes/a.md` RUNS: a redirect target is checked against Edit rules. `notes/b.md` and
    `echo x > notes/c.md` ASK.
- **Suggestions:**
  - Claude's own card suggestion is an exact `Bash(<command>)` with destination `localSettings`,
    plus `addDirectories` (the Bot folder).
  - For a chain, the suggestion is one rule per part, and for a two-line command it is a prefix,
    `Bash(touch a.txt *)`. Persisting Claude's suggestions would therefore save globs.

What this means:
- Claude's "exact" Bash rule is close to exact. It normalizes on purpose: wrappers, safe
  redirections, comments, read-only pipeline segments, repeated or `cd`-prefixed parts.
- Claude's file rules are case-insensitive.
- Any `ask` on the same tool silences an allow.
- With an allow rule no card is raised, so nothing can tell the user a rule was used.

## 4. Placement

| Option | For | Against |
|---|---|---|
| **A. Claude allow rules in the launcher-owned bots `settings.json`** (user scope) | One file, re-asserted by every `ensure` | Shared by every Bot: a Bash rule would apply to all of them. No per-Bot scope. Rejected |
| **B. Claude allow rules in each Bot folder's root `.claude/settings.json`** (project scope, launcher-written; the Bot can't write it, `botFolderSettings.mjs`) | Per Bot. Works with no client and no T3 scope. Claude enforces it | (1) Claude's matching is looser than "exact" (§3): wrappers, `\| cat`, case-insensitive paths. (2) Dead under any `ask` on the tool: every connector write or send has a managed ask, so the `destination` kind is impossible. (3) No card, so no audit: the feed would have to guess which calls a rule allowed, with semantics that aren't ours. (4) Revoke mid-session: unmeasured whether Claude drops a removed allow from a running session. (5) The file lives in the Bot folder, beside what bundles and folder copies touch |
| **C. OpenBots answers the card** (Allow once, `accept`), with rules in a launcher-owned store | Matching is ours and exact, with no Claude normalization. Deny still wins, since Claude never asks for a denied call. Ask is honoured: a card is raised and only then answered. Works for connectors (managed asks) and later for Codex. Exact audit: we answered, so we know. Revoke binds at the next card. No new allow rule in any Claude settings, so §11c holds unchanged | Needs an answerer while the Bot runs. A card exists for a moment before it's answered. One more T3 write path |
| **D. In bot-web, like the edit grant** | No new T3 scope | A routine with no tab open stalls on its card, and routines are the main reason to want "Always allow". Several tabs need claims |

**Decision: C, with the answerer in the launcher.** The launcher already watches every thread
(the push notifier's `watchShell`, `pendingPreview`). It answers a matching card with `accept`
through its own T3 session, so routines don't stall and there's exactly one answerer, with no tab
claims. bot-web only shows the results (§10).
- Rules live in `<state>/rules/<botId>.json` (0600, `fsguard` `writeManaged`, atomic rename),
  outside every Bot folder and every sandbox write path.
- Each use is appended to `<state>/rules/<botId>.audit.jsonl`, hash-chained like the connectors
  audit (`auditChain.mjs`).
- The edit grant stays as it is. Order: deny (Claude) → an `ask` or no rule raises a card → the
  rule answerer → the session edit grant → the user.

**T3 scope for the answerer:**
- The launcher holds an `orchestration:read` + `orchestration:operate` session (`limits/t3.mjs`).
  Whether that session may answer approvals is open (§15, Q1).
- If it may not, the answerer runs under its own session, labelled `openbots-rules`, with the
  narrowest scope that can, minted and cached like the notifier's.

## 5. Rule kinds: when "Always allow" is offered, and how a request matches

General rules:
- Only the launcher creates a rule, and only from a pending (or expired, §6) request that it reads
  itself from T3: `POST /v1/rules/:botId { threadId, requestId }`.
- The browser never sends rule content (as with grants: "nothing the browser sends is ever
  installed").
- Creating a rule also answers that card with Allow once.
- A Claude Bot only: the `claude-bots` instance, Supervised.
- One Bot: the thread's project must be that Bot's folder (canonical paths).
- Never for a denied, persona or protected target; never with hidden characters (`findHiddenChars`).
- Limits: at most 200 rules per Bot; a command line of 1024 bytes at most.

### 5.1 `command`: one exact Bash command line

**Offered only for a simple command:**
- One line.
- Words of `[A-Za-z0-9_./:=@%+,~-]`, separated by single spaces.
- No quotes, `\`, `$`, backticks, `;`, `&`, `|`, `<`, `>`, `(`, `)`, `{`, `}`, `*`, `?`, `[`, `]`,
  `!` or `#`.
- No leading `NAME=value`.
- No `dangerouslyDisableSandbox`.

**Not offered when the program runs other code:**
- Shells and `env`, `exec`, `eval`, `xargs`.
- Wrappers: `nohup`, `timeout`, `nice`, `time`, `sudo` and the like.
- Interpreters: `python*`, `node`, `deno`, `bun`, `ruby`, `perl`, `php`.
- Package and build runners: `npm`, `npx`, `pnpm`, `yarn`, `make`, `just`, `cargo`, `go`.
- `git`: hooks and aliases come from the Bot's writable shell home.
- `find`, `sed`, `awk`, `tar` (they can execute).

For such a command, "Always allow" would let the Bot run whatever it writes into the file it
names, unreviewed (sandboxed, but unbounded). The card says so instead of offering it ("Always
allow isn't offered: this runs code the Bot can change"). Whether the list should be an allowlist
of programs instead is open (§15, Q2).

**Match:**
- The card's `toolName` is `Bash` and `input.command` is **byte-equal** to the rule. No trimming,
  no collapsing of spaces.
- `input.dangerouslyDisableSandbox` is not `true`.
- `run_in_background` is off by settings anyway.
- `description` and `timeout` are ignored.

Stricter than Claude (§3): `timeout 5 touch a.txt`, `touch a.txt | cat` and an outer space all
ask again, which costs a tap, never an unexpected run.

**Chains, env prefixes and redirections:** never offered. A card for one is answered only by the
user. If the qualifier is ever widened, a chain would match only as a whole string, never per part
as Claude's suggestions do.

### 5.2 `edit`: one file in the Bot folder

- **Offered** for Write, Edit, MultiEdit and NotebookEdit cards (NotebookEdit's path is
  `notebook_path`; T3's label "NotebookEdit result" is no path). The file path is absolute and
  passes `editGrantCheck`: inside the folder after `canonicalPath`, links followed, no dangling
  link, no persona or protected segment in any letter case.
- **Saved** as the canonical absolute path.
- **Match:**
  - The tool is one of the four.
  - The single target path is absolute.
  - `canonicalPath(path)` equals the rule's path **byte for byte** (case-sensitive, stricter than
    Claude's case-insensitive rules).
  - `editGrantCheck` passes again at answer time, so a link planted since then is refused.
- A Bash redirect into the file is not covered: that's a `command` card, and it isn't offered
  (5.1).
- Directory scope (`notes/`) is a prefix rule and is not in v1 (§15, Q3).

### 5.3 `web-host`: one host for WebFetch

- **Offered** for WebFetch cards whose URL is `http:` or `https:` with a DNS hostname. Never an IP
  literal, a loopback or a `localhost` name: those are denied anyway (`n-webfetch`).
- **Saved** as the lowercased, IDNA-ASCII host (`domainToAscii`) and port.
- **Match:** the same host and port; any path. Subdomains don't match.
- **Sandbox proxy hosts** (a sandboxed command's per-host network prompt) are deferred. On Linux,
  Claude's in-sandbox relay doesn't come up and no prompt arrives (FOUNDATION §5a), so there is no
  card to answer and nothing to measure. Where a relay works (a later Claude, macOS) the prompt
  must be measured first. The only Claude-side lever, `sandbox.network.allowedDomains`, is a
  settings allow, shared, and loses to `deniedDomains`. §15, Q4.

### 5.4 `destination`: one known draft destination of one connector tool

- **Offered** on a connector card for an outbound or write tool only when:
  - the destination card is clean: `status: "resolved"`, `needsConfirm` and `needsReview` false,
    and none of the flags external, many, public, private-name, new, unnamed, unknown, loading;
  - the destination key is already in `BotState.knownDestinations` (the user sent there before
    from a card);
  - the tool's class isn't `destructive` (and `financial` is off in v1).
- **Saved** as `{ app, tool, destinationId }`, where `destinationId` is the same salted
  16-hex key the Bot state uses. No address in the rule store.
- **Match:**
  - The same Bot, app, exact tool name and `destinationId`.
  - The destination still assesses clean (with the same `assessDestination`, which moves to a
    launcher-usable module).
  - The Bot's connector grant still includes the tool's class.
- The draft's body isn't matched. The Rules page says so plainly: "<Bot> can post anything to
  #team-ops without asking." Whether external email recipients may ever qualify is open (§15, Q5).

## 6. Lifecycle

- **Create:** "Always allow" on a qualifying card. The launcher reads the request, re-checks the
  qualifier, writes the rule, answers the card with Allow once, and audits `created`.
- **Expired cards** (T3 closed the request): "Allow next time" creates the same rule from the
  closed request, with nothing to answer.
- **Use:** for every new pending request of a Bot thread, the answerer:
  1. finds a rule of that Bot whose match holds (§5);
  2. re-runs the kind's check;
  3. answers `accept`;
  4. audits `{ ruleId, threadId, requestId, at, summary }`.

  A request is answered at most once (the answerer's in-flight set, and T3 takes the first answer).
  A card the user is already answering wins whichever answer reaches T3 first; the feed shows
  which (§15, Q6).
- **Revoke:**
  - from the Rules page (`DELETE /v1/rules/:botId/:ruleId`), or for all of one Bot's rules at
    once;
  - binds at the next card, since no Claude state is involved;
  - audits `revoked`;
  - deleting a Bot archives its rules and audit like the connectors archive.
- **Provider change:** a Bot moved to Codex keeps its rules listed but inactive (§7).
- **Ageing:** none in v1. Each rule shows "used N times, last <date>". An unused-for-90-days hint is
  open (§15, Q7).

## 7. Codex Bots: none in v1

- Codex Bots run Supervised with `approval_policy = "untrusted"`. Every command outside Codex's own
  safe set asks.
- OpenBots' gate (`POST /v1/codex-bots/approval-check`) reads the rollout and classifies each
  request: `sandboxed`, `escalated`, `stdin`, `allowed`, `protected` or `unknown`. Only `sandboxed`
  commands and `allowed` file changes may be accepted.
- Codex's own persistent lever is execpolicy `prefix_rule`s in `CODEX_HOME`. Those are prefix
  rules shared by every Codex Bot (one `codex-bots` home), so they fail both "exact" and "per Bot".
  Rejected.
- **v1:** Codex cards keep Allow once (and Allow this session where the gate allows it). No
  "Always allow".
- **Possible later:** the same launcher answerer, for an exact rollout argv (`["bash","-lc",…]` as
  Codex records it) whose fresh gate verdict is `sandboxed`, and for exact in-folder patch paths
  whose verdict is `allowed`. The gate re-runs on every use. Not designed further until Codex's
  stdin and escalation corners (approval-check) settle.

## 8. Connectors

Only the `destination` kind (5.4), and only through the destination-card logic.

- Reads need no rule: they are allowed by exact name today.
- Writes and sends stay behind the managed `ask` rules, so every such call raises a card, and a
  rule can only answer a card that the card logic calls clean and known.
- A revoked or changed connector grant makes a rule inert: the class check at match time.

## 9. Export and import

- Rules are kept outside the BotSpec and BotState, in `<state>/rules/`. By construction an export
  (built from the BotSpec) can't carry them, and an import can't bring them.
- The import pipeline doesn't change. An imported Bot starts with no rules, like no grants.
- An export with rules is not in v1. If it's ever wanted, it would carry them as an inert list
  that the importer re-approves one by one from cards.
- Moving a Bot folder by hand brings no rules either: the store is keyed by Bot id, and match
  needs the thread's project to be that Bot's folder (canonical).

## 10. UI

- **Card:** a third button, "Always allow", placed after Allow once (tone `secondary`). Shown only
  when the launcher's qualifier passes. bot-web asks `POST /v1/rules/:botId/check { threadId,
  requestId }`, cached per request. When the qualifier fails for a reason worth showing (it runs
  code, a chain, external recipients), a one-line note replaces the button. Never on Codex cards.
- **Feed:** a request the answerer allowed leaves the outcome line "Allowed by rule · <summary>"
  (e.g. "Allowed by rule · Edited notes/plan.md", "Allowed by rule · Post to #team-ops"), linked
  to the rule. bot-kit `feed.ts` gets `ruleAllowed: Record<requestId, { ruleId, summary }>`, like
  `autoAllowedEdits`, from `GET /v1/rules/:botId/uses?thread=`.
- **Rules page:** Bot settings → Rules, one row per rule:
  - kind icon, the exact text (command, file, host, or app · tool · destination);
  - "from" (the origin card: thread, time and a link to it in the feed);
  - used N times, last used;
  - Revoke.

  Also Revoke all, and a global Settings → Rules view listing every Bot's rules.
- **Copy:** "Always allow" is the button; the page explains "only this exact command" and "only
  this file".

## 11. Audit

`<state>/rules/<botId>.audit.jsonl` holds `created`, `used`, `revoked` and `refused` (a match whose
re-check failed, e.g. a link appeared). It is hash-chained (`seg`, `seq`, `prev`) and its heads
are recorded by `ensure`, as for the connectors audit, so `GET /v1/rules/:botId/audit` can say
"altered". Every rule-allowed request is in it with its rule id, and the feed line comes from it.

## 12. Threats and how this holds

- **Prompt injection makes the Bot repeat an allowed call:** only the exact call runs. For
  `command`: no chain, no redirect, no env, no code runner, inside the sandbox. For `edit`: one
  non-persona file. For `destination`: one known, clean destination. The `destination` body is the
  real residual (exfiltration to a place the user already sends to); §15, Q5.
- **A tampered browser or a script:** rules come only from requests the launcher reads from T3. The
  control API is token-guarded. The browser can create a rule only for a real pending card, and it
  could already Allow once that card.
- **T3's own web UI** can answer cards directly (as today); it can't create OpenBots rules.
- **Claude's settings:** none of this adds an allow rule. `verify:bots-offline` keeps proving the
  generated settings, and a new check proves no rule leaks into them (§13).
- **A link planted after the rule:** the `edit` match re-runs `editGrantCheck` at every use.
- **Many tabs:** one answerer, in the launcher.

## 13. Tests

**Unit:**
- The qualifier for each kind, including every §3 variant, the code-runner list, hidden
  characters, persona names in every case, and NotebookEdit paths.
- Byte-exact matchers.
- The store: 0600, outside the folder, the cap, atomic writes.
- The audit chain.
- An import creates no rules; an export holds none.

**Offline, `verify:bots-offline` (real 2.1.296, the stub API, the answerer as in (h)):**
- **(sr-cmd):** a `touch notes/a.txt` card is answered by its rule, and the call runs. These ask
  again: `touch notes/a.txt b.txt`, `FOO=1 touch notes/a.txt`, `touch notes/a.txt && rm x`,
  `touch notes/a.txt > f`, `timeout 5 touch notes/a.txt`.
  - Control: the same as a Claude `Bash(touch notes/a.txt)` allow lets `timeout 5 …`,
    `… | cat` and `… 2>&1` run with no card (why we answer instead).
- **(sr-edit):** `notes/a.md` is answered and runs; `notes/A.md`, another file and a persona file
  ask or are denied.
  - Control: a Claude `Edit(//…/notes/a.md)` lets `notes/A.md` through.
- **(sr-ask):** with a managed `ask` on the tool, the rule still answers (the card is raised and
  then answered).
  - Control: a Claude allow under the same ask asks every time.
- **(sr-deny):** a rule for a path a deny covers never runs it (Claude denies before any card).
- **(sr-revoke):** after Revoke, the next identical call asks.
- **(sr-settings):** after rules are created, the bots settings and every Bot folder's settings
  hold no new allow rule (diff against the generated settings).
- **(sr-dest), with fake-agent and the connectors stub:** a draft to a known clean destination is
  answered; a new, external or public destination asks.
- **(sr-unattended):** a routine run with no bot-web connected stops on no card its rule covers.

## 14. Phases

1. The store, the qualifier and matchers, the control API, the launcher answerer for `command` and
   `edit`, the card button, the feed line, the Rules page; unit tests and (sr-cmd, sr-edit,
   sr-ask, sr-deny, sr-revoke, sr-settings).
2. `web-host` and `destination`, (sr-dest), "Allow next time" on expired cards, the global Rules
   view.
3. If wanted after review: Codex (§7), directory scope (Q3), sandbox proxy hosts (Q4).

## 15. Open questions

1. **T3 scope:** can the launcher's existing `orchestration:operate` session answer approvals, or
   does the answerer need its own session, and with which scope? Measure on the pinned T3 before
   phase 1.
2. **Code runners:** a denylist (§5.1) or an allowlist of programs (`mkdir`, `touch`, `cp`, `mv`,
   `rm`, `rmdir`, `ln`, `chmod`, …)? An alternative for scripts: bind the rule to the sha256 of the
   file the command names, so `python3 build.py` matches only while `build.py` is unchanged.
3. **Directory scope for edits** (`notes/**`): wanted, given that it's a prefix rule?
4. **Sandbox proxy hosts:** what does Claude's per-host network prompt look like where the relay
   works, and does it reach T3 as a card? If it doesn't, is a shared `allowedDomains` entry ever
   acceptable?
5. **Destination body:** is "anything to this known destination" acceptable for internal channels
   and the user's own address only? Should external recipients never qualify, or qualify with a
   stronger confirmation?
6. **Race with the user:** the answerer answers within milliseconds of the request, so a user's
   Deny on the same card can lose. Is "the rule wins, and the feed shows it" acceptable, or should a
   card a user has opened (bot-web tells the launcher) be left to them?
7. **Ageing:** auto-revoke after N days unused, or only a hint?
8. **Routines:** may a rule answer cards in a routine's run, or only in chats the user is in?
   (This design says yes; it's the main value.)

## 16. Build status (after Fable round 1, `docs/hld/design-review/saved-rules-r1.md`)

Fable's required changes and answers are binding. Where they differ from §1-15, they win:
- command rules use an allowlist of bare programs: `mkdir`, `touch`, `cp`, `mv`, `rm`, `rmdir`;
- no `ln`, no `chmod`, no `~`;
- the program is resolved at answer time;
- cwd and shell rc are pinned;
- the store is in every deny, and the answerer fails closed;
- a user's Deny never silently loses (claims; a lost race suspends the rule);
- edits: regular-or-absent file, lstat'd at answer time;
- web-host: URL-exfil copy, and redirects measured;
- destinations: internal or the user's own addresses only, pushed and capped in routines;
- no separate T3 session; no directory edits; no `allowedDomains`;
- ageing is a hint in v1.

**Step 0, the shell rc pin (fix/bot-shell-rc).** ZDOTDIR is an empty launcher dir; BASH_ENV and
ENV are `/dev/null`. Proof: `verify:bots-offline` (rc), (rc-unsandboxed) and (rc-control).
FOUNDATION §11j.

**Step 1 (feat/saved-rules):**
- **The store:** `apps/openbots/src/control/rules.mjs`, `<state>/rules/<botId>.json`.
  - 0600, atomic writes, bound to the Bot's identity.
  - Reads as `broken` (answer nothing) on a wrong mode, a link, bad JSON, an unknown shape or rule,
    or another identity.
  - `<state>/rules/` is in the Read, Edit and Write denies and the sandbox denyRead and denyWrite
    (both `$HOME` spellings), and in codex-bots' read denies; every ensure creates it 0700.
- **Qualifiers and matchers:** `apps/openbots/src/control/ruleMatch.mjs`.
  - Command:
    - one line of single-spaced words from `[A-Za-z0-9_./:=@%+,-]`;
    - the first word an allowlisted bare program, with only its own short options (never
      `cp -s`, `-l` or `-t`, never `--` long options);
    - every path inside the Bot folder, with no `.` or `..` and no protected name;
    - matched byte for byte, in the rule's Bot folder, only while the sandbox is required and
      available and the cwd pin is set;
    - the program resolved on the session's PATH, outside every Bot-writable folder (links
      followed).
  - Edit:
    - an absolute path in normal form that passes `editGrantCheck`;
    - absent or a regular file (lstat of the typed and the resolved path);
    - canonical path byte for byte, checked again at answer time.
  - `apps/openbots/test/rules.test.mjs` fuzzes both with 6000 mutations: none match.
- **The cwd pin:** `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1` in every Bot session's env, so
  every command starts in the Bot folder.
  - Measured: `cd` raises a card, and after an approved `cd notes` the same `touch here.txt` card
    wrote into `notes/`.
  - Proof: `verify:bots-offline` (sr-cwd) and (sr-cwd-control).
- **(sr-scope):** `scripts/qa/rules-scope-e2e.ts`, on a private throwaway stack (its own T3 and ports).
  - The launcher's own session (`orchestration:read` + `orchestration:operate`) answers a fake-agent
    card.
  - Control: an `orchestration:read` session is refused ("missing required scope:
    orchestration:operate") and the card stays open.
  - Rerun on every T3 bump.

**Step 1 review fixes (SHIP with follow-ups):**
- Command rules refuse a word starting with `=` (zsh expands `=ls` to the program's path) and a
  path ending in `/` (GNU `rm -r link/` follows the link and empties its target: measured in
  `rules.test.mjs`).
- At answer time every path word is lstat'd component by component inside the Bot folder, and a
  symlink anywhere refuses the match: `rm -r link`, a link in the middle, a `cp`/`mv` destination
  that is a link.
- `resolveProgram` refuses an empty or relative PATH entry before any match.
- `EnterWorktree` and `ExitWorktree` are denied to Bots (`CWD_MOVING_TOOLS`), so a command's cwd
  stays the Bot folder ((m-tools)).

**Step 2, the edit kind (feat/saved-rules):**
- **The answerer** (`rulesAnswerer.mjs`, started by the supervisor with the launcher's own T3
  session; the adapter's `watchShell` lookups gained `respond`). For each new pending card of a
  Bot thread it reads the chat, and answers Allow once only for:
  - a live `claude-bots` file-change card of the current provider session;
  - natively linked to one file;
  - an active (not suspended) edit rule of that Bot matching the canonical path byte for byte,
    re-checked now.

  The use is recorded in the audit before the answer. It answers nothing for a Bot whose store is
  broken or whose audit is altered (`status().problems`; the Rules section says so), and nothing
  for a card the claim registry gives to someone else.
- **The claim registry** (`ruleClaims.mjs`, in the launcher, `POST /v1/rules/claims`):
  - the user's click claims the card (`user`, never refused);
  - a tab's session edit grant claims before it answers (`grant`, here and in localStorage);
  - the rules answerer claims `rule`;
  - one owner at a time, 2 minutes.
- **The audit:** `<state>/rules/<botId>.audit.jsonl`, hash-chained (`seq`, `prev`), with its head
  in `<botId>.head.json` (0600). It records `created`, `used`, `suspended`, `resumed` and
  `revoked`; a change, cut or head mismatch is `altered` and fails closed. Every read reads the
  whole file and its head; a file that only grew since the last read whose lines chained (its
  earlier bytes the same, byte for byte, up to 4 MB) chains only the new lines, and any other change
  is chained again from the first line (`readRuleAudit`).
- **UI:**
  - **Card:** "Always allow" on a file-change card the launcher qualifies (`POST …/rules/check`),
    with the exact bytes it saves, monospace: "Always allow saves a rule for exactly
    `/…/notes/plan.md`, and nothing else".
  - **Feed:** "Allowed by rule · Edit notes/plan.md", and "Allowed by rule before your Deny" when
    the user's Deny lost the race.
  - **Deny race:** a Deny that lost suspends the rule (`suspendRuleThatBeatDeny`), and a chat
    chip offers Revoke or Keep it.
  - **Rules section** in the Bot details: kind, exact bytes, uses and last use, a 90-day-unused
    hint, Revoke, and Resume for a suspended rule.
- **Proof:**
  - `verify:bots-offline`, with the real store and matcher playing the answerer in a T3-style
    session: (sr-edit) and (sr-edit-control: a Claude allow for `notes/a.md` lets `notes/A.md`
    through), (sr-swap: a link to the persona swapped in between card and answer is refused),
    (sr-revoke), (sr-ask: the rule answers the card a managed ask raises; control: a Claude allow
    under it asks every time), (sr-deny), (sr-settings: no allow rule anywhere).
  - Unit tests: `rules.test.mjs`, `rulesAnswerer.test.mjs`, `rulesApi.test.mjs`, bot-kit `feed`,
    bot-web `savedRules.test.ts`.
- **Not yet:** an end-to-end run through a real T3 with a stub model (the answerer's `respond`
  path is proven by sr-scope, its decisions by the offline checks), and readiness naming a broken
  store outside the Rules section.
- **Residuals** (Fable change 6):
  - Between the answer and Claude's write is a window an in-session actor could use; Claude's own
    deny rules hold regardless.
  - Persona denies hold projects-dir-wide, but non-persona files in another Bot's folder are only
    as protected as a ruled `cp`/`mv` allows. The edit kind never names them (inside this Bot's
    folder only); the command kind inherits the gap until v1.1's per-Bot profiles.

**Step 2 review fixes (SHIP with follow-ups):**
- `recordRuleUse` refuses a suspended rule. A rule suspended while the answerer waited on the card
  (up to about 3 s) records no use and answers nothing (`rulesAnswerer.test.mjs`).
- `addRule` is audit-first: the `created` line is appended before the store write, and a write that
  then fails appends `revoked` with `by: "store-write-failed"` (tested with a failing rename).
- "Always allow" sends back the `exact` the card showed. The launcher refuses (409) unless it equals
  the rule's canonical bytes at create time (another path, a trailing space, a link moved since).
- Wherever `exact` is shown (the card, the Rules section), bidi controls, zero-width and other hidden
  characters, and C0/DEL/C1 controls are spelled out as ⟦U+XXXX⟧ (bot-kit `visibleRuleBytes`).
- **Open, for the phone loop (Phase C):** a tab without launcher control (a remote phone paired
  only with T3) can't claim a card, so a Deny it sends that loses the race to a rule isn't detected
  there, and the rule isn't suspended. Phase C needs a device-scoped claim route (claims without the
  launcher's control token).

**Step 3, the command kind (feat/saved-rules):**
- **Cards:** the answerer now reads Bash cards too. That means a live `claude-bots` command card of
  the current session, natively linked to T3's command item, whose `command` is the Bash tool's
  `command` field (T3 `commandInputFromClaudeTool`).
- **Match** (`matchCommand` → `commandReady`):
  - byte for byte, in the rule's Bot folder;
  - the qualifier and every path word re-checked now (lstat, no symlink), and the program resolved
    on the instance's PATH outside every Bot-writable folder;
  - only while the host's posture holds, read at answer time (`ruleContext`): the sandbox required
    and available with no escape (`connectorSandboxPolicy`, as for acting connector grants), every
    command starting in the Bot folder (`CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR`), and the shell
    startup files pinned (`ZDOTDIR`, `BASH_ENV`, `ENV`, as the last ensure wrote them).

  Otherwise command rules are inactive, and "Always allow" isn't offered.
- **UI:** "Always allow" on qualifying Bash cards, with the exact command shown verbatim. In the
  Rules section a command rule reads "Runs <command>", with "only this exact command, in this
  Bot's folder; the files it names may have changed since you approved it".
- **Proof:**
  - `verify:bots-offline` (sr-cmd): with this host's real posture, the rule answers exactly its
    command's card; a double space, a `timeout 5` wrapper, a `| cat` and another file ask; and the
    program the matcher resolves is the one the session runs (`command -v touch`).
  - (sr-cmd-control): a Claude `Bash(touch notes/a.txt)` allow runs the wrapper and pipe variants
    with no card.
  - (sr-cmd-unsandboxed): with the sandbox opt-out the rule is inactive and the card asks.
  - The gating checks: (rc), (rc-unsandboxed), (sr-cwd), and the step 1 unit tests (allowlist,
    `=`, trailing `/`, symlinked words, PATH entries, fuzz).
  - `rulesAnswerer.test.mjs` (command cards, posture, a scratch host with no pins answers
    nothing).
- **Residual, for review:** T3 trims the tool input it records (`firstStringInputField`:
  `value.trim()`), for the Bash `command` and an edit's `file_path` alike. So the answerer matches
  T3's trimmed copy, not Claude's raw bytes.
  - Shell whitespace around a command changes nothing.
  - A Unicode space the shell treats as part of a word (NBSP, BOM) at either end is invisible to
    the answerer. It could make Claude touch a differently named file in the same Bot folder (or
    fail to find the program).
  - Claude's deny rules still apply to the real input, and the sandbox bounds it.
  - Closing it needs T3 to keep the raw input (an upstream ask).

**Step 3 review hardening (SHIP with follow-ups):**
- **Raw-call check** (`claudeToolUse.mjs`, before every answer and before "Always allow" saves):
  - The launcher finds Claude's own record of the call by the card's native `tool_use` id, never by
    its text. It searches only the Bot folder's exact project dirs (both spellings, no suffix
    match), the main transcripts and `subagents/`, newest first, read from the end with no link
    followed.
  - A command rule needs a `Bash` call with only `command`, `description` and `timeout`, whose
    `command` is byte for byte the rule's. `run_in_background`, `dangerouslyDisableSandbox` or any
    other key refuses.
  - An edit rule needs the raw `file_path` (or `notebook_path`) to be byte for byte the path T3
    showed. A no-break space T3 trimmed away refuses.
  - No record: the card is left to the user.
  - **Measured:** Claude's record reaches its transcript 65-85 ms after it asks
    (`verify:bots-offline` (sr-edit), (sr-cmd)), so the answerer looks again at 0, 50, 100, 200,
    400 and 750 ms (1.5 s in all) before it gives up.
- **Readiness:** `GET /v1/bots-provider` `savedRules.broken` lists every Bot whose store is broken
  or audit altered, and the readiness warning "<Bot>'s saved rules answer nothing" says why.
- **Rules section:** a Bot with no stored state shows no Rules section (it can't have rules).
- **A stopped answerer never answers** (it checks again after the raw lookup).
- **End to end:** `node scripts/qa/rules-e2e.ts` runs a private T3 (scratch state, private ports)
  with a claude-bots Bot on the native Claude binary and a local Anthropic Messages stub as its
  model (no model call). It checks:
  - "Always allow" on an edit card and on a command card: the launcher reads each card from T3,
    checks Claude's record, saves the rule and answers Allow once;
  - the second matching card is answered by the rule through T3, with no one touching it;
  - a write to another file waits for the user;
  - the Rules section lists both rules, each used once.

  It found and fixed one bug: T3's real request ids (%-escaped, over 300 characters) were refused.

**Step 4, web-host and destination, "Allow next time", Settings → Rules (feat/saved-rules):**
- **Web-host** (`ruleMatch.mjs` `qualifyWebHost`/`matchWebHost`):
  - T3 shows a WebFetch as a `command` card linked to a `web_search` item with no URL (its policy
    linker skips those items, so the answerer finds it by native id). The URL comes from Claude's
    own record of the call (`withRawInput`); no record, no answer.
  - Saved as `{ host, port }`: plain lowercase ASCII, at least one dot; never an IP literal,
    `localhost`, an `xn--` label, userinfo or an authority that isn't exactly host[:port]. The
    same check runs again at every match, so an IDN or IP spelling never matches.
  - The card and the Rules page name the residual: "any page on this host, and anything the Bot
    puts in the URL goes there".
  - **Measured** (`verify:bots-offline` (sr-web), Claude 2.1.296, local TLS servers with a scratch
    CA): a redirect to another host comes back as "REDIRECT DETECTED" and the other host gets no
    request. Claude follows a redirect by itself only to the same protocol, port and host.
    Control: a same-host redirect is followed.
  - **Residual:** Claude's host comparison ignores a leading `www.` on either side
    (`N6t(host) = host.replace(/^www\./, "")` in 2.1.296). So a rule for `example.com` can land
    on `www.example.com` and the reverse, both under the same registrable name.
- **Destination** (`ruleDestination.mjs`, from bot-kit's own draft-card logic: `presentOutboundDraft`,
  `assessDestination`, `knownDestinationId`, loaded like the limits kit):
  - **The card:** a live connector card, natively linked to its tool item. The tool name and
    input come from Claude's own record. T3 may name the tool bare with a `mcp:connectors` source;
    the record must name the same tool of the `connectors` server, and the rule is kept under
    Claude's full name (`mcp__connectors__slack_chat_post_message`).
  - **Offered and matched again at every use only when all of these hold:**
    - the Bot's rules manifest classes the tool `outbound` (never destructive, financial, or a
      guess from its name), and the Bot's grant for that app still includes `outbound`;
    - the card is clean: resolved, no flag at all, nothing to review, nothing extra;
    - it goes to one place, and that place is shown to be internal by more than the Bot's input
      (Fable Q5; as fixed after the step 4 review, below): an email to the account's own address
      or an address in the account's own domain (never on a webmail domain, where only your own
      address qualifies). Direct messages, channels, repositories, domains, links, webhooks and
      other calendars never qualify;
    - the destination is already in BotState `knownDestinations`.
  - **Found while building:** `assessDestination` flags no recipient as external when the account
    is on a webmail domain (everyone else there is someone else, so "external" says nothing). A
    clean card was therefore not enough. The internal check above is stricter than the card's flags.
  - **Saved** as `{ app, tool, destinationId }` (`destinationId`: the install-salted id of the
    destination's keys), plus a display `label`: the card's exact line ("<tool> → sam@acme.example"),
    shown on the card and in the Rules page. It is never matched.
  - **Cap:** at most 20 uses per rule in any 24 hours (`RULE_DAILY_CAP`), counted in the
    audit in the same synchronous step that records the use, so no two cards race past it. Past
    it, the card asks.
  - **Push:** every send a rule allows in a routine's run (bot-kit `routineOfRun`) emits a rule
    event (`ruleEvents.mjs`). The notifier forwards it to its worker, which pushes "<Bot> used a
    saved rule", with the destination as the detail ("Send to sam@acme.example in a routine") in summary
    privacy and none in title-only. No toggle turns it off while push is on; muted Bots and the
    hourly limit still apply.
  - **Account:** the label the app sends as comes from Executor's catalog (cached in
    `executor.mjs`). With no known account, nothing qualifies.
  - **Residuals:**
    - The body is never matched (by design; the copy and the push say so).
    - (Closed by the step 4 review fixes: channels and DMs no longer qualify at all, since their
      visibility and audience were only the Bot's word.)
    - Unattended composition (fetch from an allowed host, write in the folder, mail a known
      internal address) moves readable data with no card at each step. It is bounded by internal-only
      destinations, the cap, the pushes, the 48-run cap and the audit (Fable §c).
- **"Allow next time":** a card still listed whose session ended (`live: false`). The check route
  says `next: true`, and the card shows "Allow next time" instead of "Always allow". The same
  qualifier and raw-call check run, the rule is saved, and nothing is answered. "Always allow" on
  an ended card, and "Allow next time" on a live one, are refused (409).
  - **QA post-MVP 1 (RQ-02):** that alone was unreachable: a Stop and a server restart close the
    request, and T3 drops a closed request from `pending`. The launcher now also reads a card T3
    closed with nobody's yes or no (cancelled or expired, or a Stop's own `cancel`) back from T3,
    from its request and its approval item (`closedApproval`), and only when the run that asked is
    in the thread and ran on `claude-bots` (fails closed). A card someone answered (Allow, Deny)
    gets nothing. The qualifier and the raw call by its tool_use id are checked as for a live card,
    the raw call already in the check (one look: a closed card's record is there or not), so an old
    card whose transcript is out of reach isn't offered; the answerer still never answers a closed
    card. The check says `saved` once that card's rule exists, is active and its store answers
    (`usableRules`: the audit verifies), and the audit's `created` line of such a rule carries
    `nextTime: true`. bot-web asks about the newest 8 closed cards of a chat, again after a rule is
    made, revoked, suspended or resumed, never with a phone credential (a phone saves no rule, so it
    asks about no card at all), and offers it on a restart's read-only card and under the line a
    Stop leaves. T3 records no one's name on an answer, so the launcher can't tell an owner's
    `cancel` from a Stop's; bot-web remembers every card its owner denied in that browser
    (`rememberOwnerNo`, localStorage, the newest 300), and such a card never offers it, also when the
    Deny bounced because a Stop closed the card first. Residual: a Cancel from another client (the
    server's own web UI) still reads as nobody's answer (a rule still needs the user's own click).
    Proof: `rulesApi.test.mjs`, `rulesAnswerer.test.mjs`, `savedRules.test.ts`, `rules-e2e.ts`
    (next, restart).
  - **WebFetch or WebSearch (QA-2):** T3 shows both as a `command` card about a `web_search` item
    with no tool name, and reads a search's `query` before a fetch's `url` into the same pattern, so
    a WebSearch for a URL-shaped query is indistinguishable (measured: `rules-e2e.ts` search). The
    check route returns `tool`, the name in Claude's own record of the call; the card reads "Fetch a
    web page?" (with the parsed host) or "Search the web?" from it, and "Use the web?" without it
    (a phone, before the check answers), never guessing from the URL.
- **UI:**
  - Draft cards get "Always allow" (and "Allow next time"), with the exact line and "<Bot> can then
    send anything there without asking, up to 20 times a day; each send in a routine is pushed to
    you".
  - A rule's send reads "Sent to sam@acme.example by rule" in the feed.
  - **Settings → Rules** lists every Bot's rules, with the same rows as a Bot's Rules section.
- **Proof:**
  - `verify:bots-offline` (sr-web) and its control, as above.
  - (sr-dest): real Claude with a stub `connectors` MCP server. Its record names the tool in full
    with the input it sends. (As rerun after the review fixes, below: a rule for an internal
    address answers both sends there, whatever the body; an outside address and a channel ask.)
  - `rules-e2e.ts` adds WebFetch through real T3: "Always allow" on a fetch from
    `docs.rules-e2e.invalid` (nothing resolves, nothing leaves the machine), the second page
    answered by the rule, a sibling subdomain left to the user.
  - Unit tests:
    - `rulesAnswerer.test.mjs`: (sr-dest) qualifier cases, (sr-unattended) a routine's send
      answered with no one there and pushed, a chat send not pushed, another channel asking, and
      push-and-cap (the 21st use refused and not pushed);
    - `rulesApi.test.mjs`: "Allow next time";
    - `notify.test.mjs`: the rule push, title-only, the notifier forwarding;
    - bot-kit: `ruleSentCandidate`, the composition, the client's `next`/`label`/`nextTime`, the
      feed's "by rule";
    - bot-web: the draft card's offer.
- **Phase C note (no fix):** as in step 2, a phone tab without launcher control can't claim a card.
  A Deny it sends that loses to a rule isn't detected there.

**Step 4 review fixes (FIX: "internal" rested on the Bot's own words):**
- **Internal now needs evidence that isn't the Bot's input** (`ruleDestination.mjs` `internalProblem`,
  run before the card's flags):
  - **Email (and an invitation's guest):** the address the app sends as (Executor's account label),
    or an address in that account's own domain, never on a webmail domain. Nothing else.
  - **Direct messages never qualify:** `@handle`, `U…`/`D…`, `<@U…>`, a phone number. Nothing but the
    Bot's request says who they reach, and Executor gives no service identity for the account
    itself.
  - **Channels and repositories never qualify yet**, whatever visibility the call claims
    (`is_private`, `channel_type`, a `G…` id, `mpdm-`), because the Bot writes those. They stay
    off until a lookup by Executor or the service confirms private or internal, and not shared;
    none exists today.
  - These refusals are `standing` (no later card of that tool and place can qualify). The check
    route returns them as `note`, and the draft card says so plainly: "No 'Always allow' here. A
    channel never gets a rule yet: …".
  - The review's cases are all refused in `rulesAnswerer.test.mjs`, each with a destination the
    Bot sent to before: `#general` with no visibility, a Bot-supplied `is_private: true`, `@outsider`,
    a phone number (as a Slack DM and as a mail "address").
  - (sr-dest) now proves it on real Claude: the rule for sam@acme.example answers both sends there.
    A send to lee@other.example and a post to #team-ops ask, though the Bot sent to both before.
- **Web-host rules in routine runs (review backlog 1):** each fetch a rule allows in a routine's
  run is pushed ("<Bot> used a saved rule — Fetch from docs.example.com in a routine"), and a
  rule gets at most 20 such fetches in any 24 hours (`RULE_DAILY_CAP`; audit `used` entries carry
  `unattended: true`, and only those count). Past the cap the card asks. A chat's fetches are
  neither pushed nor counted. The card and the Rules page say so.
- **Backlog 2 (noted, not done):** the email check still trusts any non-webmail account domain as
  the user's organization (a `web.de` account counts its domain as internal). A verified-domain
  allowlist (domains Executor or the user confirms) would replace the webmail denylist.

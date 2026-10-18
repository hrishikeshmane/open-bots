# Fable design review: Saved approval rules ("Always allow"), round 1 (2026-10-16)

Reviewed: `docs/hld/saved-rules.md` at `9931875` (branch `design/saved-rules`, from build/v1
`8a558c4`), against the offline probe log (`/tmp/saved-rules-probe-2.1.296.log`, 84 stub requests,
no model), PLAN.md (decision RC3-08, the v1.1 "exact saved-command grants" line, research 18 §5
item 2), and FOUNDATION §11 (especially §11c on bare allow rules and §11k on the edit grant). I
independently re-checked two things the design leaves open or assumes:

- **Q1 is answerable from the pinned vendor:** `runtime-request.respond` is an
  `orchestration.dispatchCommand` payload (`packages/contracts/src/orchestrationV2.ts:3060`,
  `:3239`), and `dispatchCommand` maps to `AuthOrchestrationOperateScope`
  (`apps/server/src/auth/RpcAuthorization.ts:47`) — a scope the launcher's existing session
  already holds (`apps/openbots/src/limits/t3.mjs`).
- **The ruled command's shell environment is not pinned for Claude Bots:** codex-bots pins
  `ZDOTDIR` to an empty read-only dir ("no zsh startup file of the user's runs for a Bot command",
  `apps/openbots/src/control/codexBotsConfig.mjs:359`, `config.mjs:151`), but claude-bots'
  `MANAGED_ENV` (`botsSettings.mjs:122`) carries no `ZDOTDIR`, `BASH_ENV` or `ENV` — required
  change 2.

No model call; nothing outside this worktree was touched.

**Verdict: APPROVE WITH CHANGES.** Placement option C — OpenBots answers the card with Allow once
from a launcher-side answerer — is the right architecture, and the probe genuinely proves why the
alternatives fail: Claude's "exact" allow rule normalizes on purpose (wrappers, `| cat`, comments,
`cd .`, trimming; file rules are case-insensitive on a case-sensitive filesystem), any managed
`ask` on the tool kills every allow (so the `destination` kind would be structurally impossible as
a Claude rule), and an allow rule raises no card, so nothing could audit it. Answering the card
keeps deny and ask semantics intact, keeps the "no allow rules in generated settings" invariant
(sr-settings), and gives an exact, hash-chained audit. Launcher-only creation ("nothing the
browser sends is ever installed") and export/import being structurally impossible are the right
calls. The changes below sharpen the command kind — the one place where "byte-exact string" and
"same effect" can still diverge — and the race with the user. None is a redesign.

## Required changes

1. **Command kind: an allowlist with a resolved program, and no `~` (decides Q2).**
   - The first word must be a bare program name — no `/`. The §5.1 charset admits `./deploy` and
     `bin/tool`, and a denylist can never name the program the Bot itself wrote, nor `busybox`,
     `rsync`, `ssh`, `zip`, `script`, or the next thing. Start with an allowlist of
     `{mkdir, touch, cp, mv, rm, rmdir}` — read-only commands run cardless in the sandbox already
     (PLAN FI-01) and need no rule — and extend only by evidence. Exclude `ln` (a one-command
     symlink planter against edit rules and the known cross-Bot folder gap) and `chmod` in v1.
   - At answer time, resolve the first word against the session's PATH and require it to land
     outside every Bot-writable path (`<state>/tools/bin` and system dirs; never the Bot folder or
     the Bot's shell home).
   - Drop `~` from the charset: its meaning depends on `$HOME` at run time, so the saved bytes do
     not pin the effect.

2. **Pin the ruled command's shell environment, measured, before the command kind ships.** The
   Bot's shell `$HOME` is Bot-writable (the design's own reason for excluding `git`), the host
   shell is zsh, and zsh sources `$ZDOTDIR/.zshenv` (default `$HOME/.zshenv`) even for
   non-interactive `-c` runs; bash honours `$BASH_ENV` the same way. If the Bash tool's shell
   sources any Bot-writable rc file, every ruled command first runs code the Bot wrote —
   sandboxed, but unbounded, exactly what §5.1 exists to exclude — and "byte-exact" stops meaning
   "same effect". Measure which shell 2.1.296 spawns for Bot sessions; pin `ZDOTDIR`, `BASH_ENV`
   and `ENV` in `MANAGED_ENV` to non-Bot-writable values (codex-bots already does this for
   `ZDOTDIR`); verify with a control: a planted `.zshenv` that touches a marker must not run under
   a ruled command.

3. **Pin the working directory for command rules.** Bash cwd persists across calls (Claude's
   cwd-tracking file, PLAN NEW-1), and read-only commands run cardless — if `cd` is in that class,
   the shell can drift before a ruled relative command runs. The card Claude then raises carries
   the same byte string: the probe's `touch a.txt >> ../escape.txt` case shows an out-of-workspace
   write still cards (with an `addDirectories` suggestion), so the answerer would byte-match and
   accept a write to a place the user never approved. Record the Bot folder in the rule; at match
   time confirm the executing cwd is that folder — from the request payload if T3 carries one,
   else from the per-Bot cwd-tracking file — or refuse to offer command rules containing relative
   paths. Verify (sr-cwd): after cwd drift the ruled command asks or the match refuses; control:
   without the pin it runs elsewhere.

4. **The rules store joins every deny list, and the answerer fails closed.**
   - Add `<state>/rules/` to the Edit/Write and Read denies and the sandbox
     `denyRead`/`denyWrite` (both `$HOME` spellings), like connector and control state. "Outside
     every sandbox write path" is a location, not a rule — name it, and verify a sandboxed shell
     and the tools cannot touch it.
   - Fail closed: when the store does not parse, is not 0600, or the audit heads mismatch (the
     "altered" state), the answerer answers nothing and readiness names why.
   - Where the sandbox is unavailable or opted out, do not offer the `command` kind and leave
     existing command rules inactive — the same posture as acting connector grants (PLAN,
     2026-10-14 16:20). An approved unsandboxed command runs as the user and can rewrite the 0600
     store; the hash chain detects tampering, it does not prevent it.

5. **A user's Deny never silently loses (decides Q6).** Reuse §11k's claim pattern at the
   launcher: bot-web claims a request while its card is on screen (the `approvalClaims` idea,
   surfaced through the control API), and the answerer leaves claimed cards to the user. If a Deny
   still loses the race, the feed line becomes "Allowed by rule before your Deny — Revoke?" and
   the rule is suspended until the user chooses. Routines with no tab connected have no claims, so
   nothing stalls. The same claim registry must cover the session edit grant's tab-side answerer,
   so the two answerers never race each other or the user.

6. **Edit kind: refuse non-regular files explicitly, and test the swap.** Make the match's
   requirement explicit: the canonical target must be a regular file or absent (never a symlink,
   FIFO or device), lstat'd at answer time; add a verify where the link is planted *between* the
   card and the answer. Document the residual answer-to-write window (bounded by Claude's own deny
   rules, which hold regardless) and the known cross-Bot gap a ruled `cp`/`mv` inherits: persona
   denies hold projects-dir-wide, non-persona files in another Bot's folder do not. Name it in §12
   until v1.1's per-Bot profiles.

7. **Web-host rules: name the URL-exfil residual and measure redirects.** "Same host, any path"
   means the Bot can send anything in a path or query string to that host, standing. The Rules
   page copy must say so, the way the destination copy does ("<Bot> can fetch anything from
   docs.example.com — and anything it puts in the URL goes there"). Verify (sr-web): a fetch of
   the allowed host runs; a cross-host redirect raises a new card rather than following silently;
   an IP literal and an IDN lookalike never match (IDNA at save time is in the design; assert it
   at match time too).

8. **Destination rules in unattended runs: push and cap (couples Q5 and Q8).** Every rule-allowed
   send in a routine sends a push line ("<Bot> posted to #team-ops by rule"), and each destination
   rule carries a small daily cap (default ~20) whose overflow raises the card instead. The body
   is unmatched by design, so frequency and visibility are the only levers left — use both.

**Should-fix (non-blocking):**
- The card and the Rules page render the exact rule bytes, monospace, never a summary — the
  defence against a Bot composing a card whose text reads broader or narrower than the rule.
- Rules-page copy for commands that name files: "the files' contents may have changed since you
  approved this".
- Ageing (Q7): ship "used N times, last used" plus a 90-day-unused hint now; auto-inactive with a
  one-tap re-enable is v1.1.
- Attribute the answerer's decision in T3's command `context` where `dispatchCommand` carries one,
  so T3-side history shows the rules answerer, not a bare operate session.

## Answers to the open questions (b)

1. **No separate session.** Verified in the pinned vendor (preamble): the respond rides
   `dispatchCommand` under `orchestration:operate`, which the launcher session already holds, and
   the scope cannot be made narrower — the respond shares its method with `launchThread` and
   `stopWorkflow`. A second bearer with identical power is more credential surface, not less.
   Reuse the launcher session, attribute every answer in the rules audit, and add (sr-scope): the
   pinned T3 accepts a respond from that session, with a control that `orchestration:read` alone
   is refused. Re-run the check on every T3 bump.
2. **Allowlist** (required change 1). The sha256-bound script rule is the right eventual answer
   for `python3 build.py`, not a v1 one: it shifts the promise to "this file version", needs a
   re-approval UX when the file changes, and interpreter flags and module paths complicate the
   claim (a changed `import`ed file defeats it). Phase 3 at the earliest, behind its own review.
3. **No directory-scope edits in v1.** The session edit grant already covers the edit-burst need
   (§11k); a standing `notes/**` covers files that do not exist yet, dotfiles included —
   `notes/.claude/skills/…` is inert today only because the Skill tool is denied (§11c), and a
   standing rule must not bank on that staying true. If ever added: refuse dot segments, re-run
   the per-file protected checks, cap depth, own review.
4. **Defer sandbox-proxy hosts, and never `allowedDomains`.** A `sandbox.network.allowedDomains`
   entry is a standing settings allow shared by every Bot: it breaks the (sr-settings) invariant
   and leaves no audit event. The only acceptable shape is a per-host prompt that arrives as a
   card the answerer can answer — measure that first where a relay works (macOS, a later Claude).
5. **Internal destinations and the user's own verified addresses only. External recipients never
   qualify in v1** — not even with a stronger confirmation: a standing "anything to an external
   address" is precisely the exfiltration channel the destination flags were built to catch, and a
   stronger confirm at creation cannot bound what gets sent later. Revisit with v1.1's effect
   ledger, keeping required change 8's caps.
6. **Not acceptable as designed** — required change 5. "The rule wins and the feed shows it"
   treats the user's strongest signal as a race loser. A claimed card is the user's; a Deny that
   loses the race suspends the rule.
7. **Hint in v1, auto-inactive in v1.1.** Silent auto-revoke breaks routines by surprise;
   revoke-at-next-card plus the "last used" row covers the risk for now.
8. **Yes — routines are the main value, and the posture holds:** the card is still raised,
   answered and audited, and an unruled card still stops the run and pushes "needs you", so a rule
   never masks a stall. Conditions: required change 8 for destination sends, and the 48-run cap
   counts rule-allowed runs exactly as before.

## Threats the design may miss (c)

- **Byte-match, different effect.** The four real divergence channels are cwd drift (required
  change 3), shell rc sourcing (2), `~` expansion and relative programs (1), and referenced-file
  content drift (inherent to exact-command semantics; covered by copy, and by the allowlist
  keeping interpreters out). The symlink story is sound — creation-time and answer-time
  `editGrantCheck` with links followed — with change 6 closing the non-regular-file corner and
  testing the between-card-and-answer swap. The residual answer-to-write window needs a
  concurrent in-session actor and is bounded by Claude's deny rules, which bind before any card.
- **Engineering the user into a broad-looking narrow rule.** ASCII-only charset,
  `findHiddenChars`, no globs, and the exact bytes on the Rules page are the right controls; the
  card rendering the exact bytes (should-fix 1) closes the summary-games corner. Residuals, both
  named honestly: a command referencing mutable files, and the destination body — bounded by
  change 8.
- **Rule-store tampering.** Change 4. The ensure-recorded audit heads make tampering visible;
  failing closed makes it inert; the real hole is an unsandboxed host, where an approved command
  runs as the user — closed by inactivating the command kind there, exactly like acting connector
  grants.
- **Multi-tab and multi-device.** One answerer in the launcher is right (no tab claims, routines
  never stall). The claim registry (change 5) handles the user's screens; the launcher's
  single-instance lock rules out two answerers. T3's own web UI remains an approval surface past
  our rules — the same documented residual as today, and acceptable because a rule only ever
  answers with Allow once, never widens Claude state.
- **Unattended runs combining rules.** The composition fetch(allowed host) → in-folder write →
  send(known destination) exfiltrates anything readable to an internal channel with zero cards,
  each link individually user-approved. §12 should name the composition explicitly; it is bounded
  by internal-only destinations (Q5), per-rule caps and pushes (change 8), the 48-run cap, and the
  audit trail.
- **The session edit grant and Codex.** The order deny → card → rule answerer → edit grant → user
  is right; both answerers reply Allow once, so neither widens anything, and the shared claim
  registry keeps them off each other's cards. Codex "none in v1" is right; the §7 sketch (exact
  rollout argv plus a fresh gate verdict per use) is the correct later shape and stays behind its
  own review. The match-time instance check makes a moved Bot's rules inert — add a verify line
  for the provider move.

Checked and fine: launcher-only creation from T3's own request record; "Allow next time" re-running
the full qualifier on expired cards; the 200-rule and 1024-byte caps; archive-on-delete; the
no-BotSpec/no-BotState placement making export structurally closed (`bundle.ts` builds from the
spec alone); `destination` requiring the clean assessment, the known key and the live grant class
at match time; (sr-ask) proving the ask-then-answer order that makes the whole design compatible
with §11c.

## Build order and tests (d)

Each step lands with its tests; nothing answers a card until step 2.

1. The store with its deny-list entries (change 4), the qualifier and byte-exact matchers with
   the allowlist (change 1), and the three gating measurements: (sr-scope), (sr-cwd), the
   rc-sourcing control (change 2). No answerer yet.
2. The answerer, the claim registry (change 5), the card button, the feed line, the Rules page
   and the audit — for the **edit** kind only (its check already exists in `editGrantCheck`, and
   a byte-exact path is the least sharp edge). Tests: (sr-edit), (sr-ask), (sr-deny),
   (sr-revoke), (sr-settings), the symlink swap (change 6), the user-Deny race.
3. The **command** kind, once the change-2 and change-3 measurements pass. Tests: (sr-cmd) with
   its Claude-allow control, (sr-cwd), the rc control, the unsandboxed-host inactivation.
4. **web-host** and **destination**, "Allow next time", the global Rules view. Tests: (sr-web)
   including the redirect, (sr-dest), (sr-unattended), the routine push-and-cap test.
5. Phase 3 as designed (Codex §7, directory scope, proxy hosts) — each behind its own review.

Tests that must exist before ship: everything in the design's §13, plus (sr-scope), (sr-cwd), the
rc-sourcing control, store-tamper fail-closed, the user-Deny race, the symlink swap, the redirect,
the unsandboxed-host command-rule inactivation, the provider-move inertness check, and a matcher
fuzz test asserting **no normalization**: any byte difference fails to match — the property that
separates this design from Claude's §3 behaviour, so it deserves its own proof.

Also noted: the probe's finding that Claude's own suggestion for a two-line command is a glob
(`Bash(touch a.txt *)`) is the single best line in the evidence — it proves that persisting
Claude's suggestions would quietly save prefix rules. Keep it in the doc, and never persist a
suggestion.

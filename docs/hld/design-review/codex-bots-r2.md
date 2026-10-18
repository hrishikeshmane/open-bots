# Fable design review: Codex Bots build, round 2 (2026-10-15)

Reviewed: branch `feat/codex-bots` at `d209233` (merges `build/v1` up to `f96b317`), the full diff
`f96b317...feat/codex-bots` plus the merge commits' own resolutions (9cf9391, d209233), the updated
`docs/hld/codex-bots.md` (§12), FOUNDATION §11f, AGENTS.md, CONNECTORS.md, and round 1
(`codex-bots-r1.md`). I read the gate end to end (`codexRollout.mjs`, `codexBots.ts`,
`thread.ts` `checkCodexApproval`, bot-web `useCodexApprovalGate`/`feed.ts`), the config pipeline
(`codexBotsConfig.mjs`, `codexToml.mjs`), readiness, host-check, and the verify and QA scripts. I
ran the suites myself on this host: launcher 410/410, workspace vitest 168/168, and
`npm run verify:codex-bots-offline` **45/45 (3 info), 48 stub model requests, no model call** —
the central claims hold under my own run, controls included. No feature code changed; nothing
outside this worktree was touched.

**Verdict: SHIP WITH CHANGES.** All seven round-1 required changes and the three should-fixes are
in, each with a control, and several go beyond the ask (T3 tools deny-by-default via
`enabled_tools`, `request_permissions_tool` off, `rules/` quarantined, `hooks.json` and
`AGENTS.override.md` purged from `CODEX_HOME`, the write-before-register ordering enforced in
`setUpCodexBots`). The remaining gaps are small, nameable, and none needs a redesign. The one
thing that is not yet earned is lifting the refusal for real users with the gate's T3 plumbing
never exercised against the real server — change 1 below says exactly what the live check must
show.

## Required changes

1. **The live check before ship (decision 1).** The gate's logic is proven offline, but one link
   never ran end to end: that real T3 v0.0.46's runtime request `nativeId` (`approvalId ?? itemId`)
   is the rollout `call_id` the launcher looks up, per kind, through the real server → projection →
   bot-web card → adapter path. The offline suite drives `codex app-server` directly with T3's
   parameters; the six real turns raised **no approval card at all**, and the persona was then
   reworded (2a3f3a0: "run the command, the card is the ask") specifically to change that — and the
   rewording is itself unverified live. Required, both parts, before `feat/codex-bots` ships to the
   user's install (the machinery exists in `scripts/qa/codex-bots-real.ts`):
   - **(a) Stub-model, real-T3 end to end.** Run the isolated T3 with `codex-bots` whose
     `model_provider` points at the loopback Responses stub (a `KEPT_FOREIGN` key, so a QA write of
     config.toml carries it through ensure). Script turns that issue: a sandboxed command; the same
     line escalated after "Allow this session"; a `write_stdin` approval; an `AGENTS.md` patch and a
     normal-file patch. Assert: each runtime request's `nativeId` resolves at
     `POST /v1/codex-bots/approval-check` with the right verdict; bot-web's card offers Allow only
     for the sandboxed command and the normal patch; an injected `accept` on each of the others is
     refused by the adapter (`checkCodexApproval`); the sandboxed command runs after accept. This is
     the strongest check available and needs no model cooperation.
   - **(b) Two real-model turns** (gpt-5.6-luna, as before): one where a **command card actually
     appears** and Allow once runs it — this is the proof the persona rewording works — and one
     file-change card (allowed or protected, either is fine). A real-model escalation is
     nice-to-have, not required: (a) covers the gate.
   - Fallback if (a) is impractical (T3 refuses the stub provider): real-model turns until at least
     one command card and one file-change card went through bot-web, plus a scripted injected-accept
     refusal on a pending Codex approval. Do not ship on zero live cards.

2. **Pin the e2 result to the installed Codex binary.** `CODEX_SESSION_ALLOW_COMMANDS = true` is a
   compile-time constant justified by e2 on Codex 0.162.1 — and e2 is the one known full-bypass
   shape (round 1 item 1): if a future Codex's session cache drops the escalation bit, the re-issued
   escalated line runs with **no request at all**, and the gate never sees it. A wrapper can update
   daily, and nothing at runtime ties the verify result to the binary: the launcher
   state records `codex.realpath` but no "verify last passed on this binary", `t3:bump` runs
   install/typecheck/test/build only (no `verify:codex-bots-offline`), and the readiness nudge to
   rerun the suite appears only after a failed rollout lookup. Required: (i) the verify script
   stamps the binary it passed on (realpath + ino/mtime or hash) where the launcher reads it;
   (ii) when the resolved `codex` differs from the stamped one, readiness warns and bot-web
   withholds "Allow this session" on Codex command cards (Allow once only) until the suite passes
   again — driven by the probe, not the constant; (iii) `t3:bump` runs the suite. This was round
   1's condition "(a) … R4's re-verify-on-bump stays"; the build kept R4's drift checks for the
   config but not for the binary.

3. **Fail closed on a missing chat view in `checkCodexApproval`.** With `chat === null` (thread
   projection not loaded) an `accept` passes both the shared check and the codex gate — the gate
   can't even see the instance id, so the codex branch is skipped and the command returns null
   (thread.ts:208-215). The card can't be clicked without a loaded view, so bot-web is safe today,
   but the adapter API is callable without one (scripts, future surfaces), and this is the only
   fail-open branch in an otherwise fail-closed gate. Refuse `accept`/`acceptForSession` when
   `chat === null` ("the thread's view is not loaded"), keep decline/cancel through. One line and a
   test; nothing legitimate answers an approval without the view that produced the requestId.

4. **`fix/t3-builtin-instances-off` lands before or with this merge.** The incident — T3's built-in
   `codex` and `claudeAgent` probing `~/.codex`/`~/.claude` and sending startup telemetry to the
   user's collector — is exactly the class this design exists to prevent, and this branch fixes it
   only for dev (`launcherT3Settings`' dev block; `scripts/qa/codex-bots-real.ts` writes both off).
   The production launcher path must keep both built-ins off on the isolated server everywhere. If
   that fix is already in build/v1 at merge time, this collapses to a merge-order note; verify it is
   there before lifting.

## Decisions asked

**(1) Ship — yes, with changes 1 and 2.** Lifting `botProviderRefusal` for `codex-bots` in the MVP
is sound even with the gate proven offline only, because of what the offline proof actually is: the
real Codex binary, T3's exact turn parameters, real rollouts, the same gate functions bot-web and
the adapter call, every check with a control, inside a loopback-only netns — I re-ran it, 45/45.
What offline cannot prove is T3's own plumbing (the `nativeId`↔`call_id` identity per kind, read
today only from vendored source) and the persona-driven UX; change 1 is scoped to exactly those.
The residual that remains after the live check — approvals in T3's own web UI bypass the gate (R1)
— was accepted in round 1 for this MVP (one user, loopback isolated server, deliberate surface) and
the required copy now exists (`CODEX_T3_WARNING` beside the Settings › Open in T3 links).

**(2) Telemetry — yes, exporters "none" is right.** The build's finding reverses R5's assumption:
the wrapper re-points the OTel exporters on every start at the user's own collector, found through
its own state folder under `~/.codex` **whatever `CODEX_HOME` is**, and that collector appends what it receives —
tool arguments included (`codex.tool_result`) — to a log file in that folder. A Bot's
commands, file paths and the owner's text do not belong in the user's Codex home. Launch-arg `-c`
pins are the only layer that beats a per-start config rewrite; s2/s2-override prove them with
controls, and the escape hatch (drop the three `-c` pairs to keep host telemetry) is documented in
§12 and FOUNDATION §11f. Accepted residual: Bot runs won't appear in the host's Codex usage
telemetry; the launcher's own reporting (approvalChecks, sessions, usage) covers observability. Two
nits, not blockers: `codexSandboxTrial` runs the wrapper (`codex sandbox … true`) without the
OTel-off pins, so the ensure-time trial itself may feed the user's collector on a wrapped host —
pass the pins (or equivalent env) to the trial; and keep the "To keep the host's telemetry" line in
the launch copy, since turning telemetry off for an agent runtime is the kind of default a security
review will ask about.

**(3) Gaps found in the build** (beyond changes 1–4; none blocks on its own):

- **Routine runs skip the pre-send folder lstat.** `useChat.send` checks
  `GET /v1/codex-bots/folder/:botId` before every chat send, but Run now and scheduled routine runs
  don't pass through it; a `.codex/` planted between ensures is caught by the next ensure/scan, not
  right before the run. Writers reduce to the R1 residual (a foreign-client-approved escalation),
  which is warned. Note it; add the lstat to the routine path in v1.1.
- **Instance drift blocks advisorily.** On a drifted T3 entry (`codexBotsInstanceProblem`), bot-web
  shows the blocker banner and roster line, and every approval then fails closed (the rollout lookup
  misses → Deny only), but the send itself is not refused: a turn still runs on the drifted home,
  where the user's own config (a seeded MCP server with auto approval modes) could act without a card.
  Drift requires a deliberate settings edit in T3's own UI — the accepted surface — but refusing the
  send on `codex-bots-instance` erroring, like the folder check does, is cheap and matches the
  claim "readiness blocks Codex runs on drift".
- **`codexAccepted` marks before T3 confirms.** A transport failure after the gate passes leaves the
  request unresendable from that tab (`CODEX_ANSWERED`). Unmark on send failure.
- **ReadinessPage's "Open in T3" button** (providers settings, login fix-it) carries no
  `CODEX_T3_WARNING`; Settings does. Low value, cheap to add.
- Checked and genuinely fine: the rollout needle cannot be spoofed from model output (the needle's
  raw quotes are escaped inside any JSON string; `CALL_ID` admits nothing JSON would escape;
  `function_call_output` lines with the same call_id fail the accept filter and the scan continues
  backward); `patchTargets` reads only `***` header lines (patch bodies are `+`/`-` prefixed), both
  ends of a move are checked, `workdir` resolves against the session cwd and outside paths come
  back `protected`; `firstMissing`/nested-entry collapse fixes the real bwrap mask-stacking failure;
  unknown `sandbox_permissions` values classify as `escalated` (fail closed); `local_shell_call`
  and foreign tools classify `unknown` (deny); the repeated-`nativeId` and double-answer refusals
  match the round-1 matrix and are unit-tested; `splitToml` drops dotted top-level keys and
  anything colliding with managed keys, and a kept `[otel]` has `log_user_prompt` forced false;
  `hardenedCodexInstance` in check-host judges by file content (profile + resolved denies covering
  the Executor data dir and key file), never by name; the per-tab `PendingRestart.tab` rule for
  codex-bots restarts without Web Locks matches §12's measured race.

**(4) Merge risk with build/v1 — low-to-moderate, manageable.** The branch already carries build/v1
at `f96b317` through two clean merges whose resolutions I read (gate imports + `notSentFailure` in
thread.ts; `CODEX_BOTS_INSTANCE_ID` + `sendFailure` in useChat; FOUNDATION §11e/§11f split), and
the whole workspace is green on top. Hot files for in-flight work: `thread.ts` —
`respondToApproval` is now **async-gated for every instance** (`gatedAsync`), so the cross-Bot
transcript fix or any further send hardening that touches approvals must merge through that shape
(for non-codex instances behavior is unchanged: the codex branch returns the shared check first,
unit-tested); `useChat.ts` (runBlocker now switches per instance), `feed.ts` (approvalGate option),
`chatView.ts` (`nativeId` — additive), `roster/view.ts` (`toRosterRow` signature). Recommended
order: land the cross-Bot transcript fix in build/v1 first, then merge `feat/codex-bots` (with
change 4's fix in the same window), re-run `feed`/`useChat` suites and `verify:codex-bots-offline`
after the merge. Nothing in this branch touches the chat-send start-turn path the recent hardening
owns; the browser-off merge is already reflected (empty ask list; m1 asserts only
`t3_environment_read` is offered, which I saw pass).

## Round-1 scorecard

| Round-1 item | Status |
|---|---|
| 1 e2 session-cache vs escalation | **In**, verify e2 + control; see change 2 for the binary pin |
| 2 writeStdin / unified_exec | **In**: `stdin` verdict, own copy (`CODEX_STDIN`), verify check; bridge callbacks `unknown` → deny |
| 3 rollout tail, not head | **In**: `findLineFromEnd` reads from the end, window doubling, 64 MB/file, 96 MB/lookup budgets |
| 4 file-change paths: refuse AND surface | **In**: rollout fallback (T3 passes no paths — measured), `approvalChecks` counters, `codex-approval-lookup` readiness warning naming the suite |
| 5 otel `log_user_prompt` | **In**, and widened: launch-arg pins for prompt logging **and all three exporters**, the wrapper's prompt-emit switch off, forced-false inside a kept `[otel]`, s2 controls |
| 6 R6 text generation | **In**: launcher pins `claude-bots`; `BOTS_TEXT_INSTANCES` accepts both; readiness warns otherwise |
| 7 `exec_permission_approvals` pin + ordering | **In**: pinned false (plus `request_permissions_tool`), `setUpCodexBots` writes config → registers → probes; ensure re-runs after folder changes |
| SF pre-launch lstat | **In** for chat sends (`GET /v1/codex-bots/folder/:botId`); routine runs still uncovered (gap above) |
| SF "Open in T3" required copy | **In** at Settings › Open in T3; ReadinessPage link uncovered (nit above) |
| SF e1 under `persistence = "none"` | **In**: t1-rollout check (rollouts exist; the gate reads them) |

Also right, and worth keeping in the launch copy: the parity table's two honest "weaker" rows
(escalations enforced by OpenBots, no read deny-by-default) survived into CONNECTORS.md §5 caveat 1
and FOUNDATION §11f without being summarized away.

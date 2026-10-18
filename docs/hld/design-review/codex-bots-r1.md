# Fable design review: Codex Bots (`codex-bots`), round 1 (2026-10-15)

Reviewed: `docs/hld/codex-bots.md` at `2adf303` (branch `design/codex-bots`), against the E1–E25
evidence in `~/opne-bots-dev/scratch/codex-research/`, PLAN.md "MVP: real Claude and Codex calls",
FOUNDATION §11a–c and the Claude hardening merged in c66977d. I independently re-checked the Codex
0.162.1 config schema (`upstream/config.schema.rust-v0.162.1.json`), the app-server protocol schemas
(`schema/CommandExecutionRequestApprovalParams.json`) and the binary strings (`codex.strings`) for an
escalation kill switch the design might have missed. The design's central claim holds; what I found
instead is in the required changes. No model call, no file outside the research scratch and this
worktree was touched.

**Verdict: APPROVE WITH CHANGES.** The architecture ships as designed — the instance shape, the
generated config, the parity table's honesty, and the §9.1 controls discipline (every check paired
with a control that must differ) are right. The changes below are additions, not a redesign, and
none needs a new real-model experiment.

## Required changes

1. **Measure the session-approval cache against the escalation bit before "Allow this session"
   ships for Codex commands.** E15 proved Codex caches "exactly that command line" after
   `acceptForSession`; nothing proves the cache key includes `sandbox_permissions`. If it does not,
   the model gets `cmd` approved sandboxed once, re-issues the same line with `require_escalated`,
   and it runs with full user rights with **no approval request at all** — the §6.2 gate never sees
   it. This is the one candidate full bypass of the design. Add verify **e2**: a session-cached
   command re-issued with `require_escalated` must raise a new request (and the gate must refuse
   it); control: without the cache entry it asks anyway. Until e2 passes, do not offer "Allow this
   session" on Codex command cards (Allow once only).
2. **Handle `kind: "writeStdin"` approvals explicitly.** `CommandExecutionRequestApprovalParams.kind`
   includes `writeStdin` (protocol schema), and `features.unified_exec` is "stable; enabled on all
   platforms. User opt-outs are ignored" (config-reference), so stdin-to-a-running-terminal
   approvals will occur and §6.1 does not map them. Their `approvalId` is a callback UUID the
   rollout `call_id` lookup will not match → `unknown` → Deny only. That is the right MVP posture,
   but make it deliberate: a §6.1 row, a card variant ("input to a running command"), and a verify
   check. The same applies to zsh-exec-bridge multi-callback approvals (`approvalId ≠ itemId`).
3. **The rollout reader must read each file's tail, not its head.** §6.2 says "at most 4 MB per
   file"; a long session's rollout grows past that and the newest `function_call` is at the end.
   Reading the first 4 MB makes every later command `unknown` → Deny only: the Bot silently loses
   its shell for the rest of the session — an availability failure wearing fail-closed clothes.
   Specify: newest whole lines from the end, or per-file cursors like `mcpPolicy.mjs`'s audit.
4. **If T3's file-change item carries no paths, refuse AND surface it.** Don't ship a Codex Bot
   that cannot write any file with no explanation. Keep the build check; add (i) a readiness
   `problem` naming the T3 version when paths are unavailable, and (ii) the fallback the gate
   already has machinery for: read the `apply_patch` call's paths from the rollout with the same
   bounded reader, Deny when unmatched.
5. **Force `[otel] log_user_prompt = false` as a managed key.** The wrapper enables prompt logging
   (E1); Bot conversations would land in the wrapper's state logs under `CODEX_HOME` and the host collector.
   E1 shows the wrapper keeps our keys, so assert it on every `ensure` and check it in verify s2.
   Leave the rest of `[otel]` the host's, as designed.
6. **Fix R6 now, for Claude Bots too (Q1 answered).** Confirmed in vendor:
   `textGenerationModelSelection` defaults to instance `codex`
   (`packages/contracts/src/settings.ts:1259`) and Codex text generation runs `codex exec
   --ephemeral -s read-only` with that instance's binary, launchArgs and home
   (`apps/server/src/textGeneration/CodexTextGeneration.ts:195`). In the launcher's settings writer
   for the isolated server, set it to `claude-bots` **now** (it exists and is hardened); move it to
   `codex-bots` after it ships if measured cheaper; never the default `codex`. Readiness warns when
   the selection resolves to a non-Bots instance; the default `codex` instance stays disabled on
   the isolated server. Verify titles still render on the new selection; if a Bots instance cannot
   take text generation, disable titles for Bot threads instead — silence beats Bot text in an
   `approval_policy = "never"` home with the wrapper's seeded MCP server attached.
7. **Pin `features.exec_permission_approvals = false` and state the config-before-launch ordering.**
   The flag gates `with_additional_permissions` (binary string: "additional permissions are
   disabled; enable `features.exec_permission_approvals` before using…" — the error implies it
   defaults off today). Pin it so a default flip cannot widen the exec tool schema under us;
   `--strict-config` then guards the key on renames. And make explicit that `ensureCodexBotsConfig`
   runs (and config.toml exists) **before** the instance is registered or enabled, so the wrapper
   never meets a virgin home (`auto_review`, seeded MCP server) with a live thread; fold it into
   `hasCodexBotsInstance` / readiness and verify s2.

**Should-fix (non-blocking):**
- A cheap lstat for `.codex/`, `.agents/`, `AGENTS.override.md`, `.git` at Bot-thread launch/send on
  `codex-bots`, not only at `ensure`/listing — closes the window between a foreign-client-approved
  escalation planting one and the next scan.
- The "Open in T3" warning for a Codex Bot thread is required copy, not a recommendation: T3's own
  UI is the one surface where an escalation can be approved and the card cannot show it.
- Verify e1 should also assert rollouts exist under the exact §5.2 config (`[history] persistence =
  "none"` must not suppress session rollouts, or the gate denies every command).

## Answers (a)–(h)

**(a) Ship — with the changes above.** I looked for the Codex-side escalation kill myself:
`approval_policy = { granular = { sandbox_approval: false, … } }` exists and auto-rejects
`require_escalated` inside the agent — but (i) `sandbox_approval` covers *all* shell approval
requests ("including inline `with_additional_permissions` and `require_escalated`"), so sandboxed
commands would run with no card and "every command asks" dies with it; and (ii) stock T3 sends
`approvalPolicy: "untrusted"` on every Supervised turn, which overrides config (E5) — selecting
granular needs exactly the U2 T3 change. `features.exec_permission_approvals` kills only
`with_additional_permissions`; the exec tool schema advertises `require_escalated` in both of its
variants (binary strings), with no refusal path. Execpolicy has no wildcard first token;
`requirements.toml` needs root. So on stock T3 a fail-closed OpenBots gate is the only design, and
it is acceptable for this MVP: one user, a loopback-only isolated server, and the only other
approval surface (T3's own web UI on 4773) must be opened deliberately by that user — with the
warning made required copy. Conditions: changes 1–3 (change 1 is the one path *around* the gate),
connectors stay off (f), U2/U3 drafts stay the exit ramp, and R4's re-verify-on-bump stays.

**(b)** Right call: fail closed when patch paths are unknown — but with change 4, so unusability is
visible and the rollout fallback keeps Bots writable if T3 does not pass paths through. The
residual (another T3 client approving a persona patch, R2) is the same deliberate-user surface as
(a); the drift stamps make it visible after the fact. Acceptable.

**(c)** Scan plus Codex's own write block is enough; do **not** make Bot folders untrusted — E4
shows `untrusted` drops the folder's AGENTS.md, which guts the persona, and `--cd` elsewhere breaks
folder-as-workspace. `project_root_markers = []` already stops ancestor roots. Writers of a planted
`.codex/` reduce to: the owner (their right), an import (linted), and a foreign-client-approved
escalation (the R1 path, warned). Keep `codex_config_in_folder` a hard run blocker and add the
pre-launch lstat (should-fix).

**(d)** Keep the wrapper. Bypassing to the native binary means owning Bedrock auth and a path that
churns with the wrapper's frequent updates — the same reasoning that was right for Claude (FOUNDATION §11a).
Every wrapper rewrite is handled: required keys re-asserted per `ensure`, the wrapper's MCP-setup switch
off plus a disabled placeholder for its seeded MCP server, env filters defeat the re-forced `inherit = "all"`,
and verify s2 has a control. The one rewrite that is *not* acceptable to merely document is prompt
telemetry — change 5. Note the wrapper's `credential_export` means no credential is ever copied,
which is strictly better than a key file.

**(e)** Fix now — change 6. Pointing text generation at a Bots instance beats disabling titles
(titles are real UX): `claude-bots` today, `codex-bots` later. The design's argument for
`codex-bots` (hardened home, `exec -s read-only` keeps profile denies, no network tooling) is
sound once it exists; before switching, verify the dead `t3-code` placeholder
(`http://127.0.0.1:9/mcp`) does not stall `codex exec` title runs.

**(f)** Agree, and it is forced, not a preference: PLAN's acting-grant rule ("no non-read
connectors without a sandbox the agent enforces", 2026-10-14) is precisely what R1 says Codex
lacks. The 409, the "Apps aren't available for Codex Bots yet" copy, and `check-host` accepting a
hardened `codex-bots` while still warning on any `~/.codex` instance are the right MVP shape. The
§6.8 v1.1 path is credible but stays gated on U2/U3 or Executor-as-its-own-user.

**(g)** Checked against FOUNDATION §11a–c and the shipped Claude hardening. Covered with evidence
and controls: skills (`include_instructions`, bundled, per-path, nested never loads, E21), hooks
and plugins (features off, `.codex/` protected), self-scheduling and cross-session (`goals`,
`multi_agent`, `memories`, `in_app_local_automation` off; `notify` dropped by `ensure`; T3 tool
denies; `CODEX_HOME` sessions read-denied), nested config (E21), host instructions (markers, empty
0400 `CODEX_HOME/AGENTS.md`, `~/AGENTS.md` never loads), MCP allowlist plus rollout audit, env
(`ZDOTDIR`, filters, default excludes), and `~/.codex` added to claude-bots' hostSecretDirs (a good
catch — it closes a real today-gap). **Missed, now required:** the acceptForSession/escalation
cache key (1 — the only candidate full bypass), `writeStdin`/unified_exec (2), rollout tail (3),
otel prompt logging (5), the `exec_permission_approvals` pin (7). **Checked and genuinely fine:**
`codex cloud`/Work Cloud (not exposed through T3's app-server use; managed config needs root or an
org; the sandbox has no network), a nested `codex` CLI run from the sandboxed shell (`CODEX_*`
filtered from env, `~/.codex` and `CODEX_HOME` read-denied, no network — it cannot reach a model or
write trust), MCP elicitation (only `t3-code` attached; persist options only when offered and T3
withholds them for Bots), image/file uploads (`view_image` bound by profile denies, E13;
`t3_attachment_prepare_upload` lands on `default_tools_approval_mode = "prompt"`), `apply_patch`
outside the workspace (refused, E13), long-running sessions (30-idle-minute release; the gate
survives them once change 3 lands).

**(h) Build order** — each step lands with its tests; Bots stay refused until the last step:
1. `codexBotsConfig.mjs` (config render, resolved spellings, trust entries, scans,
   `CODEX_HOME/AGENTS.md`) + the offline harness with r1–r3, i1, a1, v1, s1, s2, n1, p1, t1, m2.
2. The escalation classifier, launcher endpoint, adapter `respondToApproval` gate and bot-web
   Deny-only cards: e1, the new **e2** (cache key), the **writeStdin** check, w2.
3. The file-change path gate with the readiness problem and rollout fallback (change 4).
4. Adapter instance ensure, `hasCodexBotsInstance`, readiness (sandbox trial, login), the R6 pin
   (change 6), m1.
5. Lift `botProviderRefusal` (adapter and launcher together, per PLAN) in the same merge as the
   run-blocker wiring; then §9.2's ~6 real turns, provider-move QA included (it is on PLAN's "not
   covered" list).
Tests that must exist before ship: the full §9.1 table **with its controls**, e2, the writeStdin
check, adapter unit tests for the refusal matrix (unknown verdict, repeated `nativeId`, double
answer, non-Supervised mode on a Bot thread), and the s2 wrapper control. §9.2's six turns are the
acceptance gate, not a substitute for the offline suite.

Also noted: the parity table's two honest "weaker" rows (escalations enforced by OpenBots; no
read deny-by-default) are exactly what the launch copy needs — don't let the build summarize them
away.

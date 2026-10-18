# Fable design review: F4, round 2 (2026-10-14)

Screenshots: `/tmp/f4-a72d-shots/r2/` at 8af0061.

**Verdict: FIX** — two small honesty bugs in the readiness model that the new sim shots expose; everything from round 1 is genuinely addressed.

Verified: shots postdate HEAD 8af0061 (12:17–12:22 vs 12:16:53). Phone runtime header stacks with a full-width button (`SettingsPage.tsx:47,255-260`); `opensItself` is error/todo only (`ReadinessPage.tsx:32`); verdict is 15/17px medium text-strong (`:245`); `/welcome` has no `ConnectionNotice`, errors go through `health.detail` with `rawDetail` as tooltip (`ConnectionNotice.tsx:48,74`); headings/labels are `text-muted-foreground` (`ReadinessPage.tsx:183`, `BotsRuntime.tsx:286,297`), warning detail `text-foreground/80` (`:73`); sandbox badges `secondary` (`:116-125`); `itemTail` is tested (`readinessText.test.ts:36-46`); `readinessVerdict`/`readinessSummary` now have tests. The Forget copy is true: T3 refuses `current_session_revoke_not_allowed` (`contracts/src/environmentHttp.ts:105`) and `DEFAULT_SESSION_TTL = 30 days` (`SessionStore.ts:432`). Opt-in dialog flags denied/host-configured names and goes destructive when flagged (`BotsRuntime.tsx:191-200`).

**Must-fix**

1. **Headline contradicts its own red row** (`sim-control-unauthorized-desktop-light.png`): "Not confirmed yet: Bots login, Bash sandbox are unverified." while *Launcher control API* sits one row down with a red octagon and the bar is red. `controlCheck` never sets `blocking` (`bot-kit/src/readiness/index.ts:296`), so a rejected/unreachable launcher is excluded from `report.blocked` (`:622`) and the verdict names the symptoms, not the cause. Set `blocking: true` on the `unauthorized`, `unreachable` and `error` branches (`:322-340`; leave `missing`, a warning) so the line reads "Bots can't run yet: Launcher control API needs attention." Add the case to `readiness.test.ts`.

2. **Spinners that never resolve.** With the launcher down, *MCP servers* shows a spinning `pending` "Needs the launcher control API" (`index.ts:457`) while *Bash sandbox* in the same state is `unknown` "?" (`:426`). With the server down, *Bots provider instance* and *Bots login* spin forever on "Known once connected." (`:346`, `:386`) while *T3 version* correctly goes `off` (`:242`). Make `:457` `unknown`, and `:346`/`:386` `pending` only while `connecting`/`syncing`, else `off`. Nothing is being checked; a spinner says otherwise.

**Also noted**
- Settings' fallback row still prints raw `probe.infoError`/`probe.error` (`SettingsPage.tsx:300-301`); the humanizing rule stopped at /welcome.
- `useEffect(..., [finish, check])` re-binds the window keydown every render (`ReadinessPage.tsx:239`); `check` is a fresh object each time. Harmless, untidy.
- Sim shots show `127.0.0.1:4873` — confirm that is the sim server, not a stray pairing.

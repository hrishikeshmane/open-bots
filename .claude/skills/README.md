# Project skills

Agent skills available to every Claude session and subagent in this repo (Claude Code loads
`.claude/skills/<name>/SKILL.md`).

## Design and motion (third party)

Vendored unchanged from [emilkowalski/skills](https://github.com/emilkowalski/skills) at commit
`2d22863` (2026-10-11), MIT licensed (see `EMILKOWALSKI-LICENSE`). Update by re-copying `skills/*`
from a newer commit and bumping the hash here.

Use them for any UI work in `apps/bot-web` and `packages/bot-ui`, on top of the mockup and T3's
design language:

| Skill | Use it for |
|---|---|
| `emil-design-eng` | Overall polish, component and animation decisions (read first) |
| `animate` | Building a specific animation (curve, duration, properties) |
| `review-animations` | Strict review of motion code before a PR or merge |
| `improve-animations` | Auditing all motion in the app into prioritized plans |
| `find-animation-opportunities` | Where motion would genuinely help, and where it wouldn't |
| `animation-performance` | Frame drops, composite-only properties |
| `animation-vocabulary` | Naming the effect you want |
| `apple-design` | Sheets, drawers, gestures, springs (phone layouts) |
| `mobile-native` | Making the phone layout feel installed (tap highlight, 100vh, safe areas, input zoom) |
| `break-ui` | Worst-case data: long names, emoji, empty lists, huge counts |
| `pick-ui-library` | Choosing a library instead of hand-rolling one (respect the T3-lockfile rule in AGENTS.md) |
| `ask-sonner` | Toasts (only if Sonner is already in T3's lockfile) |
| `animate-expo`, `write-swift` | The future React Native and native surfaces |

Rules still apply: no new dependency outside T3's lockfile without the orchestrator's OK; honor
`prefers-reduced-motion`; tokens from `packages/bot-ui/src/styles/theme.css`.

## OpenBots' own

| Skill | Use it for |
|---|---|
| `update-deps` | Moving T3 Code and Executor to their newest releases, fixing what breaks, and pushing to `main` with CI green (`/update-deps`, or `/update-deps t3` / `executor`) |

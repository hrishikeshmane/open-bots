# Developer guides

These guides are for people and agents who change OpenBots. Start with
[AGENTS.md](../../AGENTS.md): it has the rules, the commands and the safety notes for working
beside a live T3. Each guide below holds the detail for one area. The user guides are in
[docs/guide/](../guide/README.md).

| Guide | What it covers |
| --- | --- |
| [repo-layout.md](repo-layout.md) | Every folder of the repo and what lives in it |
| [architecture.md](architecture.md) | The layers, what may import what, where a new feature's parts go, what is wrong today |
| [commands.md](commands.md) | Every root command and its options |
| [verify-suites.md](verify-suites.md) | The `verify:*` sandbox and permission checks |
| [rules.md](rules.md) | The full text of each rule in AGENTS.md |
| [environment.md](environment.md) | Every `OPEN_BOTS_*` variable and `config/host.env` |
| [t3-adapter.md](t3-adapter.md) | `packages/t3-adapter` and how to add a slice to it |
| [control-api.md](control-api.md) | The launcher control API: auth, scopes, the endpoints and where the full route list lives |
| [provider-instances.md](provider-instances.md) | The `claude-bots` and `codex-bots` instances |
| [bot-web-features.md](bot-web-features.md) | How a bot-web feature plugs in, and what each feature owns |
| [bots.md](bots.md) | Bot folders, BotState and the Bot lifecycle |
| [avatars.md](avatars.md) | The Bot avatars: the characters, their Lottie animations, the family switch |
| [routines.md](routines.md) | Routines, outcomes, event triggers and the cap on automatic work |
| [connectors.md](connectors.md) | Connected apps through Executor |
| [usage-forecast.md](usage-forecast.md) | The weekly usage forecast in Settings: each number and where it comes from |
| [sandbox.md](sandbox.md) | The Bots' sandbox on Linux: which bwrap, the version floor, Ubuntu's AppArmor step |
| [qa.md](qa.md) | Unit tests, the fake provider, browser QA and the e2e scripts |
| [performance.md](performance.md) | OpenBots against T3 Code's own web app: the measured table, the gaps and how to re-run it |
| [worktrees.md](worktrees.md) | Several checkouts against one shared dev server |
| [t3-bump.md](t3-bump.md) | Moving the T3 pin |
| [release.md](release.md) | Cutting a release, the release workflow, the installer, the desktop builds, signing |

## Keep facts where they belong

Put a new fact in the guide for its area, under the heading for the feature or command it
belongs to. AGENTS.md stays short: it lists rules and points here.

To check that a move between files dropped nothing, run:

```sh
node docs/dev/check-coverage.mjs
```

The script reads the old AGENTS.md from git: by default the last long one (`23bf84d:AGENTS.md`),
which `docs/dev/coverage-retired.txt` is checked against. It lists every heading, inline code span, code-block
line, bold term, file path and sentence of the old file that no longer appears in AGENTS.md or
`docs/dev/`. Matching ignores markdown markup, line wrapping and letter case. Pass a branch
(`--old my-branch:AGENTS.md`) to find what that branch added to the old long file.

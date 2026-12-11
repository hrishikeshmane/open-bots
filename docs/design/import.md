# Bring in from Claude Code and Codex

Goal: a new install is useful in its first minute. With one tap, OpenBots brings in what the
person already built in Claude Code and Codex: their custom agents become Bots, their
instructions and memory go to their first Bot's memory, and their skills and MCP servers are
listed. Nothing is granted, nothing in the agent homes is changed.

## What exists to bring in

Formats from each tool's own documentation (Claude Code docs: sub-agents, memory, skills, MCP;
Codex config reference and skills guide; this repo's own measurements in
`docs/hld/codex-bots.md`), then checked against scratch homes in the tests.

| Source | Where | Format | OpenBots today |
| --- | --- | --- | --- |
| Claude Code agents | `~/.claude/agents/**/*.md` | YAML frontmatter (`name`, `description` required; `tools`, `model`, `color`, `permissionMode`, `skills`, `mcpServers`, `hooks`, `memory`…), body = the agent's system prompt. No `name` or no `description`: Claude skips the file. | **A Bot**: name, description, body as its rules, colour. `tools`, `permissionMode`, `hooks`, `mcpServers`, `skills` do not carry over: a Bot acts at its own permission level and gets apps in Connect apps. |
| Claude Code instructions | `~/.claude/CLAUDE.md`, `~/.claude/rules/*.md` (no `paths:` frontmatter) | Markdown; `@path` imports | **A memory note** in the first Bot (`memory/imported/claude-code-instructions.md`) plus one line in its MEMORY.md pointing at it. `@` imports are not followed (listed). Rules with `paths:` apply to some files of one project: skipped. |
| Claude Code auto memory | `~/.claude/projects/<project>/memory/*.md` (MEMORY.md is the index) | One topic file per memory, YAML frontmatter `type`: `user`, `feedback`, `project`, `reference` | `user` and `feedback` memories are about the person: **one memory note** (`memory/imported/claude-code-memory.md`). `project` and `reference` are about one repository: skipped, said so. Transcripts (`*.jsonl`) are never read. |
| Claude Code skills | `~/.claude/skills/<name>/SKILL.md` | frontmatter `name`, `description`, `allowed-tools`, `hooks`… | **Listed, not usable**: no Bot runs skills (FOUNDATION §11c: a skill's `allowed-tools` pre-approves calls and its `hooks` run outside the sandbox; the Skill tool is denied to every Claude Bot, Codex skills are off). |
| Claude Code MCP servers | `~/.claude.json` `mcpServers` (user scope), `projects.<path>.mcpServers` (local scope); `~/.mcp.json` `mcpServers` | `{ type?: stdio\|http\|sse\|ws, command, args, env, url, headers }` | **Listed, off**: name and kind (a program or a web address host). Nothing is installed or granted; env and header values are never read out of the parser. |
| Codex instructions | `$CODEX_HOME/AGENTS.md` (or `AGENTS.override.md`), default `~/.codex` | Markdown | **A memory note** (`memory/imported/codex-instructions.md`) plus a MEMORY.md line. |
| Codex agents | `config.toml` `[agents.<name>]` `description`, `config_file` (a TOML config layer, relative to config.toml) | the layer's `developer_instructions`, `model` | **A Bot**, like a Claude agent. |
| Codex MCP servers | `config.toml` `[mcp_servers.<name>]` `command`/`url`, `env`, `enabled` | TOML | **Listed, off**, like Claude's. |
| Codex skills | `~/.agents/skills/<name>/SKILL.md`, `$CODEX_HOME/skills/<name>/SKILL.md` | frontmatter `name`, `description` | **Listed, not usable**, as above. |
| Codex prompts | `$CODEX_HOME/prompts/*.md` | Markdown slash prompts | **Listed, not usable** (no slash prompts in a Bot chat). |

Never read: `~/.claude/.credentials.json`, `~/.codex/auth.json`, sessions, transcripts, history,
settings files, anything else.

## The data shape

Three types in `packages/bot-kit/src/importer/`, each a boundary:

1. **`RawImportFile`** (launcher reader → bot-kit parser, in the launcher process): `{ tool,
   place, path, text }`, `path` relative to the home it came from, `place` the location kind
   (`claude-agent`, `claude-instructions`, `claude-rule`, `claude-memory`, `claude-skill`,
   `claude-json`, `claude-mcp-json`, `codex-instructions`, `codex-config`, `codex-role`,
   `codex-prompt`, `codex-skill`). Plus `UnreadFile { tool, path, reason }` for what the reader
   refused (symlink out of the home, too large, too many, not a regular file).
2. **`ImportScan`** (`readSources(files, unread)`, the JSON the route returns): `{ scanVersion: 1,
   tools: [{ tool, found }], items: FoundItem[], unread }`. A `FoundItem` is `{ key, tool, kind,
   path, hash, name, description?, text?, meta, secretKinds, skip? }`: `key` is
   `<tool>:<kind>:<path>[#<name>]`, `hash` the sha256 of the source text, `text` the body with every
   credential replaced (`redactSecrets`) and cut at the cap. `~/.claude.json` and `config.toml`
   never leave the launcher: only the names and kinds parsed out of them do.
3. **`ImportPlan`** (`planBringIn({ scan, ledger, keeper, context })`, in the web app): `{ rows,
   counts, digest }`. A row is one of
   - `bot`: a `NewBotPlan` made through the same path as every Bot (`planFolder`, BotSpec strict
     decode, persona render), `trust: imported`, install source `import`
     (`uri: <key>`), consent digests, `lint` findings;
   - `note`: a memory file for the keeper Bot (`path`, `contents`) and the MEMORY.md line;
   - `listed`: a skill, prompt or MCP server, with why it is not usable yet;
   - `already`: brought in before (same key and hash, its Bot or note still there);
   - `skipped`: with the reason (no name, project memory, hidden text, a credential-only file…).

The **ledger** (`<state>/control/import.json`, the launcher's) records each run: `{ id, at, made:
[{ key, hash, kind: "bot", slug } | { key, hash, kind: "note", slug, path, integrity, line }] }`.
It is what makes the import repeatable (a key already made with the same hash is `already`) and
undoable (Undo removes exactly what a run made).

## Safety

- The launcher reads the homes once, on the owner's tap (`POST /v1/import/scan`, `admin`, the
  computer only: a phone or a remote request is refused). It never writes there.
- Every file is opened by its real path only when that path is inside the home's real path
  (a symlink out of the home is refused, listed), is a regular file, and is under its size cap;
  counts and total bytes are capped too. A real path that names a secret place (`.ssh`, `.aws`,
  credentials files: bot-kit `secrets` path rules) is refused.
- Every text runs through `redactSecrets` before it leaves the launcher, and the plan checks
  again (`findSecretKinds`). MCP env and header values are never copied; the count is shown.
- Imported text is untrusted: every new Bot's spec goes through `lintSpec`; a note is linted as
  knowledge text. A **danger** finding (hidden characters, tag smuggling, instruction tricks)
  skips the item, said so. `@` imports are escaped in every file written.
- Bots arrive as shared ones do (`trust: imported`, consent recorded), so an imported Bot gets at
  most the apps its spec asks for (none) until the owner promotes it.
- Paths: `importHomes({ env, home })` resolves `~/.claude` (or `CLAUDE_CONFIG_DIR`),
  `~/.claude.json`, `~/.mcp.json`, `$CODEX_HOME` (or `~/.codex`) and `~/.agents/skills`. A home
  inside OpenBots' own state or a live T3 home is refused. Tests and QA set
  `OPEN_BOTS_TEST_IMPORT_HOME` (a dev launcher only) to a fixture home.

## Where it lives

- `packages/bot-kit/src/importer/`: `types.ts`, `frontmatter.ts`, `toml.ts` (the small TOML subset
  the two Codex shapes use), `read.ts` (`readSources`), `plan.ts` (`planBringIn`, notes, pointer
  lines), `summary.ts` (the "here is what I brought in" text).
- `apps/openbots/src/control/importReader.mjs` (the bounded file reader, `importHomes`) and
  `importApi.mjs` (routes, ledger). Scopes in `control/scopes.mjs`.
- `apps/bot-web/src/features/bring-in/`: the page at `/bring-in`, a row in Settings › General, and
  the seam for the first-run flow (`BringInOffer`).

## Why our own

T3 Code has no importer for agent homes. The Bot create path, the share-import consent, lint and
secret redaction are reused as they are.

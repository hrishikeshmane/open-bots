# Arena brief (shared): bring a T3 Code UI/UX improvement into OpenBots, calmly

You are one of two independent candidates. Produce a concrete DESIGN PROPOSAL (not code changes) for how OpenBots should bring one upstream T3 Code improvement into apps/bot-web / packages/bot-ui. READ ONLY: do not edit any repo file, do not build, do not run anything that starts servers, never touch ports 3773/3774/4773/4779/5174, never write inside vendor/. Write only your output file.

Repo worktree: the research worktree (OpenBots: a calm consumer "Bots" app on T3 Code's server). Upstream T3 at HEAD is a read-only partial clone at ~/opne-bots-dev/scratch/t3code-latest/repo (pin 88d104a35f, HEAD 29f33af7d7): use `git -C <clone> show HEAD:<path>`, `git -C <clone> diff 88d104a35f..HEAD -- <path>`, `gh pr view <n> --repo pingdotgg/t3code`.
Grounding research (read the relevant parts): docs/research/29-t3-ui-catchup/*.md. Rules: AGENTS.md ("Reuse T3 first", "Never import T3's apps/web", sync-ui: packages/bot-ui copies are verbatim, wrap don't edit; hand ports are `adapted` manifest entries; only packages/t3-adapter imports @t3tools/*; no new npm deps without a note).
Owner taste (hard constraints): calm UI with little clutter (think Grok's Bot app); progressive disclosure; copy T3 components whole when possible rather than reinventing; works on a 390px phone and in dark and light; user-facing text never says "T3" or "thread" (say Bot / chat); no em dashes in copy.

Your output (≤120 lines markdown) at the path given in your task:
1. The recommendation in 3 lines.
2. What the user sees (desktop and 390px phone), including exact copy strings.
3. What we copy whole vs adapt vs write; files touched (bot-web, bot-ui, bot-kit, t3-adapter, sync-manifest.json), with current file:line anchors you verified.
4. Works on the PINNED server, or needs the bump? Any adapter work.
5. Tests (unit in bot-kit/bot-ui, e2e/QA at 390px both themes).
6. Effort S/M/L and risks.
7. Alternatives you considered and why you rejected them (at least 2).
Reply with a ≤80-word summary when done.

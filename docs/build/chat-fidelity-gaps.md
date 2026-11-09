# Chat core: real-provider fidelity gaps

These are the cases the chat UI must handle defensively. They come from the fake-agent review (2026-10-14) and research 14. The fake-agent fixtures cover the happy path; real Claude and Codex runs differ as described below.

1. **Tool names.** Parse three forms:
   - `mcp__connectors__x` (Claude)
   - `connectors.x` (ACP/Codex)
   - bare names

   For T3's own tools (`t3-code.schedule_task`, possibly with a null title and no `toolSource`), use `resolveT3McpToolId`.
2. **Which app a connector tool belongs to.** Take it from the `<app>_` prefix of the tool name. Never use the title or `toolSource`: `toolSource.name` is always `connectors`, and titles are humanized ("gmail users messages send") or come from Claude metadata.
3. **Approvals differ by provider.**
   - **Fake:** `requestKind: "command"`, `prompt` = the tool title, no `options`, native id = tool-call id.
   - **Claude:** `prompt` is a human sentence from the SDK. Never parse it.
   - **Codex app-server:** `requestKind: "mcp-elicitation"`, native id `mcp-elicitation:<server>` (not the call id), options may include `acceptAlways`. Linking by native id fails, so fall back to the nearest running tool.
   - **codex-acp:** MCP approvals arrive as a `user_input_request` with id `<session>:elicitation:<n>`.
   - **All providers:** map Allow once to `accept`, and the UI's "Always allow" to `acceptForSession`, never `acceptAlways` (it means deny on Claude). Connector tools are never session-allowed (PLAN, plan-gate decision 3).
4. **Timing and outcomes.**
   - The approval item arrives at least one event after its runtime request, so drive cards from pending requests (`pendingRequestsAtom` / adapter equivalent), not from turn items.
   - A denied approval item ends `cancelled`, the same as Stop. Read `request.decision`.
5. **ACP plans don't settle.** An ACP `proposed_plan` can stay `running`/`streaming: true` after the run completes. Treat it as settled once the run has settled.
6. **Text streaming.**
   - Fake messages end in `\n\n` and send few updates.
   - Real text has no trailing blank line and updates at list items, headings and fence closes.
   - With a real ACP agent, a short text before a tool may be ordered after the tool.
   - T3 holds text back until a paragraph boundary, server-wide.
   - Batch renders per frame.
7. **Claude built-ins.** Grep, Glob, LS and Read arrive as `dynamic_tool`, not `file_search`. Generic tool rows may be titled "Tool".
8. **Not covered by the fake agent's fixtures.** The feed has an unknown-item fallback (the `unknown` item kind) plus targeted handling, and `packages/bot-kit/src/chat/synthetic.test.ts` builds several of these shapes by hand (subagents, notifications, notices, routine runs, retries, usage limits):
   - tool input over 16 KB (arrives as a string preview; fetch with `getTurnItem`)
   - `subagent`, `notification`, and background/wake runs
   - `scheduledTaskId` routine markers on user messages (render as a "Routine ran" chip)
   - `html_render` and MCP-app cards
   - `error.retry`, usage limits, `system_notice`, handoff, fork, `thread_created`
   - multi-select and no-custom-answer questions
   - steer and queue across turns
9. **Gotchas from research 14.**
   - `bootstrap.createThread` needs `createdAt`.
   - Omit `titleSeed` on Bot home threads; it triggers a provider call for title generation.
   - Set runtime and interaction modes before sending.
   - Model changes go through `updateMetadata({modelSelection})`.
   - Interrupt uses `holdQueue: true`, so a "Resume queue" affordance is needed afterwards.

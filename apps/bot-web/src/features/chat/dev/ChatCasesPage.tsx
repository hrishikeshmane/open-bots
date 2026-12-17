/**
 * Dev-only (`/dev/chat-cases`, Vite dev builds): the real feed and cards over synthetic chat views
 * of shapes only real providers produce, so QA can see them without a model call. Buttons do
 * nothing here.
 */
import { createBotFeedDeriver } from "@open-bots/bot-kit/chat";
import { useMemo } from "react";

import { PageBody, PageHeader } from "../../../app/shell/PageHeader";
import { Feed } from "../Feed";
import type { FeedActions } from "../FeedRow";
import { chatCases } from "./chatCases";

const noop = async () => null;
const controllerFor = (rows: ReturnType<ReturnType<typeof createBotFeedDeriver>>) =>
  ({
    rows,
    chat: { history: { hasMore: false, loading: false, error: null }, sync: { status: "live", error: null } },
    respond: noop,
    answer: noop,
    dismiss: noop,
    answerSecret: noop,
    toggleRun: () => {},
    loadWork: async () => null,
    retryLocal: () => {},
    sentAt: null,
    sentHere: new Set<string>(),
    fullFetch: new Map(),
    retryFullInput: () => {},
    stop: noop,
    loadEarlier: async () => "noop",
  }) as never;

const actions: FeedActions = {
  onEditDraft: () => {},
  onRetryRun: () => {},
  // The model-unavailable case: Haiku 5.5 is the one that ran here.
  modelSwitch: {
    current: "claude-haiku-4-5",
    nameOf: (slug: string) => ({ "claude-haiku-4-5": "Claude Haiku 4.5", "claude-haiku-5-5": "Claude Haiku 5.5" })[slug] ?? slug,
    target: { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", proven: true },
    onSwitch: async () => null,
    botSlug: null,
    botModel: null,
  },
};
const bot = { name: "Chief of Staff", shape: "squircle", color: null };

export function ChatCasesPage() {
  const cases = useMemo(
    () =>
      chatCases().map((entry) => ({
        ...entry,
        rows: createBotFeedDeriver()(entry.chat, { expandedRunIds: new Set(["r1"]), now: Date.parse("2026-10-14T12:00:00Z"), locale: "en-US", timeZone: "UTC" }),
      })),
    [],
  );
  return (
    <>
      <PageHeader noDetailsToggle title="Chat cases (dev)" />
      <PageBody narrow>
        <div className="grid gap-8">
          {cases.map((entry) => (
            <section className="grid gap-2" data-testid={`case-${entry.id}`} key={entry.id}>
              <h2 className="text-sm font-semibold text-strong">{entry.title}</h2>
              <p className="text-xs text-muted-foreground">{entry.note}</p>
              <div className="relative flex h-[440px] flex-col overflow-hidden rounded-2xl border border-border-soft bg-canvas">
                <Feed actions={actions} bot={bot} bottomInset={24} controller={controllerFor(entry.rows)} empty={null} environmentId={"dev" as never} />
              </div>
            </section>
          ))}
        </div>
      </PageBody>
    </>
  );
}

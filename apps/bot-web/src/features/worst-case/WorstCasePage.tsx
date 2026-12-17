/**
 * Dev-only (`/dev/worst-case`, Vite dev builds; break-ui): the real sidebar rows, chat bubbles,
 * cards, header pill, settings rows and files list over the fixtures in ./fixtures, behind a
 * "Demo data / Worst case / Empty / One / Huge" switch (`?data=`, kept on reload). ⌘K lists the
 * same Bots in the real palette (the `worst-case.rows` source, this page only). Buttons do nothing.
 */
import { useAtomValue } from "@effect/atom-react";
import { createBotFeedDeriver, splitDecisions, type BotFeedRow } from "@open-bots/bot-kit/chat";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { useActiveEnvironment } from "../../connection/hooks";
import { ChatHeader } from "../chat/ChatHeader";
import { DecisionDock } from "../chat/DecisionDock";
import { Feed } from "../chat/Feed";
import type { FeedActions } from "../chat/FeedRow";
import type { MessageActions } from "../chat/MessageRows";
import { FileRows } from "../files/FileRows";
import { DesktopRoster, PhoneHome } from "../roster/RosterSection";
import { DeviceRow, deviceTitles } from "../settings/DevicesSettings";
import { Row, Section, SwitchRow } from "../settings/rows";
import { CHAT_NOW, chatView, DATA_MODES, devices, files, fixtureRoster, headerBots, MODE_LABELS, parseMode, settingsRows, type DataMode } from "./fixtures";

const noop = async () => null;
const controllerFor = (rows: ReadonlyArray<BotFeedRow>) =>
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
const feedActions: FeedActions = { onEditDraft: () => {}, onRetryRun: () => {} };
const messageActions = (phone: boolean): MessageActions => ({
  environmentId: "dev",
  threadId: "worst-case",
  botName: "Worst case",
  phone,
  canSend: true,
  onQuote: () => {},
  onSendAgain: () => {},
  onEdit: () => {},
  onOpenQuote: () => true,
});

/** `?only=sidebar,files`: just those surfaces (a render-cost breakdown). */
const ONLY = new URLSearchParams(window.location.search).get("only")?.split(",") ?? null;

function Surface(props: { readonly id: string; readonly title: string; readonly className?: string; readonly children: ReactNode }) {
  if (ONLY !== null && !ONLY.includes(props.id)) return null;
  return (
    <section className={cn("grid min-w-0 content-start gap-2", props.className)} data-surface={props.id} data-testid={`worst-${props.id}`}>
      <h2 className="text-13 font-medium text-muted-foreground">{props.title}</h2>
      {props.children}
    </section>
  );
}

/** This browser's session, for the QA script to revoke when it is done (`openbots sessions --revoke`). */
function SessionMark() {
  const environment = useActiveEnvironment();
  const access = useAtomValue(t3.access.atom(environment?.environmentId ?? null));
  const current = access.clients.find((client) => client.current)?.sessionId;
  return current ? <span data-session-id={current} data-testid="worst-session" hidden /> : null;
}

/** Chrome, not design: a plain switch at the bottom centre, instant, no motion on the content. */
function DataSwitch(props: { readonly mode: DataMode; readonly onChange: (mode: DataMode) => void }) {
  return (
    <div
      aria-label="Data"
      className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 gap-0.5 rounded-full bg-[#e5e5e5] p-0.5 font-[system-ui] text-12 text-[#333] shadow-sm"
      data-testid="worst-switch"
      role="radiogroup"
    >
      {DATA_MODES.map((mode) => (
        <button
          aria-checked={props.mode === mode}
          className={cn("rounded-full px-2.5 py-1 whitespace-nowrap", props.mode === mode && "bg-white font-medium shadow-sm")}
          data-mode={mode}
          key={mode}
          onClick={() => props.onChange(mode)}
          role="radio"
          type="button"
        >
          {MODE_LABELS[mode]}
        </button>
      ))}
    </div>
  );
}

export function WorstCasePage() {
  const shell = useShell();
  const phone = shell.mode === "phone";
  const [mode, setMode] = useState(() => parseMode(new URLSearchParams(window.location.search).get("data")));
  const choose = (next: DataMode) => {
    const url = new URL(window.location.href);
    url.searchParams.set("data", next);
    window.history.replaceState(window.history.state, "", url);
    setMode(next);
  };
  const roster = useMemo(() => fixtureRoster(mode), [mode]);
  const deriver = useMemo(() => createBotFeedDeriver(), []);
  const rows = useMemo(() => deriver(chatView(mode), { expandedRunIds: new Set(), now: CHAT_NOW, locale: "en-US", timeZone: "UTC" }), [deriver, mode]);
  // As the chat splits them: what waits on you goes to the dock, the rest stays in the feed.
  const decisions = useMemo(() => splitDecisions(rows, () => false), [rows]);
  const bot = { name: "Worst case", shape: "drop", color: "#7c6cf2" };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-mode={mode} data-testid="worst-case">
      <div className="mx-auto grid max-w-[1400px] gap-8 px-4 pt-4 pb-[60vh] md:grid-cols-[292px_minmax(0,1fr)]">
        <Surface className="md:row-span-6" id="sidebar" title={`Sidebar · ${roster.view.order.length} Bots`}>
          {phone ? (
            <div className="bg-canvas">
              <PhoneHome ready roster={roster} />
            </div>
          ) : (
            <div className="h-[760px] overflow-y-auto overscroll-contain rounded-xl bg-sidebar px-2 pt-3 pb-2.5 text-sidebar-foreground" data-testid="worst-sidebar-scroll">
              <DesktopRoster ready roster={roster} />
            </div>
          )}
        </Surface>
        <Surface id="header" title="Chat header pill">
          <div className="grid gap-px overflow-hidden rounded-xl bg-border">
            {headerBots(mode).map((entry, index) => (
              // The phone header floats over its chat (absolute): each gets a chat's top to float in.
              <div className="relative bg-canvas max-md:h-16" data-bot-scope="" key={index} style={{ "--bot": entry.color } as CSSProperties}>
                <ChatHeader bot={entry} loaded={false} sideChat={null} slug={`breakui-fixture-${index}`} status={index % 2 === 0 ? { word: "Needs you", tone: "needs" } : null} threadId="worst-case" />
              </div>
            ))}
          </div>
        </Surface>
        <Surface id="chat" title="Chat">
          <div className="relative flex h-[760px] min-h-0 flex-col overflow-hidden rounded-xl bg-canvas" data-bot-scope="" data-bubbles="plain" data-chat-ready="" style={{ "--bot": bot.color } as CSSProperties}>
            <Feed actions={feedActions} bot={bot} bottomInset={24} controller={controllerFor(rows)} rows={decisions.feed} empty={<p className="p-6 text-sm text-muted-foreground">No messages yet.</p>} environmentId={"dev" as never} messageActions={messageActions(phone)} />
          </div>
        </Surface>
        <Surface id="dock" title={`Decisions dock · ${decisions.dock.length}`}>
          <div className="mx-auto flex w-full max-w-[768px] flex-col">
            <div className="flex flex-col">
              <DecisionDock actions={feedActions} bot={bot} controller={controllerFor(rows)} drafts={null} environmentId={"dev" as never} phone={phone} rows={decisions.dock} threadId="worst-case" />
            </div>
          </div>
        </Surface>
        <Surface id="palette" title="Command palette rows">
          <button className="w-fit rounded-full bg-control px-3 py-1.5 text-sm" data-testid="worst-open-palette" onClick={shell.openPalette} type="button">
            Open the palette (⌘K): its “Worst case” group lists this Bots dataset
          </button>
        </Surface>
        <Surface id="settings" title="Settings rows">
          <div className="grid max-w-[720px] gap-6">
            <Section id="worst-devices" title="Devices">
              {devices(mode).map((item, _index, all) => (
                <DeviceRow item={item} key={item.key} now={CHAT_NOW} onSignOut={() => {}} title={deviceTitles(all).get(item.key) ?? item.name} />
              ))}
            </Section>
            <Section id="worst-rows" title="Rows">
              {settingsRows(mode).map((row, index) =>
                index % 2 === 0 ? (
                  <Row control={<span className="rounded-md bg-control px-2 py-1 text-sm">Follow System</span>} description={row.description} key={index} title={row.title} />
                ) : (
                  <SwitchRow checked description={row.description} key={index} onCheckedChange={() => {}} title={row.title} />
                ),
              )}
            </Section>
          </div>
        </Surface>
        <Surface id="files" title={`Files · ${files(mode).length}`}>
          <div className="max-w-[720px] px-2">
            <FileRows area="out" files={files(mode)} label="Files" slug="breakui-fixture" />
          </div>
        </Surface>
      </div>
      <DataSwitch mode={mode} onChange={choose} />
      <SessionMark />
    </div>
  );
}

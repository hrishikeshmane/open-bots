/**
 * "{Name} settings" (shell design §5): a route modal over the Bot's chat at `/bots/$slug/edit` with
 * `?section=` (app/shell/appModal: opened cold it closes to the Bot's chat), on the Settings frame
 * (app/shell/ModalPage: the nav in the left column, the crumb header; phones full screen with the
 * chips). Its pages are the registry's `botSettings` (Profile · Rules · Apps · Computer · Routines ·
 * Memory · Files · Chats · Notifications and usage), each today's section component. Section links
 * replace the entry, so Back and Esc close the modal. `/bots/$slug/duplicate` and `/bots/$slug/delete`
 * are the same modal at Profile with that dialog open.
 */
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { Suspense, useEffect, useMemo, useRef } from "react";

import { registry } from "..";
import type { BotSettingsPage as SettingsPageEntry } from "../../app/registry/types";
import { ModalPage } from "../../app/shell/ModalPage";
import { useComputerAvailable } from "../../connection/launcherComputer";
import type { ShellSelection } from "../../app/shell/selection";
import { useBotRecord } from "../../lib/bots";
import { BotSettingsIntent, botSettingsSectionOf } from "./botSettings";
import type { EditIntent } from "./EditBotPage";

export function BotSettingsPage(props: { readonly intent?: EditIntent }) {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const search = useSearch({ strict: false }) as { section?: string };
  // Pages for what this install has (no Computer where Bots have none: v0.7 §0).
  const computer = useComputerAvailable(slug) !== false;
  const pages = useMemo(() => registry.botSettings.filter((page) => page.requires !== "computer" || computer), [computer]);
  const section = props.intent ? "profile" : botSettingsSectionOf(pages, search.section);
  const page = pages.find((entry) => entry.id === section) ?? null;
  const { record } = useBotRecord(slug);
  const name = record?.spec?.name ?? slug;
  const selection: ShellSelection = { kind: "bot", slug };
  return (
    <ModalPage
      chips={<SectionChips current={section} pages={pages} slug={slug} />}
      container={{ "data-section": section, "data-testid": "bot-settings" }}
      label={`${name} settings`}
      nav={<SectionNav current={section} pages={pages} slug={slug} />}
      section={page?.title ?? "Profile"}
    >
      <BotSettingsIntent value={props.intent ?? null}>
        <Suspense fallback={null}>{page === null ? null : <page.component key={`${slug}:${section}`} selection={selection} />}</Suspense>
      </BotSettingsIntent>
    </ModalPage>
  );
}

/** `/bots/$slug/duplicate`: the modal at Profile with the duplicate dialog open. */
export const DuplicateBotPage = () => <BotSettingsPage intent="duplicate" />;
/** `/bots/$slug/delete`: the modal at Profile with the typed delete confirmation open. */
export const DeleteBotPage = () => <BotSettingsPage intent="delete" />;

function SectionNav(props: { readonly slug: string; readonly current: string; readonly pages: ReadonlyArray<SettingsPageEntry> }) {
  return (
    <div className="grid gap-0.5" data-testid="bot-settings-nav">
      {props.pages.map((page) => {
        const active = page.id === props.current;
        return (
          <Link
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-row-active font-medium text-strong shadow-row" : "text-foreground hover:bg-row-hover",
            )}
            data-section={page.id}
            data-testid="bot-settings-nav-item"
            key={page.id}
            params={{ slug: props.slug }}
            replace
            search={{ section: page.id }}
            to="/bots/$slug/edit"
          >
            <page.icon className={cn("size-4 shrink-0", active ? "text-strong" : "text-muted-foreground")} />
            {page.title}
          </Link>
        );
      })}
    </div>
  );
}

function SectionChips(props: { readonly slug: string; readonly current: string; readonly pages: ReadonlyArray<SettingsPageEntry> }) {
  const row = useRef<HTMLElement>(null);
  // The current chip in view (the later sections start off the 390px row).
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const nav = row.current;
      const chip = nav?.querySelector<HTMLElement>("[data-current]");
      if (nav && chip) nav.scrollLeft = chip.offsetLeft - (nav.clientWidth - chip.offsetWidth) / 2;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [props.current]);
  return (
    <nav aria-label="Bot settings sections" className="relative -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" data-testid="bot-settings-chips" ref={row}>
      {props.pages.map((page) => (
        <Link
          aria-current={page.id === props.current ? "page" : undefined}
          className={cn("inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm", page.id === props.current ? "bg-strong text-canvas" : "bg-control text-foreground active:bg-row-hover")}
          data-current={page.id === props.current || undefined}
          data-section={page.id}
          data-testid="bot-settings-nav-item"
          key={page.id}
          params={{ slug: props.slug }}
          replace
          search={{ section: page.id }}
          to="/bots/$slug/edit"
        >
          {page.title}
        </Link>
      ))}
    </nav>
  );
}

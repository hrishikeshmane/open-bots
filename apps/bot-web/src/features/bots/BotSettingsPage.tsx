/**
 * "{Name} settings" (shell design §5): a route modal over the Bot's chat at `/bots/$slug/edit` with
 * `?section=` (app/shell/appModal: opened cold it closes to the Bot's chat), on Settings' own frame
 * (../settings/SettingsNav: Grok's 820px modal, the pages down the left column under the Bot's
 * name, the page's title over the page; phones full screen with the chips). Its pages are the
 * registry's `botSettings` (Profile · Permissions · Apps · Computer · Routines · Helpers · Pages ·
 * Skills · Notifications),
 * each today's section component. Page links replace the entry, so Back and Esc close the
 * modal. `/bots/$slug/duplicate` and `/bots/$slug/delete` are the same modal at Profile with that
 * dialog open. What the Bot keeps has one door each (FLOW-WALK A8): Memory and Files are their own
 * pages, Chats the panel's Library, and their old `?section=` links land there.
 */
import { Link, Navigate, useParams, useRouter, useSearch } from "@tanstack/react-router";
import { memo, Suspense, useDeferredValue, useLayoutEffect, useMemo } from "react";

import { registry } from "..";
import { closeAppModal } from "../../app/shell/appModal";
import type { ShellSelection } from "../../app/shell/selection";
import { useComputerAvailable } from "../../connection/launcherComputer";
import { botName, useBotRecord } from "../../lib/bots";
import { requestPanelTab } from "../details/intents";
import { PageTitleContext } from "../details/ui";
import { SettingsModalFrame, type FrameLinkProps, type FrameTestIds } from "../settings/SettingsNav";
import { BotSettingsIntent, botSettingsSectionOf } from "./botSettings";
import { ProfileSection, type EditIntent } from "./EditBotPage";

const TEST_IDS: FrameTestIds = { nav: "bot-settings-nav", item: "bot-settings-nav-item", chips: "bot-settings-chips", page: "bot-settings" };

/**
 * One page's content. Memo: while the next page renders in the background, this one isn't drawn
 * again. Profile, the page it opens at, comes with this module: the window lands with its page and
 * Save bar in one commit (a lazy page suspends once even when loaded, and React then reveals it up
 * to 300 ms later). Another first page holds the whole modal until it loads (BotSettingsModal); a
 * page switch keeps the last page drawn meanwhile.
 */
const BotSettingsBody = memo(function BotSettingsBody(props: { readonly slug: string; readonly section: string; readonly pages: typeof registry.botSettings }) {
  const page = props.pages.find((entry) => entry.id === props.section) ?? null;
  const selection: ShellSelection = { kind: "bot", slug: props.slug };
  if (page === null) return null;
  const Page = page.id === "profile" ? ProfileSection : page.component;
  // The frame says the page's title: a section of the same name doesn't say it again (../details/ui PaneSection).
  return (
    <PageTitleContext value={page.title}>
      <Page key={`${props.slug}:${props.section}`} selection={selection} />
    </PageTitleContext>
  );
});

/** The panel's Library over the Bot's chat, for the old "{Name} settings › Chats" link ("All chats…"). */
function ChatsInLibrary(props: { readonly slug: string }) {
  const router = useRouter();
  useLayoutEffect(() => {
    requestPanelTab({ slug: props.slug, tab: "library" });
    closeAppModal(router);
  }, [router, props.slug]);
  return null;
}

export function BotSettingsPage(props: { readonly intent?: EditIntent }) {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const search = useSearch({ strict: false }) as { section?: string };
  if (!props.intent && search.section === "chats") return <ChatsInLibrary slug={slug} />;
  if (!props.intent && (search.section === "memory" || search.section === "files")) return <Navigate params={{ slug }} replace to={search.section === "memory" ? "/bots/$slug/memory" : "/bots/$slug/files"} />;
  return <BotSettingsModal intent={props.intent} slug={slug} section={search.section} />;
}

function BotSettingsModal(props: { readonly intent: EditIntent | undefined; readonly slug: string; readonly section: string | undefined }) {
  const { slug } = props;
  // Pages for what this install has (no Computer where Bots have none: v0.7 §0).
  const computer = useComputerAvailable(slug) !== false;
  const pages = useMemo(() => registry.botSettings.filter((page) => page.requires !== "computer" || computer), [computer]);
  const section = props.intent ? "profile" : botSettingsSectionOf(pages, props.section);
  // The page on screen trails the address (../settings/SettingsNav): the old page stays until the next has rendered.
  const shown = useDeferredValue(section);
  const { record } = useBotRecord(slug);
  const name = botName(record, slug);
  const link = useMemo(() => (id: string, linkProps: FrameLinkProps) => <Link {...linkProps} params={{ slug }} replace search={{ section: id }} to="/bots/$slug/edit" />, [slug]);
  return (
    <Suspense fallback={null}>
      <SettingsModalFrame current={section} label={`${name} settings`} link={link} navLabel={name} pages={pages} shown={shown} testIds={TEST_IDS}>
        <BotSettingsIntent value={props.intent ?? null}>
          <BotSettingsBody pages={pages} section={shown} slug={slug} />
        </BotSettingsIntent>
      </SettingsModalFrame>
    </Suspense>
  );
}

/** `/bots/$slug/duplicate`: the modal at Profile with the duplicate dialog open. */
export const DuplicateBotPage = () => <BotSettingsPage intent="duplicate" />;
/** `/bots/$slug/delete`: the modal at Profile with the delete dialog open. */
export const DeleteBotPage = () => <BotSettingsPage intent="delete" />;

/**
 * The Bot panel's sub-pages (shell design §4): one row's editor, one level deeper, under Back and
 * the page's title (app/shell/DetailsPane `DetailsPanelLead`). Each is today's editor, moved: the
 * parts of the edit form (features/bots/EditBotPage, saved through the one path), the permission
 * level and saved rules, the Bot's memory, chats and files, its apps with their receipts, and the
 * pages that used to be "{Name} settings" (Skills, Helpers, Pages, Computer, Notifications).
 * Nothing here saves anew.
 */
import { auditRow } from "@open-bots/bot-kit/connectors";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ComponentType } from "react";

import type { ShellSelection } from "../../app/shell/selection";
import { useBotAudit } from "../../lib/connectors";
import { ProfilePartPage, type ProfilePart } from "../bots/EditBotPage";
import { AppsDetails, formatAuditTime } from "../connectors/AppsDetails";
import { AppMark } from "../connectors/parts";
import { FilesSection } from "../files/FilesSection";
import { BotHelpersPage, BotPagesPage, BotSkillsPage } from "./abilityPages";
import { ChatsSection } from "./ChatsSection";
import { MemorySection } from "./MemorySection";
import { setPanelPlace, type PanelPageId } from "./panelNav";
import { LevelRadios, levelFailedText, useLevelChoice } from "./PermissionLevel";
import { RulesSection } from "./RulesSection";
import { BotComputerPage, BotUsagePage, useBotSafetyLine } from "./settingsPages";
import { PanelGroup, PanelRow } from "./ui";
import type { DetailsBot } from "./useDetailsBot";

export interface PanelPageProps {
  readonly bot: DetailsBot;
  readonly selection: ShellSelection;
  /** The page's Back (after any unsaved edits are answered for). */
  readonly back: () => void;
}

export const PANEL_PAGE_TITLES: Readonly<Record<PanelPageId, string>> = {
  profile: "Profile",
  instructions: "Instructions",
  memory: "Memory",
  skills: "Skills",
  helpers: "Helpers",
  pages: "Pages",
  permissions: "Permissions",
  rules: "Saved rules",
  folder: "Its folder",
  computer: "Computer",
  notifications: "Notifications",
  voice: "Read replies aloud",
  sidebar: "In the sidebar",
  model: "Model",
  apps: "Apps",
  chats: "Chats",
  files: "Files",
};

const part = (which: ProfilePart): ComponentType<PanelPageProps> =>
  function FormPart(props: PanelPageProps) {
    return <ProfilePartPage onCancel={props.back} part={which} slug={props.bot.slug} />;
  };

/** The three levels as radio rows, then the saved rules: what runs without asking, in one place. */
function PermissionsPage(props: PanelPageProps) {
  const choice = useLevelChoice(props.bot.slug);
  const { line } = useBotSafetyLine(props.bot.slug);
  const { level } = choice;
  return (
    <>
      {level === null ? null : (
        <PanelGroup hideLabel label="Permission level" testId="panel-permissions">
          <LevelRadios choice={{ ...choice, level }} />
        </PanelGroup>
      )}
      {choice.failed !== null ? (
        <p className="px-3.5 text-[13px] text-error-foreground" data-testid="bot-settings-level-error" role="alert">
          {levelFailedText(choice.failed)}
        </p>
      ) : null}
      {!choice.editable ? <p className="px-3.5 text-[13px] text-muted-foreground" data-testid="bot-settings-level-phone">Change this on your computer.</p> : null}
      <p className="px-3.5 text-[13px] text-muted-foreground" data-asks-first={line.asksFirst ? "" : undefined} data-testid="bot-settings-asks-first">
        {line.label} · {line.detail}
      </p>
      <RulesPage {...props} />
    </>
  );
}

/** The saved rules ("Always allow" on a card makes one), or the one line saying there are none. */
function RulesPage(props: PanelPageProps) {
  const { rules } = useBotSafetyLine(props.bot.slug);
  const empty = rules.status !== "off" && rules.status !== "error" && rules.view?.status === "ok" && rules.view.rules.length === 0;
  return (
    <>
      <RulesSection selection={props.selection} />
      {empty ? (
        <PanelGroup label="Saved rules" testId="rules-empty-group">
          <p className="px-3.5 py-3 text-[13px] text-muted-foreground" data-testid="rules-empty">
            No saved rules. "Always allow" on a card saves one, for exactly what the card showed.
          </p>
        </PanelGroup>
      ) : null}
    </>
  );
}

/** Where its files, memory and instructions live. Read-only: choosing another folder comes later. */
function FolderPage(props: PanelPageProps) {
  return (
    <PanelGroup hideLabel label="Its folder" testId="panel-folder">
      <div className="grid gap-1 px-3.5 py-3">
        <p className="text-[14px] text-foreground">Its own folder</p>
        <p className="font-mono text-[12px] break-all text-muted-foreground" data-testid="panel-folder-path">
          {props.bot.workspaceRoot}
        </p>
        <p className="text-[13px] text-muted-foreground">Its instructions, memory and the files it makes live here.</p>
      </div>
    </PanelGroup>
  );
}

/** Its memory (the panel's list), with the whole memory page one tap on. */
function MemoryPage(props: PanelPageProps) {
  return (
    <>
      <MemorySection selection={props.selection} variant="panel" />
      <Link className="mx-auto inline-flex min-h-9 items-center text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline max-md:min-h-11" data-testid="panel-memory-all" params={{ slug: props.bot.slug }} to="/bots/$slug/memory">
        Search and edit all of its memory
      </Link>
    </>
  );
}

/** Its apps (connectors' own page), then what it did through them lately. */
function AppsPage(props: PanelPageProps) {
  return (
    <>
      <AppsDetails selection={props.selection} variant="panel" />
      <Recent slug={props.bot.slug} />
    </>
  );
}

/** What it did through its apps lately (the connectors audit: its receipts), newest first. */
function Recent(props: { readonly slug: string }) {
  const navigate = useNavigate();
  const audit = useBotAudit(props.slug, 3, 30_000);
  const entries = "value" in audit ? (audit.value?.entries ?? []) : [];
  if (entries.length === 0) return null;
  const open = () => void navigate({ to: "/bots/$slug/apps/activity", params: { slug: props.slug } });
  return (
    <PanelGroup label="Recent" testId="details-recent">
      {entries.map((entry, index) => {
        const row = auditRow(entry, index);
        return (
          <PanelRow
            data-testid="recent-row"
            end={<span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">{formatAuditTime(row.at)}</span>}
            heading={`${row.app}: ${row.action}`}
            icon={<AppMark size={16} slug={row.appSlug ?? "other"} />}
            key={row.key}
            onClick={open}
            subtitle={<span className={row.tone === "bad" ? "text-error-foreground" : row.tone === "warning" ? "text-warning-foreground" : undefined}>{row.label}</span>}
          />
        );
      })}
    </PanelGroup>
  );
}

const section = (Section: ComponentType<{ readonly selection: ShellSelection; readonly variant?: "panel" }>): ComponentType<PanelPageProps> =>
  function SectionPage(props: PanelPageProps) {
    return <Section selection={props.selection} variant="panel" />;
  };

export const PANEL_PAGE_COMPONENTS: Readonly<Record<PanelPageId, ComponentType<PanelPageProps>>> = {
  profile: part("profile"),
  instructions: part("instructions"),
  model: part("model"),
  sidebar: part("sidebar"),
  voice: part("voice"),
  memory: MemoryPage,
  skills: section(BotSkillsPage),
  helpers: section(BotHelpersPage),
  pages: section(BotPagesPage),
  permissions: PermissionsPage,
  rules: RulesPage,
  folder: FolderPage,
  computer: section(BotComputerPage),
  notifications: section(BotUsagePage),
  apps: AppsPage,
  chats: section(ChatsSection),
  files: section(FilesSection),
};

/** Opens a sub-page of this Bot's panel. */
export const openPanelPage = (slug: string, tab: "details" | "advanced", page: PanelPageId) => setPanelPlace({ slug, tab, page, dialog: null });

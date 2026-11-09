import {
  CalendarIcon,
  CheckSquareIcon,
  CreditCardIcon,
  FileTextIcon,
  FolderIcon,
  GitBranchIcon,
  HashIcon,
  MailIcon,
  MessageCircleIcon,
  PlugIcon,
  SendIcon,
  type LucideIcon,
} from "lucide-react";

import { cn } from "../lib/utils";

/** The connector app as bot-kit describes it (`ConnectorApp`). */
export interface AppTileApp {
  readonly slug: string;
  readonly label: string;
  readonly icon: string;
}

const ICONS: Readonly<Record<string, LucideIcon>> = {
  mail: MailIcon,
  hash: HashIcon,
  calendar: CalendarIcon,
  "file-text": FileTextIcon,
  folder: FolderIcon,
  git: GitBranchIcon,
  "check-square": CheckSquareIcon,
  "credit-card": CreditCardIcon,
  send: SendIcon,
  message: MessageCircleIcon,
  plug: PlugIcon,
};

const TILE_BG: Readonly<Record<string, string>> = {
  gmail: "bg-app-gmail",
  google_mail: "bg-app-gmail",
  outlook: "bg-app-outlook",
  microsoft_outlook: "bg-app-outlook",
  slack: "bg-app-slack",
  discord: "bg-app-discord",
  teams: "bg-app-teams",
  microsoft_teams: "bg-app-teams",
  calendar: "bg-app-calendar",
  google_calendar: "bg-app-calendar",
  notion: "bg-app-notion",
  google_drive: "bg-app-drive",
  google_docs: "bg-app-calendar",
  github: "bg-app-github",
  gitlab: "bg-app-github",
  linear: "bg-app-linear",
  jira: "bg-app-jira",
  atlassian: "bg-app-jira",
  stripe: "bg-app-stripe",
};

export const appIcon = (icon: string): LucideIcon => ICONS[icon] ?? PlugIcon;

/** The app's monogram (its first letter or digit), for an app OpenBots has no logo of. */
export const appMonogram = (label: string): string => (label.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toLocaleUpperCase();

/**
 * An app's tile when the catalog has no logo for it: a neutral monogram on the app's own colour
 * (never a drawn copy of its logo). 14px in chips, 32 to 44 in the Connect apps grid and chat cards
 * (rounded by the caller).
 */
export function AppTile(props: { readonly app: AppTileApp; readonly size?: 14 | 16 | 20 | 32 | 40 | 44 | undefined; readonly className?: string | undefined }) {
  const size = props.size ?? 14;
  return (
    <span
      aria-hidden="true"
      className={cn("grid shrink-0 select-none place-items-center rounded-[4px] font-semibold leading-none text-app-tile-fg", TILE_BG[props.app.slug] ?? "bg-app-other", props.className)}
      data-icon="monogram"
      style={{ width: size, height: size, fontSize: Math.round(size * (size <= 16 ? 0.62 : 0.46)) }}
    >
      {appMonogram(props.app.label)}
    </span>
  );
}

/** The app pill in a card header (mockup `.app-chip`): tile plus name. */
export function AppChip(props: { readonly app: AppTileApp; readonly className?: string | undefined }) {
  return (
    <span
      className={cn(
        "inline-flex h-5.5 shrink-0 items-center gap-1.5 rounded-full border border-border ps-1 pe-2 text-[11.5px] font-medium text-muted-foreground",
        props.className,
      )}
    >
      <AppTile app={props.app} />
      {props.app.label}
    </span>
  );
}

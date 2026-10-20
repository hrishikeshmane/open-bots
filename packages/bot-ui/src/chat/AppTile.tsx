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
  stripe: "bg-app-stripe",
};

export const appIcon = (icon: string): LucideIcon => ICONS[icon] ?? PlugIcon;

/** The 14px brand tile (mockup `.tile`); 32 and 40 are the Connect apps grid's (calm-ui §1.7, rounded by the caller). */
export function AppTile(props: { readonly app: AppTileApp; readonly size?: 14 | 16 | 20 | 32 | 40 | undefined; readonly className?: string | undefined }) {
  const Icon = appIcon(props.app.icon);
  const size = props.size ?? 14;
  return (
    <span
      aria-hidden="true"
      className={cn("grid shrink-0 place-items-center rounded-[4px] text-app-tile-fg", TILE_BG[props.app.slug] ?? "bg-app-other", props.className)}
      style={{ width: size, height: size }}
    >
      <Icon className="size-[9px]" strokeWidth={2.4} style={size > 14 ? { width: size * 0.62, height: size * 0.62 } : undefined} />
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

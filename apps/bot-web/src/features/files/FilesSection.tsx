/**
 * Files in the details pane: the newest files the Bot made (out/) and what you sent it (inbox/),
 * three each, with a preview; "View all" opens the Files page.
 */
import { Link } from "@tanstack/react-router";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { useBotFiles, type FilesList } from "../../lib/files";
import { BlockHeading } from "../details/ui";
import { useSelectedBot } from "../details/useSelectedBot";
import { FileRows } from "./FileRows";
import { useIsPhoneCredential } from "../../connection/control";
import { LocalOnlyNote } from "../connection/LocalOnly";

function AreaList(props: { readonly slug: string; readonly area: "inbox" | "out"; readonly list: FilesList; readonly empty: string; readonly label: string }) {
  const { list } = props;
  if (list.status === "loading") return <p className="text-[13px] text-faint">Looking…</p>;
  if (list.status === "error") return <p className="text-xs text-error-foreground">{list.error}</p>;
  if (list.files.length === 0) return <p className="text-[13px] text-muted-foreground max-md:text-[15px]">{props.empty}</p>;
  return <FileRows area={props.area} files={list.files} label={props.label} limit={3} slug={props.slug} />;
}

function Files(props: { readonly slug: string; readonly name: string }) {
  const shell = useShell();
  const out = useBotFiles(props.slug, "out");
  // What you sent (inbox/) is listed and opened on the computer only (files.mjs FILE_ROUTE_SCOPES).
  const phone = useIsPhoneCredential();
  const inbox = useBotFiles(props.slug, "inbox", { enabled: !phone });
  // Quiet at rest (simplify §0): no files either way, no section; the chat's + and a reply's links make the first.
  const none = (list: FilesList) => list.status === "ready" && list.files.length === 0;
  if (none(out.list) && (phone || none(inbox.list))) return null;
  return (
    <div className="grid gap-3" data-testid="details-files">
      <div>
        <BlockHeading title="Files">
          <Link
            className="text-xs hover:text-foreground max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:text-[13px]"
            data-testid="files-view-all"
            onClick={() => {
              if (shell.mode !== "desktop") shell.setDetailsOpen(false);
            }}
            params={{ slug: props.slug }}
            to="/bots/$slug/files"
          >
            View all
          </Link>
        </BlockHeading>
        <p className="mb-1 text-[11.5px] text-faint max-md:text-[12.5px]">From {props.name}</p>
        <AreaList area="out" empty={`Nothing yet. Files ${props.name} makes for you show here.`} label={`Files from ${props.name}`} list={out.list} slug={props.slug} />
      </div>
      <div>
        <p className="mb-1 text-[11.5px] text-faint max-md:text-[12.5px]">You sent</p>
        {phone ? <LocalOnlyNote /> : <AreaList area="inbox" empty="Attach a file in the chat to send it." label="Files you sent" list={inbox.list} slug={props.slug} />}
      </div>
    </div>
  );
}

export function FilesSection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return null;
  return <Files name={state.bot.name} slug={state.bot.slug} />;
}

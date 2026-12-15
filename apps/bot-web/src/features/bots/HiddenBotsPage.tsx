/** `/bots/hidden`: the hidden Bots, with Show (a toast says it's back) and Edit. */
import type { BotRecord } from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { EyeIcon, PencilIcon } from "lucide-react";
import { useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { formatChord, KEY_HINT_CLASS } from "../../app/shell/shortcuts";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { botName } from "../../lib/bots/knownNames";
import { toast } from "../../lib/toast";
import { PILL } from "../settings/rows";
import { BotAvatar } from "./Avatar";
import { placeBot, useBotDirectory } from "../../lib/bots";
import { hiddenBots } from "./HiddenBots";
import { DirectoryGate } from "./parts";

/** A hidden Bot's second line: what it does, else its role, else none. */
export function hiddenBotLine(record: BotRecord): string | null {
  return record.spec?.description.trim() || record.spec?.label?.trim() || null;
}

function HiddenBotLine(props: { readonly record: BotRecord }) {
  const line = hiddenBotLine(props.record);
  return line === null ? null : (
    <div className="truncate text-12.5 text-muted-foreground max-md:text-14.5" data-testid="hidden-bot-line">
      {line}
    </div>
  );
}

export function HiddenBotsPage() {
  const directory = useBotDirectory();
  const shell = useShell();
  const hidden = hiddenBots(directory.records);
  const phone = useIsPhoneCredential();
  const [error, setError] = useState<string | null>(null);
  const show = async (record: BotRecord) => {
    const control = launcherControlClient();
    if (directory.environmentId === null || control === null) return;
    const result = await placeBot({ environmentId: directory.environmentId, control, record, placement: { hidden: false } });
    setError(result.ok ? null : result.error);
    if (result.ok) toast({ title: `${botName(record)} is back in the sidebar` });
  };
  return (
    <>
      <PageHeader noDetailsToggle subtitle="Hidden from the sidebar. Their routines keep running." title="Hidden Bots" />
      <PageBody narrow>
        <DirectoryGate directory={directory}>
          {error ? (
            <p className="mb-3 text-13 text-destructive-foreground" role="alert">
              {error}
            </p>
          ) : null}
          {hidden.length === 0 ? (
            directory.status === "loading" ? null : (
              // An empty list is a sentence in its place, with the way to fill it (grok-visual-gap §11).
              <p className="text-14 text-muted-foreground max-md:text-15" data-testid="hidden-bots-empty">
                {phone ? (
                  "No hidden Bots. Long-press a Bot on the home screen, then Hide."
                ) : (
                  <>
                    No hidden Bots. Hide one from its menu in the sidebar, or with Hide in the{" "}
                    {/* Inline in the line; under a finger (a narrow window, a phone on its side, a touch tablet) its padding makes a 44px tap without a taller line. */}
                    <button
                      className="font-medium text-foreground underline-offset-4 hover:underline touch:-mx-1.5 touch:-my-3.5 touch:inline-block touch:px-1.5 touch:py-3.5 touch:leading-4"
                      data-testid="hidden-bots-palette"
                      onClick={shell.openPalette}
                      type="button"
                    >
                      command palette
                    </button>
                    <span className={KEY_HINT_CLASS}> ({formatChord("mod+k")})</span>.
                  </>
                )}
              </p>
            )
          ) : (
            <ul className="grid gap-1" data-testid="hidden-bots-list">
              {hidden.map((record) => (
                <li
                  className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-row-hover max-md:grid-cols-[46px_minmax(0,1fr)_auto] max-md:px-1"
                  data-testid="hidden-bot-row"
                  key={record.slug}
                >
                  <BotAvatar color={record.spec?.avatar.color} shape={record.spec?.avatar.shape} size={36} />
                  <div className="min-w-0">
                    <div className="truncate text-13.5 font-medium text-strong max-md:text-16 max-md:font-semibold">{botName(record)}</div>
                    {/* What it does, else its role; never its folder's slug, which nobody reads (QA a-12). */}
                    <HiddenBotLine record={record} />
                  </div>
                  <div className="flex items-center gap-1">
                    <Button aria-label={`Edit ${botName(record)}`} className="touch:size-11" render={<Link params={{ slug: record.slug }} to="/bots/$slug/edit" />} size="icon-sm" variant="ghost">
                      <PencilIcon />
                    </Button>
                    <Button className={cn(PILL, "bg-control")} data-testid={`show-${record.slug}`} onClick={() => void show(record)} size="sm" variant="ghost">
                      <EyeIcon /> Show
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </DirectoryGate>
      </PageBody>
    </>
  );
}

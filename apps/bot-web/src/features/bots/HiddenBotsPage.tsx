/** `/bots/hidden`: the hidden Bots, with Show and Edit. */
import type { BotRecord } from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { Link } from "@tanstack/react-router";
import { EyeIcon, PencilIcon } from "lucide-react";
import { useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { formatChord, KEY_HINT_CLASS } from "../../app/shell/shortcuts";
import { launcherControlClient } from "../../connection/control";
import { PHONE_TAP } from "../connection/ui";
import { BotAvatar } from "./Avatar";
import { placeBot, useBotDirectory } from "../../lib/bots";
import { hiddenBots } from "./HiddenBots";
import { DirectoryGate, Notice } from "./parts";

export function HiddenBotsPage() {
  const directory = useBotDirectory();
  const hidden = hiddenBots(directory.records);
  const [error, setError] = useState<string | null>(null);
  const show = async (record: BotRecord) => {
    const control = launcherControlClient();
    if (directory.environmentId === null || control === null) return;
    const result = await placeBot({ environmentId: directory.environmentId, control, record, placement: { hidden: false } });
    setError(result.ok ? null : result.error);
  };
  return (
    <>
      <PageHeader noDetailsToggle subtitle="Off the roster; their routines keep running." title="Hidden Bots" />
      <PageBody narrow>
        <DirectoryGate directory={directory}>
          {error ? (
            <p className="mb-3 text-[13px] text-destructive-foreground" role="alert">
              {error}
            </p>
          ) : null}
          {hidden.length === 0 ? (
            directory.status === "loading" ? null : (
              <Notice testId="hidden-bots-empty" title="No hidden Bots">
                Hide a Bot from its settings or with Hide in the command palette<span className={KEY_HINT_CLASS}> ({formatChord("mod+k")})</span>; it shows up here.
              </Notice>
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
                    <div className="truncate text-[13.5px] font-medium text-strong max-md:text-[16px] max-md:font-semibold">{record.spec?.name}</div>
                    <div className="truncate text-[12.5px] text-muted-foreground max-md:text-[14.5px]">{record.spec?.description || record.slug}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button aria-label={`Edit ${record.spec?.name}`} className="max-md:size-11" render={<Link params={{ slug: record.slug }} to="/bots/$slug/edit" />} size="icon-sm" variant="ghost">
                      <PencilIcon />
                    </Button>
                    <Button className={PHONE_TAP} data-testid={`show-${record.slug}`} onClick={() => void show(record)} size="sm" variant="outline">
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

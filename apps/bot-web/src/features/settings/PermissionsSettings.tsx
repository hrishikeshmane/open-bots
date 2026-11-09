/**
 * Settings › Permissions (docs/design/permissions-v07.md): how much your Bots do without asking.
 * One default, each Bot's own choice under it, read from and saved to the launcher
 * (`GET`/`PUT /v1/permissions`). The saved rules list follows on the same page (RulesSettings).
 * Shown only with a paired launcher; a phone sees the levels but can't change them.
 */
import { PERMISSION_LEVEL_COPY, PERMISSION_LEVELS, type PermissionLevel } from "@open-bots/bot-kit/permissions";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { useMemo } from "react";

import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots/directory";
import { usePermissions } from "../../lib/permissions";
import { Row, SELECT, Section } from "./rows";

const DEFAULT_CHOICE = "default";
/** A Bot that follows the default says so: the level keeps one name, on the default's row above. */
const SAME_AS_DEFAULT = "Same as default";

function LevelSelect(props: {
  readonly label: string;
  readonly value: string;
  readonly testId: string;
  readonly disabled: boolean;
  /** "Same as default" as the first choice, for a Bot. */
  readonly offerDefault?: boolean;
  readonly onChange: (value: string) => void;
}) {
  const title = (value: string) => (value === DEFAULT_CHOICE ? SAME_AS_DEFAULT : (PERMISSION_LEVEL_COPY[value as PermissionLevel]?.line ?? value));
  return (
    <Select
      disabled={props.disabled}
      onValueChange={(next) => {
        if (typeof next === "string" && next !== props.value) props.onChange(next);
      }}
      value={props.value}
    >
      <SelectTrigger aria-label={props.label} className={SELECT} data-testid={props.testId} size="sm" variant="ghost">
        <SelectValue>{(current: string) => title(current)}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {props.offerDefault ? <SelectItem value={DEFAULT_CHOICE}>{SAME_AS_DEFAULT}</SelectItem> : null}
        {PERMISSION_LEVELS.map((level) => (
          <SelectItem key={level} value={level}>
            {PERMISSION_LEVEL_COPY[level].line}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function PermissionsSettings() {
  const control = useMemo(() => launcherControlClient(), []);
  const phone = useIsPhoneCredential();
  const directory = useBotDirectory();
  const bots = useMemo(
    () => directory.records.filter((record) => record.state !== null).map((record) => ({ slug: record.slug, name: typeof record.spec?.name === "string" && record.spec.name.trim() !== "" ? record.spec.name : record.slug })),
    [directory.records],
  );
  const { view, error, save } = usePermissions();
  if (control === null) return null;
  const locked = phone || view === null;
  return (
    <>
      <Section id="default-permissions" title="All Bots">
        <Row
          control={
            <LevelSelect
              disabled={locked}
              label="Default for your Bots"
              onChange={(next) => void save(control.permissions.setDefault(next as PermissionLevel))}
              testId="permissions-default"
              value={view?.defaultLevel ?? "important"}
            />
          }
          description={
            <span data-testid="permissions-default-summary">
              {view === null ? (error !== null ? `Couldn't read your permissions (${error}).` : "Reading…") : PERMISSION_LEVEL_COPY[view.defaultLevel].summary}
            </span>
          }
          testId="permissions-default-row"
          title="Default for your Bots"
        />
        {view !== null && error !== null ? (
          <p className="px-3 pb-3 text-xs text-error-foreground sm:px-4" data-testid="permissions-error">
            Couldn't save that ({error}).
          </p>
        ) : null}
      </Section>
      {bots.length > 0 ? (
        <Section id="bot-permissions" title="Each Bot">
          {bots.map((bot) => {
            const own = view !== null && Object.hasOwn(view.bots, bot.slug) ? view.bots[bot.slug]! : null;
            return (
              <Row
                control={
                  <LevelSelect
                    offerDefault
                    disabled={locked}
                    label={`Permissions for ${bot.name}`}
                    onChange={(next) => void save(control.permissions.setBot(bot.slug, next === DEFAULT_CHOICE ? null : (next as PermissionLevel)))}
                    testId={`permissions-bot-${bot.slug}`}
                    value={own ?? DEFAULT_CHOICE}
                  />
                }
                key={bot.slug}
                testId={`permissions-bot-row-${bot.slug}`}
                title={bot.name}
              />
            );
          })}
        </Section>
      ) : null}
    </>
  );
}

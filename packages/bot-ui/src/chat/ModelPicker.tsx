/**
 * The model picker (shell design §5): one popover anchored under the Model row's value pill.
 *
 *   search      focused on open; typing ranks every provider's models together (T3's
 *               `rankModelPickerSearch`, through the adapter) and shows the matches in one list
 *   current     the chosen model in a filled row, "{Bot}'s model", and its effort menu ("Default
 *               effort" first) when the model has reasoning levels
 *   providers   one group per provider that can run Bots here: a few models, then "N more models";
 *               a provider found here but not signed in shows one Sign in row instead
 *   not set up  providers OpenBots knows but this computer lacks: one Set up row each
 *   footer      "Apply to" This Bot / Every Bot, when the host offers both (reset each open)
 *
 * Every row is a combobox item, so arrows, Enter and Escape work from the search field as in T3's
 * picker (ModelPickerContent: an inline Combobox with `filter={null}` over our own ranked keys).
 * Props only: bot-web's BotModelPicker decides what is offered and writes the choice.
 */
import { rankModelPickerSearch } from "@open-bots/t3-adapter/client-runtime/model-search";
import { ChevronDownIcon } from "lucide-react";
import { useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";

import { Button } from "../components/button";
import { Combobox, ComboboxEmpty, ComboboxItem, ComboboxList, ComboboxSearchInput } from "../components/combobox";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../components/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/popover";
import { Toggle, ToggleGroup } from "../components/toggle-group";
import { cn } from "../lib/utils";
import { ModelListRow, modelPickerModelKey, parseModelPickerModelKey, PICKER_ROW } from "./ModelListRow";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

export interface ModelPickerModel {
  readonly slug: string;
  readonly name: string;
  /** A short hint after the name ("lightest", "on your plan"), or null. */
  readonly hint?: string | null;
}

export type ModelPickerGroup =
  | {
      readonly kind: "ready";
      readonly key: string;
      readonly instanceId: string;
      readonly driver: string;
      readonly label: string;
      /** "signed in", "for testing"… after the provider's name. */
      readonly state: string;
      readonly models: ReadonlyArray<ModelPickerModel>;
    }
  | {
      /** Found on this computer, not signed in: one row with a Sign in pill. */
      readonly kind: "sign-in";
      readonly key: string;
      readonly driver: string;
      readonly label: string;
      readonly state: string;
      readonly line: string;
      readonly detail: string;
    }
  | {
      /** Not set up here: one row with a Set up pill. */
      readonly kind: "set-up";
      readonly key: string;
      readonly driver: string;
      readonly label: string;
      readonly detail: string;
    };

export type ModelPickerScope = "bot" | "every";

export interface ModelPickerEffort {
  readonly levels: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  /** The chosen level, or null for Default (nothing is sent; the provider decides). */
  readonly value: string | null;
  readonly onChange: (level: string | null) => void;
}

export interface ModelPickerProps {
  /** The value pill that opens it (rendered through the popover's trigger). */
  readonly trigger: ReactElement;
  readonly value: { readonly instanceId: string; readonly model: string } | null;
  /** The filled row at the top: the chosen model and whose it is ("Chief of Staff's model"). */
  readonly current: { readonly name: string; readonly driver: string; readonly providerLabel: string; readonly caption: string } | null;
  /** The current model's effort menu, or null when it has no reasoning levels. */
  readonly effort: ModelPickerEffort | null;
  readonly groups: ReadonlyArray<ModelPickerGroup>;
  readonly onPick: (choice: { readonly instanceId: string; readonly model: string }, scope: ModelPickerScope) => void;
  /** Sign in or Set up on a group. */
  readonly onAction: (group: Extract<ModelPickerGroup, { kind: "sign-in" | "set-up" }>) => void;
  /** Show the This Bot / Every Bot footer. */
  readonly scopes?: boolean;
  /** One line over the footer (a confirmation the host asks for), or null. */
  readonly notice?: ReactNode;
  /** Keep the popover open after a pick (the host shows `notice` first). */
  readonly holdOpen?: boolean;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** Models shown per provider before "N more models". */
  readonly suggestions?: number;
  readonly testId?: string;
}

const actionKey = (key: string) => `action:${key}`;
const moreKey = (key: string) => `more:${key}`;

/** The first `count` models with the chosen one among them (it replaces the last when it is further down). */
export function suggestedModels<M extends { readonly slug: string }>(models: ReadonlyArray<M>, chosen: string | null, count: number): ReadonlyArray<M> {
  const head = models.slice(0, count);
  if (chosen === null || head.some((model) => model.slug === chosen)) return head;
  const picked = models.find((model) => model.slug === chosen);
  return picked ? [...head.slice(0, Math.max(0, count - 1)), picked] : head;
}

interface Row {
  readonly key: string;
  readonly node: (index: number) => ReactNode;
}

interface Section {
  readonly key: string;
  readonly header: ReactNode | null;
  readonly rows: ReadonlyArray<Row>;
}

function GroupHeader(props: { readonly driver: string; readonly label: string; readonly state?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground" data-testid="model-picker-group">
      <ProviderInstanceIcon className="size-4" displayName={props.label} driverKind={props.driver} iconClassName="size-4" />
      <span className="truncate">{props.label}</span>
      {props.state ? <span className="shrink-0 truncate font-normal text-faint">· {props.state}</span> : null}
    </div>
  );
}

function ActionRow(props: { readonly index: number; readonly value: string; readonly title: string; readonly detail: string; readonly action: string; readonly icon?: ReactNode; readonly testId: string }) {
  return (
    <ComboboxItem className={cn(PICKER_ROW, "min-h-11 gap-3 py-1.5", props.icon ? "" : "ps-[38px]")} data-testid={props.testId} hideIndicator index={props.index} selectedFill={false} value={props.value}>
      {props.icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm leading-snug">{props.title}</span>
        <span className="truncate text-xs text-muted-foreground">{props.detail}</span>
      </span>
      {/* The row is the button; the pill says what Enter or a tap does. */}
      <span aria-hidden className="inline-flex h-7 shrink-0 items-center rounded-full bg-pill px-3 text-xs font-medium text-foreground group-data-highlighted:bg-pill-hover">
        {props.action}
      </span>
    </ComboboxItem>
  );
}

function EffortMenu(props: { readonly effort: ModelPickerEffort }) {
  const { effort } = props;
  const label = effort.levels.find((level) => level.id === effort.value)?.label;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button className="h-7 shrink-0 gap-1 rounded-full bg-pill px-2.5 text-xs font-medium text-muted-foreground hover:bg-pill-hover hover:text-foreground" data-testid="model-picker-effort" size="xs" variant="ghost" />
        }
      >
        {label ? `${label} effort` : "Default effort"}
        <ChevronDownIcon aria-hidden className="size-3.5" />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-40">
        <MenuRadioGroup onValueChange={(value) => effort.onChange(value === "default" ? null : String(value))} value={effort.value ?? "default"}>
          <MenuRadioItem data-testid="model-picker-effort-default" value="default">
            Default
          </MenuRadioItem>
          {effort.levels.map((level) => (
            <MenuRadioItem data-testid={`model-picker-effort-${level.id}`} key={level.id} value={level.id}>
              {level.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

export function ModelPicker(props: ModelPickerProps) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = props.open ?? ownOpen;
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [scope, setScope] = useState<ModelPickerScope>("bot");
  const searchRef = useRef<HTMLInputElement | null>(null);
  const suggestions = props.suggestions ?? 3;
  const chosenKey = props.value ? modelPickerModelKey(props.value.instanceId, props.value.model) : null;

  const setOpen = (next: boolean) => {
    if (next) {
      // Each open starts fresh: no query, folded groups, This Bot (§5).
      setQuery("");
      setExpanded(new Set());
      setScope("bot");
    }
    setOwnOpen(next);
    props.onOpenChange?.(next);
  };

  const sections = useMemo((): ReadonlyArray<Section> => {
    const trimmed = query.trim();
    const ready = props.groups.filter((group) => group.kind === "ready");
    const others = props.groups.filter((group) => group.kind !== "ready");
    const actionRow = (group: Extract<ModelPickerGroup, { kind: "sign-in" | "set-up" }>, withIcon: boolean): Row => ({
      key: actionKey(group.key),
      node: (index) =>
        group.kind === "sign-in" ? (
          <ActionRow action="Sign in" detail={group.detail} index={index} key={group.key} testId="model-picker-sign-in" title={group.line} value={actionKey(group.key)} />
        ) : (
          <ActionRow
            action="Set up"
            detail={group.detail}
            icon={withIcon ? <ProviderInstanceIcon className="size-4" displayName={group.label} driverKind={group.driver} iconClassName="size-4" /> : undefined}
            index={index}
            key={group.key}
            testId="model-picker-set-up"
            title={group.label}
            value={actionKey(group.key)}
          />
        ),
    });
    if (trimmed !== "") {
      // Typing ranks every provider's models together, as T3's picker does.
      const all = ready.flatMap((group) => group.models.map((model) => ({ group, model })));
      const ranked = rankModelPickerSearch(all, trimmed, ({ group, model }) => ({ driverKind: group.driver, providerDisplayName: group.label, name: model.name, slug: model.slug }));
      const lower = trimmed.toLowerCase();
      const matchingOthers = others.filter((group) => group.label.toLowerCase().includes(lower));
      return [
        {
          key: "results",
          header: null,
          rows: ranked.map(({ group, model }) => ({
            key: modelPickerModelKey(group.instanceId, model.slug),
            node: (index) => (
              <ModelListRow
                driverKind={group.driver}
                hint={model.hint}
                index={index}
                instanceId={group.instanceId}
                isSelected={modelPickerModelKey(group.instanceId, model.slug) === chosenKey}
                key={`${group.instanceId}:${model.slug}`}
                name={model.name}
                providerDisplayName={group.label}
                showProviderIcon
                slug={model.slug}
              />
            ),
          })),
        },
        ...(matchingOthers.length > 0 ? [{ key: "others", header: null, rows: matchingOthers.map((group) => actionRow(group, true)) }] : []),
      ];
    }
    const providerSections = props.groups
      .filter((group) => group.kind !== "set-up")
      .map((group): Section => {
        if (group.kind !== "ready") return { key: group.key, header: <GroupHeader driver={group.driver} label={group.label} state={group.state} />, rows: [actionRow(group, false)] };
        const open = expanded.has(group.key);
        const chosen = props.value?.instanceId === group.instanceId ? props.value.model : null;
        const shown = open ? group.models : suggestedModels(group.models, chosen, suggestions);
        const hidden = group.models.length - shown.length;
        const rows: Array<Row> = shown.map((model) => ({
          key: modelPickerModelKey(group.instanceId, model.slug),
          node: (index) => (
            <ModelListRow
              driverKind={group.driver}
              hint={model.hint}
              index={index}
              instanceId={group.instanceId}
              isSelected={modelPickerModelKey(group.instanceId, model.slug) === chosenKey}
              key={model.slug}
              name={model.name}
              providerDisplayName={group.label}
              showProviderIcon={false}
              slug={model.slug}
            />
          ),
        }));
        if (hidden > 0) {
          rows.push({
            key: moreKey(group.key),
            node: (index) => (
              <ComboboxItem className={cn(PICKER_ROW, "ps-[38px] text-muted-foreground")} data-testid="model-picker-more" hideIndicator index={index} key="more" selectedFill={false} value={moreKey(group.key)}>
                <span className="min-w-0 flex-1 truncate text-[13px]">{hidden === 1 ? "1 more model" : `${hidden} more models`}</span>
                <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
              </ComboboxItem>
            ),
          });
        }
        return { key: group.key, header: <GroupHeader driver={group.driver} label={group.label} state={group.state} />, rows };
      });
    const setUp = props.groups.filter((group) => group.kind === "set-up");
    return [
      ...providerSections,
      ...(setUp.length > 0
        ? [{ key: "set-up", header: <div className="mt-2 border-t border-border-soft px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground">Not set up</div>, rows: setUp.map((group) => actionRow(group, true)) }]
        : []),
    ];
  }, [props.groups, props.value, query, expanded, chosenKey, suggestions]);

  const keys = sections.flatMap((section) => section.rows.map((row) => row.key));
  let index = 0;

  const choose = (key: string) => {
    const model = parseModelPickerModelKey(key);
    if (model) {
      props.onPick({ instanceId: model.instanceId, model: model.slug }, props.scopes ? scope : "bot");
      if (!props.holdOpen) setOpen(false);
      return;
    }
    if (key.startsWith("more:")) {
      const group = key.slice("more:".length);
      setExpanded((current) => new Set([...current, group]));
      // Keep typing and arrows in the search field after the list grows.
      queueMicrotask(() => searchRef.current?.focus());
      return;
    }
    if (key.startsWith("action:")) {
      const group = props.groups.find((candidate) => actionKey(candidate.key) === key);
      if (group && group.kind !== "ready") {
        setOpen(false);
        props.onAction(group);
      }
    }
  };

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger data-testid={props.testId} render={props.trigger} />
      <PopoverPopup
        align="end"
        className="w-[min(340px,calc(100vw-24px))] max-h-[min(560px,var(--available-height))] rounded-popover bg-popover shadow-popover [backdrop-filter:none] before:hidden"
        data-testid="model-picker"
        initialFocus={searchRef}
        padding="none"
        side="bottom"
        sideOffset={6}
      >
        <Combobox<string>
          autoHighlight
          filter={null}
          filteredItems={keys}
          inline
          items={keys}
          onValueChange={(value) => {
            if (typeof value === "string") choose(value);
          }}
          open
          value={chosenKey}
        >
          <div className="flex max-h-[min(560px,var(--available-height))] min-h-0 flex-col">
            <ComboboxSearchInput
              aria-label="Search models"
              data-testid="model-picker-search"
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder="Search models"
              ref={searchRef}
              value={query}
            />
            {props.current && query.trim() === "" ? (
              <div className="mx-2 mt-2 flex min-w-0 items-center gap-3 rounded-row bg-group px-3 py-2" data-testid="model-picker-current">
                <ProviderInstanceIcon className="size-4" displayName={props.current.providerLabel} driverKind={props.current.driver} iconClassName="size-4" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium" title={props.current.name}>{props.current.name}</span>
                  <span className="block truncate text-xs text-muted-foreground" title={props.current.caption}>{props.current.caption}</span>
                </span>
                {props.effort ? <EffortMenu effort={props.effort} /> : null}
              </div>
            ) : null}
            <ComboboxList className="pb-1" scrollAreaClassName="min-h-0 flex-1 max-h-[min(320px,calc(var(--available-height)-240px))]">
              {sections.map((section) => (
                <div key={section.key} role="presentation">
                  {section.header}
                  {section.rows.map((row) => row.node(index++))}
                </div>
              ))}
            </ComboboxList>
            {keys.length === 0 ? <ComboboxEmpty className="px-3 py-6 text-sm text-muted-foreground">No model matches “{query.trim()}”.</ComboboxEmpty> : null}
            {props.notice ? <div className="border-t border-border-soft px-3 py-2.5 text-[13px]" data-testid="model-picker-notice">{props.notice}</div> : null}
            {/* A confirmation takes the footer's place: the scope is already chosen. */}
            {props.scopes && !props.notice ? (
              <div className="flex shrink-0 flex-col gap-1.5 border-t border-border-soft px-3 pt-2.5 pb-3" data-testid="model-picker-scope">
                <span className="text-xs text-muted-foreground">Apply to</span>
                <ToggleGroup
                  aria-label="Apply to"
                  className="grid w-full grid-cols-2"
                  onValueChange={(value) => {
                    const next = value[0];
                    if (next === "bot" || next === "every") setScope(next);
                  }}
                  value={[scope]}
                >
                  <Toggle data-testid="model-picker-scope-bot" value="bot">
                    This Bot
                  </Toggle>
                  <Toggle data-testid="model-picker-scope-every" value="every">
                    Every Bot
                  </Toggle>
                </ToggleGroup>
              </div>
            ) : null}
          </div>
        </Combobox>
      </PopoverPopup>
    </Popover>
  );
}

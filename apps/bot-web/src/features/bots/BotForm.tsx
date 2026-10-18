/**
 * The create and edit form: identity, persona, runtime (provider/model, Supervised locked) and
 * roster placement. Controlled; the page owns the draft and saving. Dense and keyboard-first:
 * every control is a native input or a radio row with arrow keys, ⌘↩ saves (the page binds it).
 */
import type { BotDraft, DraftIssues } from "@open-bots/bot-kit/bots";
import { SECTION_MAX, TAG_MAX } from "@open-bots/bot-kit/domain";
import { modelCostHints } from "@open-bots/bot-kit/prefs";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { Input } from "@open-bots/bot-ui/components/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { Textarea } from "@open-bots/bot-ui/components/textarea";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ChevronRightIcon, InfoIcon, LockIcon } from "lucide-react";
import { useId, type ReactNode } from "react";

import { PHONE_HIT, PHONE_INPUT, PHONE_SELECT } from "../connection/ui";
import { AvatarButton, AvatarPicker, BotAvatar } from "./Avatar";
import type { ProviderChoice } from "./providers";

/** A titled block, like the mockup's details blocks (`.blk-h` + content). */
export function FormSection(props: { readonly title: string; readonly aside?: ReactNode; readonly children: ReactNode; readonly className?: string; readonly testId?: string }) {
  return (
    <section className={cn("grid min-w-0 grid-cols-1 grid-rows-[auto_1fr] gap-2", props.className)} data-testid={props.testId}>
      <div className="flex items-center px-1 text-xs font-medium text-faint max-md:text-[13px]">
        <h2>{props.title}</h2>
        {props.aside ? <div className="ms-auto font-normal text-muted-foreground">{props.aside}</div> : null}
      </div>
      <div className="grid min-w-0 grid-cols-1 content-start gap-4 rounded-xl border border-border-soft bg-surface p-4 shadow-card">{props.children}</div>
    </section>
  );
}

export function Field(props: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  readonly children: (id: string) => ReactNode;
  readonly className?: string;
  readonly trailing?: ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn("grid content-start gap-1.5", props.className)}>
      <div className="flex items-baseline gap-2">
        <label className="text-[13px] font-medium text-strong max-md:text-[15px]" htmlFor={id}>
          {props.label}
        </label>
        {props.trailing ? <span className="ms-auto text-xs text-faint">{props.trailing}</span> : null}
      </div>
      {props.children(id)}
      {props.error ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          {props.error}
        </p>
      ) : props.hint ? (
        <p className="text-xs text-muted-foreground">{props.hint}</p>
      ) : null}
    </div>
  );
}

const FileTag = (props: { readonly children: ReactNode }) => <code className="font-mono text-[11px] text-faint">{props.children}</code>;

export function BotForm(props: {
  readonly draft: BotDraft;
  readonly onChange: (patch: Partial<BotDraft>) => void;
  readonly issues: DraftIssues;
  readonly providers: ReadonlyArray<ProviderChoice>;
  /** Listed after them, disabled: instances Bots can't use yet (Codex). */
  readonly comingLater?: ReadonlyArray<ProviderChoice>;
  readonly sections: ReadonlyArray<string>;
  readonly autoFocusName?: boolean;
  /** Why the model is what it is (the create form's fallback from the Settings default), or null. */
  readonly modelNote?: string | null;
  /** Under the name: another Bot already has it (a hint, not an error). */
  readonly nameHint?: ReactNode;
  /** Under the section, instead of its usual hint (Edit: a stored section was shortened). */
  readonly sectionHint?: ReactNode;
  /** The models that completed a turn here (usage `provenModels`), or null while unknown: the hints' plan wording. */
  readonly provenModels?: ReadonlySet<string> | null;
  /** Create: the short form, everything else under "More options" (simplify-v04 change 8). */
  readonly fold?: boolean;
  /** Extra blocks at the end of "More options" (the create page's First chat). */
  readonly moreOptions?: ReactNode;
}) {
  const { draft, onChange, issues } = props;
  const provider = props.providers.find((choice) => choice.instanceId === draft.model.instanceId);
  const sectionsId = useId();
  const providerItems = props.providers.map((choice) => ({ value: choice.instanceId, label: choice.label }));
  // Keep the current model selectable even when the server no longer lists it.
  const models = provider?.models ?? [];
  const hints = modelCostHints(models, { proven: props.provenModels ?? null });
  const modelItems = [
    ...models.map((model) => ({ value: model.slug, label: model.name, hint: hints.get(model.slug) ?? null })),
    ...(models.some((model) => model.slug === draft.model.model) || !draft.model.model ? [] : [{ value: draft.model.model, label: draft.model.model, hint: null }]),
  ];

  const nameField = (
    <Field error={issues.name} hint={props.nameHint} label="Name">
      {(id) => (
        <Input
          aria-invalid={issues.name ? true : undefined}
          autoFocus={props.autoFocusName}
          className={PHONE_INPUT}
          data-testid="bot-name"
          id={id}
          maxLength={80}
          onChange={(event) => onChange({ name: event.currentTarget.value })}
          placeholder="Travel Planner"
          value={draft.name}
        />
      )}
    </Field>
  );
  const roleField = (
    <Field error={issues.role} hint="Under the name; shared in exports." label="Role">
      {(id) => (
        <Input
          aria-invalid={issues.role ? true : undefined}
          className={PHONE_INPUT}
          data-testid="bot-role"
          id={id}
          maxLength={24}
          onChange={(event) => onChange({ role: event.currentTarget.value })}
          placeholder="Trip planning"
          value={draft.role}
        />
      )}
    </Field>
  );
  const descriptionField = (
    <Field error={issues.description} hint="One or two lines on the Bot's profile." label="What it does">
      {(id) => (
        <Textarea
          aria-invalid={issues.description ? true : undefined}
          data-testid="bot-description"
          id={id}
          maxLength={400}
          onChange={(event) => onChange({ description: event.currentTarget.value })}
          placeholder="Plans trips end to end and keeps the itinerary current."
          rows={2}
          size="sm"
          value={draft.description}
        />
      )}
    </Field>
  );
  const providerField = (
    <Field error={issues.model} label="Provider">
      {(id) => (
        <Select
          items={providerItems}
          onValueChange={(value: string | null) => {
            const next = props.providers.find((choice) => choice.instanceId === value);
            if (!next) return;
            const model = (next.models.find((candidate) => candidate.isDefault) ?? next.models[0])?.slug ?? "default";
            onChange({ model: { instanceId: next.instanceId, model } });
          }}
          value={draft.model.instanceId || null}
        >
          <SelectTrigger className={PHONE_SELECT} data-testid="bot-provider" id={id}>
            <SelectValue placeholder="No provider" />
          </SelectTrigger>
          <SelectPopup>
            {props.providers.map((choice) => (
              <SelectItem key={choice.instanceId} value={choice.instanceId}>
                <span className="flex min-w-0 items-center gap-2">
                  {choice.label}
                  {choice.note ? <span className="truncate text-xs text-muted-foreground">{choice.note}</span> : null}
                </span>
              </SelectItem>
            ))}
            {(props.comingLater ?? []).map((choice) => (
              <SelectItem data-testid="provider-later" disabled key={choice.instanceId} value={`later:${choice.instanceId}`}>
                <span className="flex min-w-0 flex-col">
                  <span>{choice.label}</span>
                  <span className="text-xs text-muted-foreground">{choice.note}</span>
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      )}
    </Field>
  );
  const modelField = (
    <Field label="Model">
      {(id) => (
        <Select items={modelItems} onValueChange={(value: string | null) => value && onChange({ model: { ...draft.model, model: value } })} value={draft.model.model || null}>
          <SelectTrigger className={PHONE_SELECT} data-instance={draft.model.instanceId || undefined} data-testid="bot-model" disabled={modelItems.length === 0} id={id}>
            <SelectValue placeholder="Default" />
          </SelectTrigger>
          <SelectPopup>
            {modelItems.map((model) => (
              <SelectItem key={model.value} value={model.value}>
                <span className="flex min-w-0 items-baseline gap-2">
                  {model.label}
                  {model.hint ? <span className="truncate text-xs text-muted-foreground" data-testid="model-cost-hint">{model.hint}</span> : null}
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      )}
    </Field>
  );
  const modelNotes = (
    <>
      {props.modelNote ? (
        <p className="flex items-start gap-2 text-xs text-muted-foreground max-md:text-[13px]" data-testid="bot-model-note">
          <InfoIcon className="mt-px size-3.5 shrink-0" />
          <span>{props.modelNote}</span>
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground max-md:text-[13px]" data-testid="bot-routines-model">
        Its routines run on this model too, so each run costs what a turn on it does.
      </p>
      {/* One line, one vocabulary (simplify-v04 change 3): "Asks first" in headers, "asks before it acts" in sentences. */}
      <p className="flex items-start gap-2 text-xs text-muted-foreground max-md:text-[13px]" data-testid="bot-runtime-mode">
        <LockIcon className="mt-px size-3.5 shrink-0" />
        <span>It asks before it acts: anything that changes something waits for your approval.</span>
      </p>
    </>
  );
  const persona = (
    <FormSection aside={<span className="text-faint">Read-only to the Bot</span>} title="Persona">
      <Field
        error={issues.rules}
        hint="Standing orders and red lines. Saved changes apply from the Bot's next turn."
        label="Operating rules"
        trailing={<FileTag>AGENTS.md</FileTag>}
      >
        {(id) => (
          <Textarea
            aria-invalid={issues.rules ? true : undefined}
            // No font size on the persona fields: the Textarea's own (16px on phones, 14px from
            // sm) keeps iOS from zooming in; a smaller one here won on phones (B2).
            className="font-mono"
            data-testid="bot-rules"
            id={id}
            onChange={(event) => onChange({ rules: event.currentTarget.value })}
            rows={7}
            value={draft.rules}
          />
        )}
      </Field>
      <Field error={issues.soul} hint="Voice, values and boundaries." label="Soul" trailing={<FileTag>SOUL.md</FileTag>}>
        {(id) => (
          <Textarea
            aria-invalid={issues.soul ? true : undefined}
            className="font-mono"
            data-testid="bot-soul"
            id={id}
            onChange={(event) => onChange({ soul: event.currentTarget.value })}
            placeholder="Calm, brief, candid."
            rows={3}
            value={draft.soul}
          />
        )}
      </Field>
    </FormSection>
  );
  const roster = (
    <FormSection title="Roster">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field error={issues.section} hint={props.sectionHint ?? "Groups Bots in the sidebar."} label="Section">
          {(id) => (
            <>
              <Input
                aria-invalid={issues.section ? true : undefined}
                className={PHONE_INPUT}
                data-testid="bot-section"
                id={id}
                list={sectionsId}
                maxLength={SECTION_MAX}
                onChange={(event) => onChange({ section: event.currentTarget.value })}
                placeholder="Daily"
                value={draft.section}
              />
              <datalist id={sectionsId}>
                {props.sections.map((section) => (
                  <option key={section} value={section} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field error={issues.tag} hint="A chip by the name in your roster. Never exported." label="Tag">
          {(id) => (
            <Input
              aria-invalid={issues.tag ? true : undefined}
              className={PHONE_INPUT}
              data-testid="bot-tag"
              id={id}
              maxLength={TAG_MAX}
              onChange={(event) => onChange({ tag: event.currentTarget.value })}
              placeholder="Kyoto, Nov"
              value={draft.tag}
            />
          )}
        </Field>
      </div>
      <label className="flex items-center gap-3 text-[13px] max-md:min-h-11 max-md:text-[15px]">
        <Switch checked={draft.pinned} className={PHONE_HIT} data-testid="bot-pinned" onCheckedChange={(checked) => onChange({ pinned: checked })} />
        <span className="font-medium text-strong">Pinned</span>
        <span className="text-muted-foreground">Keeps it at the top of the roster.</span>
      </label>
    </FormSection>
  );

  if (props.fold) {
    // Create (simplify-v04 change 8): name, what it does, one avatar button and the model; the rest under More options.
    const showProvider = props.providers.length > 1;
    return (
      <div className="grid gap-6" data-testid="bot-form">
        <FormSection title="Identity">
          <div className="flex items-start gap-3">
            <AvatarButton avatar={draft.avatar} onChange={(avatar) => onChange({ avatar: { ...draft.avatar, ...avatar } })} />
            <div className="grid min-w-0 flex-1 gap-3">
              {nameField}
              {descriptionField}
            </div>
          </div>
          {issues.avatar ? <p className="text-xs text-destructive-foreground" role="alert">{issues.avatar}</p> : null}
          {modelField}
          {modelNotes}
        </FormSection>
        <Collapsible data-testid="more-options">
          <CollapsibleTrigger
            className="flex min-h-9 items-center gap-1.5 rounded-md px-1 text-[13px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 max-md:text-[15px] [&[data-panel-open]>svg]:rotate-90"
            data-testid="more-options-toggle"
          >
            <ChevronRightIcon className="size-3.5 transition-transform motion-reduce:transition-none" />
            More options
            <span className="font-normal text-faint">Role, persona{showProvider ? ", provider" : ""}, roster{props.moreOptions ? ", first chat" : ""}</span>
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <div className="grid gap-6 pt-4">
              <FormSection title="Role">
                {roleField}
              </FormSection>
              {persona}
              {showProvider ? (
                <FormSection title="Provider">
                  {providerField}
                </FormSection>
              ) : null}
              {roster}
              {props.moreOptions}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      </div>
    );
  }

  return (
    <div className="grid gap-6" data-testid="bot-form">
      <FormSection title="Identity">
        <div className="flex items-start gap-4">
          {/* Phones give the fields the full width; the picker below shows the choice. */}
          <div className="grid size-16 shrink-0 place-items-center rounded-2xl bg-control max-sm:hidden">
            <BotAvatar color={draft.avatar.color} shape={draft.avatar.shape} size={48} />
          </div>
          <div className="grid min-w-0 flex-1 gap-3">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]">
              {nameField}
              {roleField}
            </div>
            {descriptionField}
          </div>
        </div>
        <Field error={issues.avatar} label="Avatar">
          {() => <AvatarPicker color={draft.avatar.color} onChange={(avatar) => onChange({ avatar: { ...draft.avatar, ...avatar } })} shape={draft.avatar.shape} />}
        </Field>
      </FormSection>

      {persona}

      <FormSection title="Runs on">
        <div className="grid gap-3 sm:grid-cols-2">
          {providerField}
          {modelField}
        </div>
        {modelNotes}
      </FormSection>

      {roster}
    </div>
  );
}

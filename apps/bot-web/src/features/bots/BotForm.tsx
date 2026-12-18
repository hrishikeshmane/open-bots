/**
 * The create and edit form: identity, persona, runtime (provider/model, Supervised locked) and
 * roster placement. Controlled; the page owns the draft and saving. Dense and keyboard-first:
 * every control is a native input or a radio row with arrow keys, ⌘↩ saves (the page binds it).
 */
import type { BotDraft, DraftIssues } from "@open-bots/bot-kit/bots";
import { DESCRIPTION_MAX, NAME_MAX, PERSONA_MAX, SECTION_MAX, TAG_MAX } from "@open-bots/bot-kit/domain";
import { modelCostHints, movedBotModel, withDefaultEffort } from "@open-bots/bot-kit/prefs";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { Input } from "@open-bots/bot-ui/components/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { SettingsRow, SettingsSection } from "@open-bots/bot-ui/components/settingsLayout";
import { Textarea } from "@open-bots/bot-ui/components/textarea";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { levelOf, PERMISSION_LEVEL_COPY } from "@open-bots/bot-kit/permissions";
import { ChevronRightIcon, InfoIcon, LockIcon } from "lucide-react";
import { useId, type ReactNode } from "react";

import { PHONE_HIT, PHONE_INPUT, PHONE_SELECT } from "../connection/ui";
import { usePermissions } from "../../lib/permissions";
import { AvatarButton } from "./Avatar";
import type { ProviderChoice } from "./providers";

/**
 * A titled group of the form, on T3's settings layout (SettingsSection: a `text-sm` title over a
 * SettingsGroup, no eyebrow and no shadow card). Its children are rows: `FormBlock`s of fields, or
 * `FormRow`s; the group draws the lines between them.
 */
/** `inset`: free content (lists, text, a file block) padded as T3's SettingsRow; rows (FormBlock, FormRow) pad themselves. */
export function FormSection(props: { readonly title: string; readonly aside?: ReactNode; readonly children: ReactNode; readonly className?: string; readonly testId?: string; readonly inset?: boolean; readonly hideTitle?: boolean }) {
  return (
    <SettingsSection
      className={cn("min-w-0", props.className)}
      data-testid={props.testId}
      headerAction={props.aside ? <span className="text-xs text-muted-foreground">{props.aside}</span> : undefined}
      hideTitle={props.hideTitle ?? false}
      title={props.title}
    >
      {props.inset ? <FormBlock>{props.children}</FormBlock> : props.children}
    </SettingsSection>
  );
}

/** One row of fields inside a FormSection, padded as T3's SettingsRow. */
export function FormBlock(props: { readonly children: ReactNode; readonly className?: string }) {
  return <div className={cn("grid min-w-0 grid-cols-1 content-start gap-3 px-3 py-3.5 sm:px-4", props.className)}>{props.children}</div>;
}

/** T3's SettingsRow in a form: a title, one line and a control (a switch). `label`: the whole row toggles it. */
export function FormRow(props: { readonly title: string; readonly description?: ReactNode; readonly control: ReactNode; readonly label?: boolean }) {
  const row = <SettingsRow className="rounded-none" control={props.control} description={props.description} title={props.title} />;
  return props.label ? <label className="block cursor-pointer first:rounded-t-xl last:rounded-b-xl hover:bg-row-hover">{row}</label> : row;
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
    <div className={cn("grid min-w-0 content-start gap-1.5", props.className)}>
      <div className="flex items-baseline gap-2">
        <label className="text-sm font-medium text-foreground" htmlFor={id}>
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
        <p className="text-xs text-faint">{props.hint}</p>
      ) : null}
    </div>
  );
}

/**
 * A quiet "20 / 24" by a field's label once its text passes 80% of the limit, as Describe a Bot
 * counts: an input's maxLength cuts silently and a long paste fails only on save.
 */
function nearLimit(text: string, max: number, testId: string): ReactNode {
  return text.length > max * 0.8 ? <span data-testid={testId}>{`${text.length.toLocaleString("en-US")} / ${max.toLocaleString("en-US")}`}</span> : undefined;
}

export function BotForm(props: {
  readonly draft: BotDraft;
  readonly onChange: (patch: Partial<BotDraft>) => void;
  readonly issues: DraftIssues;
  readonly providers: ReadonlyArray<ProviderChoice>;
  /** Listed after them, disabled: the user's own Codex instances, and Bots (Codex) until it is set up (./providers). */
  readonly comingLater?: ReadonlyArray<ProviderChoice>;
  readonly sections: ReadonlyArray<string>;
  readonly autoFocusName?: boolean;
  /** Why the model is what it is (the create form's fallback from the Settings default), or null. */
  readonly modelNote?: string | null;
  /** The Bot being edited (its own permission level); a new Bot gets the default. */
  readonly slug?: string | null;
  /** Under the name: another Bot already has it (a hint, not an error). */
  readonly nameHint?: ReactNode;
  /** Under the section, instead of its usual hint (Edit: a stored section was shortened). */
  readonly sectionHint?: ReactNode;
  /** The models that completed a turn here (usage `provenModels`), or null while unknown: the hints' plan wording. */
  readonly provenModels?: ReadonlySet<string> | null;
  /** A new Bot: a provider switch starts on the recommended model, an existing one moves to the lightest (`movedBotModel`). */
  readonly creating?: boolean;
  /** Create: the short form, everything else under "More options" (simplify-v04 change 8). */
  readonly fold?: boolean;
  /** Extra blocks at the end of "More options" (the create page's First chat). */
  readonly moreOptions?: ReactNode;
  /**
   * Edit, in the Bot panel: one part of the form (its sub-page says the title): Profile (name, role,
   * what it does), Instructions, In the sidebar; Voice has no fields here. The face is the panel's
   * head and the model its Details › Model row (BotModelPicker). Unset: the create form (`fold`).
   */
  readonly part?: "profile" | "instructions" | "sidebar" | "voice";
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
    <Field error={issues.name} hint={draft.name.length >= NAME_MAX ? `Names stop at ${NAME_MAX} characters.` : props.nameHint} label="Name" trailing={nearLimit(draft.name, NAME_MAX, "bot-name-count")}>
      {(id) => (
        <Input
          aria-invalid={issues.name ? true : undefined}
          autoFocus={props.autoFocusName}
          className={PHONE_INPUT}
          data-testid="bot-name"
          id={id}
          maxLength={NAME_MAX}
          onChange={(event) => onChange({ name: event.currentTarget.value })}
          placeholder="Give it a name"
          value={draft.name}
        />
      )}
    </Field>
  );
  const roleField = (
    <Field error={issues.role} hint={draft.role.length >= TAG_MAX ? `Roles stop at ${TAG_MAX} characters.` : undefined} label="Role" trailing={nearLimit(draft.role, TAG_MAX, "bot-role-count")}>
      {(id) => (
        <Input
          aria-invalid={issues.role ? true : undefined}
          className={PHONE_INPUT}
          data-testid="bot-role"
          id={id}
          maxLength={TAG_MAX}
          onChange={(event) => onChange({ role: event.currentTarget.value })}
          placeholder="Its job, in a few words"
          value={draft.role}
        />
      )}
    </Field>
  );
  const descriptionField = (
    <Field error={issues.description} hint={draft.description.length >= DESCRIPTION_MAX ? `This stops at ${DESCRIPTION_MAX} characters.` : undefined} label="What it does" trailing={nearLimit(draft.description, DESCRIPTION_MAX, "bot-description-count")}>
      {(id) => (
        <Textarea
          aria-invalid={issues.description ? true : undefined}
          data-testid="bot-description"
          id={id}
          maxLength={DESCRIPTION_MAX}
          onChange={(event) => onChange({ description: event.currentTarget.value })}
          placeholder="What should it do for you?"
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
            const model = movedBotModel(next.models, { proven: props.provenModels ?? null, creating: props.creating === true });
            // A picked model starts on the default effort where it takes one (bot-kit prefs DEFAULT_BOT_EFFORT).
            onChange({ model: withDefaultEffort({ instanceId: next.instanceId, model }, next.models) });
          }}
          value={draft.model.instanceId || null}
        >
          <SelectTrigger className={PHONE_SELECT} data-testid="bot-provider" id={id}>
            <SelectValue placeholder="No model yet" />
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
        <Select items={modelItems} onValueChange={(value: string | null) => value && onChange({ model: withDefaultEffort({ instanceId: draft.model.instanceId, model: value }, models) })} value={draft.model.model || null}>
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
  const { view: permissions } = usePermissions();
  const level = permissions === null ? null : props.slug ? levelOf(permissions, props.slug) : permissions.defaultLevel;
  const modelNotes = (
    <>
      {props.modelNote ? (
        <p className="flex items-start gap-2 text-xs text-faint" data-testid="bot-model-note">
          <InfoIcon className="mt-px size-3.5 shrink-0" />
          <span>{props.modelNote}</span>
        </p>
      ) : null}
      <p className="text-xs text-faint" data-testid="bot-routines-model">
        Its routines run on this model too.
      </p>
      {/* What it does without asking: its permission level's words (Settings › Permissions), else the old promise. */}
      <p className="flex items-start gap-2 text-xs text-faint" data-level={level ?? undefined} data-testid="bot-runtime-mode">
        <LockIcon className="mt-px size-3.5 shrink-0" />
        <span>{level === null ? "What it may do without asking is set in Settings › Permissions." : PERMISSION_LEVEL_COPY[level].summary}</span>
      </p>
    </>
  );
  const persona = (
    // Two plain fields in T3's Textarea (font-sans): no file tags, asides or helper lines (design
    // review r2, 2). Save says when a change applies ("Saved · applies from its next turn").
    <FormSection hideTitle={props.part !== undefined} title="Instructions">
      <FormBlock>
      <Field error={issues.rules} label="Rules" trailing={nearLimit(draft.rules, PERSONA_MAX, "bot-rules-count")}>
        {(id) => (
          <Textarea
            aria-invalid={issues.rules ? true : undefined}
            // No font size on the persona fields: the Textarea's own (16px on phones, 14px from
            // sm) keeps iOS from zooming in; a smaller one here won on phones (B2).
            className="font-sans"
            data-testid="bot-rules"
            id={id}
            onChange={(event) => onChange({ rules: event.currentTarget.value })}
            rows={7}
            value={draft.rules}
          />
        )}
      </Field>
      <Field error={issues.soul} label="Personality" trailing={nearLimit(draft.soul, PERSONA_MAX, "bot-soul-count")}>
        {(id) => (
          <Textarea
            aria-invalid={issues.soul ? true : undefined}
            className="font-sans"
            data-testid="bot-soul"
            id={id}
            onChange={(event) => onChange({ soul: event.currentTarget.value })}
            placeholder="How it should sound"
            rows={3}
            value={draft.soul}
          />
        )}
      </Field>
      </FormBlock>
    </FormSection>
  );
  const roster = (
    <FormSection hideTitle={props.part !== undefined} title="Sidebar">
      <FormBlock className="sm:grid-cols-2">
        <Field error={issues.section} hint={props.sectionHint ?? "Groups Bots in the sidebar."} label="Section" trailing={nearLimit(draft.section, SECTION_MAX, "bot-section-count")}>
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
                placeholder="Optional"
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
        <Field error={issues.tag} hint="A chip by the name. Never exported." label="Tag" trailing={nearLimit(draft.tag, TAG_MAX, "bot-tag-count")}>
          {(id) => (
            <Input
              aria-invalid={issues.tag ? true : undefined}
              className={PHONE_INPUT}
              data-testid="bot-tag"
              id={id}
              maxLength={TAG_MAX}
              onChange={(event) => onChange({ tag: event.currentTarget.value })}
              placeholder="Optional"
              value={draft.tag}
            />
          )}
        </Field>
      </FormBlock>
      <FormRow
        control={<Switch aria-label="Pinned" checked={draft.pinned} className={PHONE_HIT} data-testid="bot-pinned" onCheckedChange={(checked) => onChange({ pinned: checked })} />}
        description="Keeps it at the top of the sidebar."
        label
        title="Pinned"
      />
    </FormSection>
  );

  if (props.part !== undefined) {
    if (props.part === "voice") return null;
    return (
      <div className="grid gap-8" data-part={props.part} data-testid="bot-form">
        {props.part === "profile" ? (
          <FormSection hideTitle title="Profile">
            <FormBlock>
              {nameField}
              {roleField}
              {descriptionField}
              {issues.avatar ? <p className="text-xs text-destructive-foreground" role="alert">{issues.avatar}</p> : null}
            </FormBlock>
          </FormSection>
        ) : props.part === "instructions" ? (
          persona
        ) : (
          roster
        )}
      </div>
    );
  }

  // Create (simplify-v04 change 8): name, what it does, one avatar button and the model; the rest under More options.
  const showProvider = props.providers.length > 1;
  return (
    <div className="grid gap-8" data-testid="bot-form">
      <FormSection title="Identity">
        <FormBlock>
          <div className="flex items-start gap-3">
            <AvatarButton avatar={draft.avatar} onChange={(avatar) => onChange({ avatar: { ...draft.avatar, ...avatar } })} />
            <div className="grid min-w-0 flex-1 gap-3">
              {nameField}
              {descriptionField}
            </div>
          </div>
          {issues.avatar ? <p className="text-xs text-destructive-foreground" role="alert">{issues.avatar}</p> : null}
        </FormBlock>
        <FormBlock>
          {modelField}
          {modelNotes}
        </FormBlock>
      </FormSection>
      {/* `min-w-0` here and on the hint: the form's one column is as wide as its widest item's min-content, and a hint that
          can't shrink below its whole text widened it, and the button with it, past a phone's screen (a sideways scroll,
          the fields cut off). */}
      <Collapsible className="min-w-0" data-testid="more-options">
        <CollapsibleTrigger
          className="flex min-h-9 max-w-full min-w-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11 sm:px-4 [&[data-panel-open]>svg]:rotate-90"
          data-testid="more-options-toggle"
        >
          <span className="shrink-0">More options</span>
          <span className="min-w-0 truncate text-xs font-normal text-faint" data-testid="more-options-hint">Role, instructions{showProvider ? ", what it runs on" : ""}, sidebar{props.moreOptions ? ", first chat" : ""}</span>
          {/* Chevrons last, as every disclosure and row in the app. */}
          <ChevronRightIcon className="size-4 shrink-0 transition-transform duration-(--duration-press) ease-(--ease-out) motion-reduce:transition-none" />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="grid gap-8 pt-6">
            <FormSection title="Role">
              <FormBlock>{roleField}</FormBlock>
            </FormSection>
            {persona}
            {showProvider ? (
              <FormSection title="Provider">
                <FormBlock>{providerField}</FormBlock>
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

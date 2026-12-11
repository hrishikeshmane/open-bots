/**
 * One model in the model picker: the provider's mark (while searching across providers), the
 * model's name cut to one line with its full name on hover, a short hint, and a check on the chosen
 * one. Adapted by hand from T3's chat/ModelListRow.tsx: the same ComboboxItem row and name handling;
 * favourites' star, jump keys, the "New" and "Unavailable" badges and the disabled tooltip dropped
 * (OpenBots offers only models that run here). Props only.
 */
import { CheckIcon } from "lucide-react";
import { memo, type ReactNode } from "react";

import { ComboboxItem } from "../components/combobox";
import { cn } from "../lib/utils";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

/** The row's combobox value: one string per model, instance first (T3's modelPickerModelKey). */
export const modelPickerModelKey = (instanceId: string, slug: string): string => `model:${instanceId}\u0000${slug}`;

export function parseModelPickerModelKey(key: string): { readonly instanceId: string; readonly slug: string } | null {
  if (!key.startsWith("model:")) return null;
  const [instanceId, slug] = key.slice("model:".length).split("\u0000");
  return instanceId && slug ? { instanceId, slug } : null;
}

export const PICKER_ROW = "min-h-[34px] rounded-row px-3 text-sm sm:min-h-[34px] max-md:min-h-11";

export const ModelListRow = memo(function ModelListRow(props: {
  readonly index?: number;
  readonly instanceId: string;
  readonly slug: string;
  readonly name: string;
  readonly driverKind: string;
  readonly providerDisplayName: string;
  /** While searching across providers: the row names its provider with the mark. */
  readonly showProviderIcon: boolean;
  readonly isSelected: boolean;
  readonly hint?: ReactNode;
}) {
  return (
    <ComboboxItem
      className={cn("group relative w-full !min-w-0 max-w-full cursor-pointer", PICKER_ROW, !props.showProviderIcon && "ps-[38px]")}
      data-testid="model-picker-model"
      data-model={props.slug}
      data-instance={props.instanceId}
      hideIndicator
      {...(props.index === undefined ? {} : { index: props.index })}
      selectedFill={false}
      value={modelPickerModelKey(props.instanceId, props.slug)}
    >
      {props.showProviderIcon ? <ProviderInstanceIcon className="size-4" displayName={props.providerDisplayName} driverKind={props.driverKind} iconClassName="size-4" /> : null}
      <div className="flex min-w-0 flex-1 items-baseline gap-2 text-left">
        <div
          className="min-w-0 truncate text-sm font-normal leading-snug"
          // Names the row in full on hover only when it is cut off.
          onPointerEnter={(event) => {
            const name = event.currentTarget;
            name.title = name.scrollWidth > name.clientWidth ? props.name : "";
          }}
        >
          {props.name}
          {/* The mark is decorative, so name the provider for screen readers. */}
          <span className="sr-only">, {props.providerDisplayName}</span>
        </div>
        {props.hint ? <span className="min-w-0 shrink truncate text-xs text-muted-foreground" data-testid="model-cost-hint">{props.hint}</span> : null}
      </div>
      {props.isSelected ? <CheckIcon aria-label="Chosen" className="size-3.5 shrink-0 text-foreground" data-testid="model-picker-check" /> : null}
    </ComboboxItem>
  );
});

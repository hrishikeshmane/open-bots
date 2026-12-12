// Adapted from T3 Code apps/web/src/components/settings/SpeechLanguageSelect.tsx @ 4a68c84103 (see
// ../../SYNC.md): the language is a prop (`value`, `onValueChange`) instead of T3's client settings
// store, the model's languages a plain type instead of the contracts' speech status, the trigger
// takes a className, a test id and how a code reads (`labelOf`), and auto reads "Auto · English (US)"
// (upstream "Auto (…)": our names carry their own brackets); "(… unavailable)" and the sorted list
// as upstream.
import { effectiveSpeechLanguage } from "@open-bots/t3-adapter/shared/speech";

import { useGT } from "../lib/gt";
import { cn } from "../lib/utils";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./select";

const languageNamesByLocale = new Map<string, Intl.DisplayNames>();
export function languageLabel(code: string, locale = "en"): string {
  let languageNames = languageNamesByLocale.get(locale);
  if (!languageNames) {
    languageNames = new Intl.DisplayNames([locale], { type: "language" });
    languageNamesByLocale.set(locale, languageNames);
  }
  try {
    return languageNames.of(code) ?? code;
  } catch {
    return code;
  }
}

export function compareLanguageLabels(left: string, right: string, locale: string): number {
  return languageLabel(left, locale).localeCompare(languageLabel(right, locale), locale);
}

/** The languages a transcriber offers, and whether it can tell by itself ("auto"). */
export interface SpeechLanguageModel {
  readonly languages: ReadonlyArray<string>;
  readonly supportsLanguageDetection?: boolean | undefined;
}

export function SpeechLanguageSelect({
  model,
  value: preference,
  onValueChange,
  automaticLabel,
  className,
  testId,
  labelOf = languageLabel,
}: {
  readonly model: SpeechLanguageModel | null;
  /** "auto", or a language code. */
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly automaticLabel?: string | undefined;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
  /** How a language code reads ("en-US"): T3's `languageLabel` unless the caller names them its way. */
  readonly labelOf?: ((code: string) => string) | undefined;
}) {
  const gt = useGT();
  const locale = "en";
  const languages = model?.languages ?? [];
  const resolved = model ? effectiveSpeechLanguage({ languages, supportsLanguageDetection: model.supportsLanguageDetection ?? false }, preference) : preference;
  const effectiveLabel = resolved === "auto" ? (automaticLabel ?? gt`Auto-detect`) : labelOf(resolved);
  const unavailable = preference !== "auto" && preference !== resolved ? gt`${{ language: labelOf(preference) }} unavailable` : null;
  const label = unavailable ? gt`${{ language: effectiveLabel }} (${{ unavailable }})` : preference === "auto" && resolved !== "auto" ? gt`Auto · ${{ language: effectiveLabel }}` : effectiveLabel;
  return (
    <Select
      value={preference}
      disabled={!model}
      onValueChange={(value) => {
        if (typeof value === "string" && value) onValueChange(value);
      }}
    >
      <SelectTrigger size="sm" aria-label={gt`Dictation language`} className={cn("max-w-64", className)} data-testid={testId} title={label}>
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        <SelectItem value="auto">{gt({ context: "automatic language detection" })`Auto`}</SelectItem>
        {unavailable ? (
          <SelectItem value={preference} disabled>
            {unavailable}
          </SelectItem>
        ) : null}
        {languages
          .toSorted((left, right) => labelOf(left).localeCompare(labelOf(right), locale))
          .map((code) => (
            <SelectItem key={code} value={code}>
              {labelOf(code)}
            </SelectItem>
          ))}
      </SelectPopup>
    </Select>
  );
}

/**
 * A provider's mark: Claude's and OpenAI's logos in their colours, else the provider's initials.
 * Adapted by hand from T3's chat/ProviderInstanceIcon.tsx: its logo table, colours and initials
 * fallback, without the ACP-registry icon fetch, provider package icons, custom-endpoint tiles and
 * the instance badge (OpenBots runs Bots on Claude, Codex and, in dev, the fake agent). Props only.
 */
import { memo } from "react";

import { ClaudeAI, OpenAI, type Icon } from "../components/Icons";
import { cn } from "../lib/utils";

const PROVIDER_ICON_BY_DRIVER: Partial<Record<string, Icon>> = {
  codex: OpenAI,
  claudeAgent: ClaudeAI,
};

const PROVIDER_TEXT_COLOR_BY_DRIVER: Partial<Record<string, string>> = {
  codex: "text-black dark:text-white",
  claudeAgent: "text-[#d97757]",
};

/** "Fake agent" → "FA", "Codex" → "C": T3's `providerInstanceInitials`, two letters at most. */
export function providerInitials(displayName: string): string {
  const words = displayName.replace(/\(.*?\)/g, " ").trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words.slice(0, 2).map((word) => Array.from(word)[0] ?? "") : Array.from(words[0] ?? "?").slice(0, 1);
  return letters.join("").toUpperCase() || "?";
}

export const ProviderInstanceIcon = memo(function ProviderInstanceIcon(props: {
  readonly driverKind: string;
  readonly displayName: string;
  readonly className?: string;
  readonly iconClassName?: string;
}) {
  const Mark = PROVIDER_ICON_BY_DRIVER[props.driverKind] ?? null;
  return (
    <span className={cn("relative inline-flex shrink-0 items-center justify-center", props.className)} data-provider-driver={props.driverKind}>
      {Mark ? (
        <Mark aria-hidden className={cn("size-5 shrink-0", PROVIDER_TEXT_COLOR_BY_DRIVER[props.driverKind], props.iconClassName)} />
      ) : (
        <span aria-hidden className={cn("inline-flex size-5 items-center justify-center rounded-[5px] bg-pill text-[9px] font-semibold leading-none text-muted-foreground", props.iconClassName)}>
          {providerInitials(props.displayName)}
        </span>
      )}
    </span>
  );
});

/**
 * The chat pill's safety line (docs/design/simplify-v04.md change 3, calm-ui §1.3): "Asks first ·
 * No apps", "Asks first · 2 rules · Gmail" in every chat's pill, on T3's ComposerControl (its `xs` resting
 * strip: a ghost control, never a filled chip, so it reads as a fact and not as a setting). On a
 * Bot's chat a tap opens the Bot panel at what acts without asking (its Rules) or else its Apps; a
 * raw chat's line only states its mode. The words come from bot-kit `chatSafetyLine`; the mode
 * part always shows, only what follows it truncates.
 */
import type { SafetyLine } from "@open-bots/bot-kit/chat";
import { ComposerControl, ComposerControlIcon } from "@open-bots/bot-ui/chat/ComposerControl";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ShieldAlertIcon, ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";

/** The accessible name: the mode, then the sentence (which already names the rules and apps), then the tap. */
export function safetyLineLabel(line: SafetyLine, tappable: boolean): string {
  const open = tappable && line.opens !== null ? ` Open this Bot's ${line.opens}.` : "";
  return `${line.mode}. ${line.description}${open}`;
}

export function SafetyLineControl(props: {
  readonly line: SafetyLine;
  /** Opens what the line points at (the Bot panel at Rules or Apps); a raw chat has none. */
  readonly onOpen?: ((target: "rules" | "apps") => void) | undefined;
  /** The Bot's access state, for QA (`none`, `apps`, `paused`). */
  readonly accessState?: string | undefined;
  readonly className?: string;
  /**
   * In the chat pill (calm-ui §1.3): only the shield while the Bot simply asks first; the words show
   * whenever something answers without asking (a rule, this session's edits, paused apps, a raw
   * chat's mode), and always in the tooltip and the accessible name.
   */
  readonly quiet?: boolean;
}) {
  const { line } = props;
  const quiet = props.quiet === true;
  const Icon = line.tone === "warning" ? ShieldAlertIcon : line.tone === "paused" ? TriangleAlertIcon : ShieldCheckIcon;
  const target = line.opens;
  const tappable = props.onOpen !== undefined && target !== null;
  return (
    <ComposerControl
      aria-label={safetyLineLabel(line, tappable)}
      className={cn(
        // Full muted text, not the strip's dimmer default: a safety cue stays readable (AA).
        "max-w-full justify-start",
        line.tone === "default" ? "text-muted-foreground hover:text-foreground" : "text-warning-foreground hover:text-warning-foreground",
        !tappable && "cursor-default hover:bg-transparent",
        props.className,
      )}
      data-asks-first={line.asksFirst ? "" : undefined}
      data-quiet={quiet || undefined}
      data-opens={tappable ? target : undefined}
      data-state={props.accessState}
      data-testid="chat-access"
      data-tone={line.tone}
      {...(tappable ? { onClick: () => props.onOpen!(target) } : { render: <span /> })}
      size="xs"
      title={line.description}
    >
      <ComposerControlIcon icon={Icon} size="xs" />
      <span className={quiet ? "sr-only" : "min-w-0 truncate"}>{line.label}</span>
    </ComposerControl>
  );
}

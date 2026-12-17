/** The composer's `/` and `@` menu: the caret it reads, what it offers, which item is highlighted, and when it is closed. */
import { resolveComposerMenuActiveItemId } from "@open-bots/bot-ui/composer/composerMenuHighlight";
import { detectComposerTrigger, searchComposerMenuItems, type ComposerMenuItem } from "@open-bots/bot-ui/composer/composerSlashCommandSearch";
import { useId, useMemo, useState, type ReactNode } from "react";

export function useComposerMenu(
  text: string,
  props: { readonly mentions?: ReadonlyArray<{ readonly mention: string; readonly name: string; readonly face?: ReactNode }> | undefined; readonly commands?: ReadonlyArray<ComposerMenuItem> | undefined },
) {
  // T3's command menu: `/` at the start lists `commands`, `@` in a room the members whose mention
  // name starts with what follows it, before the caret. Esc closes it for that token (T3's
  // dismissed trigger: its kind and where it starts); once the token is gone, typing it opens it again.
  const [caret, setCaret] = useState(0);
  const [menuClosed, setMenuClosed] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ readonly id: string | null; readonly key: string | null }>({ id: null, key: null });
  const listId = useId();
  const mentionItems = useMemo<ReadonlyArray<ComposerMenuItem>>(
    () =>
      (props.mentions ?? []).map((member) => ({
        id: `mention:${member.mention}`,
        type: "mention",
        mention: member.mention,
        label: member.name,
        // The mention only when it reads differently from the name ("ChiefOfStaff").
        description: member.name.replace(/\s+/gu, "").toLowerCase() === member.mention.toLowerCase() ? "" : `@${member.mention}`,
        icon: member.face,
      })),
    [props.mentions],
  );
  const phrases = useMemo(() => (props.commands ?? []).flatMap((item) => (item.type === "action" ? [item.label] : [])), [props.commands]);
  const trigger = detectComposerTrigger(text, caret, { mentions: props.mentions !== undefined, phrases });
  const menuKey = trigger === null ? null : `${trigger.kind}:${trigger.start}:${trigger.query}`;
  const triggerKey = trigger === null ? null : `${trigger.kind}:${trigger.start}`;
  if (menuClosed !== null && triggerKey !== menuClosed) setMenuClosed(null);
  const menuSource = trigger === null ? [] : trigger.kind === "mention" ? mentionItems : (props.commands ?? []);
  const menuItems = useMemo(
    () => (trigger === null ? [] : trigger.kind === "mention" ? menuSource.filter((item) => item.type === "mention" && item.mention.toLowerCase().startsWith(trigger.query.toLowerCase())).slice(0, 8) : searchComposerMenuItems(menuSource, trigger.query)),
    [trigger?.kind, trigger?.query, menuSource],
  );
  // A room's `@` with no one by that name, or a `/` with nothing on offer here: no menu at all.
  const menuOpen = trigger !== null && triggerKey !== menuClosed && menuSource.length > 0 && (menuItems.length > 0 || trigger.kind === "slash");
  const activeItemId = menuOpen ? resolveComposerMenuActiveItemId({ items: menuItems, highlightedItemId: highlight.id, currentSearchKey: menuKey, highlightedSearchKey: highlight.key }) : null;
  const moveHighlight = (step: 1 | -1) => {
    if (menuItems.length === 0) return;
    const index = menuItems.findIndex((item) => item.id === activeItemId);
    const next = menuItems[(index + step + menuItems.length) % menuItems.length]!;
    setHighlight({ id: next.id, key: menuKey });
  };
  return { setCaret, setMenuClosed, setHighlight, listId, trigger, menuKey, triggerKey, menuItems, menuOpen, activeItemId, moveHighlight };
}

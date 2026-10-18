// open-bots' own, not a T3 copy (T3's apps/web has no context menu): Base UI's ContextMenu root
// and trigger. Base UI shares the popup and items between Menu and ContextMenu, so render the
// content with menu.tsx's MenuPopup, MenuItem, MenuSeparator, MenuSub… (one look for both).
"use client";

import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";

const ContextMenu = ContextMenuPrimitive.Root;

function ContextMenuTrigger(props: ContextMenuPrimitive.Trigger.Props) {
  return <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />;
}

export { ContextMenu, ContextMenuTrigger };

/**
 * A template's preview is a step of New Bot's history (QA h-13): opening it pushes
 * `/bots/new?preview=<template>` over the gallery's entry, so Back (the browser's, a phone's
 * gesture) closes the preview and a second Back closes New Bot; Forward opens it again. Closing it
 * any other way (the X, Esc, Cancel, the backdrop) leaves the same way a route modal does
 * (app/shell/appModal `closeStep`): it steps back to the gallery's entry when that is behind this
 * one, so no second gallery entry is pushed; opened cold (a link, nothing behind it) it replaces its
 * own entry with the gallery. Customize and Create replace the preview's entry (./TemplateTiles), so Back
 * from the form or the new Bot's chat lands on the gallery, not on a preview of a Bot already made.
 */
import { BOT_TEMPLATES, type BotTemplate } from "@open-bots/bot-kit/bots";
import { useRouter, useSearch } from "@tanstack/react-router";
import { useMemo } from "react";

import { closeStep, historyIndex } from "../../app/shell/appModal";

/** The preview's entry keeps the history index of the gallery entry that opened it (survives a reload). */
const OPENED_FROM = "openbotsPreviewFrom";

export interface PreviewStep {
  /** The template whose preview is open, from the URL (null: none, or a word that names no template). */
  readonly template: BotTemplate | null;
  readonly open: (template: BotTemplate) => void;
  readonly close: () => void;
}

/** The template `?preview=` names: a gallery template only, never OpenBot or a made-up word. */
export function previewTemplateOf(search: { readonly preview?: unknown }): BotTemplate | null {
  const id = search.preview;
  return typeof id === "string" ? (BOT_TEMPLATES.find((template) => template.id === id) ?? null) : null;
}

/** New Bot's gallery: the open preview, kept in the URL. */
export function useTemplatePreviewStep(): PreviewStep {
  const router = useRouter();
  const search = useSearch({ strict: false }) as { readonly preview?: unknown };
  const template = previewTemplateOf(search);
  return useMemo(
    () => ({
      template,
      open: (next) => {
        // TanStack's HistoryState names no keys of its own: a plain record carries ours.
        const state: Record<string, number | null> = { [OPENED_FROM]: historyIndex(router) };
        void router.navigate({ to: ".", search: (previous: Record<string, unknown>) => ({ ...previous, preview: next.id }), state });
      },
      close: () => {
        const from = (router.history.location.state as Record<string, unknown> | undefined)?.[OPENED_FROM];
        const step = closeStep({ href: "", index: typeof from === "number" ? from : null }, historyIndex(router));
        if (step.kind === "back") router.history.go(step.delta);
        else void router.navigate({ to: ".", search: ({ preview: _preview, ...rest }: Record<string, unknown>) => rest, replace: true });
      },
    }),
    [router, template],
  );
}

// Adapted from T3 Code apps/web/src/i18n/messages.ts (see ../../SYNC.md): `m()` only. T3 resolves a
// `msg()` sentence in the language on screen; OpenBots is English only, so this is T3's own English
// resolver (a sentence from T3's client packages keeps its values).
import { resolveMarkedText, type Marked } from "@open-bots/t3-adapter/client-runtime/errors";

/** Resolves a `msg()` sentence at call time, for code outside React (toasts, errors). */
export const m = (message: Marked): string => resolveMarkedText([message]);

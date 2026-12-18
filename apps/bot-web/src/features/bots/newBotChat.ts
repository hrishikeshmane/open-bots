/**
 * A Bot just made here (New Bot's form, a template, a description, an import): the form that made
 * it closes, and the focus goes with it (a route modal gives it back to New Bot in the sidebar). Its
 * chat's composer takes the typing instead, once it can be typed in (chat/composerDraft).
 */
import type { CreatedBot } from "../../lib/bots/lifecycleCore";
import { draftKey, requestComposerFocus } from "../chat/composerDraft";

export function handNewBotTheTyping(environmentId: string, made: CreatedBot): void {
  requestComposerFocus(draftKey(environmentId, made.homeThreadId));
}

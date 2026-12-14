import type { CatalogApp } from "../control/index.ts";

/** What fixes an app that needs attention: sign in again, add it again in Connect apps, or nothing to do here. */
export type AttentionAction = "reconnect" | "add-in-executor" | null;

/** Executor error tags that mean the sign-in itself is the problem (expired, revoked, missing). */
const SIGN_IN_TAG = /auth|oauth|credential|expired|revoked|unauthori[sz]ed|forbidden|accountnotfound|token/i;

/**
 * An app that is not connected and not merely waiting for a first sign-in, in words: what is wrong
 * (never Executor's internal tag) and the one action that can fix it.
 */
export function appAttention(app: Pick<CatalogApp, "state" | "reason" | "name">): { readonly line: string; readonly action: AttentionAction } {
  const reason = app.reason ?? "";
  switch (app.state) {
    case "not_installed":
      return { line: "Not set up yet: add it in Connect apps", action: "add-in-executor" };
    case "blocked":
      return { line: "The apps vault's own management app: never given to Bots", action: null };
    case "unhealthy":
      if (reason === "AppNotDeployed") return { line: "Not set up yet: add it in Connect apps", action: "add-in-executor" };
      if (reason === "account_mismatch") return { line: "The account a Bot is pinned to is no longer signed in", action: "reconnect" };
      if (reason === "ambiguous_slug") return { line: "Two apps have this name: remove one in Connect apps", action: null };
      if (reason.startsWith("router_errors")) return { line: "This app can't be reached right now: try again later", action: null };
      if (SIGN_IN_TAG.test(reason)) return { line: "Sign-in expired: connect it again", action: "reconnect" };
      return { line: "Unavailable right now: try again later", action: null };
    default:
      return { line: "Unavailable right now: try again later", action: null };
  }
}

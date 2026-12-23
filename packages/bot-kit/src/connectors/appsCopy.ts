/**
 * Errors in plain words (docs/design/apps-v2.md §4, Appendix B). The launcher answers every apps
 * refusal with a `code` (executorSignIn.mjs, executorApps.mjs); the page shows only these lines.
 * Executor's own words stay in Settings › Advanced › Diagnostics ("Copy details").
 */

export interface ErrorLine {
  readonly line: string;
  /** Quiet (not red): a sign-in you cancelled is no failure. */
  readonly quiet?: boolean;
  /** What the place it shows offers: Try again, Sign in again, Connect anyway, the sign-in key card. */
  readonly action?: "retry" | "sign-in-again" | "connect-anyway" | "sign-in-key" | "copy-details" | "start-apps";
}

/** A sign-in's refusal (`code`) for `app` ("Gmail") signed in at `provider` ("Google"). */
export function signInErrorLine(code: string | undefined, { app, provider }: { readonly app: string; readonly provider?: string | undefined }): ErrorLine {
  const who = provider || app;
  switch (code) {
    case "cancelled":
      return { line: "Sign-in cancelled. Nothing was saved.", quiet: true };
    case "expired":
    case "timeout":
      return { line: "Sign-in timed out.", action: "retry" };
    case "missing_permission":
      return { line: `Connected, but ${who} didn't allow everything ${app} needs.`, action: "sign-in-again" };
    case "key_rejected":
      return { line: `${who} didn't accept this key.` };
    case "check_failed":
      return { line: `Couldn't check it with ${who} right now.`, action: "connect-anyway" };
    case "down":
      return { line: `${app} isn't answering right now. Bots can't use it until it's back.`, action: "retry" };
    case "redirect_mismatch":
    case "return_refused":
      return { line: `${who} didn't accept OpenBots' sign-in address.`, action: "retry" };
    case "client_required":
    case "client_rejected":
      return { line: `${who} needs your own sign-in key first.`, action: "sign-in-key" };
    case "phone":
      return { line: "Sign in from your computer." };
    case "apps_down":
    case "executor_off":
    case "unreachable":
      return { line: "Apps aren't running.", action: "start-apps" };
    case "fields_invalid":
      return { line: "Fill in every field." };
    case "refused":
      return { line: `${who} didn't let this account connect.` };
    default:
      return { line: "Something went wrong.", action: "copy-details" };
  }
}

/** A Cancel OpenBots didn't get (its launcher or the apps didn't answer): the sign-in may still finish. */
export const CANCEL_FAILED_LINE = "Couldn't cancel. Try again.";

/** Google's redirect mismatch, on the sign-in key card's step 2. */
export const REDIRECT_MISMATCH_LINE = "Google says this address isn't on your sign-in key. Add it in step 2.";

/** Add from a URL (§1.2): its refusals under the address field. */
export function urlErrorLine(code: string | undefined, { name }: { readonly name: string }): string {
  switch (code) {
    case "url_unreachable":
      return "Couldn't reach that address.";
    case "not_an_app":
      return "That address isn't an app OpenBots can add.";
    case "timeout":
      return "The server took too long.";
    case "name_taken":
      return `You already have an app called ${name || "that"}.`;
    case "https_required":
      return "Use https://, or http:// for an app on this computer.";
    case "blocked_address":
      return "That address isn't allowed.";
    case "launcher_port":
      return "That port on this computer belongs to OpenBots, not an app.";
    case "bad_url":
      return "That isn't an address OpenBots can use.";
    case "slug_granted":
      return "A Bot's apps already use that name. Choose another.";
    default:
      return "Something went wrong.";
  }
}

/** What a Disconnect does at the service (§2.3). Null: the vault didn't say, so nothing is claimed. */
export function revocationLine(revocation: "automatic" | "manual" | null, provider: string): string {
  if (revocation === "automatic") return `${provider}'s access is revoked too.`;
  if (revocation === "manual") return `Also remove OpenBots' access in your ${provider} account settings.`;
  return `OpenBots may still have access at ${provider}: check your ${provider} account settings.`;
}

/** The sign-in key card's words (§2.2). */
export const SIGN_IN_KEY_COPY = {
  google: {
    title: "One-time setup: a Google sign-in key",
    console: "https://console.cloud.google.com/apis/credentials",
    consoleLabel: "Open Google Cloud",
    howTo: [
      "Pick or make a project.",
      "Create credentials › OAuth client ID › Web application.",
      "On the consent screen, add yourself as a test user.",
      "Turn on the APIs you'll use: Gmail, Calendar, Drive.",
    ],
    footer: "Once per computer. Gmail, Calendar, Drive, Docs and Sheets all use it.",
    name: "Google sign-in key",
  },
  microsoft: {
    title: "One-time setup: a Microsoft sign-in key",
    console: "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
    consoleLabel: "Open Microsoft Entra",
    howTo: ["New registration › Accounts in any organizational directory and personal accounts.", "Add a Web platform with the redirect address below.", "Certificates & secrets › New client secret."],
    footer: "Once per computer. Outlook, Teams, OneDrive and Excel all use it.",
    name: "Microsoft sign-in key",
  },
} as const;

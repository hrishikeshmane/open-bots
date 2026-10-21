/**
 * Google apps (Gmail, Calendar, Drive, Docs, Sheets) sign in with an OAuth client of the user's own:
 * Google offers apps no shared one. Without it the app's sign-in page fails with "Callback URL not
 * valid", which the app runtime records on the still-pending connection as `OAuthSetupFailed` (the
 * launcher passes its tag on as `failure`). Connect apps then puts one plain line on that tile.
 */
import type { CatalogApp } from "../control/index.ts";

const GOOGLE_SLUGS = new Set(["gmail", "google-calendar", "google-drive", "google-docs", "google-sheets", "googlecalendar", "googledrive", "googledocs", "googlesheets"]);

/** The tag a failed OAuth setup leaves on the connection (the sign-in page's "Callback URL not valid"). */
export const OAUTH_SETUP_FAILED = "OAuthSetupFailed";

export const GOOGLE_KEY_LINE = "Google apps need a Google sign-in key you create once.";
export const GOOGLE_KEY_GUIDE_URL = "https://github.com/hrishikeshmane/open-bots/blob/main/docs/guide/connectors.md#google";

/** Gmail, Google Calendar, Drive, Docs or Sheets: by slug, or signing in to Google. */
export function isGoogleApp(app: Pick<CatalogApp, "slug" | "requirements">): boolean {
  if (GOOGLE_SLUGS.has(app.slug.toLowerCase())) return true;
  return app.requirements.some((requirement) => /^google$/i.test(requirement.providerName) || /^google$/i.test(requirement.provider));
}

/** The tile says how to make the key: a Google app whose sign-in failed its OAuth setup. */
export function needsGoogleKey(app: Pick<CatalogApp, "slug" | "requirements">, failure: string | null | undefined): boolean {
  return failure === OAUTH_SETUP_FAILED && isGoogleApp(app);
}

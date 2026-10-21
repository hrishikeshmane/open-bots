import { describe, expect, it } from "vite-plus/test";

import { isGoogleApp, needsGoogleKey, OAUTH_SETUP_FAILED } from "./googleSignIn.ts";

const app = (slug: string, providerName = "Other", provider = "other") => ({ slug, requirements: [{ name: "account", scope: "user" as const, provider, providerName, methods: [] }] });

describe("Google sign-in key line", () => {
  it("knows the Google apps by slug or by what they sign in to", () => {
    for (const slug of ["gmail", "google-calendar", "google-drive", "google-docs", "google-sheets"]) expect(isGoogleApp(app(slug))).toBe(true);
    expect(isGoogleApp(app("my-mail", "Google", "google"))).toBe(true);
    expect(isGoogleApp(app("slack", "Slack", "slack"))).toBe(false);
  });
  it("shows only after a Google app's sign-in failed its OAuth setup", () => {
    expect(needsGoogleKey(app("gmail"), OAUTH_SETUP_FAILED)).toBe(true);
    expect(needsGoogleKey(app("gmail"), null)).toBe(false);
    expect(needsGoogleKey(app("gmail"), "TokenExchangeFailed")).toBe(false);
    expect(needsGoogleKey(app("slack", "Slack"), OAUTH_SETUP_FAILED)).toBe(false);
  });
});

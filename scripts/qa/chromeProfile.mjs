// The QA browsers' own quiet: a full Chrome (a CI runner's) calls home on its own, and the headless
// shell has none of those services. A person's Chrome does; what a QA run checks is the page's own
// traffic (server-offline-e2e counts every outside call, Chrome's included). Each piece below was
// seen on a runner's Chrome through a logging proxy, and leaving it out brings its call back.
import * as fs from "node:fs";
import * as path from "node:path";

import { removeState } from "./removeState.mjs";

/** Flags for both launchers (browser.mjs, cdp.mjs). */
export const QUIET_CHROME_ARGS = [
  // Component updates, variations and other background fetches.
  "--disable-background-networking",
  "--disable-component-update",
  // One --disable-features (Chrome reads the last only): network time (clients2.google.com/time),
  // the optimization guide's models (optimizationguide-pa.googleapis.com), the search preconnects
  // (www.google.com), autofill's page data (content-autofill.googleapis.com).
  "--disable-features=NetworkTimeServiceQuerying,OptimizationHints,OptimizationHintsFetching,OptimizationGuideModelDownloading,PreconnectToSearch,SearchPrefetchServicePrefetching,AutofillServerCommunication",
  // Account sign-in's ListAccounts (accounts.google.com) and the browser's own Google calls
  // (www.google.com/async/…): to a loopback port nothing listens on.
  "--gaia-url=http://127.0.0.1:9",
  "--google-base-url=http://127.0.0.1:9",
];

/**
 * The profile's Default/Preferences: Safe Browsing's key fetch (www.gstatic.com), the spell-check
 * dictionary download (redirector.gvt1.com), sign-in, autofill, suggestions, the predictor.
 */
export const QUIET_PREFERENCES = {
  signin: { allowed: false, allowed_on_next_startup: false },
  browser: { enable_spellchecking: false },
  spellcheck: { dictionaries: [], use_spelling_service: false },
  safebrowsing: { enabled: false, enhanced: false },
  autofill: { enabled: false, profile_enabled: false, credit_card_enabled: false },
  search: { suggest_enabled: false },
  translate: { enabled: false },
  net: { network_prediction_options: 2 },
};

/** Writes the profile's Default/Preferences before Chrome first starts with it. */
export function seedQuietProfile(profile) {
  fs.mkdirSync(path.join(profile, "Default"), { recursive: true });
  fs.writeFileSync(path.join(profile, "Default", "Preferences"), JSON.stringify(QUIET_PREFERENCES));
}

/** The folder a full Chrome keeps its one-instance socket in (`<temp dir>/com.google.Chrome.XXXXXX`, Chromium's `org.chromium.Chromium.XXXXXX`). */
const SINGLETON_DIR = /^(?:com\.google\.Chrome|org\.chromium\.Chromium)\.[A-Za-z0-9]{6}$/;

/**
 * Removes a QA browser's profile once its Chrome is gone, and the one-instance folder a full Chrome
 * made for it in the temp dir: the profile's Singleton links point into it, and a Chrome that is
 * killed (as the launchers stop theirs) never removes it, so each run left one behind.
 */
export function removeChromeProfile(profile, { remove = removeState } = {}) {
  const dirs = new Set();
  for (const name of ["SingletonSocket", "SingletonCookie"]) {
    let target;
    try {
      target = fs.readlinkSync(path.join(profile, name));
    } catch {
      continue;
    }
    const dir = path.dirname(path.resolve(profile, target));
    if (SINGLETON_DIR.test(path.basename(dir))) dirs.add(dir);
  }
  for (const dir of dirs) remove(dir);
  remove(profile);
}

/**
 * The locale every date, time and number the app shows is written in: the app's language with the
 * person's own English, else plain English (qa-4 a11y: under an Arabic locale "Today ١٠:٢٢ ص" put
 * Arabic digits and an Arabic "AM" beside English words). An English locale keeps its own ways
 * (en-GB's 24-hour clock and day-first dates); any other language takes "en", so a time reads in
 * the words and digits the rest of the line is in.
 *
 * `runtime` is the locale this runtime formats in by default (a browser's first language, a
 * computer's); passed in by tests.
 */
export const APP_LANGUAGE = "en";

export function appLocale(runtime: string = new Intl.DateTimeFormat().resolvedOptions().locale): string {
  const [language] = runtime.split("-");
  return language?.toLowerCase() === APP_LANGUAGE ? runtime : APP_LANGUAGE;
}

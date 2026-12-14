// Where an account's home starts in a path, as `openbots status` and `logs` hide it (logRedact.mjs
// redactShared) and as the commands they print must avoid naming (sandbox.mjs appArmorScriptPath).

/**
 * Another account's home (`/home/ana`, `/Users/ana`, `/local/home/ana`, `/var/home/ana`, a WSL
 * `/mnt/c/Users/ana`, macOS's `/System/Volumes/Data/Users/ana`), only where a path STARTS: at the
 * start of the text or after a space, a quote, `=`, `(`, `[`, `<`, `,`, `;`, `:` or `file://`. A
 * folder merely named `home` or `Users` deeper in another path (`/srv/state/home/app/current`)
 * is not a home. Group 1: the home's parent (`/home`, `/mnt/c/Users`). Global: use a fresh copy
 * (`new RegExp(OTHER_HOME)`) or `String.replace`, never `.test` on this one.
 */
export const OTHER_HOME = /(?<=^|[\s'"`=(\[<,;:]|file:\/\/)((?:\/local|\/var|\/mnt\/[A-Za-z]|\/System\/Volumes\/Data)?\/(?:home|Users))\/(?!<user>)[^/\s'"`:;,)]+/gu;

/** Whether the absolute path `p` starts in an account's home folder (OTHER_HOME's shape). */
export function inAHome(p) {
  return new RegExp(OTHER_HOME.source, "u").test(String(p));
}

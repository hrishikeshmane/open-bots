// The home folders `openbots status` and `logs` hide (logRedact.mjs redactShared), in one place, so
// a command those print can be spelled in a form the cleaning leaves whole (sandbox.mjs
// appArmorScriptPath).

/**
 * Another account's home, ANYWHERE in the text: `/home/<x>` and `/Users/<x>`, whatever comes
 * before them (`/local/home/ana`, `/export/home/ana`, `-I/home/ana/include`, `>/home/ana/out.log`,
 * `/Volumes/Disk/Users/ana`). A folder merely named `home` inside another path is hidden too
 * (`/srv/state/home/<user>/current`): a name in a pasted log is the harm, a garbled folder is not.
 * Never narrowed. Group 1: the parent (`/home`, `/Users`).
 */
export const OTHER_HOME = /(\/(?:home|Users))\/(?!<user>)[^/\s'"`:;,)]+/gu;

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The home part of the paste-safe cleaning: `homes` (the person's own, every spelling) become `~`,
 * then every other home `<parent>/<user>`.
 */
export function hideHomes(text, homes = []) {
  let out = String(text);
  for (const home of [...new Set(homes.filter((dir) => typeof dir === "string" && dir.length > 1))].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`${escape(home.replace(/\/+$/, ""))}(?=$|[/\\s'"\`:;,)])`, "gmu"), "~");
  }
  return out.replace(OTHER_HOME, "$1/<user>");
}

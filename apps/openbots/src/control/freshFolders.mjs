// The Bot and group chat folders this launcher made or removed itself, for the look that watches each
// folder's own settings (botFolderWatch.mjs): another folder by the same name is then a new Bot's, which
// no open chat ever ran in, and not one that was moved away under a chat. In memory: a chat never
// outlives the launcher's own server. A file of its own, since bots.mjs marks and the look imports it.
import * as path from "node:path";

const fresh = new Set();

/** The launcher made or removed `folder`: what was known of the one by that name is over. */
export const folderIsFresh = (folder) => void fresh.add(path.resolve(folder));

/** Whether `folder` was marked since the last ask, which takes the mark. */
export const takeFresh = (folder) => fresh.delete(path.resolve(folder));

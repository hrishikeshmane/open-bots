// This host's own settings for the offline verify scripts: `<root>/config/host.env` (install.md
// "Settings for this machine"), the dev root's, else the installed root's. Only the names a
// script asks for are read (the native binaries); a script never applies the file to its scratch
// host, whose settings it builds itself.
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { readHostEnv } from "../../apps/openbots/src/serviceEnv.mjs";
import { realHome } from "./ownHome.mjs";

/** `$name` from the environment, else from host.env (undefined when neither has it). */
export function hostSetting(name, env = process.env) {
  if (typeof env[name] === "string" && env[name] !== "") return env[name];
  for (const dev of env.OPEN_BOTS_DEV === "1" ? [true] : [true, false]) {
    const value = readHostEnv(resolveLayout({ dev, env, home: realHome(env) }))[name];
    if (typeof value === "string" && value !== "") return value;
  }
  return undefined;
}

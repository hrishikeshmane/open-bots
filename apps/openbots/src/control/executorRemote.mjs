// Apps on another computer (Connect apps' "Use another computer", for a computer that can't run
// Executor): the owner names it as user@host and OpenBots would run Executor there over SSH (as
// `openbots connect user@host` reaches a remote server) and tunnel its loopback port back. Not
// built yet: POST /v1/executor/remote checks the host and answers `coming_soon`, so the dialog can
// say so plainly. Nothing is contacted.
import { GuardError } from "./fsguard.mjs";

const USER = /^[a-z_][a-z0-9_.-]{0,31}$/i;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

/** `user@host` (or a bare host), as `ssh` takes it; never an option (`-o…`) or a path. Throws a 400 line. */
export function parseRemoteHost(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  const at = value.lastIndexOf("@");
  const user = at === -1 ? null : value.slice(0, at);
  const host = at === -1 ? value : value.slice(at + 1);
  if (value.length === 0) throw new GuardError(400, "Type the computer as user@host.", "bad_host");
  if ((user !== null && !USER.test(user)) || !HOST.test(host)) throw new GuardError(400, "That isn't a computer address. Type it as user@host, like me@desktop.local.", "bad_host");
  return { user, host };
}

/** POST /v1/executor/remote { host }: `{ state: "coming_soon", host, message }`. */
export function remoteExecutor(body) {
  const { user, host } = parseRemoteHost(body?.host);
  return { state: "coming_soon", host: user ? `${user}@${host}` : host, message: "Running apps on another computer is coming soon. For now, apps run on a computer with a newer system." };
}

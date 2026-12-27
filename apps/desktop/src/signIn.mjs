/**
 * "Sign in to Claude" and "Sign in to Codex" from the web app: Terminal opens on the provider's own
 * login command, T3 Code's (apps/web providerReadiness.logic.ts): `claude auth login`, the owner's
 * login the Bots use (sandbox.mjs ownerLoginStore), and `codex login` into the Codex Bots' own
 * home, or the owner's own while the Bots use theirs (codexSignIn.mjs codexLogin). A `.command` file is what macOS opens in Terminal; it runs
 * with the PATH the app took from the login shell (shellEnv.mjs), so an nvm install finds its Node.
 * The web app's sign-in probe notices the login by itself.
 */
import * as fs from "node:fs";
import * as path from "node:path";

const shQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

/** What each provider's sign-in runs: its CLI (found by the app, else by name) and T3's arguments. */
export const SIGN_IN = Object.freeze({
  claude: { cli: "claude", args: ["auth", "login"], title: "Claude Code", note: "Your OpenBots Bots use this sign-in." },
  codex: { cli: "codex", args: ["login"], title: "Codex", note: "This signs in your OpenBots Codex Bots, not your own Codex.", sharedNote: "Your OpenBots Codex Bots use this sign-in." },
});

/** The script Terminal runs: the PATH, the provider's variables (`env`), a line (`shared`: Codex Bots on the owner's own sign-in) on what this is, then its login. */
export function signInScript({ provider, binary = null, pathValue = "", env = {}, shared = false }) {
  const plan = SIGN_IN[provider];
  return [
    "#!/bin/sh",
    ...(pathValue ? [`PATH=${shQuote(pathValue)}`, "export PATH"] : []),
    ...Object.entries(env).flatMap(([name, value]) => [`${name}=${shQuote(value)}`, `export ${name}`]),
    "clear",
    `printf '%s\\n\\n' ${shQuote(`Sign in to ${plan.title}. ${shared ? plan.sharedNote : plan.note} Close this window when you are done.`)}`,
    `exec ${[binary ?? plan.cli, ...plan.args].map(shQuote).join(" ")}`,
    "",
  ].join("\n");
}

/** Writes the script (0700) under `dir` and returns the command that opens it in Terminal. */
export function signInCommand({ dir, ...options }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `Sign in to ${SIGN_IN[options.provider].title}.command`);
  fs.writeFileSync(file, signInScript(options), { mode: 0o700 });
  fs.chmodSync(file, 0o700);
  return { command: "/usr/bin/open", args: ["-a", "Terminal", file], file };
}

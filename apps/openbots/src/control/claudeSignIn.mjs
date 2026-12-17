// Signing the Bots in to Claude from the app ("Connect Claude"): Claude Code's own
// `claude auth login` as a child the launcher owns, its link (and whether it asks for a code)
// handed to the app through the control API, the code the person copies typed into it for them.
//
// Where the sign-in goes: OpenBots' own store, `<state>/claude-bots` (CLAUDE_CONFIG_DIR and
// CLAUDE_SECURESTORAGE_CONFIG_DIR both point there: `.credentials.json` on Linux, the keychain item
// suffixed with that folder's hash on macOS), never the owner's `~/.claude`. The Bots read it only
// while the owner has no sign-in of their own (sandbox.mjs ownerLoginStore), and their shells can't
// read it (config.mjs credentialFiles). After the CLI says it is done, `claude auth status` with the
// same store must say signed in; only then is it "connected" (and T3's own probe is what the app
// trusts in the end). The link, the code and the CLI's output are never logged or stored.
//
// States: idle → starting → waiting (the link is known) → checking → connected | failed | cancelled.
// A failed, cancelled or timed-out sign-in can be started again. "connected" is said for
// CONNECTED_HOLD_MS, while T3's probe catches up, then the sign-in reads as idle again: past that,
// T3's probe alone says whether the Bots are signed in, and a sign-in that ended or was refused
// since gets the app's Connect Claude button back, not a "Checking your sign-in…" that never ends.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { APP_SIGN_IN_MARKER, SYSTEM_PATH_DIRS } from "./sandbox.mjs";

/** A sign-in left waiting this long is stopped (the app offers Try again). */
export const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const OUTPUT_LIMIT = 32 * 1024;
const STATUS_TIMEOUT_MS = 30_000;
/** How long a confirmed sign-in reads as "connected" (the app waits that long for T3's probe to say signed in). */
export const CONNECTED_HOLD_MS = 60_000;
/** Hosts a sign-in link may point at: Claude's own. Anything else the CLI prints is never handed on. */
const LINK_HOSTS = /^(?:[a-z0-9-]+\.)*(?:claude\.ai|claude\.com|anthropic\.com)$/u;
/** What a pasted code may be: Claude's are letters, digits and `-_#.~`. */
const CODE = /^[A-Za-z0-9._~#-]{6,512}$/u;

export const SIGN_IN_FAILURES = Object.freeze({
  failed: { message: "Claude didn't finish signing in.", next: "Try again." },
  code: { message: "That code didn't work.", next: "Try again, and copy the whole code from the sign-in page." },
  "not-signed-in": { message: "Claude says it still isn't signed in.", next: "Try again with the account you use for Claude." },
  cancelled: { message: "Signing in stopped.", next: "Try again when you're ready." },
  timeout: { message: "Signing in took too long, so it stopped.", next: "Try again." },
  start: { message: "Claude Code didn't start.", next: "Try again. If it keeps happening, reinstall Claude Code." },
});

/** The first sign-in link in the CLI's output (https, on Claude's own hosts), or null. */
export function signInLink(output) {
  for (const match of String(output).matchAll(/https:\/\/[^\s"'<>`]+/gu)) {
    try {
      const url = new URL(match[0]);
      if (url.protocol === "https:" && url.username === "" && url.password === "" && LINK_HOSTS.test(url.hostname)) return url.href;
    } catch {
      // not a URL
    }
  }
  return null;
}

/** The environment the login child gets: no provider variables of the owner's, the Bots' own store. */
export function signInEnvironment({ claude, configDir, home, platform = process.platform }) {
  // node's own dir too: a CLI installed with npm is a node script.
  const dirs = [...new Set([path.dirname(claude), ...SYSTEM_PATH_DIRS, path.dirname(process.execPath)])];
  return {
    PATH: dirs.join(path.delimiter),
    HOME: home,
    CLAUDE_CONFIG_DIR: configDir,
    CLAUDE_SECURESTORAGE_CONFIG_DIR: configDir,
    DISABLE_AUTOUPDATER: "1",
    // The app opens the link in the person's own browser; the CLI opening one here would be a second.
    BROWSER: platform === "darwin" ? "/usr/bin/true" : "/bin/true",
    NO_COLOR: "1",
    TERM: "dumb",
    LANG: process.env.LANG || "C.UTF-8",
  };
}

/**
 * One sign-in at a time. `claudePath()`: the CLI to run (null: not installed); `onConnected()`:
 * after a sign-in is confirmed (the launcher points the Bots at it and asks T3 to look again).
 */
export function createClaudeSignIn({ configDir, home, claudePath, onConnected = () => {}, log = () => {}, timeoutMs = SIGN_IN_TIMEOUT_MS, spawnImpl = spawn, platform = process.platform, now = Date.now }) {
  let state = { phase: "idle", url: null, needsCode: false, failure: null, startedAt: null };
  let connectedAt = null;
  let child = null;
  let output = "";
  let submitted = false;
  let timer = null;
  let ended = false;
  const set = (next) => {
    state = { ...state, ...next };
  };
  const fail = (reason, phase = "failed") => set({ phase, url: null, needsCode: false, failure: { reason, ...SIGN_IN_FAILURES[reason] } });
  const stopChild = () => {
    if (child === null) return;
    const doomed = child;
    child = null;
    try {
      doomed.kill("SIGTERM");
    } catch {
      // gone
    }
    setTimeout(() => {
      if (doomed.exitCode === null && doomed.signalCode === null) {
        try {
          doomed.kill("SIGKILL");
        } catch {
          // gone
        }
      }
    }, 3000).unref?.();
  };
  const finish = () => {
    clearTimeout(timer);
    timer = null;
    stopChild();
  };

  const confirm = (claude, env) =>
    new Promise((resolve) => {
      let text = "";
      let status;
      try {
        status = spawnImpl(claude, ["auth", "status", "--json"], { env, cwd: configDir, stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        resolve(false);
        return;
      }
      const kill = setTimeout(() => status.kill("SIGKILL"), STATUS_TIMEOUT_MS);
      status.stdout.on("data", (chunk) => {
        if (text.length < OUTPUT_LIMIT) text += chunk;
      });
      status.on("error", () => resolve(false));
      status.on("close", () => {
        clearTimeout(kill);
        try {
          resolve(JSON.parse(text)?.loggedIn === true);
        } catch {
          resolve(false);
        }
      });
    });

  return {
    state: () => (state.phase === "connected" && connectedAt !== null && now() - connectedAt >= CONNECTED_HOLD_MS ? { ...state, phase: "idle" } : state),
    /** Starts a sign-in, or returns the one under way. */
    start() {
      if (["starting", "waiting", "checking"].includes(state.phase)) return state;
      const claude = claudePath();
      if (claude === null) {
        fail("start");
        return state;
      }
      fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
      const env = signInEnvironment({ claude, configDir, home, platform });
      output = "";
      submitted = false;
      ended = false;
      set({ phase: "starting", url: null, needsCode: false, failure: null, startedAt: new Date().toISOString() });
      let proc;
      try {
        proc = spawnImpl(claude, ["auth", "login", "--claudeai"], { env, cwd: configDir, stdio: ["pipe", "pipe", "pipe"] });
      } catch {
        fail("start");
        return state;
      }
      child = proc;
      log("claude sign-in: started");
      const read = (chunk) => {
        if (output.length >= OUTPUT_LIMIT || child !== proc) return;
        output += chunk;
        const url = signInLink(output);
        const needsCode = /paste\s+(the\s+)?code/iu.test(output);
        if (url !== null && state.phase === "starting") set({ phase: "waiting", url, needsCode });
        else if (state.phase === "waiting" && needsCode !== state.needsCode) set({ needsCode });
      };
      proc.stdout.on("data", read);
      proc.stderr.on("data", read);
      proc.stdin.on("error", () => {});
      proc.on("error", () => {
        if (child !== proc) return;
        finish();
        fail("start");
        log("claude sign-in: didn't start");
      });
      proc.on("close", (code) => {
        if (ended) return;
        ended = true;
        // Stopped by cancel or the timeout: that state stands.
        if (child !== proc) return;
        finish();
        if (code !== 0) {
          fail(submitted ? "code" : "failed");
          log(`claude sign-in: ended (exit ${code})`);
          return;
        }
        set({ phase: "checking", url: null, needsCode: false });
        void confirm(claude, env).then((signedIn) => {
          if (state.phase !== "checking") return;
          if (!signedIn) {
            fail("not-signed-in");
            log("claude sign-in: the CLI finished but isn't signed in");
            return;
          }
          // macOS keeps it in the keychain: this says the app's sign-in is there (sandbox.mjs ownerLoginStore).
          try {
            fs.writeFileSync(path.join(configDir, APP_SIGN_IN_MARKER), `${JSON.stringify({ version: 1, at: new Date().toISOString() })}\n`, { mode: 0o600 });
          } catch {
            // Linux reads the credentials file itself; on macOS the next sign-in writes it again.
          }
          set({ phase: "connected", failure: null });
          connectedAt = now();
          log("claude sign-in: connected");
          try {
            onConnected();
          } catch (error) {
            log(`claude sign-in: ${error?.message ?? error}`);
          }
        });
      });
      timer = setTimeout(() => {
        if (child !== proc) return;
        finish();
        fail("timeout", "cancelled");
        log("claude sign-in: timed out");
      }, timeoutMs);
      timer.unref?.();
      return state;
    },
    /** Types the code the sign-in page showed into the CLI. Throws on a code that can't be one or when nothing waits. */
    submitCode(code) {
      if (state.phase !== "waiting" || child === null) return { ok: false, reason: "not-waiting" };
      const text = typeof code === "string" ? code.trim() : "";
      if (!CODE.test(text)) return { ok: false, reason: "bad-code" };
      submitted = true;
      child.stdin.write(`${text}\n`);
      set({ phase: "checking", url: null, needsCode: false });
      return { ok: true };
    },
    cancel() {
      if (!["starting", "waiting", "checking"].includes(state.phase)) return state;
      finish();
      fail("cancelled", "cancelled");
      log("claude sign-in: cancelled");
      return state;
    },
    close() {
      finish();
    },
  };
}

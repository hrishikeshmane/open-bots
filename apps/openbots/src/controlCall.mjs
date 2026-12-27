// The CLI's calls to this install's own launcher API (remoteCli.mjs, `openbots status --bots`,
// `openbots answer`, `openbots routines`): the master token from <state>/control/token, sent only
// after the API proved it holds that token (challenge.mjs), as `pair` does. The proof and the call each
// go through the API's private door, or on a connection checked as it opens (control/door.mjs).
// A refusal dies with the API's own status word (statusWords.mjs `httpWord`).
import * as fs from "node:fs";

import { challengeControl } from "./control/challenge.mjs";
import { controlPaths, controlUrl } from "./control/config.mjs";
import { launcherConnection } from "./control/door.mjs";
import { freshFetch } from "./control/freshFetch.mjs";
import { readControlToken } from "./control/token.mjs";
import { busySignal, launcherState, proveLauncher, silentWords, waitingWords } from "./launcherBusy.mjs";
import { refusalIn } from "./serverGuard.mjs";
import { httpWord, StatusError } from "./statusWords.mjs";

/** This install's own launcher, waited for while it is busy or starting (launcherBusy.mjs); said on stderr, so a command's output stays its own. */
const ownLauncherWait = (layout, port) => ({ look: () => launcherState(layout, port), onWait: (state) => process.stderr.write(`[openbots] ${waitingWords(state)}\n`) });

/**
 * `{ token, api }` for one CLI command. `running()`: this install's supervisor is up. `notRunning(line)`:
 * `[message, word]` while it isn't (cli/context.mjs notRunningWords: setup first where it never finished).
 */
export function createControlCall({ layout, port, die, running, notRunning = (line) => [line, "SERVER_NOT_RUNNING"], fetch: doFetch = freshFetch, wait = ownLauncherWait(layout, port) }) {
  const controlDir = controlPaths(layout).controlDir;
  const cli = layout.dev ? "npm run openbots --" : "openbots";

  const token = () => {
    const value = fs.existsSync(controlDir) ? readControlToken(controlDir) : null;
    if (!value) die(`this install has no launcher token yet: run \`${cli} start\` first`, "NO_TOKEN");
    return value;
  };

  /** A call to this install's launcher API with the master token, after it proved it holds the token. */
  async function api(method, route, body) {
    return call(method, route, body, die);
  }

  const send = doFetch;
  /**
   * The same call, throwing (StatusError) instead of exiting: for a check made inside an open server session, which must still be revoked.
   * `error.lost`: the call went out and no answer came back, so it may have been done all the same.
   */
  async function apiTry(method, route, body) {
    let lost = false;
    const watched = async (...args) => {
      lost = true;
      const response = await send(...args).catch((error) => {
        // Refused before a byte was written: nothing went out.
        lost = refusalIn(error) === null;
        throw error;
      });
      lost = false;
      return response;
    };
    const fail = (message, word) => {
      throw new StatusError(word, message);
    };
    try {
      return await call(method, route, body, fail, watched);
    } catch (error) {
      throw Object.assign(error, { lost });
    }
  }

  async function call(method, route, body, die, doFetch = send) {
    if (!running()) {
      const [message, word] = notRunning(`this install isn't running: \`${cli} start\` first`);
      die(message, word);
    }
    const secret = token();
    /** The last connection refused because another program is at the port. */
    let other = null;
    const createConnection = launcherConnection({ controlDir, port, refused: (verdict) => (other = verdict.exposed ? verdict : null) });
    const challenge = (at, token, options) => challengeControl(at, token, { ...options, fetchImpl: (url, init) => freshFetch(url, { ...init, createConnection }) });
    const proof = await proveLauncher(port, secret, { attempts: 3, challenge, ...wait });
    /** What a person reads for an answer that never came. */
    const silent = (state) => {
      const [message, word] = silentWords(state, controlUrl(port));
      return die(message, word);
    };
    const notOurs = (why) => die(`the launcher API at ${controlUrl(port)} didn't prove it is this install's (${why}); nothing was sent to it`, "NOT_THIS_INSTALL");
    if (proof.answer === "none" && other !== null) notOurs(other.reason);
    if (proof.answer === "none" && proof.state !== null) silent(proof.state);
    if (proof.answer !== "ours") notOurs(proof.answer === "none" ? "no answer" : `HTTP ${proof.status}`);
    const limit = busySignal({ afterMs: 60_000, waitMs: 60_000, look: wait.look });
    const response = await doFetch(`${controlUrl(port)}${route}`, {
      method,
      headers: { authorization: `Bearer ${secret}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: limit.signal,
      redirect: "error",
      createConnection,
    })
      .catch((error) => {
        const refusal = refusalIn(error);
        if (refusal?.verdict.exposed) return notOurs(refusal.verdict.reason);
        return limit.signal.aborted || refusal !== null ? silent(wait.look() ?? "silent") : Promise.reject(error);
      })
      .finally(limit.clear);
    const json = await response.json().catch(() => null);
    if (!response.ok) die(json?.error ?? `the launcher API answered HTTP ${response.status}`, httpWord(response.status, json));
    return json;
  }

  return { token, api, apiTry };
}

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";

import { browserLauncher, openInBrowser } from "../browser.mjs";
import { willChange } from "../chatsCopy.mjs";
import { browserSessionLabel, createBrowsers } from "../control/browsers.mjs";
import { controlPaths, controlUrl } from "../control/config.mjs";
import { createDevices } from "../control/devices.mjs";
import { forgetPairingOrigins, launcherWebPort, pairingControlParams } from "../control/launcher.mjs";
import { readControlToken } from "../control/token.mjs";
import { endSignIns } from "../endSignIns.mjs";
import { cleanEnv } from "../env.mjs";
import { launcherState, proveLauncher, silentWords, waitingWords } from "../launcherBusy.mjs";
import { checkListener } from "../listener.mjs";
import { homeShort } from "../paths.mjs";
import { terminalQr } from "../remote/qr.mjs";
import { resolveT3 } from "../runtime.mjs";
import { clearCachedSession, DEFAULT_PAIRING_TTL, DEFAULT_SCRIPT_TTL, expandScopes, formatPairedSessions, pairedSessions, parseIssuedSession, readCachedSession, SCRIPT_LABEL, SCRIPT_SCOPES, scriptSessionsToPrune, tokenOptionsProblem, writeCachedSession } from "../scriptToken.mjs";
import { wordOf } from "../statusWords.mjs";
import { descriptor, devViteHolds, diskFullWords, liveSupervisor, NEVER_STARTED, neverStarted, NOT_SET_UP, notSetUp, ownEnvironmentId, readSupervisorConfig, refuseConflictingPorts, remoteCli, t3Cli, t3Connection, t3Listener } from "./context.mjs";
import { freshFetch } from "../control/freshFetch.mjs";

/** `browserId`: the launcher token the link's ticket will make (control/browsers.mjs), named in the server pairing's label. */
export function mintPairing(cli, browserId = null) {
  const raw = t3Cli(cli, ["auth", "pairing", "create", "--json", "--ttl", cli.values.ttl ?? DEFAULT_PAIRING_TTL, "--label", browserId === null ? "bot-web" : browserSessionLabel(browserId)]);
  const parsed = JSON.parse(raw.slice(raw.indexOf("{")));
  const token = parsed.credential ?? parsed.token ?? parsed.pairingToken;
  if (typeof token !== "string") cli.die(`unexpected pairing output: ${raw}`, "SERVER_COMMAND_FAILED");
  return token;
}

/**
 * Before a link carries this install's pairing code and launcher token (fresh-install QA FI-03 and
 * its security review). Nothing secret is sent to check any of them:
 * - the T3 at its host is this install's: its environment id, and on Linux its socket is held in
 *   this install's supervisor's process group (the id alone is public, so a listener could replay it);
 * - the launcher API at `control=` proves it holds this install's token without receiving it (the
 *   challenge, challenge.mjs), and on Linux this install's supervisor holds the socket (a dev
 *   control-API sidecar on another port: a process of this user);
 * - the web app the link opens (it reads the code and the token from the fragment) is this install's:
 *   in prod its own port only; in dev another port (a worktree's bot-web) unless that port serves
 *   another launcher's bundle; on Linux no other user's process (and, when the supervisor serves the
 *   web app there, the supervisor) listens on it.
 */
export async function verifyPairTargets(cli) {
  // Never started (nothing recorded, no supervisor): what answers on the default ports is another install's.
  if (cli.recordedPorts === null && liveSupervisor(cli) === null && notSetUp(cli)) cli.die(NOT_SET_UP, "SERVER_MISSING");
  if (cli.recordedPorts === null && liveSupervisor(cli) === null && cli.ports.t3.source === "default") cli.die(`this install (${homeShort(cli.layout.root)}) hasn't started yet; start it first (\`openbots start\`)`, "SERVER_NOT_RUNNING");
  const env = await descriptor(cli);
  // "drop --port" only when a --port was given; stopped meanwhile (a `stop` after a restart): said as that.
  const notRunning = () => {
    const asked = cli.ports.t3.source === "--port" && cli.recordedPorts !== null && cli.recordedPorts.t3 !== cli.t3Port ? `, or drop --port (this install runs on :${cli.recordedPorts.t3})` : "";
    const down = cli.recordedPorts === null ? "this install hasn't started yet" : "this install isn't running (it was stopped)";
    cli.die(liveSupervisor(cli) === null ? `${down}; \`openbots start\` starts it${asked}` : `the server does not answer at ${cli.t3Url}${asked}`, liveSupervisor(cli) === null ? "SERVER_NOT_RUNNING" : "SERVER_UNHEALTHY");
  };
  if (!env) notRunning();
  const own = ownEnvironmentId(cli);
  if (own !== null && env.environmentId !== own) {
    cli.die(`another server answers at ${cli.t3Url} (environment ${env.environmentId}; this install's is ${own}). This install runs on :${cli.recordedPorts?.t3 ?? "?"}; drop --port.`, "NOT_THIS_INSTALL");
  }
  const supervisorPid = liveSupervisor(cli);
  const t3 = t3Listener(cli);
  // It answered, then nothing listens: stopped just now (a `stop` meanwhile), not another program.
  if (t3.supported && t3.listening === false) notRunning();
  if (t3.supported && !t3.ok) cli.die(`${t3.reason}: not this install's server, and a link would hand it this install's pairing code. ${supervisorPid === null ? "Start this install first (`openbots start`)." : `This install's server runs under supervisor ${supervisorPid}.`}`, "NOT_THIS_INSTALL");
  const controlDir = controlPaths(cli.layout).controlDir;
  const token = fs.existsSync(controlDir) ? readControlToken(controlDir) : null;
  if (token) {
    // The recorded port is the supervisor's own; a dev sidecar (scripts/qa/control-sidecar.mjs) has another.
    const sidecar = cli.recordedPorts !== null && cli.ctlPort !== cli.recordedPorts.control;
    const proof = await proveLauncher(cli.ctlPort, token, launcherWait(cli));
    if (proof.answer === "none") {
      const [message, word] = silentWords(proof.state, controlUrl(cli.ctlPort));
      cli.die(message, word);
    }
    const control = checkListener(cli.ctlPort, { pids: sidecar ? null : supervisorPid === null ? [] : [supervisorPid] });
    if (proof.answer === "other") {
      // A launcher from before the challenge answers it 401 (its bearer gate). On Linux, this
      // install's own supervisor holding the socket proves it as well. Nothing is sent either way.
      const legacy = proof.status === 401 && !sidecar && control.supported && control.ok;
      if (!legacy) {
        cli.die(`the launcher API at ${controlUrl(cli.ctlPort)} did not prove it holds this install's token (HTTP ${proof.status}): another OpenBots install, another program, or this install's launcher from before that check (\`openbots restart\` updates it). A link would hand the token to it. This install's launcher API is on :${cli.recordedPorts?.control ?? "?"}.`, "NOT_THIS_INSTALL");
      }
      cli.say(`this install's launcher API (supervisor ${supervisorPid}) predates the token challenge; checked by the process that holds its port instead. \`openbots restart\` updates it.`);
      cli.controlPredatesTickets = true;
    }
    if (control.supported && !control.ok) cli.die(`${control.reason}: not this install's launcher API, and a link would hand it this install's token.`, "NOT_THIS_INSTALL");
  }
  const served = readSupervisorConfig(cli);
  const web = checkListener(cli.webPort, { pids: supervisorPid !== null && served?.webRoot && served.webPort === cli.webPort ? [supervisorPid] : null });
  // Nobody was seen there, and another account's program could not have been: no link, and nobody blamed.
  if (web.supported && web.listening === null) cli.die(`OpenBots couldn't check who holds its web app's port: ${web.reason}, and a link could hand it the pairing code and the launcher token`, "PORT_UNCHECKED");
  if (web.supported && web.listening && !web.ok) {
    const vite = await devViteHolds(cli, web);
    if (!vite.ok) cli.die(`${web.reason}${vite.why ? ` (${vite.why})` : ""}: not this install's web app, and the link would hand it the pairing code and the launcher token.`, "NOT_THIS_INSTALL");
  }
  const ownWeb = cli.recordedPorts?.web ?? launcherWebPort(cli.layout);
  if (ownWeb !== null && cli.webPort !== ownWeb) {
    if (!cli.layout.dev) cli.die(`this install's web app is on :${ownWeb}; a link for :${cli.webPort} would hand this install's token to another page. Drop --web-port.`, "PORT_CONFLICT");
    const other = await fetch(`http://127.0.0.1:${cli.webPort}/openbots.json`, { signal: AbortSignal.timeout(2000) })
      .then((response) => (response.ok && /json/.test(response.headers.get("content-type") ?? "") ? response.json() : null))
      .catch(() => null);
    if (other !== null && typeof other?.defaultServerUrl === "string" && other.defaultServerUrl !== cli.t3Url) {
      cli.die(`:${cli.webPort} serves another OpenBots (its server is ${other.defaultServerUrl}, this install's is ${cli.t3Url}); a link for it would hand this install's token over.`, "NOT_THIS_INSTALL");
    }
  }
  return env;
}

/**
 * How a command here waits for its own launcher while that is busy or starting (launcherBusy.mjs),
 * said once: `cli.saysWait` instead, for a command with progress lines of its own (`openbots setup`).
 */
const launcherWait = (cli) => ({ look: () => launcherState(cli.layout, cli.ctlPort), onWait: (state) => (cli.saysWait ?? ((busy) => cli.say(waitingWords(busy))))(state) });

/**
 * A fresh one-time pairing (verifyPairTargets ran first): its code, and the link that carries it,
 * the control API's URL and a one-time 60-second ticket for its token (the secrets only in the
 * fragment; never the token itself: a link rides in a browser's argv).
 */
export async function mintPairingLink(cli) {
  // A launcher API from before the challenge predates pairing tickets too: asking it for one would
  // send it the token (FI-03: nothing goes to a listener that hasn't proved itself), so stop here.
  if (cli.controlPredatesTickets) cli.die("this install's launcher API predates pairing tickets, so a link can't carry one: `openbots restart` updates it, then pair again", "SERVER_UNHEALTHY");
  const control = await pairingControlParams(cli.layout, { port: cli.ctlPort, webPort: cli.webPort, addOrigins: !cli.values["no-origins"], wait: launcherWait(cli) }).catch((error) => {
    const full = diskFullWords(cli, error, "a pairing link couldn't be saved");
    return full !== null ? cli.die(full, "DISK_FULL") : cli.die(error.message, wordOf(error, "SERVER_UNHEALTHY"));
  });
  const token = mintPairing(cli, control.browserId);
  return { token, link: `${cli.webUrl}/pair?host=${encodeURIComponent(cli.t3Url)}${control.query}#token=${token}${control.fragment}` };
}

export async function printPairing(cli, { qr = false, first = null } = {}) {
  await verifyPairTargets(cli);
  // Said only once there is a link to open: a refusal never follows a promise of one.
  if (first !== null) cli.say(first);
  const { token, link } = await mintPairingLink(cli);
  const ttl = cli.values.ttl ?? DEFAULT_PAIRING_TTL;
  // The link carries a one-minute launcher ticket; the code alone lasts longer: each said as its own.
  if (!link.includes("controlTicket=")) {
    cli.say(`pairing code (one-time, valid ${ttl}): ${token}`);
    cli.say(`open: ${link}`);
  } else {
    cli.say(`open: ${link}`);
    cli.say("open the link within a minute (it works once); `openbots pair` prints a fresh one");
    cli.say(`for another device only (its Connect page, through remote access), the pairing code: ${token} (one-time, valid ${ttl}). A browser on this computer needs the link`);
  }
  if (qr) process.stdout.write(`${await terminalQr(link)}\n`);
}

/**
 * `pair --json`: the pairing as one JSON line for `openbots connect` on another computer, which
 * reads it over SSH and opens the link in its own browser (connect-like-t3 §3). The same checks
 * first: nothing is minted for ports another program holds.
 */
export async function printPairingJson(cli) {
  const env = await verifyPairTargets(cli);
  const { link } = await mintPairingLink(cli);
  const line = {
    openbots: cli.version,
    serverVersion: env.serverVersion ?? null,
    environmentId: env.environmentId ?? null,
    home: cli.layout.root,
    ports: { web: cli.webPort, server: cli.t3Port, control: cli.ctlPort },
    expiresIn: cli.values.ttl ?? DEFAULT_PAIRING_TTL,
    link,
  };
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

/**
 * Hands this computer's browser a fresh pairing link (connect-like-t3 §2): opened where there is a
 * desktop browser and a person at the terminal (`start` and `setup`: a TTY; `openbots open`
 * always tries), printed otherwise, with a QR code for `open`. The link never goes into the
 * output when it was opened.
 */
export async function deliverPairing(cli, { explicit = false } = {}) {
  const spelled = cli.layout.dev ? "npm run openbots --" : "openbots";
  const launcher = cli.values.print || cli.values["no-browser"] ? { command: null, reason: null } : browserLauncher();
  const person = explicit || Boolean(process.stdout.isTTY);
  if (launcher.command === null || !person) {
    const first = explicit && launcher.reason ? `no browser to open here (${launcher.reason}): open this link in a browser that reaches ${cli.webUrl}` : null;
    return printPairing(cli, { qr: explicit, first });
  }
  await verifyPairTargets(cli);
  const { link } = await mintPairingLink(cli);
  if (await openInBrowser(link, launcher)) {
    cli.say(`opened in your ${launcher.windows ? "Windows " : ""}browser, signed in; for another browser, \`${spelled} pair\` prints a sign-in link`);
    return;
  }
  cli.say(`could not start ${launcher.command}; open this link in a browser here:`);
  cli.say(`open: ${link}`);
}

/**
 * Setup's ending (setup.mjs): a fresh signed-in link opened in this computer's browser when there
 * is one and a person is at the terminal (`{ opened: true }`), else handed back for setup to print
 * with its own words (`{ opened: false, link, reason }`).
 */
export async function setupPairing(cli) {
  const launcher = cli.values.print || cli.values["no-browser"] ? { command: null, reason: null } : browserLauncher();
  await verifyPairTargets(cli);
  const { link } = await mintPairingLink(cli);
  if (launcher.command !== null && process.stdout.isTTY && (await openInBrowser(link, launcher))) return { opened: true };
  return { opened: false, link, reason: launcher.reason ?? null };
}

/**
 * A scoped bearer for scripts. Reuses the cached session (one per state root)
 * while it has >2 min left; otherwise issues one with a short TTL (15m by
 * default, --ttl to change) labeled openbots-scripts. --json adds the session
 * id and expiry so callers can revoke it. `--scope S` (repeatable) issues a
 * fresh session with exactly those scopes (e.g. providers:manage for scripts
 * that register provider instances; only TOKEN_SCOPES); such sessions are never cached.
 */
/**
 * False only when this install's T3 says the cached session is not valid (revoked, reset). The
 * bearer goes only to a T3 whose socket this install's supervisor's group holds (listener.mjs, on
 * Linux; security review of FI-03). Where that can't be checked (no /proc/net: macOS), T3's own
 * CLI reads the session list locally instead, and nothing is sent. Not this install's T3, or none:
 * keep the cache; the caller will find out.
 */
export async function sessionStillValid(cli, session, { listener = t3Listener(cli), connection = t3Connection(cli) } = {}) {
  if (!listener.supported) return sessionListedLocally(cli, session.sessionId);
  if (!listener.ok) return true;
  try {
    const response = await freshFetch(`${cli.t3Url}/api/auth/session`, {
      headers: { authorization: `Bearer ${session.token}` },
      signal: AbortSignal.timeout(2000),
      createConnection: connection,
    });
    if (!response.ok) return true;
    return (await response.json())?.authenticated !== false;
  } catch {
    return true; // server down: keep the cache; the caller will find out
  }
}

/** `t3 auth session list` (the T3 home's database, no network) still lists the session; true when it can't tell. */
export function sessionListedLocally(cli, sessionId) {
  try {
    const t3 = resolveT3(cli.layout, cli.say);
    if (willChange(cli.layout, t3.version)) return true;
    const result = spawnSync(t3.command, ["auth", "session", "list", "--json", "--base-dir", cli.layout.t3Home], {
      cwd: cli.layout.t3Home,
      encoding: "utf8",
      env: cleanEnv({ ...t3.env, T3CODE_TELEMETRY_ENABLED: "false" }),
    });
    if (result.status !== 0) return true;
    const listed = JSON.parse(result.stdout.slice(result.stdout.search(/[[{]/)));
    const sessions = Array.isArray(listed) ? listed : (listed?.sessions ?? []);
    return sessions.some((entry) => entry?.sessionId === sessionId && !entry?.revokedAt);
  } catch {
    return true;
  }
}

export async function token(cli) {
  // A mistake in what to ask for is the person's to fix, said here, never the server's raw refusal.
  const problem = tokenOptionsProblem({ ttl: cli.values.ttl, scope: cli.values.scope });
  if (problem !== null) cli.die(problem, "USAGE");
  const custom = Boolean(cli.values.scope?.length);
  const scopes = custom ? expandScopes(cli.values.scope) : SCRIPT_SCOPES;
  let session = cli.values.fresh || cli.values.ttl || custom ? null : readCachedSession(cli.scriptTokenFile);
  if (session !== null && !(await sessionStillValid(cli, session))) {
    clearCachedSession(cli.scriptTokenFile);
    session = null;
  }
  if (session === null) {
    const raw = t3Cli(cli, [
      "auth", "session", "issue", "--json", "--ttl", cli.values.ttl ?? DEFAULT_SCRIPT_TTL, "--label", SCRIPT_LABEL,
      ...scopes.flatMap((scope) => ["--scope", scope]),
    ]);
    session = parseIssuedSession(raw);
    // Only the default-TTL, default-scope session is shared through the cache.
    if (!cli.values.ttl && !custom) writeCachedSession(cli.scriptTokenFile, session);
  }
  if (cli.values.json) {
    process.stdout.write(`${JSON.stringify({ token: session.token, sessionId: session.sessionId, expiresAt: session.expiresAt })}\n`);
  } else {
    process.stdout.write(`${session.token}\n`);
  }
}

export function revokeSession(cli, sessionId) {
  if (neverStarted(cli)) cli.die(`no session ${sessionId}: ${NEVER_STARTED(cli)}`, "NO_SUCH_SESSION");
  t3Cli(cli, ["auth", "session", "revoke", sessionId]);
  clearCachedSession(cli.scriptTokenFile, sessionId);
}

/**
 * `sessions`: the browsers and devices paired with this install (never the launcher's own
 * sessions); `--revoke <id>` signs one out (the web app's Forget can't: a browser can't end its
 * own server session, so it stays valid up to 30 days). Read from the server's own store, so it
 * works with the server stopped.
 */
export function sessions(cli) {
  const listed = (options) => {
    // A server that never started has paired nothing (and no home to run its CLI in).
    if (neverStarted(cli)) return [];
    const raw = t3Cli(cli, ["auth", "session", "list", "--json"], options);
    return pairedSessions(JSON.parse(raw.slice(raw.search(/[[{]/))));
  };
  const spelled = cli.layout.dev ? "npm run openbots --" : "openbots";
  const id = cli.values.revoke;
  if (id) {
    const all = listed();
    const { controlDir } = controlPaths(cli.layout);
    const target = all.find((session) => session.sessionId === id);
    if (target === undefined) cli.die(`no paired browser has session ${id}: \`${spelled} sessions\` lists them (the launcher's own sessions are never revoked here)`, "NO_SUCH_SESSION");
    // A phone still paired is signed out with its key and its pushes; one that isn't any more has only this session left to end.
    if (target.phone && fs.existsSync(controlDir) && createDevices({ controlDir }).get(target.phone) !== null) {
      cli.die(`session ${id} is phone ${target.phone}'s: \`${spelled} devices --revoke ${target.phone}\` signs it out of the launcher and the server, and stops its pushes`, "NO_SUCH_SESSION");
    }
    const browser = target.browser ?? null;
    // Its launcher key first (control/browsers.mjs; the running launcher reads the file on every
    // call): with it, the browser could make itself a new link while its session is being ended.
    let keyProblem = null;
    if (browser !== null) {
      try {
        createBrowsers({ controlDir }).revoke(browser);
      } catch (error) {
        // Its session is ended all the same.
        keyProblem = error?.message ?? String(error);
      }
    }
    const isTarget = (session) => session.sessionId === id || (browser !== null && session.browser === browser);
    // A link made for that browser and not used yet would sign it in again.
    const openLinks = () => {
      if (browser === null) return [];
      const raw = t3Cli(cli, ["auth", "pairing", "list", "--json"], { throws: true });
      return JSON.parse(raw.slice(raw.search(/[[{]/))).filter((link) => link.label === browserSessionLabel(browser)).map((link) => ({ kind: "pairing", id: link.id }));
    };
    const signIns = (found) => found.filter(isTarget).map((session) => ({ kind: "session", id: session.sessionId }));
    const keyWords = keyProblem === null ? "" : ` That browser's key to OpenBots on this computer still works (${keyProblem}): sign it out in the app too, Settings › Computer › Manage devices.`;
    let left;
    try {
      // Links before sessions: one used between the two answers is then a session in the second.
      const list = () => {
        const links = openLinks();
        return [...links, ...signIns(listed({ throws: true }))];
      };
      left = endSignIns({ list, end: (one) => t3Cli(cli, ["auth", one.kind, "revoke", one.id], { throws: true }) }, signIns(all));
    } catch (error) {
      cli.die(`session ${id} may still be signed in: ${error.message}${keyWords}`, error.word ?? "SERVER_COMMAND_FAILED");
    }
    if (left.length > 0) cli.die(`session ${id}'s ${target.phone ? "phone" : "browser"} is still signed in: the server was told to end it and still lists ${left.map((one) => (one.kind === "session" ? `session ${one.id}` : "a link made for it")).join(", ")}. Run this again.${keyWords}`, "SERVER_COMMAND_FAILED");
    if (keyProblem !== null) cli.die(`session ${id} is ended, but that browser isn't signed out.${keyWords}`, "INTERNAL");
    cli.say(`revoked session ${id}: that ${target.phone ? "phone" : "browser"} is signed out (pair it again to use it)`);
    return;
  }
  const paired = listed();
  process.stdout.write(cli.values.json ? `${JSON.stringify(paired)}\n` : `${formatPairedSessions(paired, { spelled })}\n`);
}

/** Revokes every openbots-scripts session except the cached one. Other labels are never touched. */
export function pruneScriptSessions(cli) {
  const keep = readCachedSession(cli.scriptTokenFile)?.sessionId ?? null;
  // A server that never started has issued nothing to prune.
  if (neverStarted(cli)) return cli.say(`revoked 0 ${SCRIPT_LABEL} session(s): this install hasn't started yet`);
  const raw = t3Cli(cli, ["auth", "session", "list", "--json"]);
  const ids = scriptSessionsToPrune(JSON.parse(raw.slice(raw.search(/[[{]/))), keep);
  for (const id of ids) revokeSession(cli, id);
  cli.say(`revoked ${ids.length} ${SCRIPT_LABEL} session(s)${keep ? `; kept the cached one (${keep})` : ""}`);
}

export async function runPairing(cli, command) {
  switch (command) {
    case "url": {
      refuseConflictingPorts(cli, { keys: ["t3", "web", "control"] });
      const sub = cli.positionals[1] ?? "show";
      const commands = remoteCli(cli);
      if (!["show", "status", "check", "off"].includes(sub)) cli.die(`url takes off, check or status (or nothing), not ${JSON.stringify(sub)}`, "USAGE");
      await (sub === "show" ? commands.url() : commands[sub]());
      break;
    }
    case "pair":
      if (cli.values["forget-origin"]?.length) {
        let result;
        try {
          result = forgetPairingOrigins(cli.layout, cli.values["forget-origin"], { ownWebPort: launcherWebPort(cli.layout) ?? cli.webPort, force: cli.values.force });
        } catch (error) {
          cli.die(error.message, wordOf(error, "USAGE"));
        }
        cli.say(result.removed.length > 0 ? `no longer allowed: ${result.removed.join(", ")}` : "none of those origins were allowed");
        cli.say(`allowed bot-web origins: ${result.remaining.join(", ") || "none"}`);
      } else if (cli.values.phone) {
        refuseConflictingPorts(cli, { keys: ["t3", "web", "control"] });
        await remoteCli(cli).pairPhone();
      } else {
        refuseConflictingPorts(cli, { keys: cli.layout.dev ? ["t3"] : ["t3", "web", "control"] });
        await (cli.values.json ? printPairingJson(cli) : printPairing(cli));
      }
      break;
    case "open":
      refuseConflictingPorts(cli, { keys: cli.layout.dev ? ["t3"] : ["t3", "web", "control"] });
      await deliverPairing(cli, { explicit: true });
      break;
    case "sessions":
      sessions(cli);
      break;
    case "token":
      refuseConflictingPorts(cli, { keys: ["t3"] });
      if (cli.values.revoke) {
        revokeSession(cli, cli.values.revoke);
        cli.say(`revoked session ${cli.values.revoke}`);
      } else if (cli.values.prune) {
        pruneScriptSessions(cli);
      } else {
        await token(cli);
      }
      break;
  }
}

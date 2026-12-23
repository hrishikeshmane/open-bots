// Remote access in the supervisor (docs/hld/phone-loop.md §7.3, §7.10): holds the server gate's
// port and re-verifies an `on` record against Tailscale at start and every 10 minutes.
//
//   - The gate listens on remote.json's `targets.server` for the supervisor's whole life once a
//     record names it, answering 503 while remote is off (security review of phase C: a port the
//     launcher let go could be taken by another program, which would then receive a phone's
//     pairing exchange). Turning remote off cuts every connection through it, live WebSockets too.
//   - "Our gate is listening on targets.server" is part of verification: if it can't bind
//     (EADDRINUSE: someone else holds the port), remote access turns off with that reason, and
//     verifiedAt is never refreshed while the gate isn't listening.
//   - Drift (Funnel, a mapping moved or removed, another login, another name, another launcher's
//     ports) turns remote access off at once. When Tailscale can't be read (logged out, stopped,
//     the CLI failing), the record isn't refreshed, so it reads as off once 25 minutes old.
//   - When the supervisor stops, an `on` record is marked unverified (it reads as off until the
//     next start has checked Tailscale and its own gate again).
//   - One origin (a record with `layout: "one-origin"`): the router (router.mjs) is held on
//     `targets.router` exactly as the gate is held on its port (the port is Serve's one target, so a
//     squatter there would get everything), and "our router is listening" is part of verification
//     too. It sends the server's paths to this gate, `/v1/*` to the launcher API and the rest to the
//     web app (`destinations`), and turning remote off cuts its connections as well.
import { activeRemote, readRemote, remoteState, STALE_AFTER_MS, turnRemoteOff, updateRemote, VERIFY_EVERY_MS } from "./config.mjs";
import { startGate } from "./gate.mjs";
import { startRouter } from "./router.mjs";
import { verifyRemote } from "./tailscale.mjs";

/** How often remote.json is looked at (a stat and a small read): the gate follows within this. */
export const WATCH_EVERY_MS = 3_000;
/** A failed (transient) check is tried again after this. */
const RETRY_AFTER_MS = 60_000;
/** A gate port that couldn't be bound is tried again after this (remote stays off meanwhile). */
const REBIND_AFTER_MS = 30_000;
/** What an on record's verifiedAt becomes when the supervisor stops: unverified until checked again. */
export const STOPPED_AT = "1970-01-01T00:00:00.000Z";

/**
 * `ports`: this install's `{ t3, web, control }` (a record for other targets is drift);
 * `forbidden`: loopback ports no Serve mapping may reach; `run`: the tailscale runner (tests);
 * `onOff({ reason, automatic })`: once each time remote access goes from on to off, by any hand:
 * the control API voids open claim codes and, when it turned itself off, sends the remote-off push.
 * `destinations`: `{ launcher, web }`, each `() => http.Server | null`, the router's other two
 * listeners (the gate is this manager's own).
 */
export function createRemoteManager({ controlDir, ports, forbidden = [], run, log = () => {}, onOff = () => {}, now = () => Date.now(), startGateImpl = startGate, startRouterImpl = startRouter, destinations = {}, upstreamGuard = null, upstreamConnection = null }) {
  let gate = null;
  let gatePort = null;
  /** The last bind failure: `{ port, code, at }`, or null. */
  let gateError = null;
  let starting = null;
  let timer = null;
  let lastAttempt = 0;
  let checking = null;
  let stopped = false;
  /** Whether the last tick saw remote access on (a change to off is reported once). */
  let wasActive = false;

  const closeGate = async (why) => {
    if (starting !== null) await starting.catch(() => {});
    if (gate === null) return;
    const closing = gate;
    gate = null;
    gatePort = null;
    closing.closeEverything();
    log(`remote: the server gate stopped (${why})`);
  };

  /** Listens on `port` (or keeps listening). Resolves once the bind succeeded or failed. */
  const holdGate = async (port) => {
    if (gate !== null && gatePort === port) return;
    if (gate !== null) await closeGate("its port changed");
    if (starting !== null) return starting;
    if (gateError !== null && gateError.port === port && now() - gateError.at < REBIND_AFTER_MS) return;
    starting = startGateImpl({
      port,
      upstreamPort: ports.t3,
      upstreamGuard,
      upstreamConnection,
      remote: () => activeRemote(controlDir, now()).record,
      pending: () => activeRemote(controlDir, now()).state === "pending",
      log,
    })
      .then((server) => {
        if (stopped) {
          server.closeEverything();
          return;
        }
        gate = server;
        gatePort = port;
        gateError = null;
        log(`remote: the server gate holds 127.0.0.1:${port}, in front of 127.0.0.1:${ports.t3}`);
      })
      .catch((error) => {
        gateError = { port, code: String(error?.code ?? "error"), at: now() };
        log(`remote: the server gate could not listen on 127.0.0.1:${port}: ${error?.message ?? error}`);
      })
      .finally(() => {
        starting = null;
      });
    return starting;
  };

  const gateListening = (record) => gate !== null && gatePort === record.targets.server;
  const gateRefusal = (record) =>
    `The server gate isn't listening on 127.0.0.1:${record.targets.server}${gateError?.port === record.targets.server ? ` (${gateError.code}: another program holds that port)` : ""}. Free the port, then run \`openbots remote enable\` again.`;

  // The router (one origin): held like the gate, on remote.json's `targets.router`.
  let router = null;
  let routerPort = null;
  let routerError = null;
  let routerStarting = null;
  const closeRouter = async (why) => {
    if (routerStarting !== null) await routerStarting.catch(() => {});
    if (router === null) return;
    const closing = router;
    router = null;
    routerPort = null;
    closing.closeEverything();
    log(`remote: the router stopped (${why})`);
  };
  const holdRouter = async (port) => {
    if (router !== null && routerPort === port) return;
    if (router !== null) await closeRouter("its port changed");
    if (routerStarting !== null) return routerStarting;
    if (routerError !== null && routerError.port === port && now() - routerError.at < REBIND_AFTER_MS) return;
    routerStarting = startRouterImpl({
      port,
      remote: () => activeRemote(controlDir, now()).record,
      destinations: { gate: () => gate, launcher: () => destinations.launcher?.() ?? null, web: () => destinations.web?.() ?? null },
      log,
    })
      .then((server) => {
        if (stopped) {
          server.closeEverything();
          return;
        }
        router = server;
        routerPort = port;
        routerError = null;
        log(`remote: the router holds 127.0.0.1:${port} (one origin: the web app, the gate, the launcher API)`);
      })
      .catch((error) => {
        routerError = { port, code: String(error?.code ?? "error"), at: now() };
        log(`remote: the router could not listen on 127.0.0.1:${port}: ${error?.message ?? error}`);
      })
      .finally(() => {
        routerStarting = null;
      });
    return routerStarting;
  };
  const oneOrigin = (record) => record?.layout === "one-origin";
  /** One origin: our router listens on the record's port. Three origins: nothing to hold. */
  const routerListening = (record) => !oneOrigin(record) || (router !== null && routerPort === record.targets.router);
  const routerRefusal = (record) =>
    `The router isn't listening on 127.0.0.1:${record.targets.router}${routerError?.port === record.targets.router ? ` (${routerError.code}: another program holds that port)` : ""}. Free the port, then run \`openbots url\` again.`;

  const turnOff = (reason) => {
    turnRemoteOff(controlDir, reason);
    log(`remote: turned off: ${reason}`);
    // The next tick tells onOff (the codes, the push) and drops connections: every way remote goes off takes that path.
  };

  /** Re-verifies an `on` record now: `{ ok, reason, transient }` (null when there is nothing to check). */
  async function verifyNow() {
    if (checking !== null) return checking;
    checking = (async () => {
      const record = readRemote(controlDir);
      if (record === null || record.state !== "on") return null;
      lastAttempt = now();
      if (record.targets.web !== ports.web || record.targets.launcher !== ports.control) {
        turnOff(`remote.json maps ports for another launcher (web ${record.targets.web}, launcher ${record.targets.launcher}); this one runs on ${ports.web} and ${ports.control}. Run \`openbots remote enable\` again.`);
        return { ok: false, transient: false, reason: "another launcher's ports" };
      }
      await holdGate(record.targets.server);
      if (!gateListening(record)) {
        const reason = gateRefusal(record);
        turnOff(reason);
        return { ok: false, transient: false, reason };
      }
      if (oneOrigin(record)) await holdRouter(record.targets.router);
      if (!routerListening(record)) {
        const reason = routerRefusal(record);
        turnOff(reason);
        return { ok: false, transient: false, reason };
      }
      const result = await verifyRemote(record, { run, forbidden });
      if (result.ok) {
        updateRemote(controlDir, (current) => (current === null || current.state !== "on" || current.host !== record.host || !gateListening(current) || !routerListening(current) ? undefined : { ...current, verifiedAt: new Date(now()).toISOString(), problem: null }));
      } else if (result.transient) {
        updateRemote(controlDir, (current) => (current === null || current.state !== "on" ? undefined : { ...current, problem: result.reason }));
        log(`remote: could not verify (${result.reason}); remote access reads as off if this lasts ${Math.round(STALE_AFTER_MS / 60_000)} minutes`);
      } else {
        turnOff(result.reason);
      }
      return result;
    })().finally(() => {
      checking = null;
    });
    return checking;
  }

  async function tick() {
    if (stopped) return;
    const record = readRemote(controlDir);
    // On as found (before this tick's checks): a turn-off below is reported.
    if (record !== null && remoteState(record, now()) === "on") wasActive = true;
    // The gate's port is held whenever a record names it, whatever its state.
    if (record !== null) await holdGate(record.targets.server);
    // So is the router's, for a one-origin record; a three-origin one lets it go.
    if (oneOrigin(record)) await holdRouter(record.targets.router);
    else if (record !== null && router !== null) await closeRouter("remote access uses three origins");
    // A pending record (the CLI's self-test) whose gate can't listen fails now, not after a timeout.
    if (record !== null && record.state === "pending" && remoteState(record, now()) === "pending" && !gateListening(record) && gateError?.port === record.targets.server) {
      turnOff(gateRefusal(record));
    } else if (oneOrigin(record) && record.state === "pending" && remoteState(record, now()) === "pending" && !routerListening(record) && routerError?.port === record.targets.router) {
      turnOff(routerRefusal(record));
    }
    if (record !== null && record.state === "on") {
      const due = now() - Date.parse(record.verifiedAt) >= VERIFY_EVERY_MS;
      const retry = record.problem !== null && now() - lastAttempt >= RETRY_AFTER_MS;
      const gateGone = !gateListening(record) || !routerListening(record);
      if ((due && now() - lastAttempt >= RETRY_AFTER_MS) || retry || lastAttempt === 0 || gateGone) await verifyNow().catch((error) => log(`remote: check failed: ${error?.message ?? error}`));
    }
    const current = activeRemote(controlDir, now());
    if (current.record === null) {
      // Off by any hand (the CLI, the web app, drift, gone stale): open claim codes are void, and
      // every connection through the gate is cut (it keeps the port, answering 503).
      if (wasActive) {
        wasActive = false;
        const stored = readRemote(controlDir);
        const manual = stored?.state === "off" && /^Turned off/.test(stored.off?.reason ?? "");
        const reason = stored?.state === "off" ? (stored.off?.reason ?? null) : "not verified for 25 minutes: Tailscale couldn't be checked";
        gate?.dropConnections();
        router?.dropConnections();
        try {
          onOff({ reason, automatic: !manual });
        } catch (error) {
          log(`remote: ${error?.message ?? error}`);
        }
      }
    } else if (current.state === "on") {
      // Only a change from on counts (a failed self-test, pending to off, had nothing to void).
      wasActive = true;
    }
  }

  return {
    start() {
      void tick();
      timer = setInterval(() => void tick(), WATCH_EVERY_MS);
      timer.unref?.();
    },
    /** The supervisor stops: the gate closes, and an on record reads as off until a start checks it again. */
    async stop() {
      stopped = true;
      if (timer !== null) clearInterval(timer);
      try {
        updateRemote(controlDir, (current) => (current?.state === "on" ? { ...current, verifiedAt: STOPPED_AT, problem: "OpenBots stopped: remote access comes back once the next start has checked it." } : undefined));
      } catch (error) {
        log(`remote: ${error?.message ?? error}`);
      }
      await closeRouter("the launcher stopped");
      await closeGate("the launcher stopped");
    },
    verifyNow,
    tick,
    gateRunning: () => gate !== null,
    routerRunning: () => router !== null,
    /** For the launcher API's remote status and the CLI's enable: `{ listening, port, error }`. */
    gateStatus: () => ({ listening: gate !== null, port: gatePort, error: gateError === null ? null : { port: gateError.port, code: gateError.code } }),
    /** The router's, the same shape. */
    routerStatus: () => ({ listening: router !== null, port: routerPort, error: routerError === null ? null : { port: routerError.port, code: routerError.code } }),
  };
}

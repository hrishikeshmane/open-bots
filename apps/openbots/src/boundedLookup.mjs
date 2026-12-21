// A name lookup that can never hold the launcher's exit.
//
// Node's own `dns.lookup` (what `fetch`, `https.request` and `net.connect` use by default) is the
// system's getaddrinfo, run in libuv's thread pool, and a process's exit waits for every thread
// pool job in flight: `process.exit` included, an aborted request or an unref'd socket included.
// On a network whose DNS never answers (packets dropped: a firewall, a captive network, a VPN gone)
// getaddrinfo lasts until the resolver gives up, 10 to 20 s with glibc's defaults, and so does the
// exit that follows it. `boundedLookup` asks the DNS servers itself (c-ares, `dns.Resolver`: plain
// sockets on the event loop, nothing in the thread pool) with one deadline, so a stop is never kept
// waiting by an answer nobody will read. When DNS fails fast (the name does not exist, no server
// listening, no server configured), the system lookup is asked once more (a hosts file entry, mDNS,
// a resolver the system reaches another way): only a lookup that ran out of time is not retried.
// A check that connects only to an address it checked may use it too (boundedLookupAll); a check
// whose address another program looks up again (Executor) keeps the system's lookup, as that one does.
import * as dns from "node:dns";
import { isIP } from "node:net";

/** How long one lookup may take, both families together. */
export const LOOKUP_TIMEOUT_MS = 5000;
/** DNS's failures that took their time: the system's lookup would wait as long again, so it is not asked. */
const SLOW = new Set([dns.TIMEOUT]);

const timedOut = (hostname) => Object.assign(new Error(`lookup of ${hostname} timed out`), { code: dns.TIMEOUT, hostname, syscall: "queryA" });

/**
 * A `lookup(hostname, options, callback)` for `net`, `tls`, `http(s).request`: the same answers
 * as `dns.lookup` (`{ all }`, `family` 0, 4 or 6), from the DNS servers in `servers` (default:
 * the process's own, `dns.getServers()` at each call) within `timeoutMs`. An IP address and a
 * `localhost` name never reach a DNS server. `systemLookup` is the fallback for a name DNS says
 * does not exist (tests pass one).
 */
export function boundedLookup({ timeoutMs = LOOKUP_TIMEOUT_MS, servers = null, systemLookup = dns.lookup } = {}) {
  return function lookup(hostname, options, callback) {
    if (typeof options === "function") [callback, options] = [options, {}];
    const opts = typeof options === "number" ? { family: options } : (options ?? {});
    const family = opts.family === 4 || opts.family === "IPv4" ? 4 : opts.family === 6 || opts.family === "IPv6" ? 6 : 0;
    const answer = (list) => (opts.all ? callback(null, list) : callback(null, list[0].address, list[0].family));
    const literal = isIP(hostname);
    if (literal !== 0) return void process.nextTick(answer, [{ address: hostname, family: literal }]);
    const name = hostname.toLowerCase();
    if (name === "localhost" || name.endsWith(".localhost")) return void systemLookup(hostname, opts, callback);
    // The deadline below is the one bound (c-ares' own per-server timeouts add up over servers).
    const resolver = new dns.Resolver({ tries: 1 });
    resolver.setServers(servers ?? dns.getServers());
    const families = family === 0 ? [4, 6] : [family];
    let settled = false;
    const finish = (error, list) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolver.cancel();
      if (list && list.length > 0) return answer(list);
      if (error && SLOW.has(error.code)) return callback(error);
      systemLookup(hostname, opts, callback);
    };
    const timer = setTimeout(() => finish(timedOut(hostname)), timeoutMs);
    timer.unref();
    const results = new Map();
    for (const each of families) {
      resolver[each === 4 ? "resolve4" : "resolve6"](hostname, (error, addresses) => {
        if (settled) return;
        results.set(each, error ? { error } : { list: addresses.map((address) => ({ address, family: each })) });
        if (results.size < families.length) return;
        const list = families.flatMap((one) => results.get(one).list ?? []);
        // Both failed: a timeout wins (no second lookup then).
        const errors = families.map((one) => results.get(one).error).filter(Boolean);
        finish(errors.find((e) => SLOW.has(e.code)) ?? errors[0], list);
      });
    }
  };
}

/**
 * `boundedLookup` answering as `dns.promises.lookup(host, { all: true })` does: `[{ address, family }]`.
 * Only for a caller that checks every address it answers and then connects to one it checked, never
 * by name (egress.mjs pinnedRequest, computer/proxy.mjs): what is checked is then what is reached,
 * whichever lookup answered. A check whose address someone else looks up again (Executor reaching
 * an app's URL) keeps the system's lookup, which is what that someone uses.
 */
export function boundedLookupAll(options) {
  const lookup = boundedLookup(options);
  return (hostname, options = {}) => new Promise((resolve, reject) => lookup(hostname, { ...(typeof options === "object" && options !== null ? options : {}), all: true }, (error, list) => (error ? reject(error) : resolve(list))));
}

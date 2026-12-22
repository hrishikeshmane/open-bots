// The system's own name lookup, asked in a short-lived child process, for a check whose answer
// must be the system's because another program looks the name up again later by itself.
//
// A custom app's URL is checked here (control/executorApps.mjs `validateSourceUrl`,
// control/customApps.mjs `checkRemoteUrl`) and then reached BY NAME by Executor or by the app's
// code in Executor's runtime, through the system's resolver (getaddrinfo: the hosts file, mDNS, NSS
// modules, then DNS). So these checks can't use boundedLookup.mjs: it asks the DNS servers first,
// and a name the hosts file answers differently would pass on an address that is never the one
// reached. They keep getaddrinfo's answer, exactly as `dns.lookup(host, { all: true, verbatim:
// true })` gives it.
//
// But getaddrinfo in this process runs in libuv's thread pool, and the process's exit waits for it
// (`process.exit` included; an AbortSignal or an unref'd socket does not free it): on a network
// whose DNS never answers one lookup held `openbots stop` until the resolver gave up. So the same
// call runs in a child process instead: an exit never waits for a child process, and the child is
// killed at the deadline and when this process exits. A launcher that is itself killed (SIGKILL, a
// crash) runs neither: the child sees its stdin close, which nothing else ever does, and kills
// itself, since its own exit would wait for getaddrinfo too (19 s of a resolver that never answers,
// 49 s with `attempts:5`, measured). So none outlives the launcher.
//
// The answer is held to the same rules as before; what changes is only what happens when there is
// no answer: no answer within the deadline, a child that could not start, crashed or wrote nothing
// readable rejects with code LOOKUP_UNANSWERED, which a caller refuses (it is never read as "the
// name does not exist"). A lookup that answered with an error (ENOTFOUND, EAI_AGAIN, …) rejects
// with that error's own code, as `dns.lookup` did.
import { spawn as nodeSpawn } from "node:child_process";
import { isIP } from "node:net";

/** How long the system may take to answer, child start included. */
export const SYSTEM_LOOKUP_TIMEOUT_MS = 15_000;
/** The code of a lookup that gave no answer (deadline, no child, no readable answer). */
export const LOOKUP_UNANSWERED = "LOOKUP_UNANSWERED";
const MAX_ANSWER_BYTES = 64 * 1024;

// The child: one dns.lookup, its answer as one JSON line. `getBuiltinModule` works whatever module
// type the child's eval defaults to. Its stdin is a pipe only this process holds the other end of:
// nothing is written to it, and its end means this process is gone.
const CHILD = `const dns = process.getBuiltinModule("node:dns");
const gone = () => process.kill(process.pid, "SIGKILL");
process.stdin.on("end", gone).on("error", gone).resume();
process.stdin.unref();
dns.lookup(process.argv[1], { all: true, verbatim: true }, (error, list) => {
  process.stdout.write(JSON.stringify(error ? { error: { code: typeof error.code === "string" ? error.code : null, message: String(error.message) } } : { list: list.map(({ address, family }) => ({ address, family })) }));
});`;

/** Children still asking: each is killed when this process exits. */
const live = new Set();
let exitHook = false;
function track(child) {
  live.add(child);
  if (exitHook) return;
  exitHook = true;
  process.on("exit", () => {
    for (const one of live) {
      try {
        one.kill("SIGKILL");
      } catch {
        // gone already
      }
    }
  });
}

const unanswered = (hostname, why) => Object.assign(new Error(`no answer looking up ${hostname} (${why})`), { code: LOOKUP_UNANSWERED, hostname });

function readAnswer(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed?.error && typeof parsed.error === "object") return { error: parsed.error };
  if (!Array.isArray(parsed?.list)) return null;
  const list = parsed.list.filter((entry) => typeof entry?.address === "string" && isIP(entry.address) !== 0 && (entry.family === 4 || entry.family === 6));
  return list.length === parsed.list.length ? { list } : null;
}

/**
 * A `lookup(hostname)` answering as `dns.promises.lookup(hostname, { all: true, verbatim: true })`
 * does (`[{ address, family }]`, the system's order), asked in a child process with `timeoutMs`.
 * `spawn` and `execPath` are for tests.
 */
export function systemLookupInChild({ timeoutMs = SYSTEM_LOOKUP_TIMEOUT_MS, spawn = nodeSpawn, execPath = process.execPath } = {}) {
  return (hostname) =>
    new Promise((resolve, reject) => {
      const literal = isIP(hostname);
      if (literal !== 0) return resolve([{ address: hostname, family: literal }]);
      let child;
      try {
        // This process's own Node and environment (the resolver reads RES_OPTIONS, LOCALDOMAIN, HOSTALIASES).
        child = spawn(execPath, ["-e", CHILD, "--", hostname], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
        // Never written to; a child that is gone first must not raise an error here.
        child.stdin?.on("error", () => {});
      } catch (error) {
        return reject(unanswered(hostname, error?.code ?? "no child"));
      }
      track(child);
      let settled = false;
      let text = "";
      const finish = (error, list) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        live.delete(child);
        if (child.exitCode === null && child.signalCode === null) {
          try {
            child.kill("SIGKILL");
          } catch {
            // gone already
          }
        }
        if (error) reject(error);
        else resolve(list);
      };
      // The bound on a caller's wait; `process.exit` waits for neither this timer nor the child.
      const timer = setTimeout(() => finish(unanswered(hostname, `no answer within ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
      child.on("error", (error) => finish(unanswered(hostname, error?.code ?? "no child")));
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk) => {
        text += chunk;
        if (text.length > MAX_ANSWER_BYTES) finish(unanswered(hostname, "an answer too long"));
      });
      child.on("close", () => {
        const answer = readAnswer(text);
        if (answer === null) return finish(unanswered(hostname, "no readable answer"));
        if (answer.error) return finish(Object.assign(new Error(`getaddrinfo ${answer.error.code ?? "failed"} ${hostname}`), { code: answer.error.code ?? "ENOTFOUND", hostname, syscall: "getaddrinfo" }));
        finish(null, answer.list);
      });
    });
}

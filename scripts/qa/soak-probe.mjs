// The soak's event-loop probe of the launcher (scripts/qa/soak.mjs runs it as a worker thread, so
// the soak's own work never shows up as the launcher's): GET /v1/health every 250 ms, each answer's
// time kept; a `take` message answers with the window's latencies (and every answer over 50 ms with
// its wall-clock time, so a CPU profile of the launcher can be read around it) and starts a new one.
import { parentPort, workerData } from "node:worker_threads";

const { url, token, everyMs = 250 } = workerData;
let latencies = [];
let slow = [];
let errors = 0;
let stopping = false;
parentPort.on("message", (message) => {
  if (message === "take") {
    parentPort.postMessage({ latencies, errors, slow });
    latencies = [];
    slow = [];
  } else if (message === "stop") stopping = true;
});
while (!stopping) {
  const started = performance.now();
  try {
    const response = await fetch(`${url}/v1/health`, { headers: { authorization: `Bearer ${token}` } });
    await response.arrayBuffer();
    const ms = performance.now() - started;
    latencies.push(ms);
    if (ms > 50) slow.push({ at: new Date(Date.now() - ms).toISOString(), ms: Math.round(ms * 10) / 10 });
  } catch {
    errors += 1;
  }
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, everyMs - (performance.now() - started))));
}
parentPort.close();

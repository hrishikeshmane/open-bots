// Ports a test can hand to a server it starts later. A port the system picked for listen(0) and let
// go goes back to the system's ephemeral pool (Linux 32768+, macOS 49152+), and another program's
// listen(0) or outgoing connection is handed it before the test uses it, seconds later (seen in
// executorPort: "port … in use by another program"). These are picked at random below every
// system's ephemeral range, which no system hands out, checked free by a bind, and never handed out
// twice in one test process.
import * as crypto from "node:crypto";
import * as net from "node:net";

const LOW = 20_000;
const HIGH = 32_767;
const handedOut = new Set();

/** Whether `port` can be bound on loopback now. */
function bindable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

/** `count` different ports nothing listens on now, none handed out before in this process. */
export async function freePorts(count) {
  const ports = [];
  for (let tries = 0; ports.length < count; tries += 1) {
    if (tries > 1000) throw new Error(`no free port in ${LOW}-${HIGH} after ${tries} tries`);
    const port = LOW + crypto.randomInt(HIGH - LOW + 1);
    if (handedOut.has(port)) continue;
    handedOut.add(port);
    if (await bindable(port)) ports.push(port);
  }
  return ports;
}

/** One port nothing listens on now (freePorts(1)). */
export async function freePort() {
  const [port] = await freePorts(1);
  return port;
}

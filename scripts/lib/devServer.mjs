// Whether this checkout's dev server answers, for a dev script to ask before anything else, and
// the plain words when it does not. A person who installed OpenBots with `openbots setup` and
// then runs a dev script from the clone meets these, so they say what the script talks to and
// what to run.
import * as http from "node:http";

/** What the server answers with its environment (id and version) on. */
export const ENVIRONMENT_PATH = "/.well-known/t3/environment";

/** True when a server on host:port answers ENVIRONMENT_PATH with an environment id; never throws. */
export function devServerAnswers({ host = "127.0.0.1", port, timeoutMs = 3000 }) {
  return new Promise((resolve) => {
    const request = http.get({ host, port: Number(port), path: ENVIRONMENT_PATH, timeout: timeoutMs, agent: false }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => {
        try {
          resolve(response.statusCode === 200 && typeof JSON.parse(body)?.environmentId === "string");
        } catch {
          resolve(false);
        }
      });
      response.on("error", () => resolve(false));
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(false));
  });
}

/** The words for `script` when nothing answers on host:port. */
export const devServerMissing = ({ host = "127.0.0.1", port, script }) =>
  `no dev server answers on ${host}:${port}. \`${script}\` runs against this checkout's dev server, not an install made with \`openbots setup\`: start it with \`npm run openbots -- start\` (or pass --port <its port>), then run this again`;

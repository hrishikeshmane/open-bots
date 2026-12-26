#!/usr/bin/env node
// A copy of OpenBots' GitHub release site on 127.0.0.1, for install.sh and `openbots update`
// under OPEN_BOTS_RELEASE_TEST_BASE_URL (package-e2e's installer stage starts it):
//
//   node scripts/qa/release-server.mjs --dir DIR --port N
//
// Its URLs are GitHub's shapes, served from DIR (read on every request, so the caller changes
// what is published by writing files):
//   GET /releases/latest               DIR/latest.json   (GitHub's page for the newest stable release)
//   GET /api/releases?per_page=30      DIR/releases.json (the API's list, newest first)
//   GET /releases.atom                 DIR/releases.atom (the releases feed)
//   GET /releases/download/<tag>/<f>   DIR/download/<tag>/<f>
//   GET /node/<f>                      DIR/node/<f>      (a mirror of the pinned Node tarballs)
// DIR/refused.json, while it exists, maps the start of a path to the status it is refused with:
// {"/api/": 403} is GitHub's API to an address that asked 60 times in an hour. Anything else is a
// 404. Every request is appended to DIR/requests.log ("GET <path>"), so a caller
// can tell what was downloaded ("HEAD <path>": only asked whether it is there). It prints "listening <url>" once it is up.
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { dir: { type: "string" }, port: { type: "string" } } });
const dir = path.resolve(values.dir ?? "");
const port = Number(values.port);
if (!values.dir || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error("--dir must be a folder");
if (!Number.isInteger(port) || port <= 0 || [3773, 3774].includes(port)) throw new Error(`--port ${values.port} isn't a private port`);

/** One safe name: no separator, no dot-dir. */
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

function fileFor(url) {
  const { pathname, search } = new URL(url, "http://127.0.0.1");
  if (pathname === "/releases/latest") return path.join(dir, "latest.json");
  if (pathname === "/releases.atom") return path.join(dir, "releases.atom");
  if (pathname === "/api/releases" && search === "?per_page=30") return path.join(dir, "releases.json");
  const download = /^\/releases\/download\/([^/]+)\/([^/]+)$/.exec(pathname);
  if (download && SAFE.test(download[1]) && SAFE.test(download[2])) return path.join(dir, "download", download[1], download[2]);
  const node = /^\/node\/([^/]+)$/.exec(pathname);
  if (node && SAFE.test(node[1])) return path.join(dir, "node", node[1]);
  return null;
}

const server = http.createServer((request, response) => {
  fs.appendFileSync(path.join(dir, "requests.log"), `${request.method} ${request.url}\n`);
  const refusals = fs.existsSync(path.join(dir, "refused.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "refused.json"), "utf8")) : {};
  const refusal = Object.entries(refusals).find(([start]) => (request.url ?? "").startsWith(start));
  if (refusal) {
    response.writeHead(refusal[1], { "content-type": "application/json" });
    response.end('{"message":"refused"}');
    return;
  }
  const file = ["GET", "HEAD"].includes(request.method ?? "") ? fileFor(request.url ?? "/") : null;
  let body = null;
  try {
    if (file !== null) body = fs.readFileSync(file);
  } catch {
    // not published
  }
  if (body === null) {
    response.writeHead(404, { "content-type": "application/json" });
    response.end('{"message":"Not Found"}');
    return;
  }
  response.writeHead(200, { "content-type": file.endsWith(".json") ? "application/json" : "application/octet-stream", "content-length": body.length });
  response.end(body);
});
server.listen(port, "127.0.0.1", () => process.stdout.write(`listening http://127.0.0.1:${port}\n`));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => server.close(() => process.exit(0)));

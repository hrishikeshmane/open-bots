// Throwaway: imported first by the launcher's supervisor.mjs, it logs each child process it starts, each read of
// Linux's socket table, and each question a page asks. In any other process it does nothing.
import child from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";

import { tmpdir } from "node:os";

const log = `${tmpdir()}/looks.jsonl`;
if (log && (process.argv[1] ?? "").endsWith("supervisor.mjs")) {
  const append = fs.appendFileSync.bind(fs);
  const note = (kind, what, at, ms) => append(log, `${JSON.stringify({ at, ms: Math.round(ms * 10) / 10, kind, what })}\n`);
  const words = (command, args) => `${String(command).split("/").pop()} ${Array.isArray(args) ? args.join(" ") : ""}`.replace(/[0-9]{2,}(,[0-9]+)*/g, "N").replace(/\/\S+/g, "PATH").slice(0, 60);
  for (const name of ["spawnSync", "execFileSync", "execSync"]) {
    const real = child[name];
    child[name] = (command, args, ...rest) => {
      const at = Date.now();
      const from = performance.now();
      try {
        return real(command, args, ...rest);
      } finally {
        note("child, thread held", words(command, args), at, performance.now() - from);
      }
    };
  }
  for (const name of ["spawn", "execFile", "exec", "fork"]) {
    const real = child[name];
    child[name] = (command, args, ...rest) => {
      const at = Date.now();
      const from = performance.now();
      const made = real(command, args, ...rest);
      made.once("exit", () => note("child", words(command, args), at, performance.now() - from));
      if (made.pid !== undefined) note("started", words(command, args), at, 0);
      return made;
    };
    if (real[promisify.custom]) child[name][promisify.custom] = real[promisify.custom];
  }
  const table = (file) => String(file) === "/proc/net/tcp";
  const sync = fs.readFileSync;
  fs.readFileSync = (file, ...rest) => {
    if (table(file)) note("table, thread held", "tcp", Date.now(), 0);
    return sync(file, ...rest);
  };
  const away = fs.promises.readFile;
  fs.promises.readFile = (file, ...rest) => {
    if (table(file)) note("table", "tcp", Date.now(), 0);
    return away(file, ...rest);
  };
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, request, response) {
    if (event === "request" && request.url === "/v1/browsers/proof" && request.method === "POST") {
      const at = Date.now();
      const from = performance.now();
      response.once("finish", () => note("question", "answered", at, performance.now() - from));
    }
    return emit.apply(this, arguments);
  };
  syncBuiltinESMExports();
}

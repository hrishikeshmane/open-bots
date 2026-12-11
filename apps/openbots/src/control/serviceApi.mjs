// Control API route for Settings › Computer's "Keeps running after a restart" row: whether the
// always-on service is installed (install.json's `service`, written by `openbots service install`
// and setup's `--service`), read-only. `admin`: it describes the computer, so a phone gets 403
// local_only (scopes.mjs). Installing stays the CLI's: it has to stop the process serving this API.
//
//   GET /v1/service   { installed, kind: "systemd-user"|"launchd"|"cron"|null, installedAt, command }
import { readInstall } from "../install.mjs";

export const SERVICE_ROUTE_SCOPES = Object.freeze({
  "GET /v1/service": "admin",
});

/** Pure: the route's answer from install.json's `service` record (null or absent: not installed). */
export function serviceView(record) {
  const service = record?.service;
  const installed = service !== null && typeof service === "object" && typeof service.kind === "string";
  return {
    installed,
    kind: installed ? service.kind : null,
    installedAt: installed && typeof service.installedAt === "string" ? service.installedAt : null,
    command: "openbots service install",
  };
}

/** `root`: the state dir (its config/install.json). */
export function serviceRoutes({ root }) {
  return [["GET", ["v1", "service"], () => serviceView(readInstall({ root }))]];
}

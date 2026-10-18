#!/usr/bin/env node
// `npm run dev`: make sure the isolated T3 server is up (npm `t3` via the
// openbots launcher, dev mode: ~/opne-bots-dev, port 4773, fake provider),
// then run bot-web's Vite dev server on 5174 in the foreground. Ctrl-C stops
// Vite only; stop the server with `npm run t3 -- stop`.
import * as path from "node:path";

import { fail, repoRoot, run } from "./lib/common.mjs";

const launcher = path.join(repoRoot, "apps", "openbots", "bin", "openbots.mjs");
const started = await run(process.execPath, [launcher, "start", "--dev", "--no-web"]);
if (started !== 0) fail("could not start the dev server (see above)");
const code = await run(process.execPath, [path.join(repoRoot, "scripts", "ws.mjs"), "dev", "@open-bots/bot-web"]);
process.exit(code);

// A script whose checks speak of "today" (a caption, a day's count) crosses midnight now and then:
// what it made before is then rightly yesterday's, and a count starts again at 0. `pastMidnight`
// goes before the stretch that must sit in one day: with midnight nearer than the stretch takes, it
// waits until just after it. The checks stay as strict as on any other minute, and any other minute
// costs nothing.

import { nextLocalMidnight } from "../../packages/bot-kit/src/limits/index.ts";

/** This process's zone (its `TZ`): the browser's and the launcher's too. */
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** How long to wait before a stretch of `stretchMs`: 0, or until 2 s past the midnight it would cross in `zone`. */
export function midnightWait(now, stretchMs, zone = HERE) {
  const left = nextLocalMidnight(now, zone) - now;
  return left <= stretchMs ? left + 2_000 : 0;
}

/** Waits past a midnight nearer than `stretchMs` (in `zone`: a script whose owner is elsewhere names it), and says so. */
export async function pastMidnight(stretchMs, zone = HERE) {
  const wait = midnightWait(Date.now(), stretchMs, zone);
  if (wait === 0) return;
  process.stdout.write(`midnight is ${Math.ceil(wait / 1000)} s away (${zone}): waiting past it, so what follows is all one day\n`);
  await new Promise((resolve) => setTimeout(resolve, wait));
}

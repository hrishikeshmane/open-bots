// Slows a guess at a launcher credential. Every wrong bearer counts against a bucket: the browser
// or phone it names when that one exists (`obb_<id>…`, `obd_<id>…`), else one shared bucket (the
// master token, the T3 guard's, anything else). A browser's or phone's token whose id is gone (signed
// out, or never there) counts nowhere: no secret can make it work, and a signed-out tab that keeps
// calling with its old token must not lock the computer's own token out. A bucket with LIMIT wrong tries in the last
// WINDOW_MS refuses every bearer of that bucket unchecked (429) until the window moves on, so a
// guesser gets at most LIMIT tries a minute per credential. A request without a bearer never
// counts: a web page can send one (an <img>), but it can't set Authorization without the CORS
// preflight the allowed-origins check refuses.
export const LIMIT = 10;
export const WINDOW_MS = 60_000;
const MAX_BUCKETS = 1024;

/** The bucket a bearer counts against (null: none): `known(kind, id)` says whether that browser or phone exists. */
export function bearerBucket(presented, known) {
  const match = /^(obb|obd)_((?:brw|dev)_[0-9a-f]{16})\./.exec(presented);
  if (match === null) return "shared";
  return known(match[1], match[2]) ? `${match[1]}:${match[2]}` : null;
}

export function createBearerLimiter({ limit = LIMIT, windowMs = WINDOW_MS, now = () => Date.now() } = {}) {
  /** bucket → times of its wrong tries in the window. */
  const failures = new Map();
  const recent = (bucket) => {
    const cutoff = now() - windowMs;
    const times = (failures.get(bucket) ?? []).filter((at) => at > cutoff);
    if (times.length === 0) failures.delete(bucket);
    else failures.set(bucket, times);
    return times;
  };
  return {
    /** Milliseconds until this bucket takes a bearer again (0: now). */
    retryAfter(bucket) {
      const times = recent(bucket);
      return times.length >= limit ? Math.max(1, times[times.length - limit] + windowMs - now()) : 0;
    },
    fail(bucket) {
      const times = recent(bucket);
      times.push(now());
      failures.set(bucket, times.slice(-limit));
      while (failures.size > MAX_BUCKETS) failures.delete(failures.keys().next().value);
    },
  };
}

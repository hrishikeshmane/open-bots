/**
 * Waits for what a test expects to happen, and answers what `test` then said: a fixed sleep for it
 * fails on a busy machine. Never happening fails by name. (To show that something does NOT happen,
 * a test sleeps: there is nothing to wait for.)
 */
export async function until(what, test, ms = 10_000) {
  for (const deadline = Date.now() + ms; ; ) {
    const value = await test();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`never happened within ${ms} ms: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

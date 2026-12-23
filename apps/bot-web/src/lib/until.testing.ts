import { act } from "react";

/**
 * For tests: waits for what one expects to happen (an answer that reaches the page through a promise
 * chain and a timer, an exit that ends), each look in its own `act`. A fixed sleep for it fails on a
 * busy machine. Fails by name, before the test's own limit, if it never comes. (To show that
 * something does NOT happen, a test sleeps: there is nothing to wait for.)
 */
export async function until(what: string, done: () => boolean, ms = 3_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`never happened within ${ms} ms: ${what}`);
    await act(async () => await new Promise((resolve) => setTimeout(resolve, 5)));
  }
}

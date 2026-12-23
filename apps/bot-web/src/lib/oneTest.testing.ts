import { act } from "react";
import { afterEach, it } from "vite-plus/test";

/**
 * For tests: one that runs past its time limit fails alone. The runner starts the next test while
 * the late one is still going, often inside an act() it waits on: React then queues what the next
 * tests render in that act and draws none of it, so each fails for a page it never got, and none
 * names the slow one. Here the late test's next `step` throws and the next test waits for that.
 *
 * Call it after the file's own afterEach: hooks run last first, so those clean up once the test has ended.
 */
export function oneTestAtATime() {
  let over = false;
  let going: Promise<void> = Promise.resolve();
  afterEach(async () => {
    over = true;
    await going.catch(() => undefined);
    over = false;
  });
  /** A test's body, for `it`: its every wait is a `step`. */
  const body = (run: () => Promise<void>) => () => (going = run());
  return {
    body,
    test: (name: string, run: () => Promise<void>) => it(name, body(run)),
    /** `act`, unless this test is over. */
    step: async <T>(run: () => T | Promise<T>): Promise<T> => {
      if (over) throw new Error("this test ran past its time limit");
      return await act(async () => await run());
    },
  };
}

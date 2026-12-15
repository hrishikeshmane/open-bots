// The managed Executor's host checks (control/executor.mjs hostGlibc, hostMusl, executorHostProblem)
// read the process's diagnostic report once: getReport() walks every handle the process holds
// (60-180 ms on the launcher's thread in a soak, perf-4), and the answer cannot change.
import assert from "node:assert/strict";
import { it } from "node:test";

import { executorCompat, executorHostProblem, hostGlibc, hostMusl } from "../src/control/executor.mjs";

it("reads the diagnostic report at most once, however often Connect apps' status asks", () => {
  const original = process.report.getReport;
  let reports = 0;
  process.report.getReport = function (...args) {
    reports += 1;
    return original.apply(this, args);
  };
  try {
    const first = { glibc: hostGlibc(), musl: hostMusl(), problem: executorHostProblem(), compat: executorCompat() };
    for (let index = 0; index < 20; index += 1) {
      assert.deepEqual({ glibc: hostGlibc(), musl: hostMusl(), problem: executorHostProblem(), compat: executorCompat() }, first);
    }
    assert.equal(reports, process.platform === "linux" ? 1 : 0);
    if (process.platform === "linux") assert.equal(hostGlibc() === null, typeof original.call(process.report).header?.glibcVersionRuntime !== "string", "the same answer as a fresh report");
  } finally {
    process.report.getReport = original;
  }
});

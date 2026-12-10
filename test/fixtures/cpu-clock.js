// Milliseconds of CPU this thread has spent. A speed budget measured with it holds on a loaded runner: time the
// thread waits for a core is not counted. Node 20 has no threadCpuUsage; the process total is close for these tests.
export function cpuNow() {
  const usage = typeof process.threadCpuUsage === "function" ? process.threadCpuUsage() : process.cpuUsage();
  return (usage.user + usage.system) / 1000;
}

// A stopwatch for speed budgets: the smaller of wall time and CPU time, in ms. Wall time grows on a loaded machine
// (the thread waits for a core). CPU time grows on Node 20, where cpuNow counts every thread (JIT, GC). Slow code
// raises both, so the budget still catches it.
export function stopwatch() {
  const wall0 = performance.now();
  const cpu0 = cpuNow();
  return () => Math.min(performance.now() - wall0, cpuNow() - cpu0);
}

import { vi } from "vitest";

// Longer than Vitest's own 1000 ms default: a delivery passes through the database and a
// worker, which is slow on a loaded CI machine.
const defaultTimeoutMs = 5000;
const pollIntervalMs = 20;

/**
 * Runs `assertion` again and again until it stops throwing, then returns its value. If it
 * still throws after `timeoutMs`, the last error is thrown, so a failed test shows what
 * was actually there. Tests use this instead of sleeping.
 */
export function waitFor<T>(
  assertion: () => T | Promise<T>,
  timeoutMs: number = defaultTimeoutMs,
): Promise<T> {
  return vi.waitFor(assertion, {
    timeout: timeoutMs,
    interval: pollIntervalMs,
  });
}

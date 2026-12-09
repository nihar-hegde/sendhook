import type { Claim } from "@sendhook/db/engine";

export type { Claim } from "@sendhook/db/engine";

/**
 * Where a worker gets its deliveries from (spec §8). Only what a worker needs is here:
 * for PostgresQueue the delivery row is the queue entry, and the worker's fenced write
 * of the result is the acknowledgement, so no `enqueue`, `ack` or `schedule` exist yet.
 * They arrive with the Redis backend.
 */
export interface Queue {
  /** Leases up to `max` due deliveries to `workerId` (spec §8). */
  claim(workerId: string, max: number): Promise<Claim[]>;
  /**
   * Resolves when there may be new work: a notification arrived (now or since the last
   * claim began), the poll interval passed, `signal` aborted, or the queue was closed.
   * Never rejects. A worker calls it after a claim that found less than it asked for.
   */
  waitForWork(signal: AbortSignal): Promise<void>;
  /**
   * Stops listening and releases every waiting worker. The pool belongs to the caller
   * and stays open. Safe to call twice.
   */
  close(): Promise<void>;
}

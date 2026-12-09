import type { Redacted } from "@sendhook/core";
import { createClient, type Database } from "@sendhook/db";
import { claimDeliveries, deliveriesChannel } from "@sendhook/db/engine";
import { escapeIdentifier, type Client } from "pg";
import type { Queue } from "./queue.ts";

// PostgresQueue (spec §8): the `deliveries` table is the queue. Workers claim rows with
// SKIP LOCKED, and wake up either on a LISTEN notification or on a poll timer. The
// notification is only a hint to look sooner: a missed one costs a poll interval, never a
// delivery (guarantee 5).

export interface ListenOptions {
  /**
   * A direct, non-pooled connection (`SENDHOOK_DATABASE_DIRECT_URL`, spec §10): LISTEN
   * needs a session, which transaction-mode poolers break.
   */
  readonly url: Redacted<string>;
  /** Shown in `pg_stat_activity`. */
  readonly applicationName: string;
  /**
   * Called when the listen connection fails, or can't be opened again. The queue keeps
   * polling meanwhile and tries again on its next wait. The caller logs it at `warn`.
   */
  readonly onError: (error: Error) => void;
}

export interface PostgresQueueOptions {
  /** The pool claims run on. */
  readonly db: Database;
  /** Omit to poll only. */
  readonly listen?: ListenOptions | undefined;
  /**
   * The poll interval: `min` after a claim that found work, doubling after each claim
   * that found none, up to `max`. Defaults: 500 and 5000 ms (spec §8).
   */
  readonly pollIntervalMs?:
    { readonly min: number; readonly max: number } | undefined;
}

const defaultPollIntervalMs = { min: 500, max: 5000 } as const;

/**
 * Opens the queue's listen connection when `listen` is given, and throws if it can't:
 * a worker that was asked to listen should fail at startup, not poll quietly.
 */
export async function createPostgresQueue(
  options: PostgresQueueOptions,
): Promise<Queue> {
  const { db, listen } = options;
  const pollIntervalMs = options.pollIntervalMs ?? defaultPollIntervalMs;

  let pollDelayMs = pollIntervalMs.min;
  let closed = false;
  // A notification arrived that no claim has started after yet.
  let wakePending = false;
  let listener: Client | undefined;
  let opening: Promise<boolean> | undefined;
  // One release function per waiting worker.
  const waiters = new Set<() => void>();

  function releaseWaiters(): void {
    for (const release of waiters) release();
  }

  async function openListener(listenOptions: ListenOptions): Promise<Client> {
    const client = createClient({
      url: listenOptions.url,
      applicationName: listenOptions.applicationName,
    });
    // The handlers are attached before connecting: an `error` event with no listener
    // would crash the process.
    client.on("error", listenOptions.onError);
    client.on("notification", (message) => {
      if (message.channel === deliveriesChannel) {
        wakePending = true;
        releaseWaiters();
      }
    });
    client.on("end", () => {
      if (listener !== client) return;
      listener = undefined;
      // Notifications may have been missed while the connection was down.
      releaseWaiters();
    });
    try {
      await client.connect();
      // The channel is a compile-time constant; it is quoted anyway.
      await client.query(`LISTEN ${escapeIdentifier(deliveriesChannel)}`);
    } catch (error) {
      // The connection never opened, or broke while opening. Ending it only releases the
      // socket; the error worth reporting is the one rethrown here.
      await client.end().catch(() => undefined);
      throw error;
    }
    return client;
  }

  /** Opens the listener unless one is open or being opened. Resolves true if it did open. */
  function ensureListener(): Promise<boolean> {
    if (listen === undefined || closed || listener !== undefined) {
      return Promise.resolve(false);
    }
    opening ??= openListener(listen)
      .then(async (client) => {
        if (closed) {
          await client.end();
          return false;
        }
        listener = client;
        return true;
      })
      .finally(() => {
        opening = undefined;
      });
    return opening;
  }

  await ensureListener();

  return {
    async claim(workerId, max) {
      // A notification from now on may be for a row this claim's snapshot can't see, so
      // it must still wake the next wait.
      wakePending = false;
      const claims = await claimDeliveries(db, workerId, max);
      pollDelayMs =
        claims.length > 0
          ? pollIntervalMs.min
          : Math.min(pollDelayMs * 2, pollIntervalMs.max);
      return claims;
    },

    async waitForWork(signal) {
      if (listen !== undefined) {
        try {
          // A connection that was down may have missed notifications, so reopening
          // counts as a wake-up.
          if (await ensureListener()) return;
        } catch (error) {
          listen.onError(
            error instanceof Error ? error : new Error(String(error)),
          );
        }
      }
      if (closed || signal.aborted || wakePending) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(release, pollDelayMs);
        function release(): void {
          clearTimeout(timer);
          signal.removeEventListener("abort", release);
          waiters.delete(release);
          resolve();
        }
        // The same signal serves thousands of waits, so each wait removes its listener.
        signal.addEventListener("abort", release);
        waiters.add(release);
      });
    },

    async close() {
      closed = true;
      releaseWaiters();
      // An open in flight ends its own client once it sees `closed`.
      await opening?.catch(() => undefined);
      const current = listener;
      listener = undefined;
      await current?.end();
    },
  };
}

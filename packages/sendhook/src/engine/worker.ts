import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import {
  assertNever,
  buildWebhookBody,
  signWebhook,
  type Redacted,
  type SecretBox,
} from "@sendhook/core";
import type { Database } from "@sendhook/db";
import {
  loadDelivery,
  postponeDelivery,
  recordAttempt,
  type Claim,
} from "@sendhook/db/engine";
import { createPostgresQueue, type Queue } from "@sendhook/queue";
import { createSender, type Sender } from "./sender.ts";

// The delivery worker (spec §8, the M2 plan's §4.8): claim deliveries, send each one and
// record the result. Every step is safe to run twice, because a delivery whose worker
// died is claimed again when its lease runs out (guarantee 2).

/** The logging the worker needs. A pino logger satisfies it. */
export interface EngineLogger {
  child(bindings: Readonly<Record<string, unknown>>): EngineLogger;
  debug(fields: object, message: string): void;
  info(fields: object, message: string): void;
  warn(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export interface WorkerOptions {
  readonly db: Database;
  readonly secretBox: SecretBox;
  /** `SENDHOOK_ALLOW_PRIVATE_URLS`. */
  readonly allowPrivateUrls: boolean;
  /** `SENDHOOK_WORKER_CONCURRENCY`: deliveries in flight at once. */
  readonly concurrency: number;
  /** `SENDHOOK_DATABASE_DIRECT_URL`. Without it the worker only polls (spec §8). */
  readonly directDatabaseUrl: Redacted<string> | undefined;
  readonly logger: EngineLogger;
}

export interface Worker {
  /**
   * Stops claiming, waits until every delivery in flight is recorded, then releases the
   * queue and the sender. Safe to call twice. The database pool stays the caller's.
   */
  stop(): Promise<void>;
}

// How long an endpoint that isn't `active` holds back its deliveries (the plan's D8).
const pushBackSeconds = 60;

/**
 * Starts a worker. Rejects if the queue can't start (its LISTEN connection failed), so a
 * misconfigured worker fails at startup instead of polling quietly.
 */
export async function startWorker(options: WorkerOptions): Promise<Worker> {
  const { db, secretBox, concurrency, logger } = options;
  // The ID lands in `locked_by`, so an operator can tell which process holds a delivery.
  const workerId = `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;
  const queue: Queue = await createPostgresQueue({
    db,
    listen:
      options.directDatabaseUrl === undefined
        ? undefined
        : {
            url: options.directDatabaseUrl,
            applicationName: "sendhook-worker-listen",
            onError: (error) => {
              logger.warn(
                { err: error },
                "The notification connection failed. Polling continues.",
              );
            },
          },
  });
  const sender: Sender = createSender({
    allowPrivateUrls: options.allowPrivateUrls,
  });

  /**
   * Sends one claimed delivery and records the result. It never rejects: a failure is
   * logged and the delivery is left to its lease, which runs out and makes it claimable
   * again (crash-only recovery, CLAUDE.md).
   */
  async function deliver(claim: Claim): Promise<void> {
    let log = logger.child({ deliveryId: claim.id });
    try {
      const delivery = await loadDelivery(db, claim);
      if (delivery === undefined) {
        log.debug(
          {},
          "The delivery is no longer ours or was deleted. Dropped.",
        );
        return;
      }
      log = logger.child({
        messageId: delivery.messageId,
        deliveryId: delivery.id,
        endpointId: delivery.endpointId,
        tenantId: delivery.tenantId,
      });

      if (delivery.endpoint.status !== "active") {
        const pushed = await postponeDelivery(db, claim, pushBackSeconds);
        log.debug(
          { endpointStatus: delivery.endpoint.status, pushed },
          "The endpoint isn't active. Delivery pushed back without an attempt.",
        );
        return;
      }

      const secret = secretBox.decrypt(
        delivery.endpoint.secretEncrypted,
        delivery.endpointId,
      );
      const body = buildWebhookBody({
        eventType: delivery.eventType,
        timestamp: delivery.acceptedAt,
        payload: delivery.payload,
      });
      // Spec §7 wants `Sendhook/<version>`; the version arrives with the build (M6).
      const headers = {
        "content-type": "application/json",
        "user-agent": "Sendhook",
        ...signWebhook({ id: delivery.messageId, body, secret }),
      };

      // No database transaction is open while the request is in flight.
      const startedAt = new Date();
      const clock = performance.now();
      const outcome = await sender.send({
        url: delivery.endpoint.url,
        headers,
        body,
      });
      const durationMs = Math.max(0, Math.round(performance.now() - clock));

      const recorded = await recordAttempt(db, claim, {
        startedAt,
        durationMs,
        requestHeaders: headers,
        outcome,
      });
      switch (recorded.kind) {
        case "recorded":
          log.debug(
            {
              status: recorded.status,
              attemptNo: recorded.attemptNo,
              ...(outcome.kind === "response"
                ? { responseStatus: outcome.status }
                : { errorCode: outcome.code }),
            },
            "Attempt recorded.",
          );
          break;
        case "lease_lost":
          log.warn(
            { attemptNo: recorded.attemptNo },
            "Another worker holds this delivery now; the receiver may get it twice.",
          );
          break;
        case "delivery_gone":
          log.debug({}, "The delivery was deleted during the send.");
          break;
        default:
          return assertNever(recorded);
      }
    } catch (error) {
      log.error(
        { err: error },
        "Delivering failed. The delivery is claimed again when its lease runs out.",
      );
    }
  }

  const stopping = new AbortController();
  const inFlight = new Set<Promise<void>>();

  function track(delivery: Promise<void>): void {
    const tracked = delivery.finally(() => inFlight.delete(tracked));
    inFlight.add(tracked);
  }

  /** The claim loop. It ends only when `stop()` is called, and never rejects. */
  async function claimLoop(): Promise<void> {
    // While the database is down every claim fails, a few times a second. Warn once, and
    // say so again when claiming works, so an outage doesn't flood the log.
    let claimsFailing = false;
    while (!stopping.signal.aborted) {
      const free = concurrency - inFlight.size;
      if (free <= 0) {
        // Every slot is busy: claim again when one frees up.
        await Promise.race(inFlight);
        continue;
      }
      let claims: Claim[];
      try {
        claims = await queue.claim(workerId, free);
      } catch (error) {
        if (!claimsFailing) {
          claimsFailing = true;
          logger.warn(
            { err: error },
            "Claiming deliveries failed. Retrying until it works.",
          );
        }
        await queue.waitForWork(stopping.signal);
        continue;
      }
      if (claimsFailing) {
        claimsFailing = false;
        logger.info({}, "Claiming deliveries works again.");
      }
      for (const claim of claims) track(deliver(claim));
      // Fewer than asked for means the queue is drained, for now.
      if (claims.length < free) await queue.waitForWork(stopping.signal);
    }
  }

  const loop = claimLoop();
  logger.info({ workerId, concurrency }, "Worker started.");

  let stopped: Promise<void> | undefined;
  return {
    stop() {
      stopped ??= (async () => {
        stopping.abort();
        await loop;
        await Promise.all(inFlight);
        await queue.close();
        await sender.close();
        logger.info({ workerId }, "Worker stopped.");
      })();
      return stopped;
    },
  };
}

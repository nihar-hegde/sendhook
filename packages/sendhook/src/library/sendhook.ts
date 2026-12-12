import {
  loadLibraryConfig,
  loadLibraryWorkerConfig,
  type LibraryConfig,
} from "@sendhook/config";
import {
  createEndpointBodySchema,
  endpointParamsSchema,
  eventTypeParamsSchema,
  createEventTypeBodySchema,
  paginationQuerySchema,
  parseInput,
  sendEventBodySchema,
  tenantParamsSchema,
  updateEndpointBodySchema,
  updateEventTypeBodySchema,
  updateTenantBodySchema,
  upsertTenantBodySchema,
} from "@sendhook/contracts";
import {
  SendhookError,
  serializePayload,
  type SqlExecutor,
} from "@sendhook/core";
import {
  createDatabase,
  createPool,
  migrate,
  toLoggableError,
  type Database,
} from "@sendhook/db";
import type { Pool } from "pg";
import { z } from "zod";
import type { Caller } from "../caller.ts";
import { createServices, type Services } from "../create-services.ts";
import {
  startWorker as startEngineWorker,
  type Worker as EngineWorker,
} from "../engine/worker.ts";
import { createStderrLogger } from "./stderr-logger.ts";
import type {
  Endpoints,
  EventInput,
  EventTypes,
  Logger,
  SendOptions,
  SendhookOptions,
  SentEvent,
  StartWorkerOptions,
  Tenants,
  Worker,
} from "./types.ts";

/**
 * `send`'s options. `tx` is the caller's object, so it's checked for its one method and
 * passed on as it is (parsing would copy it and cut it off from its transaction).
 */
const sendOptionsSchema = z.strictObject({
  tx: z
    .custom<SqlExecutor>(
      (value) =>
        typeof value === "object" &&
        value !== null &&
        typeof Reflect.get(value, "query") === "function",
      "must have a query method",
    )
    .optional(),
});

/**
 * Sendhook as a library (spec §5): `new Sendhook(options)`, then `send` events from your
 * code and `startWorker` to deliver them. It opens its own connection pool, so `close()`
 * it when you're done.
 *
 * Every argument is parsed with the REST API's schemas, so a bad call fails with the same
 * `validation_failed` error a bad request would.
 */
export class Sendhook {
  readonly tenants: Tenants;
  readonly endpoints: Endpoints;
  readonly eventTypes: EventTypes;

  readonly #config: LibraryConfig;
  readonly #logger: Logger;
  readonly #pool: Pool;
  readonly #db: Database;
  readonly #services: Services;
  // The *start* of each worker, not the worker: `close()` must find one that is still
  // starting, or it ends the pool under it.
  readonly #workers = new Set<Promise<EngineWorker>>();
  #caller: Promise<Caller> | undefined;
  #closing: Promise<void> | undefined;

  /** Throws `config_invalid` if the options are wrong. Opens no connection yet. */
  constructor(options: SendhookOptions) {
    this.#config = loadLibraryConfig(options);
    const logger = options.logger ?? createStderrLogger();
    this.#logger = logger;
    this.#pool = createPool({
      url: this.#config.databaseUrl,
      applicationName: "sendhook-library",
      onIdleError: (error) => {
        logger.warn(
          { err: toLoggableError(error) },
          "An idle database connection failed. The pool will replace it.",
        );
      },
    });
    this.#db = createDatabase(this.#pool);
    const services = createServices({
      db: this.#db,
      secretBox: this.#config.secretBox,
      allowPrivateUrls: this.#config.allowPrivateUrls,
      maxPayloadBytes: this.#config.maxPayloadBytes,
      audit: (event) => {
        logger.info({ audit: true, ...event }, "Audit event.");
      },
    });
    this.#services = services;

    // Each method parses its arguments before anything touches the database, so a bad
    // call fails the same way whether or not the project exists yet.
    this.tenants = {
      upsert: async (tenant) => {
        const body = parseInput(upsertTenantBodySchema, tenant);
        return services.tenants.upsert(await this.#callerFor(), body);
      },
      get: async (tenantId) => {
        const params = parseInput(tenantParamsSchema, { tenantId });
        return services.tenants.get(await this.#callerFor(), params.tenantId);
      },
      list: async (page) => {
        const query = parseInput(paginationQuerySchema, page ?? {});
        return services.tenants.list(await this.#callerFor(), query);
      },
      update: async (tenantId, changes) => {
        const params = parseInput(tenantParamsSchema, { tenantId });
        const body = parseInput(updateTenantBodySchema, changes);
        return services.tenants.update(
          await this.#callerFor(),
          params.tenantId,
          body,
        );
      },
      delete: async (tenantId) => {
        const params = parseInput(tenantParamsSchema, { tenantId });
        await services.tenants.delete(await this.#callerFor(), params.tenantId);
      },
    };

    this.endpoints = {
      create: async (tenantId, endpoint) => {
        const params = parseInput(tenantParamsSchema, { tenantId });
        const body = parseInput(createEndpointBodySchema, endpoint);
        return services.endpoints.create(
          await this.#callerFor(),
          params.tenantId,
          body,
        );
      },
      list: async (tenantId, page) => {
        const params = parseInput(tenantParamsSchema, { tenantId });
        const query = parseInput(paginationQuerySchema, page ?? {});
        return services.endpoints.list(
          await this.#callerFor(),
          params.tenantId,
          query,
        );
      },
      get: async (endpointId) => {
        const params = parseInput(endpointParamsSchema, { endpointId });
        return services.endpoints.get(
          await this.#callerFor(),
          params.endpointId,
        );
      },
      update: async (endpointId, changes) => {
        const params = parseInput(endpointParamsSchema, { endpointId });
        const body = parseInput(updateEndpointBodySchema, changes);
        return services.endpoints.update(
          await this.#callerFor(),
          params.endpointId,
          body,
        );
      },
      delete: async (endpointId) => {
        const params = parseInput(endpointParamsSchema, { endpointId });
        await services.endpoints.delete(
          await this.#callerFor(),
          params.endpointId,
        );
      },
      revealSecret: async (endpointId) => {
        const params = parseInput(endpointParamsSchema, { endpointId });
        return services.endpoints.revealSecret(
          await this.#callerFor(),
          params.endpointId,
        );
      },
    };

    this.eventTypes = {
      list: async (page) => {
        const query = parseInput(paginationQuerySchema, page ?? {});
        return services.eventTypes.list(await this.#callerFor(), query);
      },
      create: async (eventType) => {
        const body = parseInput(createEventTypeBodySchema, eventType);
        return services.eventTypes.create(await this.#callerFor(), body);
      },
      update: async (name, changes) => {
        const params = parseInput(eventTypeParamsSchema, { name });
        const body = parseInput(updateEventTypeBodySchema, changes);
        return services.eventTypes.update(
          await this.#callerFor(),
          params.name,
          body,
        );
      },
    };
  }

  /** Applies any migrations the database is missing. Safe to run from several processes. */
  async migrate(): Promise<void> {
    const { applied, unknown } = await migrate(this.#pool);
    this.#logger.info(
      { applied, unknown },
      "Database migrations are up to date.",
    );
  }

  /**
   * Stores the event and one delivery per endpoint that should get it, then resolves with
   * its ID. Without `options.tx` the event is committed before this resolves; with it, it
   * commits or rolls back with your transaction (guarantee 1).
   */
  async send(event: EventInput, options?: SendOptions): Promise<SentEvent> {
    const body = parseInput(sendEventBodySchema, event);
    const { tx } = parseInput(sendOptionsSchema, options ?? {});
    const payload = serializePayload(body.payload);
    const { messageId } = await this.#services.events.send(
      await this.#callerFor(),
      { tenantId: body.tenantId, eventType: body.eventType, payload },
      { tx },
    );
    return { messageId };
  }

  /**
   * Starts delivering. Call it in the process that should send webhooks. Rejects with
   * `instance_closed` once `close()` has been called, including when it is called while
   * this worker is still starting.
   */
  async startWorker(options?: StartWorkerOptions): Promise<Worker> {
    const { concurrency } = loadLibraryWorkerConfig(options ?? {});
    this.#assertOpen();
    const starting = startEngineWorker({
      db: this.#db,
      secretBox: this.#config.secretBox,
      allowPrivateUrls: this.#config.allowPrivateUrls,
      concurrency,
      directDatabaseUrl: this.#config.directDatabaseUrl,
      logger: this.#logger,
    });
    // Added before the first `await`, so a `close()` right after this call sees it.
    this.#workers.add(starting);
    const started = await starting.catch((error: unknown) => {
      this.#workers.delete(starting);
      throw error;
    });
    // `close()` began while the worker was starting. It stops the worker itself (it
    // waits for every start in `#workers`), so the caller gets no worker.
    this.#assertOpen();
    return {
      stop: async () => {
        await started.stop();
        // Removed only after the stop finishes: a `close()` that runs meanwhile must
        // still find this worker and wait for it before ending the pool. The engine
        // worker returns the same promise when stopped twice, so that is safe.
        this.#workers.delete(starting);
      },
    };
  }

  /**
   * Stops every worker still running, including ones still starting, then closes the
   * connection pool. Calling it again returns the same promise: a pool can only be ended
   * once. After it, `startWorker` rejects with `instance_closed`.
   */
  close(): Promise<void> {
    this.#closing ??= this.#shutDown();
    return this.#closing;
  }

  async #shutDown(): Promise<void> {
    await Promise.all(
      [...this.#workers].map(async (starting) => {
        let worker: EngineWorker;
        try {
          worker = await starting;
        } catch {
          // The worker never started, so there is nothing to stop. Its error already
          // went to the `startWorker` caller.
          return;
        }
        await worker.stop();
      }),
    );
    await this.#pool.end();
  }

  #assertOpen(): void {
    if (this.#closing !== undefined) {
      throw new SendhookError(
        "instance_closed",
        "This Sendhook instance is closed. Create a new one.",
      );
    }
  }

  /**
   * The project is created on first use. A failed attempt isn't kept, so the next call
   * tries again (the database may only have been briefly unreachable).
   */
  #callerFor(): Promise<Caller> {
    this.#caller ??= this.#services.projects
      .ensure({ slug: this.#config.project, name: this.#config.project })
      .then(({ project }): Caller => ({
        projectId: project.id,
        actor: { kind: "library" },
      }))
      .catch((error: unknown) => {
        this.#caller = undefined;
        throw error;
      });
    return this.#caller;
  }
}

// The server's composition root: the one place that reads the environment, creates the
// pool, the services and the app, and wires them together (plan §2: one composition root
// per process, no module-level singletons).

import { loadServerConfig, type ServerConfig } from "@sendhook/config";
import { assertNever } from "@sendhook/core";
import {
  createDatabase,
  createPool,
  migrate,
  pingDatabase,
  type Database,
} from "@sendhook/db";
import { createServices } from "sendhook";
import { startWorker } from "sendhook/internals";
import { buildApp } from "./http/build-app.ts";
import { installCrashHandlers, installGracefulShutdown } from "./lifecycle.ts";
import { createLogger, type Logger } from "./logger.ts";

// The level becomes the configured one once config has loaded. Until then, `info` makes
// sure a config error is printed.
const logger = createLogger({ level: "info" });
installCrashHandlers(logger);

try {
  const config = loadServerConfig(process.env);
  logger.level = config.logLevel;
  await start(config, logger);
} catch (error) {
  // A config error lists which variables are wrong, never their values.
  logger.fatal({ err: error }, "Startup failed. Exiting.");
  process.exit(1);
}

async function start(config: ServerConfig, log: Logger): Promise<void> {
  const pool = createPool({
    url: config.database.url,
    applicationName: `sendhook-${config.role}`,
    onIdleError: (error) => {
      log.warn(
        { err: error },
        "An idle database connection failed. The pool will replace it.",
      );
    },
  });

  if (config.database.migrateOnBoot) {
    const { applied, unknown } = await migrate(pool);
    log.info({ applied, unknown }, "Database migrations are up to date.");
  }

  const db = createDatabase(pool);
  switch (config.role) {
    case "api": {
      const app = await startApi(config, log, db, () => pingDatabase(pool));
      installGracefulShutdown(log, async () => {
        await app.close();
        await pool.end();
      });
      return;
    }
    case "worker": {
      const worker = await startDeliveryWorker(config, log, db);
      installGracefulShutdown(log, async () => {
        await worker.stop();
        await pool.end();
      });
      return;
    }
    case "all": {
      const app = await startApi(config, log, db, () => pingDatabase(pool));
      const worker = await startDeliveryWorker(config, log, db);
      installGracefulShutdown(log, async () => {
        await app.close();
        await worker.stop();
        await pool.end();
      });
      return;
    }
    default:
      assertNever(config.role);
  }
}

async function startApi(
  config: ServerConfig,
  log: Logger,
  db: Database,
  checkReadiness: () => Promise<void>,
) {
  const services = createServices({
    db,
    secretBox: config.secretBox,
    allowPrivateUrls: config.allowPrivateUrls,
    maxPayloadBytes: config.http.maxPayloadBytes,
    audit: (event) => {
      log.info({ audit: true, ...event }, "Audit event.");
    },
  });
  const app = await buildApp({
    logger: log,
    services,
    maxPayloadBytes: config.http.maxPayloadBytes,
    checkReadiness,
  });
  await app.listen({ host: config.http.host, port: config.http.port });
  return app;
}

function startDeliveryWorker(config: ServerConfig, log: Logger, db: Database) {
  return startWorker({
    db,
    secretBox: config.secretBox,
    allowPrivateUrls: config.allowPrivateUrls,
    concurrency: config.worker.concurrency,
    directDatabaseUrl: config.database.directUrl,
    logger: log,
  });
}

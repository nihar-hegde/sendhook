import type { Logger } from "./logger.ts";

/**
 * Crash-only (CLAUDE.md → Exceptional conditions): an error nobody handled means the
 * process is in a state we didn't plan for, so it logs and exits non-zero rather than
 * trying to carry on. The orchestrator restarts it. Anything a crash leaves half done
 * is reclaimed by design (lease expiry from M2, transactions until then).
 */
export function installCrashHandlers(logger: Logger): void {
  process.on("uncaughtException", (error) => {
    logger.fatal({ err: error }, "Uncaught exception. Exiting.");
    process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    logger.fatal({ err: reason }, "Unhandled promise rejection. Exiting.");
    process.exit(1);
  });
}

/** How long a graceful shutdown may take before the process gives up and exits 1. */
const shutdownBudgetMs = 15_000;

/**
 * On SIGTERM or SIGINT, runs `close` (stop taking requests, let in-flight ones finish,
 * close the database pool) and then lets the process exit on its own.
 *
 * - If closing takes longer than 15 s, it exits 1 anyway. Orchestrators send SIGKILL
 *   after their own grace period (30 s by default in Kubernetes), and exiting first
 *   leaves a log line saying why.
 * - A second signal exits at once, for a person pressing Ctrl+C twice.
 */
export function installGracefulShutdown(
  logger: Logger,
  close: () => Promise<void>,
): void {
  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      logger.warn({ signal }, "Second signal during shutdown. Exiting now.");
      process.exit(1);
    }
    shuttingDown = true;
    logger.info({ signal }, "Shutting down.");
    // `unref` keeps this timer from holding the process open once everything has closed.
    setTimeout(() => {
      logger.error("Shutdown took longer than 15 s. Exiting.");
      process.exit(1);
    }, shutdownBudgetMs).unref();
    close().then(
      () => logger.info("Shut down cleanly."),
      (error: unknown) => {
        logger.error({ err: error }, "Shutdown failed.");
        process.exit(1);
      },
    );
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

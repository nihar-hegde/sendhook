// Values the global setup hands to every test worker through Vitest's provide/inject.
// Declaring them here types `inject("postgres")` in every test that imports this package.

export interface PostgresServer {
  /** Superuser connection to the `postgres` maintenance database: used to create and drop databases. */
  readonly adminUrl: string;
}

declare module "vitest" {
  export interface ProvidedContext {
    postgres: PostgresServer;
  }
}

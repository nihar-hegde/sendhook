/** One SQL migration, embedded in code (ADR 0011). */
export interface Migration {
  /** File name without `.sql`, e.g. `0000_init`. Applied in list order. */
  readonly name: string;
  /** SHA-256 of `sql` in hex. A changed checksum means a released migration was edited. */
  readonly checksum: string;
  readonly sql: string;
}

/** Where the CLI writes. `process.stdout` and `process.stderr` fit, and so does a test buffer. */
export interface Output {
  write(text: string): void;
}

export interface Io {
  /** The command's result and nothing else (the API key from `init`), so it can be captured. */
  readonly stdout: Output;
  /** Progress, notes and errors, for the person running the command. */
  readonly stderr: Output;
}

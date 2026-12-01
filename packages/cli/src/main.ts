// The `sendhook` command's entrypoint: the only file in the CLI that touches `process`.
// Everything else is `run()`, which tests call directly.

import { run } from "./run.ts";

process.exitCode = await run(process.argv.slice(2), process.env, {
  stdout: process.stdout,
  stderr: process.stderr,
});

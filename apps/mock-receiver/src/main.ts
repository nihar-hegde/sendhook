import { parseArgs } from "node:util";
import { startMockReceiver } from "@sendhook/testing/mock-receiver";
import type { ReceivedRequest } from "@sendhook/testing/mock-receiver";

const { values } = parseArgs({
  options: { port: { type: "string", default: "4000" } },
});
// A bad `--port` is left for Node's own error to end the process; nothing to recover.
const port = Number(values.port);

function print(request: ReceivedRequest): void {
  const headers = Object.entries(request.headers).map(
    ([name, value]) => `  ${name}: ${value}\n`,
  );
  process.stdout.write(
    `${request.method} ${request.path}\n${headers.join("")}${request.body}\n\n`,
  );
}

const receiver = await startMockReceiver({ port, onRequest: print });
process.stdout.write(`Mock receiver listening on ${receiver.url}\n`);

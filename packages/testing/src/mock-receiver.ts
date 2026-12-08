import { once } from "node:events";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";

// Imports only `node:` modules, so the demo app can load it outside any test run.

/** One request the receiver got. */
export interface ReceivedRequest {
  readonly method: string;
  /** The path and query, as sent. */
  readonly path: string;
  /** Header names are lower case. A header sent more than once is joined with ", ". */
  readonly headers: Readonly<Record<string, string>>;
  /** The body exactly as sent, read as UTF-8. */
  readonly body: string;
}

/**
 * What the receiver answers. `"hang"` never answers: the request stays open until the
 * receiver closes.
 */
export type MockResponse =
  | {
      readonly status: number;
      readonly headers?: Readonly<Record<string, string>>;
      readonly body?: string;
    }
  | "hang";

export interface MockReceiverOptions {
  /** Defaults to 0: the operating system picks a free port. */
  readonly port?: number;
  /** Called after each request is recorded. The demo app prints with it. */
  readonly onRequest?: (request: ReceivedRequest) => void;
}

export interface MockReceiver {
  /** `http://127.0.0.1:<port>`, with no trailing slash. */
  readonly url: string;
  /** Every request received so far, oldest first. */
  readonly requests: readonly ReceivedRequest[];
  /** Sets the answer for every later request. The default is 200 with an empty body. */
  respondWith(response: MockResponse): void;
  /** Stops listening and drops open connections, hung ones included. Safe to call twice. */
  close(): Promise<void>;
}

const loopback = "127.0.0.1";

/** Reads the whole body as UTF-8. Rejects if the client goes away first. */
async function readBody(request: IncomingMessage): Promise<string> {
  request.setEncoding("utf8");
  let body = "";
  for await (const chunk of request) {
    body += String(chunk);
  }
  return body;
}

/** Node gives a repeated header as an array. One string per name is easier to assert on. */
function flattenHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      Array.isArray(value) ? value.join(", ") : (value ?? ""),
    ]),
  );
}

/**
 * A tiny HTTP server that tests point webhook endpoints at. It listens on loopback only
 * and records every request; what it answers is set with `respondWith`.
 */
export async function startMockReceiver(
  options: MockReceiverOptions = {},
): Promise<MockReceiver> {
  const requests: ReceivedRequest[] = [];
  let response: MockResponse = { status: 200 };

  const handle = async (
    request: IncomingMessage,
    reply: ServerResponse,
  ): Promise<void> => {
    let body: string;
    try {
      body = await readBody(request);
    } catch {
      // The client went away before its body arrived: nothing to record or answer.
      reply.destroy();
      return;
    }
    const received: ReceivedRequest = {
      method: request.method ?? "",
      path: request.url ?? "",
      headers: flattenHeaders(request.headers),
      body,
    };
    requests.push(received);
    options.onRequest?.(received);
    if (response === "hang") return;
    reply.writeHead(response.status, response.headers);
    reply.end(response.body);
  };

  const server = createServer((request, reply) => {
    // Not awaited on purpose. Only a failed read is handled above, so a mistake in a test
    // (an invalid status, a throwing `onRequest`) surfaces as an unhandled rejection,
    // which fails the run with the real error.
    void handle(request, reply);
  });
  server.listen(options.port ?? 0, loopback);
  // Rejects if the port can't be bound, and leaves no listener behind.
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The mock receiver isn't listening on a TCP port.");
  }

  let closing: Promise<void> | undefined;
  return {
    url: `http://${loopback}:${address.port}`,
    requests,
    respondWith(next) {
      response = next;
    },
    close() {
      closing ??= new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      });
      return closing;
    },
  };
}

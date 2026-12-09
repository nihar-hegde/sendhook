import {
  isBlockedAddress,
  maxResponseBodyBytes,
  SendhookError,
  toStoredResponseBody,
  type AttemptErrorCode,
} from "@sendhook/core";
import { Agent, request } from "undici";
import {
  createGuardedLookup,
  isBlockedByGuard,
  isBlockedLiteralHost,
  resolveHostname,
  type ResolveHostname,
} from "./guarded-lookup.ts";

// The send step of the delivery lifecycle (spec §8, ADR 0005): a signed POST to an
// address the SSRF guard has checked, with a connect and a total time limit, no redirects
// and at most 4 KB of the response kept.

export interface SenderOptions {
  /** `SENDHOOK_ALLOW_PRIVATE_URLS` (development only): nothing is blocked. */
  readonly allowPrivateUrls: boolean;
  /** Test seam: fake DNS (CLAUDE.md allows it in SSRF tests). Defaults to `resolveHostname`. */
  readonly resolve?: ResolveHostname | undefined;
  /** Test seam: which addresses count as blocked. Defaults to `isBlockedAddress` from core. */
  readonly isBlockedAddress?: ((address: string) => boolean) | undefined;
  /** Defaults: connect 3000, total 10000 (spec §8). Tests shorten `total`. */
  readonly timeoutsMs?:
    { readonly connect: number; readonly total: number } | undefined;
}

interface SendRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** Assignable to core's `AttemptResult`, which the worker passes to `nextDeliveryStatus`. */
type SendResult =
  | {
      readonly kind: "response";
      readonly status: number;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: string;
    }
  | {
      readonly kind: "error";
      readonly code: AttemptErrorCode;
      readonly message: string;
    };

export interface Sender {
  /** Never throws for an expected outcome: failures come back as `kind: "error"`. */
  send(request: SendRequest): Promise<SendResult>;
  close(): Promise<void>;
}

const defaultTimeoutsMs = { connect: 3000, total: 10_000 } as const;

// The text is fixed per code: it is stored and can be shown to tenants, so it must never
// carry an error's own message, a hostname or an address.
const messages: Record<AttemptErrorCode, string> = {
  ssrf_blocked: "Sendhook doesn't deliver to the endpoint's address",
  timeout: "The request timed out",
  dns_error: "The endpoint's host name could not be resolved",
  tls_error: "The TLS handshake failed",
  connection_error: "The connection failed",
};

const timeoutCodes = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);
const dnsCodes = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "EAI_FAIL",
  "EAI_NODATA",
  "EAI_NONAME",
  "ENODATA",
]);
const tlsCodes = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "HOSTNAME_MISMATCH",
]);
const tlsCodePrefixes = ["ERR_SSL_", "ERR_TLS_", "CERT_"];
const codeShape = /^[A-Z][A-Z0-9_]*$/;

/** The error and everything it wraps through `cause`, outermost first. */
function errorChain(error: unknown): Error[] {
  const chain: Error[] = [];
  for (let next = error; next instanceof Error; next = next.cause) {
    chain.push(next);
  }
  return chain;
}

function errorCode(error: Error): string | undefined {
  const code: unknown = Reflect.get(error, "code");
  return typeof code === "string" ? code : undefined;
}

function classify(error: unknown): AttemptErrorCode {
  if (isBlockedByGuard(error)) return "ssrf_blocked";
  const chain = errorChain(error);
  const codes = chain.flatMap((link) => errorCode(link) ?? []);
  if (
    chain.some((link) => link.name === "TimeoutError") ||
    codes.some((code) => timeoutCodes.has(code))
  ) {
    return "timeout";
  }
  if (codes.some((code) => dnsCodes.has(code))) return "dns_error";
  if (
    codes.some(
      (code) =>
        tlsCodes.has(code) ||
        tlsCodePrefixes.some((prefix) => code.startsWith(prefix)),
    )
  ) {
    return "tls_error";
  }
  return "connection_error";
}

function failure(code: AttemptErrorCode, cause?: unknown): SendResult {
  // The blocked message names nothing, not even a system code.
  const systemCode =
    code === "ssrf_blocked"
      ? undefined
      : errorChain(cause)
          .flatMap((link) => errorCode(link) ?? [])
          .find((candidate) => codeShape.test(candidate));
  const suffix = systemCode === undefined ? "." : ` (${systemCode}).`;
  return { kind: "error", code, message: `${messages[code]}${suffix}` };
}

/** Header values arrive as a string, an array or `undefined`; the result is one string each. */
function flattenHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).flatMap(([name, value]) =>
      value === undefined
        ? []
        : [[name, Array.isArray(value) ? value.join(", ") : value]],
    ),
  );
}

export function createSender(options: SenderOptions): Sender {
  const isBlocked = options.allowPrivateUrls
    ? () => false
    : (options.isBlockedAddress ?? isBlockedAddress);
  const { connect, total } = options.timeoutsMs ?? defaultTimeoutsMs;
  // One agent, so connections are reused. Its lookup is the only source of addresses.
  const agent = new Agent({
    connect: {
      lookup: createGuardedLookup({
        resolve: options.resolve ?? resolveHostname,
        isBlocked,
      }),
      timeout: connect,
    },
  });

  return {
    async send(message) {
      const url = URL.parse(message.url);
      // Node never calls the lookup for an IP-literal host, so those are checked here. A
      // URL that doesn't parse can't be checked at all, so it is refused too.
      if (url === null || isBlockedLiteralHost(url, isBlocked)) {
        return failure("ssrf_blocked");
      }
      try {
        const response = await request(url, {
          method: "POST",
          headers: message.headers,
          body: message.body,
          dispatcher: agent,
          // Covers waiting for the answer and reading the body. undici acts on the signal
          // only once a connection is up, so the connect timeout alone bounds connecting
          // (address lookup, TCP and TLS); it must stay shorter than `total`.
          signal: AbortSignal.timeout(total),
        });
        const chunks: Uint8Array[] = [];
        let received = 0;
        // Stopping early destroys the body and so the connection: a receiver can't make
        // Sendhook read more than 4 KB (plus one chunk). A body that ends sooner leaves
        // the connection reusable.
        for await (const chunk of response.body) {
          // undici types its body chunks as `any`. Without a stream encoding they are bytes.
          const bytes: unknown = chunk;
          if (!(bytes instanceof Uint8Array)) {
            throw new SendhookError(
              "internal_error",
              "A response body chunk wasn't bytes.",
            );
          }
          chunks.push(bytes);
          received += bytes.length;
          if (received >= maxResponseBodyBytes) break;
        }
        return {
          kind: "response",
          status: response.statusCode,
          headers: flattenHeaders(response.headers),
          body: toStoredResponseBody(Buffer.concat(chunks)),
        };
      } catch (error) {
        return failure(classify(error), error);
      }
    },
    async close() {
      await agent.close();
    },
  };
}

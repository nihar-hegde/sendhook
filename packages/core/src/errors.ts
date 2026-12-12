/**
 * Every error Sendhook raises on purpose carries a stable `code`. The REST API returns
 * the same code, so clients can branch on it without parsing messages.
 *
 * The HTTP status lives next to each code, so the two can't drift apart. A 500 means
 * the fault is ours, so the API never names the cause: it sends every 500 as
 * `internal_error` and logs the real code. Codes for server-side problems
 * (configuration, encryption, migrations) therefore map to 500.
 *
 * Codes are part of the public API contract (CLAUDE.md → Contracts): rename or remove
 * one only in a major version. Add codes here when the first code path needs them.
 *
 * There is no `satisfies Record<string, number>` here, because isolated declarations
 * (ADR 0018) can't describe it. `SendhookError.status` is typed `number` and is assigned
 * from this object, so a value that isn't a number still fails to compile.
 */
export const errorCodes = {
  validation_failed: 400,
  invalid_json: 400,
  invalid_request: 400,
  invalid_id: 400,
  invalid_cursor: 400,
  unauthorized: 401,
  not_found: 404,
  tenant_not_found: 404,
  endpoint_not_found: 404,
  event_type_not_found: 404,
  message_not_found: 404,
  delivery_not_found: 404,
  api_key_not_found: 404,
  event_type_exists: 409,
  payload_too_large: 413,
  unsupported_media_type: 415,
  service_unavailable: 503,
  internal_error: 500,
  config_invalid: 500,
  instance_closed: 500,
  encryption_keys_invalid: 500,
  encryption_key_not_found: 500,
  decryption_failed: 500,
  migration_checksum_mismatch: 500,
  migration_failed: 500,
} as const;

export type ErrorCode = keyof typeof errorCodes;

export interface SendhookErrorOptions {
  /** Safe, structured context for the caller. Never put secrets or raw input here. */
  readonly details?: Readonly<Record<string, unknown>>;
  /** The underlying error, kept for logs. It is never sent to API clients. */
  readonly cause?: unknown;
}

/**
 * The one error class Sendhook throws on purpose. A typed `code` already tells callers
 * what happened, so there are no subclasses: `switch (error.code)` is exhaustive and
 * checked by the compiler.
 */
export class SendhookError extends Error {
  override readonly name = "SendhookError";
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(
    code: ErrorCode,
    message: string,
    options: SendhookErrorOptions = {},
  ) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.code = code;
    this.status = errorCodes[code];
    this.details = options.details;
  }
}

export function isSendhookError(value: unknown): value is SendhookError {
  return value instanceof SendhookError;
}

/** One problem with an input: where it is and what's wrong. Never the rejected value. */
export interface ValidationIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

/**
 * The one shape every input error has, whether Zod found it at the HTTP edge or a service
 * found it later (an endpoint URL that config forbids): `validation_failed` with
 * `details.issues`. Clients handle both the same way.
 */
export function validationFailed(
  issues: readonly ValidationIssue[],
  cause?: unknown,
): SendhookError {
  return new SendhookError("validation_failed", "The request is invalid.", {
    details: { issues },
    cause,
  });
}

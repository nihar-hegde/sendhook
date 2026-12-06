import { createHmac } from "node:crypto";
import { endpointSecretKey } from "./tokens.ts";

export interface SignWebhookInput {
  /** The message ID. Sent as `webhook-id`, and receivers dedupe on it. */
  readonly id: string;
  /** The exact request body. */
  readonly body: string;
  /** The endpoint's signing secret, `whsec_<base64 key>`. */
  readonly secret: string;
  /** When this try is made, in epoch milliseconds. Defaults to the real clock. */
  readonly now?: number;
}

/** The three Standard Webhooks headers of one request (spec §7). */
export interface WebhookHeaders {
  readonly "webhook-id": string;
  readonly "webhook-timestamp": string;
  readonly "webhook-signature": string;
}

/**
 * Signs one try with Standard Webhooks v1: HMAC-SHA256 over `id.timestamp.body`. It
 * returns all three headers together so the timestamp that is signed and the timestamp
 * that is sent can never differ.
 */
export function signWebhook(input: SignWebhookInput): WebhookHeaders {
  const timestamp = String(Math.floor((input.now ?? Date.now()) / 1000));
  const signature = createHmac("sha256", endpointSecretKey(input.secret))
    .update(`${input.id}.${timestamp}.${input.body}`, "utf8")
    .digest("base64");
  return {
    "webhook-id": input.id,
    "webhook-timestamp": timestamp,
    "webhook-signature": `v1,${signature}`,
  };
}

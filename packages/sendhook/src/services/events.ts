import {
  eventTypeNameRule,
  isEventTypeName,
  isTenantExternalId,
  SendhookError,
  tenantExternalIdRule,
  validationFailed,
  type MessageId,
  type SqlExecutor,
  type ValidationIssue,
} from "@sendhook/core";
import type { Event, SentEvent } from "@sendhook/contracts";
import {
  forProject,
  inTransaction,
  type Database,
  type MessageRecord,
} from "@sendhook/db";
import type { Caller } from "../caller.ts";

export interface SendEventInput {
  /** The operator's own ID for the tenant. The tenant is created on its first event. */
  readonly tenantId: string;
  readonly eventType: string;
  /**
   * The JSON text to store and deliver: the output of `serializePayload` or
   * `serializeRequestPayload` (ADR 0013). Not the caller's raw value.
   */
  readonly payload: string;
}

export interface SendOptions {
  /**
   * Run inside the caller's own transaction (spec §5). Without it, Sendhook uses a
   * transaction of its own.
   */
  readonly tx?: SqlExecutor | undefined;
}

export interface EventService {
  /**
   * Stores the event and one delivery per endpoint that should get it. With `tx`, the
   * event is stored when the caller's transaction commits, and nothing is stored if it
   * rolls back. Without it, the event is committed before `send` resolves (guarantee 1).
   */
  send(
    caller: Caller,
    event: SendEventInput,
    options?: SendOptions,
  ): Promise<SentEvent>;
  get(caller: Caller, messageId: MessageId): Promise<Event>;
}

export interface EventServiceOptions {
  readonly db: Database;
  /** `SENDHOOK_MAX_PAYLOAD_BYTES`: the largest payload accepted, in bytes of JSON text. */
  readonly maxPayloadBytes: number;
}

export function createEventService(options: EventServiceOptions): EventService {
  const { db, maxPayloadBytes } = options;

  // The REST schema has already checked these, but `send` is also the library's entry
  // point, and this is the call that creates tenants.
  function checkEvent(event: SendEventInput): void {
    const issues: ValidationIssue[] = [];
    if (!isTenantExternalId(event.tenantId)) {
      issues.push({ path: ["tenantId"], message: tenantExternalIdRule });
    }
    if (!isEventTypeName(event.eventType)) {
      issues.push({ path: ["eventType"], message: eventTypeNameRule });
    }
    if (issues.length > 0) {
      throw validationFailed(issues);
    }
    if (Buffer.byteLength(event.payload, "utf8") > maxPayloadBytes) {
      throw new SendhookError(
        "payload_too_large",
        "The payload is too large.",
        {
          details: { maxBytes: maxPayloadBytes },
        },
      );
    }
  }

  return {
    async send(caller, event, sendOptions = {}) {
      checkEvent(event);
      const ingest = (executor: SqlExecutor) =>
        forProject(db, caller.projectId).messages.ingest(executor, {
          tenantExternalId: event.tenantId,
          eventType: event.eventType,
          payload: event.payload,
        });
      const { messageId } =
        sendOptions.tx === undefined
          ? await inTransaction(db, ingest)
          : await ingest(sendOptions.tx);
      return { messageId };
    },

    async get(caller, messageId) {
      const found = await forProject(db, caller.projectId).messages.find(
        messageId,
      );
      if (found === undefined) {
        throw new SendhookError("message_not_found", "Message not found.");
      }
      return toEvent(found);
    },
  };
}

function toEvent(found: MessageRecord): Event {
  return {
    id: found.id,
    tenantId: found.tenantExternalId,
    eventType: found.eventType,
    createdAt: found.createdAt,
    deliveries: found.deliveries.map((delivery) => ({
      id: delivery.id,
      endpointId: delivery.endpointId,
      status: delivery.status,
      attemptCount: delivery.attemptCount,
    })),
  };
}

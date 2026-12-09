import type {
  DeliveryId,
  DeliveryStatus,
  EndpointId,
  MessageId,
  ProjectId,
  SqlExecutor,
} from "@sendhook/core";
import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../client.ts";
import { ingestEvent, type NewEvent } from "../ingest.ts";
import { deliveries, messages, tenants } from "../schema/index.ts";

export interface MessageDeliveryRecord {
  readonly id: DeliveryId;
  readonly endpointId: EndpointId;
  readonly status: DeliveryStatus;
  readonly attemptCount: number;
}

/** A message as a read returns it: with its tenant's external ID, **without** the payload. */
export interface MessageRecord {
  readonly id: MessageId;
  readonly tenantExternalId: string;
  readonly eventType: string;
  readonly createdAt: Date;
  /** One per endpoint the event went to, oldest endpoint first. */
  readonly deliveries: readonly MessageDeliveryRecord[];
}

export interface MessageRepository {
  /**
   * Stores an event and its deliveries through `executor`, which must be inside a
   * transaction. See `ingestEvent`.
   */
  ingest(
    executor: SqlExecutor,
    event: NewEvent,
  ): Promise<{ messageId: MessageId }>;
  find(id: MessageId): Promise<MessageRecord | undefined>;
}

export function projectMessages(
  db: Database,
  projectId: ProjectId,
): MessageRepository {
  return {
    ingest: (executor, event) => ingestEvent(executor, projectId, event),

    async find(id) {
      // The columns are listed so that `payload` stays out: it can be 256 KB, and no
      // response returns it yet.
      const [message] = await db
        .select({
          id: messages.id,
          tenantExternalId: tenants.externalId,
          eventType: messages.eventType,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .innerJoin(tenants, eq(tenants.id, messages.tenantId))
        .where(and(eq(messages.projectId, projectId), eq(messages.id, id)))
        .limit(1);
      if (message === undefined) {
        return undefined;
      }
      const messageDeliveries = await db
        .select({
          id: deliveries.id,
          endpointId: deliveries.endpointId,
          status: deliveries.status,
          attemptCount: deliveries.attemptCount,
        })
        .from(deliveries)
        .where(
          and(
            eq(deliveries.projectId, projectId),
            eq(deliveries.messageId, id),
          ),
        )
        // Served by the unique (message_id, endpoint_id) index.
        .orderBy(asc(deliveries.endpointId));
      return { ...message, deliveries: messageDeliveries };
    },
  };
}

import type {
  AttemptId,
  DeliveryId,
  DeliveryStatus,
  EndpointId,
  MessageId,
  ProjectId,
} from "@sendhook/core";
import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../client.ts";
import { attempts, deliveries, tenants } from "../schema/index.ts";

export interface AttemptRecord {
  readonly id: AttemptId;
  readonly attemptNo: number;
  readonly startedAt: Date;
  readonly durationMs: number;
  readonly responseStatus: number | null;
  readonly responseBody: string | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

/** A delivery as a read returns it: without its lease columns or the attempts' headers. */
export interface DeliveryRecord {
  readonly id: DeliveryId;
  readonly messageId: MessageId;
  readonly endpointId: EndpointId;
  readonly tenantExternalId: string;
  readonly status: DeliveryStatus;
  readonly attemptCount: number;
  readonly lastAttemptAt: Date | null;
  readonly createdAt: Date;
  /** Oldest first. */
  readonly attempts: readonly AttemptRecord[];
}

export interface DeliveryRepository {
  find(id: DeliveryId): Promise<DeliveryRecord | undefined>;
}

export function projectDeliveries(
  db: Database,
  projectId: ProjectId,
): DeliveryRepository {
  return {
    // One statement, on purpose: the `attempts` table has no project or tenant column,
    // so an attempt is only ever read through its delivery, and the project filter on
    // the delivery must be in the same statement that reads the attempts (ADR 0016).
    // That is also why there is no attempts repository.
    async find(id) {
      const rows = await db
        .select({
          delivery: {
            id: deliveries.id,
            messageId: deliveries.messageId,
            endpointId: deliveries.endpointId,
            tenantExternalId: tenants.externalId,
            status: deliveries.status,
            attemptCount: deliveries.attemptCount,
            lastAttemptAt: deliveries.lastAttemptAt,
            createdAt: deliveries.createdAt,
          },
          attempt: {
            id: attempts.id,
            attemptNo: attempts.attemptNo,
            startedAt: attempts.startedAt,
            durationMs: attempts.durationMs,
            responseStatus: attempts.responseStatus,
            responseBody: attempts.responseBody,
            errorCode: attempts.errorCode,
            errorMessage: attempts.errorMessage,
          },
        })
        .from(deliveries)
        .innerJoin(tenants, eq(tenants.id, deliveries.tenantId))
        .leftJoin(attempts, eq(attempts.deliveryId, deliveries.id))
        .where(and(eq(deliveries.projectId, projectId), eq(deliveries.id, id)))
        .orderBy(asc(attempts.attemptNo));
      const [first] = rows;
      if (first === undefined) {
        return undefined;
      }
      return {
        ...first.delivery,
        attempts: rows.flatMap((row) =>
          row.attempt === null ? [] : [row.attempt],
        ),
      };
    },
  };
}

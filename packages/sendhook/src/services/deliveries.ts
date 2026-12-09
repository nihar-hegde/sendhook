import { SendhookError, type DeliveryId } from "@sendhook/core";
import type { Delivery } from "@sendhook/contracts";
import { forProject, type Database, type DeliveryRecord } from "@sendhook/db";
import type { Caller } from "../caller.ts";

export interface DeliveryService {
  /** The delivery with every attempt made so far, oldest first. */
  get(caller: Caller, deliveryId: DeliveryId): Promise<Delivery>;
}

export function createDeliveryService(db: Database): DeliveryService {
  return {
    async get(caller, deliveryId) {
      const found = await forProject(db, caller.projectId).deliveries.find(
        deliveryId,
      );
      if (found === undefined) {
        throw new SendhookError("delivery_not_found", "Delivery not found.");
      }
      return toDelivery(found);
    },
  };
}

function toDelivery(found: DeliveryRecord): Delivery {
  return {
    id: found.id,
    messageId: found.messageId,
    endpointId: found.endpointId,
    tenantId: found.tenantExternalId,
    status: found.status,
    attemptCount: found.attemptCount,
    lastAttemptAt: found.lastAttemptAt,
    createdAt: found.createdAt,
    attempts: found.attempts.map((attempt) => ({
      id: attempt.id,
      attemptNo: attempt.attemptNo,
      startedAt: attempt.startedAt,
      durationMs: attempt.durationMs,
      responseStatus: attempt.responseStatus,
      responseBody: attempt.responseBody,
      errorCode: attempt.errorCode,
      errorMessage: attempt.errorMessage,
    })),
  };
}

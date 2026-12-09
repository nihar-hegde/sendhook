import { attemptErrorCodes, deliveryStatuses } from "@sendhook/core";
import { z } from "zod";
import { idParam, isoDateTime } from "./common.ts";

export const deliveryParamsSchema = z.strictObject({
  deliveryId: idParam("del", "A delivery ID."),
});
export type DeliveryParams = z.output<typeof deliveryParamsSchema>;

const attemptSchema = z
  .object({
    id: z.string(),
    attemptNo: z.number().int().meta({ description: "1 for the first try." }),
    startedAt: isoDateTime,
    durationMs: z.number().int(),
    responseStatus: z
      .number()
      .int()
      .nullable()
      .meta({ description: "`null` when no response arrived." }),
    responseBody: z.string().nullable().meta({
      description:
        "The first 4 KB of the receiver's answer. It is receiver-controlled text: show it as plain text only.",
    }),
    // A string, not an enum: during a rolling deploy an older server must still be able
    // to return a code that a newer worker wrote.
    errorCode: z
      .string()
      .nullable()
      .meta({
        description: `Why no response arrived: ${attemptErrorCodes.map((code) => `\`${code}\``).join(", ")}. \`null\` when one did.`,
      }),
    errorMessage: z.string().nullable(),
  })
  .meta({ id: "Attempt" });

export const deliverySchema = z
  .object({
    id: z.string(),
    messageId: z.string(),
    endpointId: z.string(),
    tenantId: z.string().meta({ description: "Your ID for the tenant." }),
    status: z.enum(deliveryStatuses),
    attemptCount: z.number().int(),
    lastAttemptAt: isoDateTime.nullable(),
    createdAt: isoDateTime,
    attempts: z.array(attemptSchema).meta({ description: "Oldest first." }),
  })
  .meta({ id: "Delivery" });
export type Delivery = z.output<typeof deliverySchema>;

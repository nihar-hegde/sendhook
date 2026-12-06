import { z } from "zod";

/** `/healthz` (the process is up) and `/readyz` (it can reach Postgres). */
export const healthSchema = z
  .object({ status: z.literal("ok") })
  .meta({ id: "Health" });
export type Health = z.output<typeof healthSchema>;

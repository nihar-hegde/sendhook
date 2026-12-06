import { SendhookError } from "./errors.ts";

/**
 * The `default` of a `switch` over a union. If a case is missing, `value` isn't `never`
 * and the call doesn't compile, so adding a member to the union points at every switch
 * that has to handle it. At runtime it fails loudly instead of falling through.
 */
export function assertNever(value: never): never {
  throw new SendhookError(
    "internal_error",
    `Unhandled case: ${JSON.stringify(value)}.`,
  );
}

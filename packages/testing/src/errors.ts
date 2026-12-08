/** Runs `fn` and returns what it throws. Fails if it doesn't throw. */
export function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error: unknown) {
    return error;
  }
  throw new Error("Expected the function to throw.");
}

/** Awaits `promise` and returns what it rejects with. Fails if it resolves. */
export async function rejectionOf(
  promise: PromiseLike<unknown>,
): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  throw new Error("Expected the promise to reject.");
}

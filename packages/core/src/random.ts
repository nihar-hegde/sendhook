import { randomBytes } from "node:crypto";

/**
 * A source of random bytes. Production code uses the operating system's CSPRNG
 * (`crypto.randomBytes`). Tests pass a fixed source to make output deterministic,
 * without mocking any module.
 */
export type RandomBytes = (size: number) => Uint8Array;

export const secureRandomBytes: RandomBytes = randomBytes;

import { ADDRCONFIG, type LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";
import { callbackify } from "node:util";

// The SSRF guard (spec §8, ADR 0005). The HTTP client gets its addresses from
// `createGuardedLookup` and from nowhere else, so the address that is checked is the
// address that is connected to: a name can't resolve to a public address for the check
// and to a private one for the connection (DNS rebinding).
//
// Node skips the lookup when the URL's host is already an IP address, so the sender
// checks those with `isBlockedLiteralHost` before it sends.

/** Resolves a hostname to every address it has. A parameter so SSRF tests can fake DNS. */
export type ResolveHostname = (
  hostname: string,
) => Promise<readonly LookupAddress[]>;

/** The operating system's resolver, as Node's own `lookup` uses it. */
export const resolveHostname: ResolveHostname = (hostname) =>
  lookup(hostname, { all: true, hints: ADDRCONFIG });

export interface GuardedLookupOptions {
  readonly resolve: ResolveHostname;
  /** `isBlockedAddress` from core, or `() => false` when private URLs are allowed. */
  readonly isBlocked: (address: string) => boolean;
}

// The errors this guard reports for a blocked address. Node's lookup contract needs an
// `Error`; it never leaves the sender, which turns it into the attempt result
// `ssrf_blocked`. Recognized by identity, so nothing a receiver or resolver says can
// imitate it.
const blockedErrors = new WeakSet<Error>();

/** True if `error`, or an error it wraps, is this guard refusing an address. */
export function isBlockedByGuard(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (blockedErrors.has(cause)) {
      return true;
    }
  }
  return false;
}

/**
 * A `lookup` for the HTTP client's sockets. It resolves the name once, checks every
 * address, and hands the socket those same addresses. If any address is blocked, the
 * whole name is refused: a name that resolves to a mix of public and private addresses
 * is how rebinding tries its luck, and failing closed costs a legitimate receiver
 * nothing.
 *
 * A resolver error (no such name, DNS down) is passed on as it is, so the sender can
 * report it as `dns_error`. Nothing is connected to in either case.
 *
 * The address family hint is ignored: undici never sets one, and Node then asks for
 * every address (`all: true`) to try both families.
 */
export function createGuardedLookup(
  options: GuardedLookupOptions,
): LookupFunction {
  // The errors thrown here are Node lookup errors, the kind a socket expects. They never
  // leave the sender, which turns them into attempt results.
  async function resolveChecked(hostname: string): Promise<Addresses> {
    const [first, ...rest] = await options.resolve(hostname);
    if (first === undefined) {
      throw lookupError("The endpoint's host has no address.", "ENOTFOUND");
    }
    const addresses: Addresses = [first, ...rest];
    if (addresses.some((entry) => options.isBlocked(entry.address))) {
      // Names neither the host nor the address: the message can reach a tenant, and it
      // must not reveal what internal names resolve to.
      const error = new Error(
        "The endpoint's host resolves to an address Sendhook doesn't deliver to.",
      );
      blockedErrors.add(error);
      throw error;
    }
    return addresses;
  }
  // `callbackify` calls back outside the promise, so an exception thrown by the socket's
  // callback isn't swallowed by a promise chain.
  const resolveCheckedWithCallback = callbackify(resolveChecked);

  return (hostname, lookupOptions, callback) => {
    // @types/node types `error` as never null, but `callbackify` passes null on success.
    const answer = (
      error: NodeJS.ErrnoException | null,
      addresses: Addresses,
    ): void => {
      if (error !== null) {
        callback(error, []);
      } else if (lookupOptions.all === true) {
        callback(null, [...addresses]);
      } else {
        callback(null, addresses[0].address, addresses[0].family);
      }
    };
    resolveCheckedWithCallback(hostname, answer);
  };
}

/** At least one address. */
type Addresses = readonly [LookupAddress, ...LookupAddress[]];

/**
 * True if `url`'s host is an IP address the guard refuses. The lookup never sees these
 * hosts, so this is their only check.
 */
export function isBlockedLiteralHost(
  url: URL,
  isBlocked: (address: string) => boolean,
): boolean {
  // The URL parser keeps IPv6 hosts in brackets, and has already turned decimal and hex
  // IPv4 forms into dotted quads.
  const host = url.hostname.startsWith("[")
    ? url.hostname.slice(1, -1)
    : url.hostname;
  return isIP(host) !== 0 && isBlocked(host);
}

function lookupError(message: string, code: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(message);
  error.code = code;
  return error;
}

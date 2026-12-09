import { BlockList, isIP } from "node:net";

/**
 * Where Sendhook may deliver (spec §8, SSRF guard).
 *
 * IPv4 uses a block list: private, loopback, link-local, shared, documentation,
 * benchmarking, multicast and reserved space. It covers every block the IANA IPv4
 * special-purpose registry marks as not globally reachable (cross-checked 2026-12-06).
 *
 * IPv6 uses an allow list: only global unicast (`2000::/3`), minus the blocks inside it
 * that aren't globally reachable. Everything else is refused, so a block IANA sets aside
 * later outside `2000::/3` is refused without a code change. That includes every IPv6
 * form that carries an IPv4 address outside `2000::/3`: IPv4-mapped (`::ffff:a.b.c.d`),
 * IPv4-translated, IPv4-compatible and NAT64. A real receiver never needs one.
 *
 * Each family has its own `BlockList`. One list holding both families would cross-match:
 * `BlockList` checks an IPv4-mapped IPv6 address against IPv4 rules, and an IPv4 address
 * against IPv6 rules that cover `::ffff:0:0/96`.
 */
const blockedIpv4Ranges: readonly (readonly [
  network: string,
  prefix: number,
])[] = [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, including cloud metadata (169.254.169.254)
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation (TEST-NET-1)
  ["192.88.99.0", 24], // deprecated 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation (TEST-NET-2)
  ["203.0.113.0", 24], // documentation (TEST-NET-3)
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, including broadcast 255.255.255.255
];

/** The blocks inside `2000::/3` that the IANA IPv6 special-purpose registry lists. */
const blockedGlobalUnicastRanges: readonly (readonly [
  network: string,
  prefix: number,
])[] = [
  // IETF protocol assignments: Teredo (2001::/32), benchmarking (2001:2::/48), ORCHID
  // and the rest. A few anycast services in here are public, but none is a receiver.
  ["2001::", 23],
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4: carries an IPv4 address
  ["3fff::", 20], // documentation
];

const blockedIpv4 = new BlockList();
for (const [network, prefix] of blockedIpv4Ranges) {
  blockedIpv4.addSubnet(network, prefix, "ipv4");
}

const globalUnicast = new BlockList();
globalUnicast.addSubnet("2000::", 3, "ipv6");

const blockedGlobalUnicast = new BlockList();
for (const [network, prefix] of blockedGlobalUnicastRanges) {
  blockedGlobalUnicast.addSubnet(network, prefix, "ipv6");
}

/** True if Sendhook must not deliver to `address`. Anything that isn't an IP address is blocked (fail closed). */
export function isBlockedAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return blockedIpv4.check(address, "ipv4");
    case 6:
      return (
        !globalUnicast.check(address, "ipv6") ||
        blockedGlobalUnicast.check(address, "ipv6")
      );
    default:
      return true;
  }
}

export type EndpointUrlProblem =
  | "too_long"
  | "invalid_url"
  | "scheme_not_allowed"
  | "credentials_not_allowed"
  | "private_address";

export interface EndpointUrlOptions {
  /** Development only (`SENDHOOK_ALLOW_PRIVATE_URLS`): also allows `http:` and private hosts. */
  readonly allowPrivateUrls: boolean;
}

export const maxEndpointUrlLength = 2048;

/**
 * Checks an endpoint URL when an endpoint is created or updated. Returns the first
 * problem found, or `undefined` if the URL is acceptable.
 *
 * This only catches what the URL itself reveals: the scheme, credentials, IP literals and
 * `localhost` names. A hostname can still resolve to a private address. The DNS-time
 * check before every send (spec §8, milestone 2) covers that.
 */
export function checkEndpointUrl(
  input: string,
  options: EndpointUrlOptions,
): EndpointUrlProblem | undefined {
  if (input.length > maxEndpointUrlLength) {
    return "too_long";
  }
  const url = URL.parse(input);
  if (url === null) {
    return "invalid_url";
  }
  const schemeAllowed =
    url.protocol === "https:" ||
    (options.allowPrivateUrls && url.protocol === "http:");
  if (!schemeAllowed) {
    return "scheme_not_allowed";
  }
  if (url.username !== "" || url.password !== "") {
    return "credentials_not_allowed";
  }
  if (!options.allowPrivateUrls && isPrivateHost(url.hostname)) {
    return "private_address";
  }
  return undefined;
}

function isPrivateHost(hostname: string): boolean {
  // The URL parser has already turned decimal and hex IPv4 forms into dotted quads. It
  // keeps IPv6 hosts in brackets and keeps a trailing dot on names.
  const host = hostname.startsWith("[")
    ? hostname.slice(1, -1)
    : hostname.replace(/\.$/, "");
  if (isIP(host) !== 0) {
    return isBlockedAddress(host);
  }
  // RFC 6761: `localhost` and every name under it resolve to loopback.
  return host === "localhost" || host.endsWith(".localhost");
}

/** `invoice.paid`: lowercase dotted segments, each starting with a letter. At most 128 characters. */
export const maxEventTypeNameLength = 128;
export const eventTypeNamePattern: RegExp =
  /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;

/**
 * What a client is told when an event type doesn't match the pattern. Shared by the API
 * schema and the events service.
 */
export const eventTypeNameRule =
  "Use lowercase dotted segments that start with a letter, like invoice.paid.";

export function isEventTypeName(value: string): boolean {
  return (
    value.length <= maxEventTypeNameLength && eventTypeNamePattern.test(value)
  );
}

/**
 * A project's slug (`default`, `staging`): the stable handle `sendhook init` and library
 * mode use to name a project. Lowercase letters, digits and hyphens, starting with a
 * letter or digit, at most 63 characters. The database's `projects_slug_check` constraint
 * is built from this same pattern.
 */
export const projectSlugPattern: RegExp = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function isProjectSlug(value: string): boolean {
  return projectSlugPattern.test(value);
}

/**
 * The operator's own ID for a tenant (e.g. `cus_123`). It appears in URL paths, so it's
 * restricted to URL-safe characters and must start with a letter or digit. At most 256
 * characters.
 */
export const tenantExternalIdPattern: RegExp =
  /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;

/**
 * What a client is told when a tenant ID doesn't match the pattern. Shared by the API
 * schema and the events service.
 */
export const tenantExternalIdRule =
  "Use 1–256 letters, digits, '.', '_', ':' or '-', starting with a letter or digit.";

export function isTenantExternalId(value: string): boolean {
  return tenantExternalIdPattern.test(value);
}

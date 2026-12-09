import { BlockList, isIP } from "node:net";

/**
 * Address ranges Sendhook never delivers to (spec §8, SSRF guard): private, loopback,
 * link-local, shared, documentation, benchmarking, multicast and reserved space, plus
 * the IPv6 forms that can carry an IPv4 address (IPv4-translated, NAT64, 6to4, Teredo).
 *
 * The list covers every block the IANA IPv4 and IPv6 special-purpose address registries
 * mark as not globally reachable (cross-checked 2026-12-06), and a few more that no
 * receiver can legitimately live in. When IANA adds a block, add it here and to spec §8.
 *
 * IPv4-mapped IPv6 addresses (`::ffff:a.b.c.d`) need no range of their own: `BlockList`
 * checks them against the IPv4 rules. Adding `::ffff:0:0/96` would be wrong, because
 * `BlockList` would then match every plain IPv4 address too. The tests pin this down.
 */
const blockedRanges: readonly (readonly [
  network: string,
  prefix: number,
  family: "ipv4" | "ipv6",
])[] = [
  ["0.0.0.0", 8, "ipv4"], // "this" network
  ["10.0.0.0", 8, "ipv4"], // private
  ["100.64.0.0", 10, "ipv4"], // carrier-grade NAT
  ["127.0.0.0", 8, "ipv4"], // loopback
  ["169.254.0.0", 16, "ipv4"], // link-local, including cloud metadata (169.254.169.254)
  ["172.16.0.0", 12, "ipv4"], // private
  ["192.0.0.0", 24, "ipv4"], // IETF protocol assignments
  ["192.0.2.0", 24, "ipv4"], // documentation (TEST-NET-1)
  ["192.88.99.0", 24, "ipv4"], // deprecated 6to4 relay anycast
  ["192.168.0.0", 16, "ipv4"], // private
  ["198.18.0.0", 15, "ipv4"], // benchmarking
  ["198.51.100.0", 24, "ipv4"], // documentation (TEST-NET-2)
  ["203.0.113.0", 24, "ipv4"], // documentation (TEST-NET-3)
  ["224.0.0.0", 4, "ipv4"], // multicast
  ["240.0.0.0", 4, "ipv4"], // reserved, including broadcast 255.255.255.255
  ["::", 96, "ipv6"], // unspecified, loopback and deprecated IPv4-compatible addresses
  ["::ffff:0:0:0", 96, "ipv6"], // IPv4-translated (SIIT): `::ffff:0:a.b.c.d`
  ["64:ff9b::", 96, "ipv6"], // NAT64
  ["64:ff9b:1::", 48, "ipv6"], // local-use NAT64
  ["100::", 64, "ipv6"], // discard-only
  ["100:0:0:1::", 64, "ipv6"], // dummy prefix
  // IETF protocol assignments: Teredo (2001::/32), benchmarking (2001:2::/48), ORCHID
  // and the rest. A few anycast services in here are public, but none is a receiver.
  ["2001::", 23, "ipv6"],
  ["2001:db8::", 32, "ipv6"], // documentation
  ["2002::", 16, "ipv6"], // 6to4
  ["3fff::", 20, "ipv6"], // documentation
  ["5f00::", 16, "ipv6"], // segment routing (SRv6) SIDs
  ["fc00::", 7, "ipv6"], // unique local, including AWS metadata fd00:ec2::254
  ["fe80::", 10, "ipv6"], // link-local
  ["fec0::", 10, "ipv6"], // deprecated site-local
  ["ff00::", 8, "ipv6"], // multicast
];

const blockList = new BlockList();
for (const [network, prefix, family] of blockedRanges) {
  blockList.addSubnet(network, prefix, family);
}

/** True if `address` is in a blocked range. Anything that isn't an IP address is blocked (fail closed). */
export function isBlockedAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return blockList.check(address, "ipv4");
    case 6:
      return blockList.check(address, "ipv6");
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

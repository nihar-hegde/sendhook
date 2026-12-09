import { describe, expect, it } from "vitest";
import {
  checkEndpointUrl,
  isBlockedAddress,
  isEventTypeName,
  isTenantExternalId,
  type EndpointUrlProblem,
} from "./validation.ts";

describe("isBlockedAddress", () => {
  it.each([
    // IPv4: range edges, so an off-by-one in a prefix length shows up here.
    ["8.8.8.8", false],
    ["9.255.255.255", false],
    ["10.0.0.0", true],
    ["10.255.255.255", true],
    ["11.0.0.0", false],
    ["100.63.255.255", false],
    ["100.64.0.1", true],
    ["127.0.0.1", true],
    ["169.254.169.254", true],
    ["172.15.255.255", false],
    ["172.16.0.0", true],
    ["172.31.255.255", true],
    ["172.32.0.0", false],
    ["192.0.2.1", true],
    ["192.88.98.255", false],
    ["192.88.99.1", true],
    ["192.88.100.0", false],
    ["192.168.1.1", true],
    ["198.18.0.1", true],
    ["198.51.100.7", true],
    ["203.0.113.9", true],
    ["224.0.0.1", true],
    ["255.255.255.255", true],
    ["0.0.0.0", true],
    // IPv6: only global unicast (2000::/3) is allowed.
    ["2606:4700:4700::1111", false],
    ["1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", true],
    ["2000::", false],
    ["3fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", false],
    ["4000::1", true],
    ["e000::1", true],
    ["::", true],
    ["::1", true],
    ["::127.0.0.1", true],
    ["fd00:ec2::254", true],
    ["fe80::1", true],
    ["fec0::1", true],
    ["ff02::1", true],
    ["2001:db8::1", true],
    ["2001::1", true],
    ["2002:7f00:1::", true],
    ["64:ff9b::a00:1", true],
    ["100::1", true],
    ["100:0:0:1::1", true],
    ["100:0:0:2::1", true], // outside 2000::/3, though in no listed block
    // 2001::/23 is blocked whole, not only Teredo (2001::/32). The next /23 is real
    // global unicast space.
    ["2001:2::1", true],
    ["2001:10::1", true],
    ["2001:1ff:ffff::1", true],
    ["2001:200::1", false],
    ["3fff::1", true],
    ["3fff:fff:ffff::1", true],
    ["3fff:1000::1", false],
    ["5f00::1", true],
    // Forms that carry an IPv4 address are outside 2000::/3, so they are refused even
    // when the IPv4 address inside is public. A rule covering them must not leak into
    // the IPv4 check: 8.8.8.8 above stays allowed.
    ["::ffff:127.0.0.1", true],
    ["::ffff:7f00:1", true],
    ["::ffff:8.8.8.8", true],
    ["::ffff:0:8.8.8.8", true],
    ["64:ff9b::808:808", true],
    ["2002:808:808::1", true],
    // Not an address at all: blocked (fail closed).
    ["example.com", true],
    ["", true],
  ])("%s → blocked: %s", (address, blocked) => {
    expect(isBlockedAddress(address)).toBe(blocked);
  });
});

describe("checkEndpointUrl", () => {
  it.each<[string, boolean, EndpointUrlProblem | undefined]>([
    ["https://example.com/webhooks", false, undefined],
    ["https://example.com:8443/hooks?team=1", false, undefined],
    ["https://[2606:4700:4700::1111]/hooks", false, undefined],
    ["http://example.com/webhooks", false, "scheme_not_allowed"],
    ["ftp://example.com/file", false, "scheme_not_allowed"],
    ["https://user:secret@example.com/", false, "credentials_not_allowed"],
    ["not a url", false, "invalid_url"],
    ["/relative/path", false, "invalid_url"],
    [`https://example.com/${"a".repeat(2048)}`, false, "too_long"],
    ["https://10.0.0.5/hook", false, "private_address"],
    ["https://169.254.169.254/latest/meta-data", false, "private_address"],
    // The URL parser turns these into 127.0.0.1, so they are caught as IP literals.
    ["https://2130706433/", false, "private_address"],
    ["https://0x7f.1/", false, "private_address"],
    ["https://[::1]/", false, "private_address"],
    ["https://[::ffff:127.0.0.1]/", false, "private_address"],
    ["https://[fd00::1]:8443/", false, "private_address"],
    ["https://localhost/", false, "private_address"],
    ["https://LOCALHOST./", false, "private_address"],
    ["https://api.localhost/", false, "private_address"],
    // The development override allows http and private hosts, but still refuses credentials.
    ["http://localhost:4000/hooks", true, undefined],
    ["http://10.0.0.5/hook", true, undefined],
    ["http://user:secret@localhost/", true, "credentials_not_allowed"],
    ["ftp://localhost/", true, "scheme_not_allowed"],
  ])("%s (allowPrivateUrls: %s) → %s", (url, allowPrivateUrls, problem) => {
    expect(checkEndpointUrl(url, { allowPrivateUrls })).toBe(problem);
  });
});

describe("names and identifiers", () => {
  it.each([
    ["invoice.paid", true],
    ["user.profile_updated", true],
    ["a.b.c2", true],
    ["invoice", false],
    ["Invoice.paid", false],
    ["invoice..paid", false],
    ["invoice.paid.", false],
    ["2fa.enabled", false],
    ["invoice.paid-now", false],
    [`a.${"b".repeat(126)}`, true],
    [`a.${"b".repeat(127)}`, false],
  ])("event type %s → valid: %s", (name, valid) => {
    expect(isEventTypeName(name)).toBe(valid);
  });

  it.each([
    ["cus_123", true],
    ["acme.corp:eu-1", true],
    ["0", true],
    ["a".repeat(256), true],
    ["a".repeat(257), false],
    ["", false],
    ["-starts-with-dash", false],
    ["has space", false],
    ["has/slash", false],
    ["ünïcode", false],
  ])("tenant ID %s → valid: %s", (id, valid) => {
    expect(isTenantExternalId(id)).toBe(valid);
  });
});

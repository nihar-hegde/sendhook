# 0019. IPv6 deliveries are allowed only to global unicast

- Status: Accepted
- Date: 2026-12-09

## Context
The SSRF guard (ADR 0005, spec §8) checks every address a webhook URL resolves to. Until milestone 2 both families used a block list: every range the IANA special-purpose registries mark as not globally reachable, plus a few that carry an IPv4 address.

A block list fails open. IANA keeps carving new blocks out of the IPv6 space (`5f00::/16` for SRv6 in 2024), and each new block stays reachable until someone notices and adds it. In IPv6 that is avoidable: every routable unicast address lies in `2000::/3`, and almost everything outside it is special.

IPv6 forms that carry an IPv4 address (IPv4-mapped `::ffff:a.b.c.d`, IPv4-translated, IPv4-compatible, NAT64) are also outside `2000::/3`. The block list judged the mapped form by the IPv4 address inside it.

## Decision
- **IPv4 keeps its block list.** Its special blocks are few and settled.
- **IPv6 is an allow list:** an address is deliverable only if it lies in `2000::/3` and in none of the blocks the IANA IPv6 registry sets aside inside it (`2001::/23`, `2001:db8::/32`, `2002::/16`, `3fff::/20`).
- **Every IPv6 form that carries an IPv4 address is refused**, whatever the IPv4 address inside it.
- Each family has its own `BlockList`. One list holding both cross-matches: `BlockList` checks an IPv4-mapped address against the IPv4 rules, and an IPv4 address against an IPv6 rule that covers `::ffff:0:0/96`.

## Consequences
- A block IANA adds outside `2000::/3` is refused without a code change. Blocks added inside it, and IPv4 blocks, still need one.
- A receiver reached only through an IPv4-mapped or NAT64 address can't be a webhook target. A real receiver publishes an A record or a global IPv6 address, so nothing legitimate is lost.
- If IANA ever starts allocating unicast space outside `2000::/3`, receivers there are refused until the allow list grows. That is the failure mode we want: closed.

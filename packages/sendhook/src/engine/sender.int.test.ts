import type { LookupAddress } from "node:dns";
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  startMockReceiver,
  type MockReceiver,
} from "@sendhook/testing/mock-receiver";
import { createSender, type Sender, type SenderOptions } from "./sender.ts";

const toClose: { close(): Promise<void> }[] = [];

afterEach(async () => {
  await Promise.all(toClose.splice(0).map((closable) => closable.close()));
});

async function receiver(): Promise<MockReceiver> {
  const started = await startMockReceiver();
  toClose.push(started);
  return started;
}

function sender(options: SenderOptions): Sender {
  const created = createSender(options);
  toClose.push(created);
  return created;
}

const resolvesTo =
  (...addresses: string[]) =>
  (): Promise<LookupAddress[]> =>
    Promise.resolve(
      addresses.map((address) => ({
        address,
        family: address.includes(":") ? 6 : 4,
      })),
    );

describe("sender", () => {
  const permissive = { allowPrivateUrls: true } as const;

  it("posts the body and headers as given and returns the receiver's answer", async () => {
    const target = await receiver();
    target.respondWith({
      status: 202,
      headers: { "x-answer": "yes" },
      body: "accepted",
    });

    const result = await sender(permissive).send({
      url: `${target.url}/hook`,
      headers: { "content-type": "application/json", "x-test": "1" },
      body: '{"a":1}',
    });

    expect(target.requests).toHaveLength(1);
    expect(target.requests[0]).toMatchObject({
      method: "POST",
      path: "/hook",
      body: '{"a":1}',
      headers: { "content-type": "application/json", "x-test": "1" },
    });
    expect(result).toMatchObject({
      kind: "response",
      status: 202,
      headers: { "x-answer": "yes" },
      body: "accepted",
    });
  });

  it("keeps only the first 4 KB of a large response body", async () => {
    const target = await receiver();
    target.respondWith({ status: 500, body: "x".repeat(100_000) });

    const result = await sender(permissive).send({
      url: target.url,
      headers: {},
      body: "{}",
    });

    expect(result).toMatchObject({ kind: "response", status: 500 });
    expect(result.kind === "response" && result.body).toBe("x".repeat(4096));
  });

  it("stops reading after 4 KB, so a body that never ends can't hold the sender", async () => {
    // The mock receiver only sends whole bodies, so this is a raw server that sends 8 KB
    // and then keeps the response open.
    const endless = createServer((_request, response) => {
      response.writeHead(200);
      response.write("y".repeat(8192));
    });
    await new Promise<void>((resolve) => {
      endless.listen(0, "127.0.0.1", resolve);
    });
    toClose.push({
      close: () =>
        new Promise<void>((resolve) => {
          endless.closeAllConnections();
          endless.close(() => {
            resolve();
          });
        }),
    });
    const address = endless.address();
    if (address === null || typeof address === "string") {
      throw new Error("The server has no port.");
    }

    const result = await sender({
      ...permissive,
      timeoutsMs: { connect: 3000, total: 5000 },
    }).send({
      url: `http://127.0.0.1:${address.port}/`,
      headers: {},
      body: "{}",
    });

    expect(result).toMatchObject({ kind: "response", status: 200 });
    expect(result.kind === "response" && result.body).toBe("y".repeat(4096));
  });

  it("reports a receiver that never answers as a timeout", async () => {
    const target = await receiver();
    target.respondWith("hang");

    const result = await sender({
      ...permissive,
      timeoutsMs: { connect: 3000, total: 200 },
    }).send({ url: target.url, headers: {}, body: "{}" });

    expect(result).toMatchObject({ kind: "error", code: "timeout" });
  });

  // The time limit is the assertion: without the sender's connect timeout, undici's own
  // default (10 s) would end the attempt, with the same result.
  it(
    "gives up on a host it can't reach within the connect timeout",
    { timeout: 2000 },
    async () => {
      // The connect timer starts before the address lookup, so a lookup that never answers
      // stands in for a host that never accepts the connection.
      const result = await sender({
        ...permissive,
        resolve: () => new Promise<never>(() => {}),
        timeoutsMs: { connect: 100, total: 5000 },
      }).send({ url: "http://unreachable.test/", headers: {}, body: "{}" });

      expect(result).toEqual({
        kind: "error",
        code: "timeout",
        message: "The request timed out (UND_ERR_CONNECT_TIMEOUT).",
      });
    },
  );

  it("does not follow a redirect", async () => {
    const target = await receiver();
    const elsewhere = await receiver();
    target.respondWith({ status: 302, headers: { location: elsewhere.url } });

    const result = await sender(permissive).send({
      url: target.url,
      headers: {},
      body: "{}",
    });

    expect(result).toMatchObject({ kind: "response", status: 302 });
    expect(elsewhere.requests).toHaveLength(0);
  });

  it("reports a refused connection as a connection error", async () => {
    const closed = await startMockReceiver();
    await closed.close();

    const result = await sender(permissive).send({
      url: closed.url,
      headers: {},
      body: "{}",
    });

    expect(result).toMatchObject({ kind: "error", code: "connection_error" });
    expect(result.kind === "error" && result.message).toContain("ECONNREFUSED");
  });

  it("reports a failed TLS handshake as a TLS error", async () => {
    const target = await receiver();

    const result = await sender(permissive).send({
      url: target.url.replace("http://", "https://"),
      headers: {},
      body: "{}",
    });

    expect(result).toMatchObject({ kind: "error", code: "tls_error" });
  });
});

describe("sender SSRF guard", () => {
  const strict = { allowPrivateUrls: false } as const;

  it("never contacts a host whose name resolves to a private address", async () => {
    const target = await receiver();
    const port = new URL(target.url).port;

    const result = await sender({
      ...strict,
      resolve: resolvesTo("127.0.0.1"),
    }).send({ url: `http://receiver.test:${port}/`, headers: {}, body: "{}" });

    // The message can reach a tenant: it names neither the host nor the address.
    expect(result).toEqual({
      kind: "error",
      code: "ssrf_blocked",
      message: "Sendhook doesn't deliver to the endpoint's address.",
    });
    expect(target.requests).toHaveLength(0);
  });

  it("refuses a name that resolves to a public and a private address", async () => {
    const target = await receiver();
    const port = new URL(target.url).port;

    const result = await sender({
      ...strict,
      resolve: resolvesTo("8.8.8.8", "127.0.0.1"),
    }).send({ url: `http://mixed.test:${port}/`, headers: {}, body: "{}" });

    expect(result).toMatchObject({ kind: "error", code: "ssrf_blocked" });
    expect(target.requests).toHaveLength(0);
  });

  it.each(["127.0.0.1", "[::1]", "[::ffff:127.0.0.1]"])(
    "never contacts a private IP address written in the URL (%s)",
    async (host) => {
      const target = await receiver();
      const port = new URL(target.url).port;
      let resolveCalls = 0;

      const result = await sender({
        ...strict,
        resolve: () => {
          resolveCalls += 1;
          return resolvesTo("8.8.8.8")();
        },
      }).send({ url: `http://${host}:${port}/`, headers: {}, body: "{}" });

      expect(result).toMatchObject({ kind: "error", code: "ssrf_blocked" });
      expect(target.requests).toHaveLength(0);
      expect(resolveCalls).toBe(0);
    },
  );

  it("connects to exactly the address it checked", async () => {
    const target = await receiver();
    const port = new URL(target.url).port;
    let resolveCalls = 0;

    // Only the receiver's loopback counts as public here. A client that resolved again to
    // connect would get 10.255.255.1 and never reach the receiver.
    const result = await sender({
      allowPrivateUrls: false,
      isBlockedAddress: (address) => address !== "127.0.0.1",
      resolve: () => {
        resolveCalls += 1;
        return resolvesTo(resolveCalls === 1 ? "127.0.0.1" : "10.255.255.1")();
      },
    }).send({ url: `http://rebind.test:${port}/`, headers: {}, body: "{}" });

    expect(result).toMatchObject({ kind: "response", status: 200 });
    expect(target.requests).toHaveLength(1);
    expect(resolveCalls).toBe(1);
  });

  it("reports a name that doesn't resolve as a DNS error", async () => {
    const missing: NodeJS.ErrnoException = new Error("not found");
    missing.code = "ENOTFOUND";

    const result = await sender({
      ...strict,
      resolve: () => Promise.reject(missing),
    }).send({ url: "http://missing.test/", headers: {}, body: "{}" });

    expect(result).toMatchObject({ kind: "error", code: "dns_error" });
  });
});

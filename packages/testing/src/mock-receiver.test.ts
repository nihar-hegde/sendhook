import { onTestFinished, expect, it } from "vitest";
import { rejectionOf } from "./errors.ts";
import { startMockReceiver } from "./mock-receiver.ts";
import type { MockReceiver } from "./mock-receiver.ts";
import { waitFor } from "./wait-for.ts";

async function startReceiver(): Promise<MockReceiver> {
  const receiver = await startMockReceiver();
  onTestFinished(() => receiver.close());
  return receiver;
}

it("records the method, path, headers and exact body of a request, and answers 200", async () => {
  const receiver = await startReceiver();
  const body = '{"id":   9007199254740993}';

  const response = await fetch(`${receiver.url}/hooks?x=1`, {
    method: "POST",
    headers: { "x-test": "yes" },
    body,
  });

  expect(response.status).toBe(200);
  expect(receiver.requests).toHaveLength(1);
  expect(receiver.requests[0]).toMatchObject({
    method: "POST",
    path: "/hooks?x=1",
    headers: { "x-test": "yes" },
    body,
  });
});

it("answers with the status, headers and body it was told to", async () => {
  const receiver = await startReceiver();
  receiver.respondWith({
    status: 302,
    headers: { location: "http://127.0.0.1:1/elsewhere" },
    body: "moved",
  });

  const response = await fetch(receiver.url, { redirect: "manual" });

  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe("http://127.0.0.1:1/elsewhere");
  expect(await response.text()).toBe("moved");
});

it("never answers a request when told to hang, and drops it on close", async () => {
  const receiver = await startReceiver();
  receiver.respondWith("hang");

  // Observing the fetch now means its rejection on close is never unhandled.
  const outcome = rejectionOf(fetch(receiver.url));
  await waitFor(() => {
    expect(receiver.requests).toHaveLength(1);
  });
  await receiver.close();

  expect(await outcome).toBeInstanceOf(TypeError);
});

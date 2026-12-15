import { afterEach, expect, it, vi } from "vitest";
import { HttpClassifier } from "../src/services/classifier.js";
import { HttpRouteOptimizer } from "../src/services/optimizer.js";

afterEach(() => vi.unstubAllGlobals());

function capture(body: unknown) {
  const calls: { url: string; headers: Headers }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, headers: new Headers(init.headers) });
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  return calls;
}

it("sends the service token to the classifier and optimizer, and nothing when unset", async () => {
  let calls = capture({ category: "plastic" });
  await new HttpClassifier("http://c", 1000, "token-0123456789abcdef").classify(Buffer.from([1, 2, 3]));
  expect(calls[0].headers.get("X-Service-Token")).toBe("token-0123456789abcdef");

  calls = capture({ routes: [] });
  await new HttpRouteOptimizer("http://o", 1000, "token-0123456789abcdef").optimize({} as never);
  expect(calls[0].headers.get("X-Service-Token")).toBe("token-0123456789abcdef");
  expect(calls[0].headers.get("Content-Type")).toBe("application/json");

  calls = capture({ routes: [] });
  await new HttpRouteOptimizer("http://o", 1000).optimize({} as never);
  expect(calls[0].headers.has("X-Service-Token")).toBe(false);
});

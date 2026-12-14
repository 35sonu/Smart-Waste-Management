import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Status from "./Status";

afterEach(() => vi.unstubAllGlobals());

it("shows each service's health from the gateway", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            status: "ok",
            db: "ok",
            classifier: { status: "ok" },
            routeOptimizer: { status: "unreachable" },
          }),
          { status: 200 },
        ),
      ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Status />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("PostgreSQL")).toBeInTheDocument();
  expect(screen.getByText(/unreachable/)).toBeInTheDocument();
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Routes, type InitialEntry } from "react-router";
import { vi } from "vitest";
import { AuthProvider } from "./lib/auth";

type Handler = (url: string, init?: RequestInit) => { status?: number; body: unknown } | undefined;

/** Stubs fetch with a tiny router: the first handler that returns a response wins. */
export function mockApi(...handlers: Handler[]) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    for (const h of handlers) {
      const r = h(url, init);
      if (r) return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
    }
    return new Response(JSON.stringify({ error: `unmocked ${url}` }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

export function renderAt(path: InitialEntry, routes: ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <Routes>{routes}</Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

export const demoUser = (role: "household" | "collector" | "admin" = "household") => ({
  id: "u1",
  name: "Asha Verma",
  email: "asha@example.com",
  role,
  referralCode: "ABCD2345",
  streakDays: 3,
  createdAt: "2026-11-01T00:00:00Z",
  isActive: true,
  area: null,
  level: { id: "l1", name: "Seedling" },
});

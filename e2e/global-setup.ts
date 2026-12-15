import { API_URL } from "./tests/helpers";

/** Waits until the stack is healthy and the demo seed is there, with a clear message if not. */
export default async function globalSetup() {
  if (!process.env.E2E_DEMO_PASSWORD) throw new Error("Set E2E_DEMO_PASSWORD to the SEED_DEMO_PASSWORD the demo data was seeded with.");
  const deadline = Date.now() + 120_000;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${API_URL}/health`);
      const body = (await res.json()) as { status?: string };
      if (body.status === "ok") break;
      last = JSON.stringify(body);
    } catch (e) {
      last = (e as Error).message;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (Date.now() >= deadline) throw new Error(`Stack not healthy at ${API_URL}: ${last}`);
  const login = await fetch(`${API_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@wastewise.demo", password: process.env.E2E_DEMO_PASSWORD }),
  });
  if (!login.ok) throw new Error(`Demo admin can't sign in (${login.status}). Is the demo seed loaded with this password?`);
}

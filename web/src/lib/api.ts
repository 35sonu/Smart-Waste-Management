/** Base URL of the gateway. Empty in dev (Vite proxy) and in Docker (nginx proxy). */
export const API_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 503) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  return body as T;
}

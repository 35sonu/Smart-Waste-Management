/** Base URL of the gateway. Empty in dev (Vite proxy) and in Docker (nginx proxy). */
export const API_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
const TOKEN_KEY = "ww_token";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    /** Validation issues from the gateway; path is dotted, e.g. "password" or "stops.0.lat". */
    public issues?: { path: string; message: string }[],
  ) {
    super(message);
  }
}

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

/** Called when the gateway says the session is no longer valid (set by AuthProvider). */
let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  const isForm = init.body instanceof FormData; // the browser sets the multipart boundary itself
  if (init.body !== undefined && !isForm) headers["Content-Type"] = "application/json";
  const res = await fetch(`${API_URL}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : isForm ? (init.body as FormData) : JSON.stringify(init.body),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized();
    throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`, body.code, body.issues);
  }
  return body as T;
}

/** Health endpoint returns 503 with a useful body when degraded, so don't treat that as an error. */
export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 503) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  return body as T;
}

/** First validation message per field, for showing next to form inputs. */
export function fieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError) || !err.issues) return {};
  const out: Record<string, string> = {};
  for (const i of err.issues) {
    const key = String(i.path ?? "").split(".")[0];
    if (key && !out[key]) out[key] = i.message;
  }
  return out;
}

/** Image links from the gateway may be relative ("/api/files/..."); make them absolute for <img>. */
export const assetUrl = (url: string | null | undefined) =>
  !url ? undefined : url.startsWith("/") ? `${API_URL}${url}` : url;

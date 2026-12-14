/** Errors that map to an HTTP status and a safe message for the client. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

/** fetch with a timeout and simple retries (for calls to the classifier / route optimizer). */
export async function fetchWithRetry(
  url: string,
  init: RequestInit & { timeoutMs: number; retries?: number },
): Promise<Response> {
  const { timeoutMs, retries = 2, ...rest } = init;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status < 500 || attempt === retries) return res;
      lastError = new Error(`Upstream ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
  }
  throw lastError;
}

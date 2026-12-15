import { HttpError, fetchWithRetry } from "../lib/http.js";

export const CATEGORIES = ["plastic", "paper", "glass", "metal", "organic", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Group = "recyclable" | "organic" | "non_recyclable";

export interface ClassifierResult {
  category: Category;
  group: Group;
  confidence: number;
  scores: Record<Category, number>;
  coverage: number;
  model_version: string;
  latency_ms: number;
}

export interface Classifier {
  classify(jpeg: Buffer): Promise<ClassifierResult>;
  modelInfo(): Promise<Record<string, unknown>>;
}

const UNAVAILABLE = "The sorting assistant is unavailable right now. Please try again shortly.";

/** Talks to Service 1 over HTTP with a timeout and retries on 5xx / network errors. */
export class HttpClassifier implements Classifier {
  constructor(
    private baseUrl: string,
    private timeoutMs: number,
    private token?: string,
  ) {}

  private get auth(): Record<string, string> {
    return this.token ? { "X-Service-Token": this.token } : {};
  }

  async classify(jpeg: Buffer): Promise<ClassifierResult> {
    let res: Response;
    try {
      res = await fetchWithRetry(`${this.baseUrl}/predict`, {
        method: "POST",
        headers: this.auth,
        // A getter gives every retry a fresh FormData, so the whole body is re-sent.
        get body() {
          const form = new FormData();
          form.append("file", new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" }), "scan.jpg");
          return form;
        },
        timeoutMs: this.timeoutMs,
      });
    } catch {
      throw new HttpError(503, UNAVAILABLE, "classifier_unavailable");
    }
    if (res.status === 413 || res.status === 422) {
      const body = (await res.json().catch(() => ({}))) as { detail?: string };
      throw new HttpError(res.status, body.detail ?? "That image could not be read", "bad_image");
    }
    if (!res.ok) throw new HttpError(503, UNAVAILABLE, "classifier_unavailable");
    return (await res.json()) as ClassifierResult;
  }

  async modelInfo() {
    let res: Response;
    try {
      res = await fetchWithRetry(`${this.baseUrl}/model-info`, { headers: this.auth, timeoutMs: this.timeoutMs, retries: 1 });
    } catch {
      throw new HttpError(503, UNAVAILABLE, "classifier_unavailable");
    }
    if (!res.ok) throw new HttpError(503, UNAVAILABLE, "classifier_unavailable");
    return (await res.json()) as Record<string, unknown>;
  }
}

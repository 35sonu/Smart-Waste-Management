import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { demoUser, mockApi, renderAt } from "../test-utils";
import Sort from "./Sort";

const guide = {
  plastic: {
    label: "Plastic",
    bin: { name: "Blue bin (dry waste)", color: "blue" },
    tips: ["Rinse it"],
    examples: ["Bottles"],
    avoid: ["Greasy film"],
  },
  paper: {
    label: "Paper",
    bin: { name: "Blue bin (dry waste)", color: "blue" },
    tips: ["Keep it dry"],
    examples: ["Boxes"],
    avoid: ["Tissues"],
  },
};
const scan = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  category: "plastic",
  group: "recyclable",
  confidence: 0.35,
  scores: { plastic: 0.5, paper: 0.3, glass: 0.1, metal: 0.05, organic: 0.03, other: 0.02 },
  modelVersion: "imagenet-fallback",
  correctedCategory: null,
  finalCategory: "plastic",
  needsConfirmation: true,
  verified: false,
  pointsAwarded: 5,
  imageUrl: "/api/files/x.jpg",
  thumbnailUrl: "/api/files/x_thumb.jpg",
  isSeed: false,
  createdAt: "2026-12-14T10:00:00Z",
  ...over,
});

beforeEach(() => {
  localStorage.setItem("ww_token", "t");
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => {} }));
});
afterEach(() => vi.unstubAllGlobals());

function api(extra: Parameters<typeof mockApi>[0][] = []) {
  return mockApi(
    ...extra,
    (url) => (url.endsWith("/api/auth/me") ? { body: { user: demoUser() } } : undefined),
    (url) => (url.endsWith("/api/scans/guide") ? { body: { guide, lowConfidenceThreshold: 0.6 } } : undefined),
    (url) =>
      url.endsWith("/api/scans/model")
        ? { body: { model_version: "imagenet-fallback", fallback: true, test_accuracy: null } }
        : undefined,
    (url, init) =>
      url.includes("/api/scans?") && init?.method === "GET"
        ? { body: { scans: [], total: 0, pointsInView: 0, page: 1, pageSize: 12 } }
        : undefined,
  );
}

it("explains honestly when the fallback model is in use and shows an empty history", async () => {
  api();
  renderAt("/sort", <Route path="/sort" element={<Sort />} />);
  expect(await screen.findByText(/hasn't been trained on waste photos/)).toBeInTheDocument();
  expect(await screen.findByText(/No scans yet/)).toBeInTheDocument();
});

it("scans an uploaded photo, shows scores, guidance and points, and saves a correction", async () => {
  const fetchMock = api([
    (url, init) =>
      url.endsWith("/api/scans") && init?.method === "POST"
        ? {
            status: 201,
            body: {
              scan: scan(),
              points: { awarded: 5, balance: 105, reason: null, levelUp: null },
              coverage: 0.4,
              latencyMs: 40,
              nearestHub: null,
            },
          }
        : undefined,
    (url) =>
      url.endsWith("/api/scans/s1/feedback")
        ? { body: { scan: scan({ correctedCategory: "paper", finalCategory: "paper", needsConfirmation: false }) } }
        : undefined,
  ]);
  renderAt("/sort", <Route path="/sort" element={<Sort />} />);
  const file = new File([new Uint8Array([1, 2, 3])], "bottle.jpg", { type: "image/jpeg" });
  await userEvent.upload(await screen.findByLabelText("Choose a photo"), file);
  await userEvent.click(screen.getByLabelText(/Use my location/)); // skip geolocation in the test
  await userEvent.click(screen.getByRole("button", { name: "Scan item" }));

  expect(await screen.findByRole("heading", { name: "Plastic" })).toBeInTheDocument();
  expect(screen.getByText("Recyclable", { selector: "span" })).toBeInTheDocument();
  expect(screen.getByText(/\+5 points · balance 105/)).toBeInTheDocument();
  expect(screen.getByText("Blue bin (dry waste)", { exact: false })).toBeInTheDocument();
  const bars = screen.getByRole("list", { name: "Score per category" });
  expect(within(bars).getAllByRole("listitem")).toHaveLength(6);

  // Low confidence: the user is asked, and their answer is saved.
  expect(screen.getByText(/Not sure about this one/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Paper" }));
  expect(await screen.findByRole("heading", { name: "Paper" })).toBeInTheDocument();
  expect(screen.getByText(/model said Plastic/)).toBeInTheDocument();
  const feedbackCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/feedback"));
  expect(JSON.parse(String(feedbackCall?.[1]?.body))).toEqual({ category: "paper" });

  // The upload went as multipart with the image field.
  const post = fetchMock.mock.calls.find(([u, i]) => String(u).endsWith("/api/scans") && i?.method === "POST");
  expect((post?.[1]?.body as FormData).get("image")).toBeInstanceOf(File);
});

it("shows the gateway's error when the classifier is down", async () => {
  api([
    (url, init) =>
      url.endsWith("/api/scans") && init?.method === "POST"
        ? {
            status: 503,
            body: { error: "The sorting assistant is unavailable right now.", code: "classifier_unavailable" },
          }
        : undefined,
  ]);
  renderAt("/sort", <Route path="/sort" element={<Sort />} />);
  await userEvent.upload(
    await screen.findByLabelText("Choose a photo"),
    new File([new Uint8Array([1])], "a.jpg", { type: "image/jpeg" }),
  );
  await userEvent.click(screen.getByLabelText(/Use my location/));
  await userEvent.click(screen.getByRole("button", { name: "Scan item" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("unavailable"));
});

it("refuses non-images and files over 5 MB before uploading", async () => {
  const fetchMock = api();
  renderAt("/sort", <Route path="/sort" element={<Sort />} />);
  const input = await screen.findByLabelText("Choose a photo");
  await userEvent.upload(input, new File([new Uint8Array(6 * 1024 * 1024)], "huge.jpg", { type: "image/jpeg" }));
  expect(screen.getByRole("alert")).toHaveTextContent("5 MB");
  expect(fetchMock.mock.calls.some(([, i]) => i?.method === "POST")).toBe(false);
});

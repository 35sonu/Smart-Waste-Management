import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { demoUser, mockApi, renderAt } from "../test-utils";
import HubCheckIn from "./HubCheckIn";
import Hubs from "./Hubs";

vi.mock("../components/hubs/HubMap", () => ({
  default: ({ hubs, onSelect }: { hubs: { id: string; name: string }[]; onSelect: (id: string) => void }) => (
    <div>
      {hubs.map((h) => (
        <button key={h.id} onClick={() => onSelect(h.id)}>
          marker {h.name}
        </button>
      ))}
    </div>
  ),
}));

const hub = (over: object = {}) => ({
  id: "h1",
  name: "Connaught Place Drop-off",
  address: "Inner Circle",
  lat: 28.6328,
  lng: 77.2197,
  phone: "+91 11 4000 1007",
  hours: [],
  materials: ["plastic", "paper"],
  openNow: true,
  todaysHours: "09:00–21:00",
  distanceKm: null,
  directionsUrl: "https://www.google.com/maps/dir/?api=1&destination=28.6328,77.2197",
  isSeed: true,
  ...over,
});

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

it("is public: lists hubs with hours, materials and directions, and filters by material", async () => {
  const fetchMock = mockApi((url) =>
    url.includes("/api/hubs?")
      ? {
          body: {
            hubs: url.includes("category=glass")
              ? []
              : [hub(), hub({ id: "h2", name: "Closed Kiosk", openNow: false, todaysHours: null })],
          },
        }
      : undefined,
  );
  renderAt("/hubs", <Route path="/hubs" element={<Hubs />} />);
  const card = (await screen.findByText("Connaught Place Drop-off")).closest("li")!;
  expect(within(card).getByText("Open now")).toBeInTheDocument();
  expect(within(card).getByText("Today 09:00–21:00")).toBeInTheDocument();
  expect(within(card).getByRole("link", { name: /Directions/ })).toHaveAttribute(
    "href",
    expect.stringContaining("google.com/maps/dir"),
  );
  expect(within(card).getByText(/Sign in to check in/)).toBeInTheDocument();
  expect(screen.getByText("Closed today")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Glass" }));
  expect(await screen.findByText("No hubs match these filters.")).toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([u]) => String(u).includes("category=glass"))).toBe(true);
});

it("household checks in with their location and sees the points", async () => {
  localStorage.setItem("ww_token", "t");
  vi.stubGlobal("navigator", {
    ...navigator,
    geolocation: {
      getCurrentPosition: (ok: PositionCallback) =>
        ok({ coords: { latitude: 28.633, longitude: 77.22, accuracy: 12 } } as GeolocationPosition),
    },
  });
  const fetchMock = mockApi(
    (url) => (url.endsWith("/api/auth/me") ? { body: { user: demoUser() } } : undefined),
    (url) => (url.endsWith("/api/hubs/visits/today") ? { body: { hubIds: [] } } : undefined),
    (url) =>
      url.endsWith("/api/hubs/h1/check-in")
        ? {
            status: 201,
            body: {
              visit: { id: "v", method: "geo", distanceM: 30, hub: { id: "h1", name: "x" } },
              points: { awarded: 15, balance: 115, reason: null, levelUp: null },
            },
          }
        : undefined,
    (url) => (url.includes("/api/hubs?") ? { body: { hubs: [hub()] } } : undefined),
  );
  renderAt("/hubs", <Route path="/hubs" element={<Hubs />} />);
  await userEvent.click(await screen.findByRole("button", { name: /Check in here/ }));
  expect(await screen.findByText(/\+15 points · balance 115/)).toBeInTheDocument();
  const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/check-in"));
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({ lat: 28.633, lng: 77.22, accuracyM: 12 });
});

it("shows the server's reason when the household is too far away", async () => {
  localStorage.setItem("ww_token", "t");
  vi.stubGlobal("navigator", {
    ...navigator,
    geolocation: {
      getCurrentPosition: (ok: PositionCallback) =>
        ok({ coords: { latitude: 28.7, longitude: 77.1, accuracy: 10 } } as GeolocationPosition),
    },
  });
  mockApi(
    (url) => (url.endsWith("/api/auth/me") ? { body: { user: demoUser() } } : undefined),
    (url) => (url.endsWith("/api/hubs/visits/today") ? { body: { hubIds: [] } } : undefined),
    (url) =>
      url.endsWith("/check-in")
        ? {
            status: 400,
            body: {
              error: "You're 14.2 km away. Check in within 100 m of the hub, or scan its QR code.",
              code: "too_far",
            },
          }
        : undefined,
    (url) => (url.includes("/api/hubs?") ? { body: { hubs: [hub()] } } : undefined),
  );
  renderAt("/hubs", <Route path="/hubs" element={<Hubs />} />);
  await userEvent.click(await screen.findByRole("button", { name: /Check in here/ }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("14.2 km away"));
});

it("QR landing page checks in with the code from the link", async () => {
  localStorage.setItem("ww_token", "t");
  const fetchMock = mockApi(
    (url) => (url.endsWith("/api/auth/me") ? { body: { user: demoUser() } } : undefined),
    (url) =>
      url.endsWith("/api/hubs/h1/check-in")
        ? {
            status: 201,
            body: {
              visit: { id: "v", method: "qr", distanceM: null, hub: { id: "h1", name: "x" } },
              points: { awarded: 15, balance: 40, reason: null, levelUp: null },
            },
          }
        : undefined,
    (url) => (url.includes("/api/hubs") ? { body: { hubs: [hub()] } } : undefined),
  );
  renderAt("/hubs/check-in?hub=h1&code=abc123def456", <Route path="/hubs/check-in" element={<HubCheckIn />} />);
  await userEvent.click(await screen.findByRole("button", { name: "Check in at this hub" }));
  expect(await screen.findByText(/\+15 points/)).toBeInTheDocument();
  const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/check-in"));
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({ code: "abc123def456" });
});

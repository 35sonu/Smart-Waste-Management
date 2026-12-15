import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { demoUser, mockApi, renderAt } from "../test-utils";
import Schedule from "./Schedule";

// Leaflet needs a real browser; a button stands in for "tap the map".
vi.mock("../components/schedule/MapPicker", () => ({
  default: ({ onChange }: { onChange: (p: { lat: number; lng: number }) => void }) => (
    <button type="button" onClick={() => onChange({ lat: 28.625, lng: 77.218 })}>
      fake map
    </button>
  ),
}));

const address = {
  id: "a1",
  label: "Home",
  line1: "12, Janpath",
  lat: 28.625,
  lng: 77.218,
  isDefault: true,
  area: { id: "c", name: "Central" },
};
const slotDays = ["2026-12-16", "2026-12-17", "2026-12-18"].map((date, i) => ({
  date,
  slots: [
    { slot: "morning", remaining: i === 0 ? 0 : 12, open: true, bookedByYou: false },
    { slot: "afternoon", remaining: 3, open: true, bookedByYou: false },
    { slot: "evening", remaining: 20, open: i !== 0, bookedByYou: false },
  ],
}));
const pickup = (over: object = {}) => ({
  id: "p1",
  date: "2026-12-16",
  slot: "afternoon",
  status: "scheduled",
  categories: ["plastic", "paper"],
  estWeightKg: 5,
  actualWeightKg: null,
  notes: null,
  scheduleId: null,
  sortingVerified: null,
  isSeed: false,
  address: { id: "a1", label: "Home", line1: "12, Janpath" },
  area: { id: "c", name: "Central" },
  canCancel: true,
  canReschedule: true,
  ...over,
});

beforeEach(() => localStorage.setItem("ww_token", "t"));

const base = (addresses: object[], extra: Parameters<typeof mockApi>[0][] = [], upcoming: object[] = []) =>
  mockApi(
    ...extra,
    (url) => (url.endsWith("/api/auth/me") ? { body: { user: demoUser() } } : undefined),
    (url, init) => (url.endsWith("/api/addresses") && init?.method === "GET" ? { body: { addresses } } : undefined),
    (url) =>
      url.includes("/api/pickups/slots")
        ? { body: { area: "Central", capacity: 40, cutoffHours: 2, days: slotDays } }
        : undefined,
    (url) => (url.endsWith("/api/pickups/schedules") ? { body: { schedules: [] } } : undefined),
    (url) =>
      url.includes("/api/pickups?when=upcoming")
        ? { body: { pickups: upcoming, total: upcoming.length, pageSize: 10 } }
        : undefined,
    (url) => (url.includes("/api/pickups?when=past") ? { body: { pickups: [], total: 0, pageSize: 10 } } : undefined),
  );

it("asks a new household for an address first, with a map pin", async () => {
  const fetchMock = base(
    [],
    [
      (url, init) =>
        url.endsWith("/api/addresses") && init?.method === "POST"
          ? { status: 201, body: { address, addresses: [address] } }
          : undefined,
    ],
  );
  renderAt("/schedule", <Route path="/schedule" element={<Schedule />} />);
  expect(await screen.findByText("First, add your pickup address")).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText("Address"), "12, Janpath");
  expect(screen.getByRole("button", { name: "Save address" })).toBeDisabled(); // no pin yet
  await userEvent.click(await screen.findByRole("button", { name: "fake map" }));
  await userEvent.click(screen.getByRole("button", { name: "Save address" }));
  expect(await screen.findByLabelText("Pickup address")).toBeInTheDocument();
  const post = fetchMock.mock.calls.find(([u, i]) => String(u).endsWith("/api/addresses") && i?.method === "POST");
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    label: "Home",
    line1: "12, Janpath",
    lat: 28.625,
    lng: 77.218,
  });
});

it("shows places left, disables full and closed slots, and books the chosen one", async () => {
  const fetchMock = base(
    [address],
    [
      (url, init) =>
        url.endsWith("/api/pickups") && init?.method === "POST"
          ? { status: 201, body: { pickup: pickup() } }
          : undefined,
    ],
  );
  renderAt("/schedule", <Route path="/schedule" element={<Schedule />} />);
  const slots = await screen.findByRole("radiogroup", { name: "Time slot" });
  expect(within(slots).getByRole("radio", { name: /Morning.*Full/ })).toBeDisabled();
  expect(within(slots).getByRole("radio", { name: /Evening.*Closed/ })).toBeDisabled();
  await userEvent.click(within(slots).getByRole("radio", { name: /Afternoon.*3 places left/ }));
  await userEvent.click(screen.getByRole("checkbox", { name: "Organic" }));
  await userEvent.click(screen.getByRole("button", { name: /^Book / }));
  expect(await screen.findByText(/Booked for/)).toBeInTheDocument();
  const post = fetchMock.mock.calls.find(([u, i]) => String(u).endsWith("/api/pickups") && i?.method === "POST");
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    addressId: "a1",
    date: "2026-12-16",
    slot: "afternoon",
    categories: ["plastic", "paper", "organic"],
    estWeightKg: 5,
  });
});

it("lists upcoming pickups and reschedules one", async () => {
  const fetchMock = base(
    [address],
    [
      (url) =>
        url.endsWith("/api/pickups/p1/reschedule")
          ? { body: { pickup: pickup({ date: "2026-12-17", slot: "morning" }) } }
          : undefined,
    ],
    [pickup()],
  );
  renderAt("/schedule", <Route path="/schedule" element={<Schedule />} />);
  const list = await screen
    .findByRole("region", { name: "Your pickups" })
    .catch(() => screen.findByText("Your pickups"));
  expect(list).toBeTruthy();
  await userEvent.click(await screen.findByRole("button", { name: /Reschedule/ }));
  const pickers = await screen.findAllByRole("listbox", { name: "Pickup date" });
  await userEvent.click(within(pickers[1]).getByRole("option", { name: /17/ }));
  const radios = screen.getAllByRole("radiogroup", { name: "Time slot" });
  await userEvent.click(within(radios[1]).getByRole("radio", { name: /Morning/ }));
  await userEvent.click(screen.getByRole("button", { name: /^Move to/ }));
  await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/reschedule"))).toBe(true));
  const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/reschedule"));
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({ date: "2026-12-17", slot: "morning" });
});

it("sets up a recurring pickup and reports dates that were full", async () => {
  base(
    [address],
    [
      (url, init) =>
        url.endsWith("/api/pickups/schedules") && init?.method === "POST"
          ? { status: 201, body: { booked: ["2026-12-16", "2026-12-30"], skippedFull: ["2026-12-23"] } }
          : undefined,
    ],
  );
  renderAt("/schedule", <Route path="/schedule" element={<Schedule />} />);
  await userEvent.click(await screen.findByRole("tab", { name: "Recurring" }));
  await userEvent.click(screen.getByRole("button", { name: "Start recurring pickup" }));
  expect(await screen.findByText(/Booked 2 pickup\(s\)/)).toBeInTheDocument();
  expect(screen.getByText(/These dates were full/)).toBeInTheDocument();
});

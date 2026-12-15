import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import NotificationBell from "../components/NotificationBell";
import { demoUser, mockApi, renderAt } from "../test-utils";
import AdminRewards from "./AdminRewards";
import CertificatePage from "./CertificatePage";
import Community from "./Community";
import Leaderboard from "./Leaderboard";
import Rewards from "./Rewards";

vi.mock("../components/schedule/MapPicker", () => ({
  CITY_CENTRE: { lat: 28.63, lng: 77.21 },
  default: ({ onChange }: { onChange: (p: { lat: number; lng: number }) => void }) => (
    <button type="button" onClick={() => onChange({ lat: 28.64, lng: 77.23 })}>
      place pin
    </button>
  ),
}));

const me =
  (role: "household" | "admin" = "household") =>
  (url: string) =>
    url.endsWith("/api/auth/me") ? { body: { user: demoUser(role) } } : undefined;

const summary = {
  balance: 140,
  earned: 300,
  level: { id: "l2", name: "Eco-Warrior", minPoints: 250, benefits: ["5% off eco-store items"] },
  nextLevel: {
    name: "Green Champion",
    minPoints: 750,
    pointsToGo: 450,
    progressPct: 10,
    benefits: ["Priority pickup slots"],
  },
  levels: [],
  streakDays: 4,
  metrics: { scans: 3, pickups_completed: 2, hub_visits: 1, kg_diverted: 12.5, referrals: 0 },
  impact: { kgDiverted: 12.5, co2eAvoidedKg: 20.1, byCategory: {}, note: "Approximate." },
  badges: [
    {
      code: "first_scan",
      name: "First Scan",
      description: "Scanned an item",
      icon: "scan",
      earnedAt: "2026-12-01T10:00:00Z",
      progress: { current: 1, target: 1 },
    },
    {
      code: "reliable",
      name: "Reliable",
      description: "5 pickups",
      icon: "truck",
      earnedAt: null,
      progress: { current: 2, target: 5 },
    },
  ],
  recent: [],
  howToEarn: [{ trigger: "hub_visit", points: 15, dailyCap: 3, description: "Checked in at a recycling hub" }],
};
const item = (over: object = {}) => ({
  id: "c1",
  title: "Metro day pass",
  partner: "Delhi Transit",
  description: "One day of travel",
  kind: "coupon",
  costPoints: 100,
  stock: 4,
  expiresAt: null,
  minLevel: null,
  isSeed: true,
  canRedeem: true,
  blockedBy: null,
  ...over,
});

beforeEach(() => localStorage.setItem("ww_token", "t"));
afterEach(() => vi.unstubAllGlobals());

it("rewards page shows balance, level progress, badges and redeems with a coupon code", async () => {
  vi.stubGlobal("confirm", () => true);
  const fetchMock = mockApi(
    me(),
    (url) => (url.endsWith("/api/rewards/me") ? { body: summary } : undefined),
    (url) =>
      url.endsWith("/api/rewards/catalog")
        ? {
            body: {
              balance: 140,
              items: [
                item(),
                item({
                  id: "c2",
                  title: "Hero kit",
                  canRedeem: false,
                  blockedBy: "level",
                  minLevel: "Zero Waste Hero",
                }),
              ],
            },
          }
        : undefined,
    (url, init) =>
      url.endsWith("/api/rewards/catalog/c1/redeem") && init?.method === "POST"
        ? {
            status: 201,
            body: {
              balance: 40,
              redemption: {
                id: "r1",
                couponCode: "WW-ABCDEFGH23",
                costPoints: 100,
                status: "issued",
                createdAt: "",
                reward: { title: "Metro day pass", partner: "x", expiresAt: null },
              },
            },
          }
        : undefined,
    (url) => (url.endsWith("/api/rewards/redemptions") ? { body: { redemptions: [] } } : undefined),
    (url) => (url.endsWith("/api/rewards/certificates") ? { body: { certificates: [] } } : undefined),
    (url) =>
      url.includes("/api/rewards/ledger") ? { body: { entries: [], total: 0, page: 1, pageSize: 10 } } : undefined,
  );
  renderAt("/rewards", <Route path="/rewards" element={<Rewards />} />);
  expect(await screen.findByText("140 pts")).toBeInTheDocument();
  expect(screen.getByText("4 days")).toBeInTheDocument();
  expect(screen.getByRole("progressbar", { name: "Progress to Green Champion" })).toHaveAttribute(
    "aria-valuenow",
    "10",
  );
  expect(screen.getByText("450")).toBeInTheDocument();
  expect(screen.getByText("2 / 5")).toBeInTheDocument();
  expect(await screen.findByRole("button", { name: "Redeem Hero kit" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Redeem Hero kit" })).toHaveTextContent("Needs a higher level");
  await userEvent.click(screen.getByRole("button", { name: "Redeem Metro day pass" }));
  expect(await screen.findByText("WW-ABCDEFGH23")).toBeInTheDocument();
  const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/redeem"));
  expect(JSON.parse(String(call?.[1]?.body)).requestId).toMatch(/^[0-9a-f-]{36}$/);
});

it("leaderboard switches period and highlights you", async () => {
  const fetchMock = mockApi(
    me(),
    (url) => (url.endsWith("/api/areas") ? { body: { areas: [{ id: "a1", name: "Central" }] } } : undefined),
    (url) =>
      url.includes("/api/rewards/leaderboard")
        ? {
            body: {
              period: "weekly",
              entries: [
                { rank: 1, name: "Ravi S.", area: "North", level: "Seedling", points: 80, isYou: false },
                { rank: 2, name: "Asha V.", area: "Central", level: "Seedling", points: 50, isYou: true },
              ],
              you: { rank: 2, points: 50 },
              participants: 2,
            },
          }
        : undefined,
  );
  renderAt("/leaderboard", <Route path="/leaderboard" element={<Leaderboard />} />);
  expect(await screen.findByText(/Asha V\./)).toHaveTextContent("(you)");
  expect(screen.getByText(/You're/)).toHaveTextContent("You're #2 of 2 with 50 points.");
  await userEvent.click(screen.getByRole("tab", { name: "All time" }));
  await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes("period=all"))).toBe(true));
});

it("community: joins a challenge, donates and sends a dumping report with a pin", async () => {
  const fetchMock = mockApi(
    me(),
    (url, init) =>
      url.endsWith("/join") && init?.method === "POST" ? { status: 201, body: { joined: true } } : undefined,
    (url) =>
      url.endsWith("/api/rewards/challenges")
        ? {
            body: {
              challenges: [
                {
                  id: "ch1",
                  title: "Scan 10 items",
                  description: "Sort smarter",
                  period: "weekly",
                  metric: "scans",
                  target: 10,
                  points: 50,
                  endsAt: "2026-12-20T00:00:00Z",
                  participants: 3,
                  joined: false,
                  progress: 0,
                  completedAt: null,
                  isSeed: true,
                },
              ],
            },
          }
        : undefined,
    (url) => (url.endsWith("/donate") ? { status: 201, body: { donated: 50, balance: 90, project: {} } } : undefined),
    (url) =>
      url.endsWith("/api/rewards/projects")
        ? {
            body: {
              projects: [
                {
                  id: "p1",
                  title: "School compost pits",
                  description: "Compost at schools",
                  goalPoints: 1000,
                  raisedPoints: 250,
                  donors: 4,
                  yours: 0,
                  isSeed: true,
                },
              ],
            },
          }
        : undefined,
    (url) => (url.endsWith("/api/community/drives") ? { body: { drives: [] } } : undefined),
    (url, init) =>
      url.endsWith("/api/community/reports") && init?.method === "POST"
        ? { status: 201, body: { report: {} } }
        : undefined,
    (url) => (url.endsWith("/api/community/reports/mine") ? { body: { reports: [] } } : undefined),
    (url) =>
      url.endsWith("/api/rewards/referrals")
        ? { body: { code: "ABCD2345", link: "http://x/register?ref=ABCD2345", pointsPerReferral: 50, referred: [] } }
        : undefined,
  );
  renderAt("/community", <Route path="/community" element={<Community />} />);
  await userEvent.click(await screen.findByRole("button", { name: "Join challenge" }));
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/challenges/ch1/join"))).toBe(true),
  );

  expect(screen.getByRole("progressbar", { name: "School compost pits funding" })).toHaveAttribute(
    "aria-valuenow",
    "250",
  );
  await userEvent.type(screen.getByLabelText("Points"), "50");
  await userEvent.click(screen.getByRole("button", { name: "Donate" }));
  expect(await screen.findByText("Thank you! You donated 50 points.")).toBeInTheDocument();

  const send = screen.getByRole("button", { name: /Send report/ });
  expect(send).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "place pin" }));
  await userEvent.type(screen.getByLabelText("What's there?"), "Debris on the footpath");
  await userEvent.click(send);
  expect(await screen.findByText(/An admin will review it/)).toBeInTheDocument();
  const post = fetchMock.mock.calls.find(
    ([u, i]) => String(u).endsWith("/api/community/reports") && i?.method === "POST",
  );
  const form = post?.[1]?.body as FormData;
  expect([form.get("lat"), form.get("lng"), form.get("description")]).toEqual([
    "28.64",
    "77.23",
    "Debris on the footpath",
  ]);
  expect(screen.getByText("http://x/register?ref=ABCD2345")).toBeInTheDocument();
});

it("certificate page is public and shows the holder", async () => {
  localStorage.clear();
  mockApi((url) =>
    url.endsWith("/api/rewards/certificates/verify/WW-AAAA-BBBB-CCCC")
      ? {
          body: {
            certificate: {
              name: "Asha Verma",
              title: "Reached the Eco-Warrior level",
              kind: "level",
              issuedAt: "2026-12-01T00:00:00Z",
              verificationId: "WW-AAAA-BBBB-CCCC",
            },
          },
        }
      : undefined,
  );
  renderAt("/certificates/WW-AAAA-BBBB-CCCC", <Route path="/certificates/:id" element={<CertificatePage />} />);
  expect(await screen.findByRole("heading", { name: "Asha Verma" })).toBeInTheDocument();
  expect(screen.getByText("Reached the Eco-Warrior level")).toBeInTheDocument();
  expect(screen.getByText(/Verified: issued by WasteWise/)).toBeInTheDocument();
});

it("notification bell shows unread count and marks all read", async () => {
  let unread = 2;
  mockApi(
    me(),
    (url, init) => {
      if (url.endsWith("/api/notifications/read-all") && init?.method === "POST") {
        unread = 0;
        return { body: { unread: 0 } };
      }
      return undefined;
    },
    (url) =>
      url.endsWith("/api/notifications")
        ? {
            body: {
              unread,
              notifications: [
                {
                  id: "n1",
                  type: "badge",
                  title: "New badge: Hub Hopper",
                  body: "3 hubs",
                  link: "/rewards",
                  readAt: unread ? null : "x",
                  createdAt: "2026-12-10T10:00:00Z",
                },
              ],
            },
          }
        : undefined,
  );
  renderAt("/", <Route path="/" element={<NotificationBell />} />);
  await userEvent.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));
  expect(screen.getByText("New badge: Hub Hopper")).toBeInTheDocument();
  await userEvent.click(screen.getByText("Mark all read"));
  expect(await screen.findByRole("button", { name: "Notifications" })).toBeInTheDocument();
});

it("admin verifies a dumping report from the queue", async () => {
  let status = "pending";
  const fetchMock = mockApi(
    me("admin"),
    (url, init) => {
      if (url.endsWith("/api/community/reports/r1/review") && init?.method === "POST") {
        status = "verified";
        return { body: { status: "verified", pointsAwarded: 30 } };
      }
      return undefined;
    },
    (url) =>
      url.includes("/api/community/reports?status=pending")
        ? {
            body: {
              reports:
                status === "pending"
                  ? [
                      {
                        id: "r1",
                        description: "Garbage behind market",
                        lat: 28.6,
                        lng: 77.2,
                        area: "Central",
                        status: "pending",
                        photoUrl: null,
                        createdAt: "2026-12-10T10:00:00Z",
                        reviewedAt: null,
                        reporter: "Asha Verma",
                        isSeed: false,
                      },
                    ]
                  : [],
            },
          }
        : undefined,
  );
  renderAt("/admin/rewards", <Route path="/admin/rewards" element={<AdminRewards />} />);
  const row = (await screen.findByText("Garbage behind market")).closest("li")!;
  await userEvent.click(within(row).getByRole("button", { name: /Verify/ }));
  expect(await screen.findByText("No reports here.")).toBeInTheDocument();
  const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/review"));
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({ decision: "verified" });
});

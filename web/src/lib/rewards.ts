export type Metric = "scans" | "pickups_completed" | "hub_visits" | "kg_diverted" | "referrals";

export interface RewardsSummary {
  balance: number;
  earned: number;
  level: { id: string; name: string; minPoints: number; benefits: string[] };
  nextLevel: { name: string; minPoints: number; pointsToGo: number; progressPct: number; benefits: string[] } | null;
  levels: { name: string; minPoints: number; benefits: string[] }[];
  streakDays: number;
  metrics: Record<Metric, number>;
  impact: { kgDiverted: number; co2eAvoidedKg: number; byCategory: Record<string, number>; note: string };
  badges: {
    code: string;
    name: string;
    description: string;
    icon: string;
    earnedAt: string | null;
    progress: { current: number; target: number };
  }[];
  recent: LedgerEntry[];
  howToEarn: { trigger: string; points: number; dailyCap: number | null; description: string }[];
}

export interface LedgerEntry {
  id: string;
  delta: number;
  trigger: string;
  note: string | null;
  createdAt: string;
  balanceAfter?: number;
  isSeed?: boolean;
}

export interface CatalogItem {
  id: string;
  title: string;
  partner: string;
  description: string;
  kind: "coupon" | "discount" | "eco_store";
  costPoints: number;
  stock: number;
  expiresAt: string | null;
  minLevel: string | null;
  isSeed: boolean;
  canRedeem: boolean;
  blockedBy: "level" | "stock" | "points" | null;
}

export interface Redemption {
  id: string;
  couponCode: string;
  costPoints: number;
  status: "issued" | "used" | "expired" | "cancelled";
  createdAt: string;
  reward: { title: string; partner: string; expiresAt: string | null };
}

export interface Certificate {
  id: string;
  kind: "level" | "milestone" | "badge";
  title: string;
  verificationId: string;
  issuedAt: string;
}

export interface Challenge {
  id: string;
  title: string;
  description: string;
  period: "weekly" | "monthly";
  metric: Metric;
  target: number;
  points: number;
  endsAt: string;
  participants: number;
  joined: boolean;
  progress: number;
  completedAt: string | null;
  isSeed: boolean;
}

export interface Project {
  id: string;
  title: string;
  description: string;
  goalPoints: number;
  raisedPoints: number;
  donors: number;
  yours: number;
  isSeed: boolean;
}

export interface Drive {
  id: string;
  title: string;
  description: string;
  startsAt: string;
  lat: number;
  lng: number;
  area: string | null;
  participants: number;
  joined: boolean;
  attended: boolean;
  upcoming: boolean;
  isSeed: boolean;
}

export interface DumpingReport {
  id: string;
  description: string;
  lat: number;
  lng: number;
  area: string | null;
  status: "pending" | "verified" | "rejected";
  photoUrl: string | null;
  createdAt: string;
  reviewedAt: string | null;
  reporter?: string;
  isSeed: boolean;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

/** Ledger triggers in plain words. */
export const TRIGGER_LABEL: Record<string, string> = {
  pickup_on_time: "Pickup on time",
  scan: "Item scanned",
  scan_verified: "Sorting verified by collector",
  hub_visit: "Hub check-in",
  referral: "Friend joined",
  dumping_report_verified: "Dumping report verified",
  drive_joined: "Clean-up drive",
  challenge_completed: "Challenge completed",
  redemption: "Reward redeemed",
  donation: "Donation",
  admin_adjustment: "Adjustment",
};

export const METRIC_LABEL: Record<Metric, string> = {
  scans: "items scanned",
  pickups_completed: "pickups completed",
  hub_visits: "hub check-ins",
  kg_diverted: "kg recycled",
  referrals: "friends referred",
};

export const formatDate = (iso: string, withTime = false) =>
  new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  });

/** A fresh id per user action, so a double-click or retry can't redeem or donate twice. */
export const newRequestId = () => crypto.randomUUID();

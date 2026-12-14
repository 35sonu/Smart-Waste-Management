export const CATEGORIES = ["plastic", "paper", "glass", "metal", "organic", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Group = "recyclable" | "organic" | "non_recyclable";

export const CATEGORY_LABEL: Record<Category, string> = {
  plastic: "Plastic",
  paper: "Paper",
  glass: "Glass",
  metal: "Metal",
  organic: "Organic",
  other: "Other",
};

export const GROUP_OF: Record<Category, Group> = {
  plastic: "recyclable",
  paper: "recyclable",
  glass: "recyclable",
  metal: "recyclable",
  organic: "organic",
  other: "non_recyclable",
};

export const GROUP_LABEL: Record<Group, string> = {
  recyclable: "Recyclable",
  organic: "Organic",
  non_recyclable: "Non-recyclable",
};

/** Badge colours follow the bin colours: blue = dry/recyclable, green = wet/organic, dark = reject. */
export const GROUP_STYLE: Record<Group, string> = {
  recyclable: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
  organic: "bg-eco-100 text-eco-700 dark:bg-eco-900/40 dark:text-eco-500",
  non_recyclable: "bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200",
};

export interface Scan {
  id: string;
  category: Category;
  group: Group;
  confidence: number;
  scores: Record<Category, number>;
  modelVersion: string;
  correctedCategory: Category | null;
  finalCategory: Category;
  needsConfirmation: boolean;
  verified: boolean;
  pointsAwarded: number;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  isSeed: boolean;
  createdAt: string;
}

export interface GuideEntry {
  label: string;
  bin: { name: string; color: string };
  tips: string[];
  examples: string[];
  avoid: string[];
}

export interface NearbyHub {
  id: string;
  name: string;
  address: string;
  distanceKm: number;
  directionsUrl: string;
}

export interface ScanResponse {
  scan: Scan;
  points: {
    awarded: number;
    balance: number;
    reason: "daily_cap" | "duplicate" | "rule_inactive" | null;
    levelUp: { from: string | null; to: string } | null;
  } | null;
  coverage: number;
  latencyMs: number;
  nearestHub: NearbyHub | null;
}

export interface ModelInfo {
  model_version: string;
  fallback: boolean;
  test_accuracy: number | null;
  val_accuracy: number | null;
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;

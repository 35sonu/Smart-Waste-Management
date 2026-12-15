import type { Category } from "./waste";

export const SLOTS = ["morning", "afternoon", "evening"] as const;
export type Slot = (typeof SLOTS)[number];
export const SLOT_LABEL: Record<Slot, string> = { morning: "Morning", afternoon: "Afternoon", evening: "Evening" };
export const SLOT_HOURS: Record<Slot, string> = { morning: "8–11 am", afternoon: "1–4 pm", evening: "5–8 pm" };
export type Frequency = "weekly" | "biweekly" | "monthly";
export const FREQUENCY_LABEL: Record<Frequency, string> = {
  weekly: "Every week",
  biweekly: "Every 2 weeks",
  monthly: "Every month",
};

export interface Address {
  id: string;
  label: string;
  line1: string;
  lat: number;
  lng: number;
  isDefault: boolean;
  area: { id: string; name: string };
}

export interface SlotInfo {
  slot: Slot;
  remaining: number;
  open: boolean;
  bookedByYou: boolean;
}
export interface SlotsResponse {
  area: string;
  capacity: number;
  cutoffHours: number;
  days: { date: string; slots: SlotInfo[] }[];
}

export type PickupStatus = "scheduled" | "assigned" | "en_route" | "completed" | "missed" | "cancelled";
export interface Pickup {
  id: string;
  date: string;
  slot: Slot;
  status: PickupStatus;
  categories: Category[];
  estWeightKg: number;
  actualWeightKg: number | null;
  notes: string | null;
  scheduleId: string | null;
  sortingVerified: boolean | null;
  isSeed: boolean;
  address: { id: string; label: string; line1: string };
  area: { id: string; name: string };
  canCancel: boolean;
  canReschedule: boolean;
}

export interface Schedule {
  id: string;
  slot: Slot;
  frequency: Frequency;
  startDate: string;
  endDate: string | null;
  categories: Category[];
  address: { id: string; label: string; line1: string };
  nextDate: string | null;
}

export const STATUS_STYLE: Record<PickupStatus, string> = {
  scheduled: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
  assigned: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300",
  en_route: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  completed: "bg-eco-100 text-eco-700 dark:bg-eco-900/40 dark:text-eco-500",
  missed: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
  cancelled: "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
};
export const STATUS_LABEL: Record<PickupStatus, string> = {
  scheduled: "Scheduled",
  assigned: "Assigned to a truck",
  en_route: "On the way",
  completed: "Collected",
  missed: "Missed",
  cancelled: "Cancelled",
};

/** "Wed 16 Dec" from an ISO date, without timezone shifts. */
export const formatDay = (
  iso: string,
  opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" },
) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { ...opts, timeZone: "UTC" });

/**
 * WasteWise database schema (PostgreSQL, Drizzle ORM).
 * Generate migrations after editing:  npm run db:generate
 *
 * `is_seed` marks rows created by the seed script so they are clearly labelled and can be filtered out.
 */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ enums */
export const wasteCategory = pgEnum("waste_category", ["plastic", "paper", "glass", "metal", "organic", "other"]);
export const wasteGroup = pgEnum("waste_group", ["recyclable", "organic", "non_recyclable"]);
export const userRole = pgEnum("user_role", ["household", "collector", "admin"]);
export const timeSlot = pgEnum("time_slot", ["morning", "afternoon", "evening"]);
export const frequency = pgEnum("frequency", ["weekly", "biweekly", "monthly"]);
export const pickupStatus = pgEnum("pickup_status", ["scheduled", "assigned", "en_route", "completed", "missed", "cancelled"]);
export const routeStatus = pgEnum("route_status", ["planned", "in_progress", "completed", "cancelled"]);
export const stopStatus = pgEnum("stop_status", ["pending", "completed", "missed"]);
export const visitMethod = pgEnum("visit_method", ["geo", "qr"]);
export const challengePeriod = pgEnum("challenge_period", ["weekly", "monthly"]);
export const reportStatus = pgEnum("report_status", ["pending", "verified", "rejected"]);
export const redemptionStatus = pgEnum("redemption_status", ["issued", "used", "expired", "cancelled"]);
export const certificateKind = pgEnum("certificate_kind", ["level", "milestone", "badge"]);
export const rewardTrigger = pgEnum("reward_trigger", [
  "pickup_on_time",
  "scan",
  "scan_verified",
  "hub_visit",
  "referral",
  "dumping_report_verified",
  "drive_joined",
  "challenge_completed",
  "redemption",
  "donation",
  "admin_adjustment",
]);

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const isSeed = () => boolean("is_seed").notNull().default(false);

/* ------------------------------------------------------------------ places & people */
export const areas = pgTable("areas", {
  id: id(),
  name: text("name").notNull().unique(),
  city: text("city").notNull(),
  centerLat: doublePrecision("center_lat").notNull(),
  centerLng: doublePrecision("center_lng").notNull(),
  /** Max pickups per slot per day; scheduling refuses bookings above it. */
  slotCapacity: integer("slot_capacity").notNull().default(40),
  createdAt: createdAt(),
});

export const levels = pgTable("levels", {
  id: id(),
  name: text("name").notNull().unique(),
  minPoints: integer("min_points").notNull().unique(),
  /** Tiered benefits shown to the user, e.g. ["5% off eco-store"]. */
  benefits: jsonb("benefits").$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
});

export const users = pgTable(
  "users",
  {
    id: id(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: userRole("role").notNull().default("household"),
    areaId: uuid("area_id").references(() => areas.id, { onDelete: "set null" }),
    referralCode: text("referral_code").notNull().unique(),
    referredBy: uuid("referred_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    levelId: uuid("level_id").references(() => levels.id, { onDelete: "set null" }),
    streakDays: integer("streak_days").notNull().default(0),
    lastActiveDate: date("last_active_date"),
    isActive: boolean("is_active").notNull().default(true),
    /** Bumped on password change / deactivation; tokens carrying an older version are rejected. */
    tokenVersion: integer("token_version").notNull().default(0),
    isSeed: isSeed(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_lower_uq").on(sql`lower(${t.email})`), index("users_area_idx").on(t.areaId)],
);

export const addresses = pgTable(
  "addresses",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull().default("Home"),
    line1: text("line1").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    areaId: uuid("area_id").notNull().references(() => areas.id),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("addresses_user_idx").on(t.userId)],
);

/* ------------------------------------------------------------------ scheduling */
export const pickupSchedules = pgTable("pickup_schedules", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  addressId: uuid("address_id").notNull().references(() => addresses.id, { onDelete: "cascade" }),
  categories: wasteCategory("categories").array().notNull(),
  slot: timeSlot("slot").notNull(),
  frequency: frequency("frequency").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date"),
  /** Occurrences up to this date have been created. The job only adds later dates, so cancelled or moved ones never come back. */
  materialisedThrough: date("materialised_through"),
  active: boolean("active").notNull().default(true),
  isSeed: isSeed(),
  createdAt: createdAt(),
});

export const vehicles = pgTable("vehicles", {
  id: id(),
  code: text("code").notNull().unique(),
  capacityKg: integer("capacity_kg").notNull(),
  /** Empty array = mixed truck that can take any category. */
  allowedCategories: wasteCategory("allowed_categories").array().notNull().default(sql`'{}'::waste_category[]`),
  areaId: uuid("area_id").references(() => areas.id, { onDelete: "set null" }),
  depotLat: doublePrecision("depot_lat").notNull(),
  depotLng: doublePrecision("depot_lng").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const routes = pgTable(
  "routes",
  {
    id: id(),
    date: date("date").notNull(),
    areaId: uuid("area_id").notNull().references(() => areas.id),
    vehicleId: uuid("vehicle_id").notNull().references(() => vehicles.id),
    collectorId: uuid("collector_id").references(() => users.id, { onDelete: "set null" }),
    algorithm: text("algorithm").notNull(),
    distanceKm: real("distance_km").notNull(),
    durationMin: real("duration_min").notNull(),
    fuelL: real("fuel_l").notNull(),
    co2Kg: real("co2_kg").notNull(),
    baselineDistanceKm: real("baseline_distance_km").notNull(),
    baselineFuelL: real("baseline_fuel_l").notNull(),
    savingsPct: real("savings_pct").notNull(),
    /** Polyline / geometry for drawing the route. */
    geometry: jsonb("geometry").$type<[number, number][]>(),
    status: routeStatus("status").notNull().default("planned"),
    isSeed: isSeed(),
    createdAt: createdAt(),
  },
  (t) => [index("routes_date_area_idx").on(t.date, t.areaId)],
);

export const pickups = pgTable(
  "pickups",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    addressId: uuid("address_id").notNull().references(() => addresses.id),
    areaId: uuid("area_id").notNull().references(() => areas.id),
    scheduleId: uuid("schedule_id").references(() => pickupSchedules.id, { onDelete: "set null" }),
    date: date("date").notNull(),
    slot: timeSlot("slot").notNull(),
    categories: wasteCategory("categories").array().notNull(),
    estWeightKg: real("est_weight_kg").notNull().default(5),
    actualWeightKg: real("actual_weight_kg"),
    notes: text("notes"),
    status: pickupStatus("status").notNull().default("scheduled"),
    routeId: uuid("route_id").references(() => routes.id, { onDelete: "set null" }),
    sortingVerified: boolean("sorting_verified"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    isSeed: isSeed(),
    createdAt: createdAt(),
  },
  (t) => [
    index("pickups_date_area_idx").on(t.date, t.areaId),
    index("pickups_user_idx").on(t.userId),
    uniqueIndex("pickups_schedule_date_uq").on(t.scheduleId, t.date),
  ],
);

export const routeStops = pgTable(
  "route_stops",
  {
    id: id(),
    routeId: uuid("route_id").notNull().references(() => routes.id, { onDelete: "cascade" }),
    pickupId: uuid("pickup_id").notNull().references(() => pickups.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    etaMin: real("eta_min"),
    status: stopStatus("status").notNull().default("pending"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("route_stops_route_seq_uq").on(t.routeId, t.seq), uniqueIndex("route_stops_pickup_uq").on(t.routeId, t.pickupId)],
);

/* ------------------------------------------------------------------ sorting assistant */
export const scans = pgTable(
  "scans",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    imageUrl: text("image_url"),
    thumbnailUrl: text("thumbnail_url"),
    category: wasteCategory("category").notNull(),
    group: wasteGroup("group").notNull(),
    confidence: real("confidence").notNull(),
    scores: jsonb("scores").$type<Record<string, number>>().notNull(),
    modelVersion: text("model_version").notNull(),
    /** User correction, kept for retraining. */
    correctedCategory: wasteCategory("corrected_category"),
    verifiedBy: uuid("verified_by").references(() => users.id, { onDelete: "set null" }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    pointsAwarded: integer("points_awarded").notNull().default(0),
    isSeed: isSeed(),
    createdAt: createdAt(),
  },
  (t) => [index("scans_user_created_idx").on(t.userId, t.createdAt)],
);

/* ------------------------------------------------------------------ hubs */
export const hubs = pgTable("hubs", {
  id: id(),
  name: text("name").notNull(),
  areaId: uuid("area_id").references(() => areas.id, { onDelete: "set null" }),
  address: text("address").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  phone: text("phone"),
  /** Opening hours per weekday (0 = Sunday): [{ day, open: "09:00", close: "18:00" }]. */
  hours: jsonb("hours").$type<{ day: number; open: string; close: string }[]>().notNull().default([]),
  /** Secret embedded in the hub's QR code for check-ins. Never sent to clients. */
  qrSecret: text("qr_secret").notNull(),
  active: boolean("active").notNull().default(true),
  isSeed: isSeed(),
  createdAt: createdAt(),
});

export const hubMaterials = pgTable(
  "hub_materials",
  {
    hubId: uuid("hub_id").notNull().references(() => hubs.id, { onDelete: "cascade" }),
    category: wasteCategory("category").notNull(),
  },
  (t) => [primaryKey({ columns: [t.hubId, t.category] })],
);

export const hubVisits = pgTable(
  "hub_visits",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    hubId: uuid("hub_id").notNull().references(() => hubs.id, { onDelete: "cascade" }),
    visitDate: date("visit_date").notNull(),
    method: visitMethod("method").notNull(),
    distanceM: real("distance_m"),
    isSeed: isSeed(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("hub_visits_daily_uq").on(t.userId, t.hubId, t.visitDate)],
);

/* ------------------------------------------------------------------ rewards */
export const rewardRules = pgTable("reward_rules", {
  id: id(),
  trigger: rewardTrigger("trigger").notNull().unique(),
  points: integer("points").notNull(),
  /** Max number of rewarded events per user per day (null = no cap). */
  dailyCap: integer("daily_cap"),
  description: text("description").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

/**
 * Append-only. Balance = sum(delta). idempotency_key = "<trigger>:<sourceId>:<userId>" and is unique,
 * so every reward event is applied exactly once even if the triggering request is retried.
 */
export const pointsLedger = pgTable(
  "points_ledger",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    trigger: rewardTrigger("trigger").notNull(),
    sourceType: text("source_type"),
    sourceId: uuid("source_id"),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    balanceAfter: integer("balance_after").notNull(),
    note: text("note"),
    isSeed: isSeed(),
    createdAt: createdAt(),
  },
  (t) => [index("ledger_user_created_idx").on(t.userId, t.createdAt), check("ledger_balance_non_negative", sql`${t.balanceAfter} >= 0`)],
);

export const badges = pgTable("badges", {
  id: id(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  icon: text("icon").notNull().default("award"),
  /** e.g. { "metric": "scans", "gte": 10 }; evaluated by the rewards engine. */
  criteria: jsonb("criteria").$type<{ metric: string; gte: number }>().notNull(),
  createdAt: createdAt(),
});

export const userBadges = pgTable(
  "user_badges",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    badgeId: uuid("badge_id").notNull().references(() => badges.id, { onDelete: "cascade" }),
    awardedAt: timestamp("awarded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.badgeId] })],
);

export const challenges = pgTable("challenges", {
  id: id(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  period: challengePeriod("period").notNull(),
  /** What is counted: scans | pickups_completed | hub_visits | kg_diverted. */
  metric: text("metric").notNull(),
  target: integer("target").notNull(),
  points: integer("points").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  active: boolean("active").notNull().default(true),
  isSeed: isSeed(),
  createdAt: createdAt(),
});

export const challengeParticipants = pgTable(
  "challenge_participants",
  {
    challengeId: uuid("challenge_id").notNull().references(() => challenges.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    progress: integer("progress").notNull().default(0),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.challengeId, t.userId] })],
);

export const rewardsCatalog = pgTable(
  "rewards_catalog",
  {
    id: id(),
    title: text("title").notNull(),
    partner: text("partner").notNull(),
    description: text("description").notNull(),
    kind: text("kind").notNull().default("coupon"), // coupon | discount | eco_store
    costPoints: integer("cost_points").notNull(),
    stock: integer("stock").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    minLevelId: uuid("min_level_id").references(() => levels.id, { onDelete: "set null" }),
    active: boolean("active").notNull().default(true),
    isSeed: isSeed(),
    createdAt: createdAt(),
  },
  (t) => [check("catalog_stock_non_negative", sql`${t.stock} >= 0`), check("catalog_cost_positive", sql`${t.costPoints} > 0`)],
);

export const redemptions = pgTable("redemptions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  rewardId: uuid("reward_id").notNull().references(() => rewardsCatalog.id),
  costPoints: integer("cost_points").notNull(),
  couponCode: text("coupon_code").notNull().unique(),
  status: redemptionStatus("status").notNull().default("issued"),
  createdAt: createdAt(),
});

export const communityProjects = pgTable("community_projects", {
  id: id(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  goalPoints: integer("goal_points").notNull(),
  raisedPoints: integer("raised_points").notNull().default(0),
  active: boolean("active").notNull().default(true),
  isSeed: isSeed(),
  createdAt: createdAt(),
});

export const donations = pgTable("donations", {
  id: id(),
  projectId: uuid("project_id").notNull().references(() => communityProjects.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  points: integer("points").notNull(),
  createdAt: createdAt(),
});

export const referrals = pgTable("referrals", {
  id: id(),
  referrerId: uuid("referrer_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  refereeId: uuid("referee_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  rewardedAt: timestamp("rewarded_at", { withTimezone: true }),
  createdAt: createdAt(),
});

/* ------------------------------------------------------------------ community */
export const dumpingReports = pgTable("dumping_reports", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  photoUrl: text("photo_url"),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  areaId: uuid("area_id").references(() => areas.id, { onDelete: "set null" }),
  description: text("description").notNull(),
  status: reportStatus("status").notNull().default("pending"),
  reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  isSeed: isSeed(),
  createdAt: createdAt(),
});

export const drives = pgTable("drives", {
  id: id(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  areaId: uuid("area_id").references(() => areas.id, { onDelete: "set null" }),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  isSeed: isSeed(),
  createdAt: createdAt(),
});

export const driveParticipants = pgTable(
  "drive_participants",
  {
    driveId: uuid("drive_id").notNull().references(() => drives.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    attended: boolean("attended").notNull().default(false),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.driveId, t.userId] })],
);

/* ------------------------------------------------------------------ engagement */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    link: text("link"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_unread_idx").on(t.userId, t.readAt)],
);

export const certificates = pgTable("certificates", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: certificateKind("kind").notNull(),
  title: text("title").notNull(),
  verificationId: text("verification_id").notNull().unique(),
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Tunable factors (impact conversion, fuel, caps). Values are documented in docs/ARCHITECTURE.md. */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  description: text("description").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

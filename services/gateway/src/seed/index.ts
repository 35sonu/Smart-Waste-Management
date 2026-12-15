/**
 * SEED SCRIPT: fills an empty database with a labelled sample city (New Delhi).
 *
 *   npm run db:seed            # refuses if users already exist
 *   npm run db:seed -- --reset # wipes ALL tables first (development only)
 *
 * All generated activity rows carry is_seed = true. The demo accounts use the password from SEED_DEMO_PASSWORD;
 * if that is empty a random one is generated and printed once.
 */
import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import crypto from "node:crypto";
import { createDb, type Db } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { ensureReferenceData } from "../db/reference.js";
import { HttpRouteOptimizer } from "../services/optimizer.js";
import { occurrences } from "../services/scheduling.js";
import * as t from "../db/schema.js";
import { seedPastRoutes } from "./pastRoutes.js";
import { CATALOG, DEPOTS, FIRST_NAMES, HUBS, LAST_NAMES, PROJECTS, STREETS } from "./data.js";

type Category = (typeof t.wasteCategory.enumValues)[number];
type Trigger = (typeof t.rewardTrigger.enumValues)[number];
const CATEGORIES = t.wasteCategory.enumValues;
const GROUP: Record<Category, "recyclable" | "organic" | "non_recyclable"> = {
  plastic: "recyclable", paper: "recyclable", glass: "recyclable", metal: "recyclable", organic: "organic", other: "non_recyclable",
};

/* Deterministic PRNG so every seed run produces the same city. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261215);
const pick = <T>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];
const between = (a: number, b: number) => a + rand() * (b - a);
const chance = (p: number) => rand() < p;
const code = (n: number) => Array.from({ length: n }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(rand() * 32)]).join("");
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const jitter = (lat: number, lng: number, km: number) => {
  const r = km * Math.sqrt(rand());
  const a = rand() * 2 * Math.PI;
  return { lat: lat + (r / 111) * Math.cos(a), lng: lng + (r / (111 * Math.cos((lat * Math.PI) / 180))) * Math.sin(a) };
};
const weighted = <T extends string>(w: Record<T, number>): T => {
  const total = Object.values<number>(w).reduce((a, b) => a + b, 0);
  let x = rand() * total;
  for (const [k, v] of Object.entries<number>(w)) if ((x -= v) <= 0) return k as T;
  return Object.keys(w)[0] as T;
};

async function reset(db: Db) {
  const tables = [
    "certificates", "notifications", "drive_participants", "drives", "dumping_reports", "referrals", "donations", "community_projects",
    "redemptions", "rewards_catalog", "challenge_participants", "challenges", "user_badges", "badges", "points_ledger", "reward_rules",
    "hub_visits", "hub_materials", "hubs", "scans", "route_stops", "pickups", "routes", "vehicles", "pickup_schedules", "addresses",
    "users", "levels", "areas", "settings",
  ];
  await db.execute(sql.raw(`TRUNCATE ${tables.map((x) => `"${x}"`).join(", ")} RESTART IDENTITY CASCADE`));
}

async function insertMany<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>, size = 500) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

export async function seed(db: Db, opts: { password: string; today?: Date }) {
  const today = opts.today ?? new Date();
  today.setUTCHours(0, 0, 0, 0);
  const passwordHash = await bcrypt.hash(opts.password, 10);

  /* --- reference data --- */
  await ensureReferenceData(db);
  const areas = await db.select().from(t.areas);
  const areaByName = Object.fromEntries(areas.map((a) => [a.name, a]));
  const levels = await db.select().from(t.levels);
  const levelFor = (pts: number) => [...levels].sort((a, b) => b.minPoints - a.minPoints).find((l) => pts >= l.minPoints)!;
  const badges = await db.select().from(t.badges);
  const rules = await db.select().from(t.rewardRules);
  const rule = Object.fromEntries(rules.map((r) => [r.trigger, r])) as Record<Trigger, (typeof rules)[number]>;

  const hubs = await db
    .insert(t.hubs)
    .values(HUBS.map(({ materials: _m, area, ...h }) => ({ ...h, areaId: areaByName[area].id, qrSecret: crypto.randomBytes(16).toString("hex"), isSeed: true })))
    .returning();
  await db.insert(t.hubMaterials).values(HUBS.flatMap((h, i) => h.materials.map((c) => ({ hubId: hubs[i].id, category: c as Category }))));

  const vehicles = await db
    .insert(t.vehicles)
    .values(
      areas.flatMap((a) => [
        { code: `DL-${a.name.slice(0, 3).toUpperCase()}-M1`, capacityKg: 1500, allowedCategories: [] as Category[], areaId: a.id, depotLat: DEPOTS[a.name][0], depotLng: DEPOTS[a.name][1] },
        { code: `DL-${a.name.slice(0, 3).toUpperCase()}-R1`, capacityKg: 1000, allowedCategories: ["plastic", "paper", "glass", "metal"] as Category[], areaId: a.id, depotLat: DEPOTS[a.name][0], depotLng: DEPOTS[a.name][1] },
      ]),
    )
    .returning();

  /* --- people --- */
  type NewUser = typeof t.users.$inferInsert;
  type Role = NonNullable<NewUser["role"]>;
  const people: { name: string; email: string; role: Role; areaId: string }[] = [
    { name: "Demo Admin", email: "admin@wastewise.demo", role: "admin", areaId: areaByName.Central.id },
    { name: "Demo Collector", email: "collector@wastewise.demo", role: "collector", areaId: areaByName.Central.id },
    { name: "Demo Household", email: "household@wastewise.demo", role: "household", areaId: areaByName.Central.id },
    ...areas.filter((a) => a.name !== "Central").map((a) => ({ name: `${a.name} Collector`, email: `collector.${a.name.toLowerCase()}@seed.wastewise.demo`, role: "collector" as const, areaId: a.id })),
    // ~100 households per area: enough daily pickups (about 20-25 per area) for route planning to matter.
    ...Array.from({ length: 500 }, (_, i) => {
      const a = areas[i % areas.length];
      return { name: `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`, email: `resident${i + 1}@seed.wastewise.demo`, role: "household" as const, areaId: a.id };
    }),
  ];
  // Accounts were opened before the seeded activity starts (35-180 days ago), so "new households" stays meaningful.
  const userRows: NewUser[] = people.map((u) => ({ ...u, passwordHash, referralCode: code(8), isSeed: true, createdAt: addDays(today, -Math.floor(between(35, 180))) }));
  const users = await db.insert(t.users).values(userRows).returning();
  const households = users.filter((u) => u.role === "household");
  const demoHousehold = users.find((u) => u.email === "household@wastewise.demo")!;

  const addressRows = households.map((u) => {
    const area = areas.find((a) => a.id === u.areaId)!;
    const p = jitter(area.centerLat, area.centerLng, 2.5);
    return { userId: u.id, label: "Home", line1: `${Math.floor(between(1, 250))}, ${pick(STREETS)}, ${area.name} Delhi`, lat: p.lat, lng: p.lng, areaId: area.id, isDefault: true };
  });
  const addresses = await db.insert(t.addresses).values(addressRows).returning();
  const addressOf = Object.fromEntries(addresses.map((a) => [a.userId, a]));

  /* --- recurring schedules for ~30% of households --- */
  const scheduled = households.filter((u) => u === demoHousehold || chance(0.3));
  const schedules = await db
    .insert(t.pickupSchedules)
    .values(
      scheduled.map((u) => ({
        userId: u.id, addressId: addressOf[u.id].id, categories: ["plastic", "paper", "organic"] as Category[], slot: pick(t.timeSlot.enumValues),
        frequency: u === demoHousehold ? ("weekly" as const) : pick(t.frequency.enumValues), startDate: iso(addDays(today, -28)),
        materialisedThrough: iso(addDays(today, 14)), isSeed: true,
      })),
    )
    .returning();
  const scheduleOf = Object.fromEntries(schedules.map((s) => [s.userId, s]));

  /* --- pickups: 4 weeks back, 2 weeks ahead --- */
  type NewPickup = typeof t.pickups.$inferInsert;
  const pickupRows: NewPickup[] = [];
  for (const u of households) {
    const addr = addressOf[u.id];
    const sched = scheduleOf[u.id];
    // Recurring households get exactly the dates the scheduler would create; others book ad hoc about weekly.
    const dates = sched
      ? occurrences(sched, iso(addDays(today, -28)), iso(addDays(today, 14))).map((x) => new Date(`${x}T00:00:00Z`))
      : // Ad-hoc households book on about two random days a week.
        Array.from({ length: 14 }, (_, k) => addDays(today, -28 + Math.floor(k / 2) * 7 + Math.floor(rand() * 7)))
          .filter((x, k, all) => x <= addDays(today, 14) && all.findIndex((y) => iso(y) === iso(x)) === k)
          .sort((x, y) => x.getTime() - y.getTime());
    for (const d of dates) {
      if (sched || chance(0.8)) {
        const past = iso(d) < iso(today);
        const cats = sched ? sched.categories : [...new Set([pick(CATEGORIES), pick(CATEGORIES)])];
        const est = Math.round(between(2, 12) * 10) / 10;
        const status = past ? weighted({ completed: 85, missed: 8, cancelled: 7 }) : "scheduled";
        pickupRows.push({
          userId: u.id, addressId: addr.id, areaId: addr.areaId, scheduleId: sched?.id ?? null, date: iso(d),
          slot: sched?.slot ?? pick(t.timeSlot.enumValues), categories: cats, estWeightKg: est,
          actualWeightKg: status === "completed" ? Math.round(est * between(0.7, 1.3) * 10) / 10 : null,
          status, sortingVerified: status === "completed" ? chance(0.7) : null,
          completedAt: status === "completed" ? new Date(d.getTime() + 10 * 3600_000) : null, isSeed: true,
        });
      }
    }
  }
  const pickups = await db.insert(t.pickups).values(pickupRows).returning();

  /* --- scans (past 4 weeks) --- */
  type NewScan = typeof t.scans.$inferInsert;
  const scanRows: NewScan[] = [];
  for (const u of households) {
    const n = u === demoHousehold ? 30 : Math.floor(between(0, 9));
    for (let i = 0; i < n; i++) {
      const category = weighted<Category>({ plastic: 30, paper: 22, organic: 25, glass: 8, metal: 7, other: 8 });
      const conf = Math.round(between(0.45, 0.98) * 1000) / 1000;
      const rest = (1 - conf) / 5;
      scanRows.push({
        userId: u.id, category, group: GROUP[category], confidence: conf,
        scores: Object.fromEntries(CATEGORIES.map((c) => [c, c === category ? conf : Math.round(rest * 1000) / 1000])),
        modelVersion: "seed-data", correctedCategory: conf < 0.6 && chance(0.4) ? pick(CATEGORIES) : null,
        createdAt: new Date(addDays(today, -Math.floor(between(1, 29))).getTime() + between(8, 21) * 3600_000), isSeed: true,
      });
    }
  }
  scanRows.sort((a, b) => a.createdAt!.getTime() - b.createdAt!.getTime());
  const scans = await db.insert(t.scans).values(scanRows).returning();

  /* --- hub visits --- */
  const visitRows: (typeof t.hubVisits.$inferInsert)[] = [];
  const visitKeys = new Set<string>();
  for (const u of households) {
    const n = u === demoHousehold ? 4 : Math.floor(between(0, 3));
    for (let i = 0; i < n; i++) {
      const hub = pick(hubs);
      const day = iso(addDays(today, -Math.floor(between(1, 29))));
      const key = `${u.id}:${hub.id}:${day}`;
      if (visitKeys.has(key)) continue;
      visitKeys.add(key);
      visitRows.push({ userId: u.id, hubId: hub.id, visitDate: day, method: chance(0.7) ? "geo" : "qr", distanceM: Math.round(between(5, 95)), createdAt: new Date(`${day}T11:00:00Z`), isSeed: true });
    }
  }
  const visits = visitRows.length ? await db.insert(t.hubVisits).values(visitRows).returning() : [];

  /* --- dumping reports, drives, referrals --- */
  const reports = await db
    .insert(t.dumpingReports)
    .values(
      Array.from({ length: 10 }, (_, i) => {
        const a = areas[i % areas.length];
        const p = jitter(a.centerLat, a.centerLng, 3);
        const status = i < 4 ? "verified" : i < 8 ? "pending" : "rejected";
        return { userId: pick(households).id, lat: p.lat, lng: p.lng, areaId: a.id, description: pick(["Construction debris dumped on roadside", "Plastic waste dumped near drain", "Garbage pile behind market", "Mixed waste dumped on empty plot"]), status: status as "verified" | "pending" | "rejected", reviewedAt: status === "pending" ? null : addDays(today, -2), createdAt: addDays(today, -Math.floor(between(1, 20))), isSeed: true };
      }),
    )
    .returning();
  const drives = await db
    .insert(t.drives)
    .values([
      { title: "Yamuna Ghat clean-up", description: "Clearing plastic from the riverbank.", areaId: areaByName.East.id, startsAt: addDays(today, -10), lat: 28.6280, lng: 77.2500, isSeed: true },
      { title: "Lodhi Garden litter walk", description: "Family-friendly litter pick.", areaId: areaByName.South.id, startsAt: addDays(today, 6), lat: 28.5931, lng: 77.2197, isSeed: true },
      { title: "Chandni Chowk market sweep", description: "Morning clean-up with shopkeepers.", areaId: areaByName.North.id, startsAt: addDays(today, 13), lat: 28.6506, lng: 77.2303, isSeed: true },
    ])
    .returning();
  const pastDriveAttendees = households.filter(() => chance(0.15));
  await db.insert(t.driveParticipants).values([
    ...pastDriveAttendees.map((u) => ({ driveId: drives[0].id, userId: u.id, attended: true })),
    ...households.filter(() => chance(0.1)).map((u) => ({ driveId: drives[1].id, userId: u.id })),
  ]);
  const referralPairs = households.slice(10, 16).map((referee, i) => ({ referrerId: households[i].id, refereeId: referee.id }));
  await db.update(t.users).set({ referredBy: sql`case ${sql.join(referralPairs.map((p) => sql`when ${t.users.id} = ${p.refereeId} then ${p.referrerId}::uuid`), sql` `)} end` }).where(sql`${t.users.id} in (${sql.join(referralPairs.map((p) => sql`${p.refereeId}`), sql`, `)})`);

  /* --- points ledger: replay events in time order, applying reward rules and daily caps --- */
  type Event = { userId: string; at: Date; trigger: Trigger; sourceType: string; sourceId: string; points?: number };
  const events: Event[] = [];
  for (const p of pickups) {
    if (p.status !== "completed") continue;
    events.push({ userId: p.userId, at: p.completedAt!, trigger: "pickup_on_time", sourceType: "pickup", sourceId: p.id });
    if (p.sortingVerified) events.push({ userId: p.userId, at: p.completedAt!, trigger: "scan_verified", sourceType: "pickup", sourceId: p.id });
  }
  for (const s of scans) events.push({ userId: s.userId, at: s.createdAt, trigger: "scan", sourceType: "scan", sourceId: s.id });
  for (const v of visits) events.push({ userId: v.userId, at: v.createdAt, trigger: "hub_visit", sourceType: "hub_visit", sourceId: v.id });
  for (const r of reports) if (r.status === "verified") events.push({ userId: r.userId, at: r.reviewedAt!, trigger: "dumping_report_verified", sourceType: "dumping_report", sourceId: r.id });
  for (const u of pastDriveAttendees) events.push({ userId: u.id, at: drives[0].startsAt, trigger: "drive_joined", sourceType: "drive", sourceId: drives[0].id });
  const firstCompleted = new Map<string, Date>();
  for (const p of pickups) if (p.status === "completed" && (!firstCompleted.has(p.userId) || p.completedAt! < firstCompleted.get(p.userId)!)) firstCompleted.set(p.userId, p.completedAt!);
  const rewardedReferrals: string[] = [];
  for (const pair of referralPairs) {
    const at = firstCompleted.get(pair.refereeId);
    if (!at) continue;
    events.push({ userId: pair.referrerId, at, trigger: "referral", sourceType: "referral", sourceId: pair.refereeId });
    rewardedReferrals.push(pair.refereeId);
  }
  events.sort((a, b) => a.at.getTime() - b.at.getTime());

  const balance = new Map<string, number>();
  const perDay = new Map<string, number>();
  const ledgerRows: (typeof t.pointsLedger.$inferInsert)[] = [];
  const scanPoints = new Map<string, number>();
  for (const e of events) {
    const r = rule[e.trigger];
    const capKey = `${e.userId}:${e.trigger}:${iso(e.at)}`;
    if (r.dailyCap !== null && (perDay.get(capKey) ?? 0) >= r.dailyCap) continue;
    perDay.set(capKey, (perDay.get(capKey) ?? 0) + 1);
    const pts = e.points ?? r.points;
    const bal = (balance.get(e.userId) ?? 0) + pts;
    balance.set(e.userId, bal);
    if (e.trigger === "scan") scanPoints.set(e.sourceId, pts);
    ledgerRows.push({ userId: e.userId, delta: pts, trigger: e.trigger, sourceType: e.sourceType, sourceId: e.sourceType === "referral" ? null : e.sourceId, idempotencyKey: `${e.trigger}:${e.sourceId}:${e.userId}`, balanceAfter: bal, createdAt: new Date(e.at.getTime() + ledgerRows.length), isSeed: true }); // +n ms keeps ledger time strictly increasing
  }

  /* --- donations and redemptions spend points (only when the user can afford it) --- */
  const projects = await db.insert(t.communityProjects).values(PROJECTS.map((p) => ({ ...p, isSeed: true }))).returning();
  const catalog = await db
    .insert(t.rewardsCatalog)
    .values(CATALOG.map(({ days, minLevel, ...c }) => ({ ...c, expiresAt: addDays(today, days), minLevelId: minLevel ? levels.find((l) => l.name === minLevel)!.id : null, isSeed: true })))
    .returning();
  const donationRows: (typeof t.donations.$inferInsert)[] = [];
  const redemptionRows: (typeof t.redemptions.$inferInsert)[] = [];
  const raised = new Map<string, number>();
  const stockUsed = new Map<string, number>();
  // Spending happens after all earning so the ledger stays in time order.
  const spendAt = new Date(Math.max(...events.map((e) => e.at.getTime()), today.getTime()) + 60_000 + events.length);
  for (const u of households) {
    let bal = balance.get(u.id) ?? 0;
    if (bal >= 100 && chance(0.35)) {
      const project = pick(projects);
      const pts = Math.min(bal, pick([20, 40, 60, 100]));
      const id = crypto.randomUUID();
      bal -= pts;
      donationRows.push({ id, projectId: project.id, userId: u.id, points: pts, createdAt: spendAt });
      ledgerRows.push({ userId: u.id, delta: -pts, trigger: "donation", sourceType: "donation", sourceId: id, idempotencyKey: `donation:${id}:${u.id}`, balanceAfter: bal, createdAt: spendAt, isSeed: true });
      raised.set(project.id, (raised.get(project.id) ?? 0) + pts);
    }
    const affordable = catalog.filter((c) => c.costPoints <= bal && !c.minLevelId);
    if (affordable.length && chance(0.4)) {
      const item = pick(affordable);
      const id = crypto.randomUUID();
      bal -= item.costPoints;
      redemptionRows.push({ id, userId: u.id, rewardId: item.id, costPoints: item.costPoints, couponCode: `WW-${code(10)}`, createdAt: new Date(spendAt.getTime() + 1000) });
      ledgerRows.push({ userId: u.id, delta: -item.costPoints, trigger: "redemption", sourceType: "redemption", sourceId: id, idempotencyKey: `redemption:${id}:${u.id}`, balanceAfter: bal, createdAt: new Date(spendAt.getTime() + 1000), isSeed: true });
      stockUsed.set(item.id, (stockUsed.get(item.id) ?? 0) + 1);
    }
    balance.set(u.id, bal);
  }
  await insertMany(ledgerRows, (c) => db.insert(t.pointsLedger).values(c));
  if (donationRows.length) await db.insert(t.donations).values(donationRows);
  if (redemptionRows.length) await db.insert(t.redemptions).values(redemptionRows);
  for (const [pid, pts] of raised) await db.update(t.communityProjects).set({ raisedPoints: pts }).where(sql`${t.communityProjects.id} = ${pid}`);
  for (const [cid, n] of stockUsed) await db.update(t.rewardsCatalog).set({ stock: sql`${t.rewardsCatalog.stock} - ${n}` }).where(sql`${t.rewardsCatalog.id} = ${cid}`);
  for (const [sid, pts] of scanPoints) await db.update(t.scans).set({ pointsAwarded: pts }).where(sql`${t.scans.id} = ${sid}`);
  if (referralPairs.length) await db.insert(t.referrals).values(referralPairs.map((p) => ({ ...p, rewardedAt: rewardedReferrals.includes(p.refereeId) ? firstCompleted.get(p.refereeId)! : null })));

  /* --- levels (from lifetime earned points), badges, streaks --- */
  const earned = new Map<string, number>();
  for (const l of ledgerRows) if (l.delta > 0) earned.set(l.userId, (earned.get(l.userId) ?? 0) + l.delta);
  const metrics = (uid: string) => ({
    scans: scans.filter((s) => s.userId === uid).length,
    hub_visits: visits.filter((v) => v.userId === uid).length,
    pickups_completed: pickups.filter((p) => p.userId === uid && p.status === "completed").length,
    kg_diverted: pickups.filter((p) => p.userId === uid && p.status === "completed").reduce((a, p) => a + (p.actualWeightKg ?? 0), 0),
    referrals: rewardedReferrals.filter((r) => referralPairs.find((p) => p.refereeId === r)?.referrerId === uid).length,
  });
  const userBadgeRows: (typeof t.userBadges.$inferInsert)[] = [];
  // The app issues a certificate with every badge and level-up, so the seed does too.
  const certRows: (typeof t.certificates.$inferInsert)[] = [];
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const certId = () => {
    const c = Array.from(crypto.randomBytes(12), (b) => alphabet[b % 32]).join("");
    return `WW-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}`;
  };
  for (const u of households) {
    const level = levelFor(earned.get(u.id) ?? 0);
    await db.update(t.users).set({ levelId: level.id, streakDays: u === demoHousehold ? 6 : Math.floor(between(0, 5)), lastActiveDate: iso(addDays(today, -1)) }).where(sql`${t.users.id} = ${u.id}`);
    for (const l of levels) if (l.minPoints > 0 && l.minPoints <= level.minPoints) certRows.push({ userId: u.id, kind: "level", title: `Reached the ${l.name} level`, verificationId: certId(), issuedAt: addDays(today, -Math.floor(between(1, 30))) });
    const m = metrics(u.id);
    for (const b of badges)
      if ((m as Record<string, number>)[b.criteria.metric] >= b.criteria.gte) {
        const at = addDays(today, -Math.floor(between(1, 30)));
        userBadgeRows.push({ userId: u.id, badgeId: b.id, awardedAt: at });
        certRows.push({ userId: u.id, kind: "badge", title: `${b.name}: ${b.description}`, verificationId: certId(), issuedAt: at });
      }
  }
  if (userBadgeRows.length) await db.insert(t.userBadges).values(userBadgeRows);
  for (let i = 0; i < certRows.length; i += 1000) await db.insert(t.certificates).values(certRows.slice(i, i + 1000));
  await db.update(t.users).set({ levelId: levels[0].id }).where(sql`${t.users.levelId} is null`);

  /* --- challenges (current week and month) --- */
  const weekStart = addDays(today, -((today.getUTCDay() + 6) % 7));
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const challenges = await db
    .insert(t.challenges)
    .values([
      { title: "Sort 10 items this week", description: "Scan 10 items with the Sorting Assistant.", period: "weekly", metric: "scans", target: 10, points: 50, startsAt: weekStart, endsAt: addDays(weekStart, 7), isSeed: true },
      { title: "Visit 2 recycling hubs this month", description: "Drop off recyclables at 2 hubs.", period: "monthly", metric: "hub_visits", target: 2, points: 80, startsAt: monthStart, endsAt: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1)), isSeed: true },
      { title: "4 on-time pickups this month", description: "Have 4 pickups completed on time.", period: "monthly", metric: "pickups_completed", target: 4, points: 100, startsAt: monthStart, endsAt: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1)), isSeed: true },
    ])
    .returning();
  const partRows: (typeof t.challengeParticipants.$inferInsert)[] = [];
  for (const c of challenges) {
    for (const u of households.filter((x) => x === demoHousehold || chance(0.4))) {
      const since = c.startsAt;
      const progress =
        c.metric === "scans" ? scans.filter((s) => s.userId === u.id && s.createdAt >= since).length
        : c.metric === "hub_visits" ? visits.filter((v) => v.userId === u.id && v.createdAt >= since).length
        : pickups.filter((p) => p.userId === u.id && p.status === "completed" && p.completedAt! >= since).length;
      partRows.push({ challengeId: c.id, userId: u.id, progress: Math.min(progress, c.target), joinedAt: since });
    }
  }
  await db.insert(t.challengeParticipants).values(partRows);

  await db.insert(t.notifications).values([
    { userId: demoHousehold.id, type: "welcome", title: "Welcome to WasteWise", body: "This account is part of the labelled demo seed data.", link: "/dashboard" },
    { userId: demoHousehold.id, type: "pickup_reminder", title: "Pickup tomorrow", body: "Your recurring pickup is scheduled for tomorrow.", link: "/schedule" },
  ]);

  return {
    areas: areas.length, hubs: hubs.length, vehicles: vehicles.length, users: users.length, pickups: pickups.length, scans: scans.length,
    hubVisits: visits.length, ledgerEntries: ledgerRows.length, badgesAwarded: userBadgeRows.length, challenges: challenges.length,
    donations: donationRows.length, redemptions: redemptionRows.length, dumpingReports: reports.length,
  };
}

/* CLI */
async function main() {
  const { loadConfig } = await import("../config.js");
  const config = loadConfig();
  const { db, pool } = createDb(config.DATABASE_URL, config.DATABASE_SSL);
  try {
    await runMigrations(db);
    if (process.argv.includes("--reset")) {
      if (config.NODE_ENV === "production") throw new Error("--reset is disabled in production");
      await reset(db);
      console.log("All tables truncated.");
    } else {
      const [{ n }] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from users`)).rows;
      if (n > 0) throw new Error(`Database already has ${n} users. Use --reset (development only) to re-seed.`);
    }
    const generated = !process.env.SEED_DEMO_PASSWORD;
    const password = process.env.SEED_DEMO_PASSWORD || crypto.randomBytes(9).toString("base64url");
    const summary = await seed(db, { password });
    console.log("Seed complete (all rows labelled is_seed = true):", summary);
    // Route history comes from the real optimizer. Skipped (with a note) if it isn't running.
    if (!process.argv.includes("--no-routes")) {
      try {
        console.log(`Planning past days with the route optimizer at ${config.ROUTE_OPTIMIZER_URL} ...`);
        console.log("Route history:", await seedPastRoutes(db, new HttpRouteOptimizer(config.ROUTE_OPTIMIZER_URL, 30_000, config.SERVICE_TOKEN), config.APP_TIMEZONE));
      } catch (e) {
        console.warn(`Skipped route history: ${(e as Error).message}. Start the route optimizer and run "npm run db:seed:routes" to add it.`);
      }
    }
    console.log("Demo logins: admin@wastewise.demo · collector@wastewise.demo · household@wastewise.demo");
    console.log(generated ? `Generated demo password (shown once, not stored): ${password}` : "Demo password: value of SEED_DEMO_PASSWORD");
  } finally {
    await pool.end();
  }
}

if (process.argv[1]?.replace(/\\/g, "/").match(/seed\/index\.(ts|js)$/)) {
  main().catch((err) => {
    const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : "";
    console.error(err instanceof Error ? `${err.message.slice(0, 300)}${cause}` : err);
    process.exit(1);
  });
}

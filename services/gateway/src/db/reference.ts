/**
 * REFERENCE DATA: configuration the app needs in every environment (not sample data).
 * ensureReferenceData() inserts anything missing on startup and never overwrites admin edits.
 */
import type { Db } from "./client.js";
import * as t from "./schema.js";

export const CITY = "New Delhi";

export const AREAS = [
  { name: "Central", centerLat: 28.6315, centerLng: 77.2167, slotCapacity: 40 },
  { name: "North", centerLat: 28.6863, centerLng: 77.2100, slotCapacity: 35 },
  { name: "South", centerLat: 28.5450, centerLng: 77.2150, slotCapacity: 40 },
  { name: "East", centerLat: 28.6250, centerLng: 77.2950, slotCapacity: 35 },
  { name: "West", centerLat: 28.6400, centerLng: 77.1050, slotCapacity: 35 },
] as const;

export const LEVELS = [
  { name: "Seedling", minPoints: 0, benefits: ["Access to the Sorting Assistant and hub check-ins"] },
  { name: "Eco-Warrior", minPoints: 250, benefits: ["5% off eco-store items", "Eco-Warrior certificate"] },
  { name: "Green Champion", minPoints: 750, benefits: ["10% off eco-store items", "Priority pickup slots", "Green Champion certificate"] },
  { name: "Zero Waste Hero", minPoints: 2000, benefits: ["15% off eco-store items", "Free bulky-waste pickup each month", "Zero Waste Hero certificate"] },
];

export const BADGES = [
  { code: "first_scan", name: "First Scan", description: "Scanned your first item with the Sorting Assistant", icon: "scan", criteria: { metric: "scans", gte: 1 } },
  { code: "sorter_25", name: "Sharp Sorter", description: "Scanned 25 items", icon: "sparkles", criteria: { metric: "scans", gte: 25 } },
  { code: "hub_hopper", name: "Hub Hopper", description: "Checked in at recycling hubs 3 times", icon: "map-pin", criteria: { metric: "hub_visits", gte: 3 } },
  { code: "reliable", name: "Reliable Recycler", description: "Completed 5 pickups on time", icon: "calendar-check", criteria: { metric: "pickups_completed", gte: 5 } },
  { code: "diverted_50", name: "50 kg Diverted", description: "Diverted 50 kg of waste from landfill", icon: "leaf", criteria: { metric: "kg_diverted", gte: 50 } },
  { code: "referrer", name: "Community Builder", description: "Referred a friend who completed a pickup", icon: "users", criteria: { metric: "referrals", gte: 1 } },
];

export const REWARD_RULES = [
  { trigger: "pickup_on_time", points: 20, dailyCap: null, description: "Pickup completed in its booked slot" },
  { trigger: "scan", points: 5, dailyCap: 10, description: "Item scanned with the Sorting Assistant (max 10 per day)" },
  { trigger: "scan_verified", points: 10, dailyCap: null, description: "Collector verified the household sorted correctly" },
  { trigger: "hub_visit", points: 15, dailyCap: 3, description: "Checked in at a recycling hub (one per hub per day, max 3 per day)" },
  { trigger: "referral", points: 50, dailyCap: null, description: "A referred friend completed their first pickup" },
  { trigger: "dumping_report_verified", points: 30, dailyCap: 5, description: "Illegal dumping report verified by an admin" },
  { trigger: "drive_joined", points: 25, dailyCap: null, description: "Attended a community clean-up drive" },
  { trigger: "challenge_completed", points: 0, dailyCap: null, description: "Completed a challenge (points come from the challenge itself)" },
] as const;

/**
 * Conversion factors. Approximate, documented averages; editable by admins via the settings table.
 * CO2e avoided per kg recycled/composted instead of landfilled. These are approximate, illustrative values in the
 * range reported by lifecycle tools such as the US EPA WARM model. They are NOT measured for Delhi; verify before quoting.
 */
export const SETTINGS = [
  { key: "co2e_kg_per_kg", value: { plastic: 1.0, paper: 2.9, glass: 0.3, metal: 4.4, organic: 0.6, other: 0 }, description: "kg CO2e avoided per kg diverted from landfill, by category (approximate, illustrative; editable)" },
  { key: "fuel_l_per_km", value: 0.4, description: "Diesel use of a loaded collection truck (litres per km)" },
  { key: "co2_kg_per_l", value: 2.68, description: "kg CO2 emitted per litre of diesel burned" },
  { key: "avg_speed_kmh", value: 18, description: "Average urban truck speed used for route time estimates" },
  { key: "service_min_per_stop", value: 4, description: "Minutes spent at each pickup stop" },
  { key: "cancel_cutoff_hours", value: 2, description: "Pickups cannot be cancelled or rescheduled within this many hours of the slot start" },
  { key: "low_confidence_threshold", value: 0.6, description: "Below this classifier confidence the user is asked to confirm the category" },
  {
    key: "alert_thresholds",
    value: { slotFullPct: 85, reportAgeHours: 48, lowStock: 5, missedRatePct: 10, missedMinPickups: 20, idleHubDays: 30, lowConfidencePct: 50, lowConfidenceMinScans: 20 },
    description: "When the admin dashboard raises alerts (slot % booked, report age, reward stock, missed-pickup %, idle hub days, low-confidence scan %)",
  },
  { key: "slot_start_hours", value: { morning: 8, afternoon: 13, evening: 17 }, description: "Local start hour of each pickup slot" },
];

/**
 * Sorting guide shown by the Sorting Assistant. Bins follow Delhi's three-way segregation under the
 * Solid Waste Management Rules 2016: green = wet/biodegradable, blue = dry/recyclable, black/red = reject
 * and domestic hazardous. Stored in the settings table so the city can edit it.
 */
export const SORTING_GUIDE = {
  plastic: {
    label: "Plastic",
    bin: { name: "Blue bin (dry waste)", color: "blue" },
    tips: ["Rinse food and drink containers", "Squash bottles and put the caps back on", "Keep plastic bags together in one bag"],
    examples: ["PET bottles", "Shampoo and detergent bottles", "Food tubs", "Milk pouches", "Carry bags"],
    avoid: ["Plastic soiled with food or oil", "Cling film with food stuck to it"],
  },
  paper: {
    label: "Paper & cardboard",
    bin: { name: "Blue bin (dry waste)", color: "blue" },
    tips: ["Keep it dry", "Flatten boxes", "Remove tape and plastic windows where you can"],
    examples: ["Newspapers", "Cardboard boxes", "Office paper", "Paper bags", "Egg cartons"],
    avoid: ["Used tissues and napkins (wet waste)", "Greasy pizza boxes", "Wax-coated paper cups"],
  },
  glass: {
    label: "Glass",
    bin: { name: "Blue bin (dry waste)", color: "blue" },
    tips: ["Empty and rinse", "Wrap broken glass in paper and label it for the collector's safety"],
    examples: ["Bottles", "Jars", "Glass containers"],
    avoid: ["Mirrors, window glass and light bulbs (give to a hub)", "Ceramics"],
  },
  metal: {
    label: "Metal",
    bin: { name: "Blue bin (dry waste)", color: "blue" },
    tips: ["Rinse cans", "Squash cans to save space", "Clean aluminium foil can be recycled"],
    examples: ["Drink cans", "Food tins", "Foil trays", "Old utensils", "Bottle caps"],
    avoid: ["Aerosol cans that are not empty", "Batteries (hazardous: take to a hub)"],
  },
  organic: {
    label: "Organic (wet waste)",
    bin: { name: "Green bin (wet waste)", color: "green" },
    tips: ["Drain liquids first", "Use paper or compostable liners, not plastic", "Compost at home if you can"],
    examples: ["Vegetable and fruit peels", "Leftover food", "Tea leaves and coffee grounds", "Flowers and garden waste", "Eggshells"],
    avoid: ["Plastic packaging", "Diapers and sanitary waste"],
  },
  other: {
    label: "Other / non-recyclable",
    bin: { name: "Black bin (reject) or red bin (hazardous)", color: "black" },
    tips: [
      "Wrap sanitary waste in newspaper and mark it",
      "Batteries, e-waste, medicines and paint are hazardous: take them to a hub that accepts them",
      "Clothes and shoes in good condition can be donated",
    ],
    examples: ["Diapers and sanitary pads", "Chip and biscuit wrappers", "Thermocol", "Broken toys", "Batteries", "Old clothes and shoes"],
    avoid: ["Mixing hazardous items with dry or wet waste"],
  },
} as const;

type Trigger = (typeof t.rewardTrigger.enumValues)[number];

/** Idempotent: inserts missing rows only, so values an admin has edited are kept. */
export async function ensureReferenceData(db: Db) {
  await db
    .insert(t.settings)
    .values([...SETTINGS, { key: "sorting_guide", value: SORTING_GUIDE, description: "Bin, tips and examples per waste category (Sorting Assistant)" }])
    .onConflictDoNothing();
  await db.insert(t.areas).values(AREAS.map((a) => ({ ...a, city: CITY }))).onConflictDoNothing();
  await db.insert(t.levels).values(LEVELS).onConflictDoNothing();
  await db.insert(t.badges).values(BADGES).onConflictDoNothing();
  await db
    .insert(t.rewardRules)
    .values(REWARD_RULES.map((r) => ({ ...r, trigger: r.trigger as Trigger })))
    .onConflictDoNothing();
}

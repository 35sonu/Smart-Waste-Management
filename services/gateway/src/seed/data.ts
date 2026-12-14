/**
 * SEED DATA: a sample New Delhi setup for demos and development.
 * Every row inserted from here is flagged `is_seed = true` where the table has that column.
 * Locations are real neighbourhoods. Hub names, phone numbers and people are fictional.
 */

export const CITY = "New Delhi";

export const AREAS = [
  { name: "Central", centerLat: 28.6315, centerLng: 77.2167, slotCapacity: 40 },
  { name: "North", centerLat: 28.6863, centerLng: 77.2100, slotCapacity: 35 },
  { name: "South", centerLat: 28.5450, centerLng: 77.2150, slotCapacity: 40 },
  { name: "East", centerLat: 28.6250, centerLng: 77.2950, slotCapacity: 35 },
  { name: "West", centerLat: 28.6400, centerLng: 77.1050, slotCapacity: 35 },
] as const;

/** One depot per area (collection trucks start and end here). */
export const DEPOTS: Record<string, [number, number]> = {
  Central: [28.6400, 77.2310],
  North: [28.7041, 77.2000],
  South: [28.5355, 77.2780],
  East: [28.6235, 77.3100],
  West: [28.6550, 77.0900],
};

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
  { key: "slot_start_hours", value: { morning: 8, afternoon: 13, evening: 17 }, description: "Local start hour of each pickup slot" },
];

const H = (open: string, close: string, days = [1, 2, 3, 4, 5, 6]) => days.map((day) => ({ day, open, close }));

export const HUBS = [
  { name: "Okhla Material Recovery Facility", area: "South", address: "Okhla Industrial Area Phase II", lat: 28.5355, lng: 77.2780, phone: "+91 11 4000 1001", hours: H("08:00", "18:00"), materials: ["plastic", "paper", "glass", "metal"] },
  { name: "Ghazipur Compost Unit", area: "East", address: "Ghazipur, near the mandi", lat: 28.6235, lng: 77.3260, phone: "+91 11 4000 1002", hours: H("06:00", "14:00", [0, 1, 2, 3, 4, 5, 6]), materials: ["organic"] },
  { name: "Karol Bagh Kabadi Exchange", area: "Central", address: "Ajmal Khan Road, Karol Bagh", lat: 28.6519, lng: 77.1909, phone: "+91 11 4000 1003", hours: H("10:00", "20:00"), materials: ["paper", "metal", "plastic"] },
  { name: "Nehru Place E-waste & Reject Centre", area: "South", address: "Nehru Place", lat: 28.5494, lng: 77.2510, phone: "+91 11 4000 1004", hours: H("10:00", "19:00"), materials: ["other", "metal"] },
  { name: "Dwarka Glass Bank", area: "West", address: "Sector 6, Dwarka", lat: 28.5900, lng: 77.0600, phone: "+91 11 4000 1005", hours: H("09:00", "17:00"), materials: ["glass"] },
  { name: "Rohini Green Point", area: "North", address: "Sector 9, Rohini", lat: 28.7160, lng: 77.1140, phone: "+91 11 4000 1006", hours: H("08:00", "16:00"), materials: ["plastic", "paper", "organic"] },
  { name: "Connaught Place Drop-off", area: "Central", address: "Inner Circle, Connaught Place", lat: 28.6328, lng: 77.2197, phone: "+91 11 4000 1007", hours: H("09:00", "21:00", [0, 1, 2, 3, 4, 5, 6]), materials: ["plastic", "paper", "glass", "metal"] },
  { name: "Laxmi Nagar Recycling Kiosk", area: "East", address: "Vikas Marg, Laxmi Nagar", lat: 28.6304, lng: 77.2777, phone: "+91 11 4000 1008", hours: H("10:00", "18:00"), materials: ["plastic", "metal"] },
  { name: "Rajouri Garden Eco Hub", area: "West", address: "Main Market, Rajouri Garden", lat: 28.6492, lng: 77.1226, phone: "+91 11 4000 1009", hours: H("09:00", "19:00"), materials: ["paper", "plastic", "glass"] },
  { name: "Civil Lines Community Compost", area: "North", address: "Raj Niwas Marg, Civil Lines", lat: 28.6811, lng: 77.2228, phone: "+91 11 4000 1010", hours: H("07:00", "12:00", [0, 6]), materials: ["organic"] },
];

export const CATALOG = [
  { title: "₹100 off at GreenKart eco-store", partner: "GreenKart (demo partner)", description: "Coupon for reusable bottles, bags and kitchenware.", kind: "eco_store", costPoints: 300, stock: 50, days: 90, minLevel: null },
  { title: "Free metro day pass", partner: "City transit (demo)", description: "One-day pass for public transport.", kind: "coupon", costPoints: 400, stock: 30, days: 60, minLevel: null },
  { title: "10% off at Organic Basket", partner: "Organic Basket (demo partner)", description: "Discount on organic groceries.", kind: "discount", costPoints: 250, stock: 80, days: 120, minLevel: null },
  { title: "Home compost starter kit", partner: "WasteWise", description: "Bin, starter culture and a how-to guide.", kind: "eco_store", costPoints: 900, stock: 15, days: 180, minLevel: "Eco-Warrior" },
  { title: "Plant a tree in your name", partner: "Green Delhi Trust (demo)", description: "A native sapling planted and geo-tagged.", kind: "coupon", costPoints: 600, stock: 100, days: 365, minLevel: null },
  { title: "Bulky-waste pickup voucher", partner: "WasteWise", description: "One free pickup for furniture or appliances.", kind: "coupon", costPoints: 1200, stock: 10, days: 180, minLevel: "Green Champion" },
];

export const PROJECTS = [
  { title: "1,000 trees for Yamuna floodplains", description: "Every 20 points plants a native sapling along the Yamuna.", goalPoints: 20000 },
  { title: "Compost bins for 50 schools", description: "Help government schools start composting their canteen waste.", goalPoints: 15000 },
];

export const FIRST_NAMES = ["Aarav", "Vivaan", "Aditya", "Ananya", "Diya", "Ishaan", "Kavya", "Meera", "Rohan", "Saanvi", "Arjun", "Priya", "Neha", "Rahul", "Simran", "Kabir", "Tara", "Nikhil", "Pooja", "Varun", "Zoya", "Imran", "Fatima", "Harpreet", "Gurleen", "Sneha", "Karan", "Aisha", "Dev", "Riya"];
export const LAST_NAMES = ["Sharma", "Verma", "Gupta", "Singh", "Khan", "Mehta", "Kapoor", "Malhotra", "Bansal", "Chopra", "Joshi", "Agarwal", "Iyer", "Das", "Bhatia"];
export const STREETS = ["Main Road", "Market Lane", "Gali No. 4", "Ring Road", "Park Street", "Block C", "Sector Road", "Metro Lane"];

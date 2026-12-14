/**
 * SEED DATA: a sample New Delhi setup for demos and development.
 * Every row inserted from here is flagged `is_seed = true` where the table has that column.
 * Locations are real neighbourhoods. Hub names, phone numbers and people are fictional.
 */

export { AREAS, BADGES, CITY, LEVELS, REWARD_RULES, SETTINGS } from "../db/reference.js";

/** One depot per area (collection trucks start and end here). */
export const DEPOTS: Record<string, [number, number]> = {
  Central: [28.6400, 77.2310],
  North: [28.7041, 77.2000],
  South: [28.5355, 77.2780],
  East: [28.6235, 77.3100],
  West: [28.6550, 77.0900],
};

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

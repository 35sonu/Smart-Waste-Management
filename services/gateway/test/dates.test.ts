import { describe, expect, it } from "vitest";
import { addDays, addMonths, todayIn, zonedInstant } from "../src/lib/dates.js";
import { occurrences, slotIsOpen, type SlotRules } from "../src/services/scheduling.js";

const rules: SlotRules = { timezone: "Asia/Kolkata", startHours: { morning: 8, afternoon: 13, evening: 17 }, cutoffHours: 2 };

describe("date helpers", () => {
  it("adds days and months across boundaries", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
  });

  it("knows the local date and slot start instants in India (UTC+5:30)", () => {
    expect(todayIn("Asia/Kolkata", new Date("2026-12-15T19:00:00Z"))).toBe("2026-12-16");
    expect(zonedInstant("2026-12-16", 8, "Asia/Kolkata").toISOString()).toBe("2026-12-16T02:30:00.000Z");
  });
});

describe("slot rules", () => {
  it("closes a slot 2 hours before it starts", () => {
    // Morning on 16 Dec starts 02:30Z; cutoff is 00:30Z.
    expect(slotIsOpen("2026-12-16", "morning", rules, new Date("2026-12-16T00:29:00Z"))).toBe(true);
    expect(slotIsOpen("2026-12-16", "morning", rules, new Date("2026-12-16T00:31:00Z"))).toBe(false);
    expect(slotIsOpen("2026-12-16", "evening", rules, new Date("2026-12-16T00:31:00Z"))).toBe(true);
  });
});

describe("occurrences", () => {
  it("weekly, biweekly and monthly (keeping the day of month)", () => {
    expect(occurrences({ startDate: "2026-12-01", frequency: "weekly" }, "2026-12-01", "2026-12-22")).toEqual(["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22"]);
    expect(occurrences({ startDate: "2026-12-01", frequency: "biweekly" }, "2026-12-10", "2027-01-15")).toEqual(["2026-12-15", "2026-12-29", "2027-01-12"]);
    expect(occurrences({ startDate: "2026-10-31", frequency: "monthly" }, "2026-10-01", "2027-01-31")).toEqual(["2026-10-31", "2026-11-30", "2026-12-31", "2027-01-31"]);
  });
  it("stops at the end date", () => {
    expect(occurrences({ startDate: "2026-12-01", endDate: "2026-12-10", frequency: "weekly" }, "2026-12-01", "2027-01-31")).toEqual(["2026-12-01", "2026-12-08"]);
  });
});

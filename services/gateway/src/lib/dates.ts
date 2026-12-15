/** Date helpers. Dates are ISO "YYYY-MM-DD" strings (Postgres `date`); times are in the app's timezone. */

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** Adds days to an ISO date (calendar arithmetic in UTC, so no DST surprises). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return isoDate(d);
}

/** Adds calendar months, clamping the day (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(date: string, months: number, dayOfMonth = Number(date.slice(8, 10))): string {
  const [y, m] = date.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(dayOfMonth, lastDay));
  return isoDate(first);
}

/** Today's date in a timezone, e.g. "2026-12-15" in Asia/Kolkata. */
export function todayIn(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Minutes the timezone is ahead of UTC at a given instant. */
function offsetMinutes(timezone: string, at: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** The instant a local wall-clock time happens, e.g. 08:00 on 2026-12-16 in Asia/Kolkata. */
export function zonedInstant(date: string, hour: number, timezone: string): Date {
  const guess = new Date(`${date}T${String(hour).padStart(2, "0")}:00:00Z`);
  return new Date(guess.getTime() - offsetMinutes(timezone, guess) * 60_000);
}

export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

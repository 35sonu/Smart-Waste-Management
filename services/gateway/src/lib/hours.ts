/** Opening hours: one entry per open weekday (0 = Sunday), "HH:MM" local times; closing may not pass midnight. */
export type Hours = { day: number; open: string; close: string }[];

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/** Weekday and minutes since midnight in a timezone. */
export function localClock(timezone: string, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { day, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

export function isOpen(hours: Hours, timezone: string, now = new Date()): boolean {
  const { day, minutes } = localClock(timezone, now);
  return hours.some((h) => h.day === day && toMin(h.open) <= minutes && minutes < toMin(h.close));
}

/** Today's hours ("09:00–18:00") or null when closed all day. */
export function todaysHours(hours: Hours, timezone: string, now = new Date()): string | null {
  const { day } = localClock(timezone, now);
  const h = hours.find((x) => x.day === day);
  return h ? `${h.open}–${h.close}` : null;
}

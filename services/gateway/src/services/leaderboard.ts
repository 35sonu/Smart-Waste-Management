import { sql } from "drizzle-orm";
import type { Db } from "../db/client.js";

export type Period = "weekly" | "monthly" | "all";

/** "Asha Verma" -> "Asha V." on public boards. */
export const publicName = (name: string) => {
  const [first, ...rest] = name.trim().split(/\s+/);
  return rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first;
};

/**
 * Households ranked by points earned (spending excluded) since the start of the local week or month.
 * Returns the top `limit`, the given user's own rank wherever they are, and the number of households with points.
 */
export async function leaderboard(db: Db, opts: { timezone: string; period: Period; areaId?: string; userId?: string; limit?: number }) {
  const { timezone: tz, period, areaId, userId, limit = 20 } = opts;
  const since =
    period === "all" ? sql`'-infinity'::timestamptz` : sql`(date_trunc(${period === "weekly" ? "week" : "month"}, now() at time zone ${tz}) at time zone ${tz})`;
  const { rows } = await db.execute<{ id: string; name: string; area: string | null; level: string | null; points: number; rank: number; total: number }>(sql`
    with totals as (
      select u.id, u.name, a.name as area, l.name as level,
             coalesce(sum(p.delta) filter (where p.delta > 0 and p.trigger not in ('redemption', 'donation') and p.created_at >= ${since}), 0)::int as points
      from users u
      left join points_ledger p on p.user_id = u.id
      left join areas a on a.id = u.area_id
      left join levels l on l.id = u.level_id
      where u.role = 'household' and u.is_active ${areaId ? sql`and u.area_id = ${areaId}` : sql``}
      group by u.id, a.name, l.name
    ), ranked as (
      select *, rank() over (order by points desc)::int as rank, count(*) over ()::int as total from totals where points > 0
    )
    select * from ranked where rank <= ${limit} ${userId ? sql`or id = ${userId}` : sql``}
    order by points desc, name`);
  const me = userId ? rows.find((r) => r.id === userId) : undefined;
  return {
    entries: rows
      .filter((r) => r.rank <= limit)
      .slice(0, limit)
      .map((r) => ({ rank: r.rank, name: publicName(r.name), area: r.area, level: r.level, points: r.points, isYou: r.id === userId })),
    you: me ? { rank: me.rank, points: me.points } : null,
    participants: rows[0]?.total ?? 0,
  };
}

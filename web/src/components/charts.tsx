import { useEffect, useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";

/**
 * Chart palette (validated for colour-blind separation in light and dark): categorical slots in fixed order,
 * one status colour for "missed", a one-hue sequential ramp for density. Light mode's orange and aqua sit below
 * 3:1 contrast, so every chart also has a table view.
 */
const PALETTE = {
  light: {
    series: ["#257de0", "#f47230", "#00b894"],
    critical: "#dc3c3d",
    grid: "#e7e7e7",
    axis: "#c2c2c2",
    ink: "#191919",
    ink2: "#666666",
    surface: "#ffffff",
    seq: ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"],
  },
  dark: {
    series: ["#338ced", "#e76624", "#00a888"],
    critical: "#dc3c3d",
    grid: "#303030",
    axis: "#474747",
    ink: "#efefef",
    ink2: "#9c9c9c",
    surface: "#0f172a",
    seq: ["#0e3d7e", "#0f4a96", "#1757ac", "#1b64be", "#2370cd", "#338ced", "#6aabf1"],
  },
};
export type Palette = (typeof PALETTE)["light"];

/** Follows the `dark` class on <html>, so charts recolour when the theme is toggled. */
export function usePalette(): Palette {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(document.documentElement.classList.contains("dark")));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  return dark ? PALETTE.dark : PALETTE.light;
}

export interface Series {
  key: string;
  label: string;
  /** A categorical slot (0-2) or the status colour for bad outcomes. */
  color: number | "critical";
}
const colorOf = (p: Palette, s: Series) => (s.color === "critical" ? p.critical : p.series[s.color]);

const nf = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
export const fmt = (v: number) => nf.format(v);
/** "2026-12-14" -> "14 Dec". */
export const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export function Legend({ series }: { series: Series[] }) {
  const p = usePalette();
  if (series.length < 2) return null;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: colorOf(p, s) }} aria-hidden />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

/** Card with a chart, and a table view of the same numbers (for screen readers, low contrast or exact values). */
export function ChartCard({
  title,
  subtitle,
  columns,
  rows,
  series,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  columns: { key: string; label: string; format?: (v: unknown) => string }[];
  rows: Record<string, unknown>[];
  series?: Series[];
  children: ReactNode;
  footer?: ReactNode;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const empty = rows.length === 0;
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{title}</h3>
          {subtitle && <p className="text-xs text-slate-600 dark:text-slate-400">{subtitle}</p>}
        </div>
        <div
          className="flex rounded-lg border border-slate-200 p-0.5 text-xs dark:border-slate-700"
          role="tablist"
          aria-label={`${title} view`}
        >
          {(["chart", "table"] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={`rounded-md px-2 py-0.5 capitalize ${view === v ? "bg-slate-100 font-medium dark:bg-slate-800" : "text-slate-600 dark:text-slate-400"}`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {empty ? (
        <p className="py-10 text-center text-sm text-slate-600 dark:text-slate-400">No data for this period.</p>
      ) : view === "chart" ? (
        <>
          {series && (
            <div className="mb-2">
              <Legend series={series} />
            </div>
          )}
          <div className="h-56">{children}</div>
        </>
      ) : (
        <div className="max-h-56 overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white text-left text-xs text-slate-600 dark:text-slate-400 dark:bg-slate-900">
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className="py-1 pr-3 font-medium">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
              {rows.map((r, i) => (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c.key} className="py-1 pr-3">
                      {c.format
                        ? c.format(r[c.key])
                        : typeof r[c.key] === "number"
                          ? fmt(r[c.key] as number)
                          : String(r[c.key] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {footer && <div className="mt-3 text-xs text-slate-600 dark:text-slate-400">{footer}</div>}
    </section>
  );
}

function TooltipBox({
  active,
  payload,
  label,
  labelFormat,
  unit,
}: TooltipContentProps<number, string> & { labelFormat?: (l: string) => string; unit?: string }) {
  const p = usePalette();
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md dark:border-slate-700 dark:bg-slate-900">
      <p className="mb-1 font-medium">{labelFormat ? labelFormat(String(label)) : label}</p>
      {payload.map((e) => (
        <p key={String(e.dataKey)} className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span className="h-2 w-2 rounded-sm" style={{ background: e.color ?? p.series[0] }} aria-hidden />
          {e.name}:{" "}
          <span className="font-medium text-slate-900 tabular-nums dark:text-slate-100">
            {fmt(Number(e.value))}
            {unit ? ` ${unit}` : ""}
          </span>
        </p>
      ))}
    </div>
  );
}

const axisProps = (p: Palette) => ({
  tick: { fill: p.ink2, fontSize: 11 },
  tickLine: false,
  axisLine: { stroke: p.axis },
});

/** Stacked columns over time (or any category). The top segment gets the rounded end; segments are split by a 2px surface gap. */
export function StackedBars({
  data,
  x,
  series,
  xFormat = shortDate,
  unit,
}: {
  data: Record<string, unknown>[];
  x: string;
  series: Series[];
  xFormat?: (v: string) => string;
  unit?: string;
}) {
  const p = usePalette();
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -16 }} barCategoryGap="20%">
        <CartesianGrid vertical={false} stroke={p.grid} />
        <XAxis dataKey={x} tickFormatter={xFormat} {...axisProps(p)} minTickGap={16} />
        <YAxis allowDecimals={false} {...axisProps(p)} axisLine={false} width={44} />
        <Tooltip
          cursor={{ fill: p.grid, opacity: 0.5 }}
          content={(props) => (
            <TooltipBox {...(props as TooltipContentProps<number, string>)} labelFormat={xFormat} unit={unit} />
          )}
        />
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            stackId="a"
            fill={colorOf(p, s)}
            stroke={p.surface}
            strokeWidth={series.length > 1 ? 1 : 0}
            radius={i === series.length - 1 ? [4, 4, 0, 0] : 0}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Lines on one shared axis (never two y-scales). */
export function Lines({
  data,
  x,
  series,
  xFormat = shortDate,
  unit,
}: {
  data: Record<string, unknown>[];
  x: string;
  series: Series[];
  xFormat?: (v: string) => string;
  unit?: string;
}) {
  const p = usePalette();
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
        <CartesianGrid vertical={false} stroke={p.grid} />
        <XAxis dataKey={x} tickFormatter={xFormat} {...axisProps(p)} minTickGap={16} />
        <YAxis {...axisProps(p)} axisLine={false} width={44} />
        <Tooltip
          cursor={{ stroke: p.axis }}
          content={(props) => (
            <TooltipBox {...(props as TooltipContentProps<number, string>)} labelFormat={xFormat} unit={unit} />
          )}
        />
        {series.map((s) => (
          <Line
            key={s.key}
            dataKey={s.key}
            name={s.label}
            type="monotone"
            stroke={colorOf(p, s)}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, stroke: p.surface, strokeWidth: 2 }}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Horizontal bars, sorted largest first, with the value at the tip. One series, so no legend. */
export function HBars({
  data,
  label,
  value,
  unit,
}: {
  data: Record<string, unknown>[];
  label: string;
  value: string;
  unit?: string;
}) {
  const p = usePalette();
  const sorted = [...data].sort((a, b) => Number(b[value]) - Number(a[value]));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={sorted} layout="vertical" margin={{ top: 0, right: 48, bottom: 0, left: 0 }} barCategoryGap="25%">
        <XAxis type="number" hide />
        <YAxis type="category" dataKey={label} {...axisProps(p)} axisLine={false} width={84} />
        <Tooltip
          cursor={{ fill: p.grid, opacity: 0.5 }}
          content={(props) => <TooltipBox {...(props as TooltipContentProps<number, string>)} unit={unit} />}
        />
        <Bar dataKey={value} name={unit ?? value} fill={p.series[0]} radius={[0, 4, 4, 0]} isAnimationActive={false}>
          <LabelList
            dataKey={value}
            position="right"
            formatter={(v: unknown) => `${fmt(Number(v))}${unit ? ` ${unit}` : ""}`}
            style={{ fill: p.ink2, fontSize: 11 }}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Headline number with an optional change vs the previous period. Up isn't always good, so the caller says which way is better. */
export function StatTile({
  label,
  value,
  sub,
  delta,
  goodWhen = "up",
}: {
  label: string;
  value: string;
  sub?: string;
  delta?: { current: number; previous: number } | null;
  goodWhen?: "up" | "down";
}) {
  let change: ReactNode = null;
  if (delta && delta.previous > 0) {
    const pct = ((delta.current - delta.previous) / delta.previous) * 100;
    const good = goodWhen === "up" ? pct >= 0 : pct <= 0;
    change = (
      <span className={good ? "text-[#006c10] dark:text-[#53c556]" : "text-red-700 dark:text-red-400"}>
        {pct >= 0 ? "▲" : "▼"} {fmt(Math.abs(pct))}% vs previous period
      </span>
    );
  }
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <p className="text-xs text-slate-600 dark:text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
      {(sub || change) && (
        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
          {change}
          {change && sub ? " · " : ""}
          {sub}
        </p>
      )}
    </div>
  );
}

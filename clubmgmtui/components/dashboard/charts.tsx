"use client";

import { formatPaise } from "@snooker/billing-engine";
import { Table2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";

/**
 * Small SVG charts in one style: thin columns with a 2px surface gap between stacked parts,
 * 2px lines, hairline grid, one axis. Every chart has a "View table" with the exact numbers.
 */

export const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)"] as const;

/** ₹1,25,000 on an axis: compact past ten thousand rupees (₹10K, ₹1.2L). */
export function axisRupees(paise: number) {
  const r = paise / 100;
  if (Math.abs(r) >= 100_000) return `₹${(r / 100_000).toFixed(r % 100_000 === 0 ? 0 : 1)}L`;
  if (Math.abs(r) >= 10_000) return `₹${Math.round(r / 1000)}K`;
  return `₹${Math.round(r).toLocaleString("en-IN")}`;
}

/** Draw at the real pixel width, so 11px text stays 11px in a half-width card. */
function useWidth(initial = 640) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceMax(v: number, floor: number) {
  if (v <= floor) return floor;
  const pow = 10 ** Math.floor(Math.log10(v));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * pow >= v)! * pow;
  return step;
}

export interface Series {
  key: string;
  label: string;
}

export interface ChartPoint {
  label: string;
  /** Short label for the x axis (shown on a few points only). */
  tick?: string;
  values: Record<string, number>;
  /** Optional line values drawn over the columns. */
  lines?: Record<string, number | null>;
}

/** A legend: swatch + label in text colour, always shown for two or more series. */
export function Legend({ items }: { items: { label: string; color: string; line?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          {i.line ? (
            <span className="inline-block h-0.5 w-4 rounded" style={{ background: i.color }} />
          ) : (
            <span className="inline-block size-2.5 rounded-sm" style={{ background: i.color }} />
          )}
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * Stacked columns (one per point) with optional lines over them. Hover or tap a column for
 * its numbers.
 */
export function ColumnChart({
  points,
  series,
  lines = [],
  format = formatPaise,
  axis = axisRupees,
  height = 180,
  title,
  minScale = 10_000,
}: {
  points: ChartPoint[];
  series: Series[];
  lines?: { key: string; label: string; color: string; dashed?: boolean }[];
  format?: (n: number) => string;
  axis?: (n: number) => string;
  height?: number;
  title: string;
  /** The axis never goes below this (₹100 for money), so an empty chart is not "₹0 ₹0 ₹0". */
  minScale?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, W] = useWidth();
  const left = 44;
  const bottom = 20;
  const top = 8;
  const plotH = height - bottom - top;
  const totals = points.map((p) =>
    series.reduce((s, x) => s + Math.max(0, p.values[x.key] ?? 0), 0),
  );
  const lineMax = Math.max(0, ...points.flatMap((p) => lines.map((l) => p.lines?.[l.key] ?? 0)));
  const max = niceMax(Math.max(...totals, lineMax), minScale);
  const band = (W - left) / Math.max(1, points.length);
  const barW = Math.min(24, band * 0.7);
  const y = (v: number) => top + plotH - (v / max) * plotH;
  const tickEvery = Math.ceil(points.length / Math.max(2, Math.floor(W / 70)));
  const h = hover !== null ? points[hover] : null;

  return (
    <div className="grid gap-2" ref={ref}>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        className="h-auto w-full touch-pan-y"
        role="img"
        aria-label={title}
        onMouseLeave={() => setHover(null)}
      >
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line
              x1={left}
              x2={W}
              y1={y(max * f)}
              y2={y(max * f)}
              stroke="var(--chart-grid)"
              strokeWidth={1}
            />
            <text
              x={left - 6}
              y={y(max * f) + 4}
              textAnchor="end"
              fontSize={11}
              fill="var(--muted-foreground)"
            >
              {axis(max * f)}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          const cx = left + band * i + band / 2;
          let acc = 0;
          return (
            <g key={p.label} opacity={hover === null || hover === i ? 1 : 0.55}>
              {series.map((s, si) => {
                const v = Math.max(0, p.values[s.key] ?? 0);
                if (!v) return null;
                const y1 = y(acc + v);
                const y0 = y(acc);
                acc += v;
                const isTop = series.slice(si + 1).every((n) => !(p.values[n.key] ?? 0));
                const hgt = Math.max(0, y0 - y1 - (acc - v > 0 ? 2 : 0));
                return (
                  <rect
                    key={s.key}
                    x={cx - barW / 2}
                    y={y1}
                    width={barW}
                    height={hgt}
                    rx={isTop ? Math.min(4, hgt / 2) : 0}
                    fill={SERIES[si % SERIES.length]}
                  />
                );
              })}
              {i % tickEvery === 0 && (
                <text
                  x={cx}
                  y={height - 5}
                  textAnchor="middle"
                  fontSize={11}
                  fill="var(--muted-foreground)"
                >
                  {p.tick ?? p.label}
                </text>
              )}
              <rect
                x={left + band * i}
                y={0}
                width={band}
                height={height - bottom}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onClick={() => setHover(hover === i ? null : i)}
              />
            </g>
          );
        })}
        {lines.map((l) => {
          const pts = points
            .map((p, i) => ({ x: left + band * i + band / 2, v: p.lines?.[l.key] }))
            .filter((q): q is { x: number; v: number } => q.v !== null && q.v !== undefined);
          if (pts.length < 2) return null;
          return (
            <polyline
              key={l.key}
              points={pts.map((q) => `${q.x},${y(q.v)}`).join(" ")}
              fill="none"
              stroke={l.color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={l.dashed ? "4 4" : undefined}
              pointerEvents="none"
            />
          );
        })}
      </svg>
      <div className="min-h-5 text-xs" aria-live="polite">
        {h ? (
          <span>
            <b>{h.label}</b>
            {series.map((s) => ` · ${s.label} ${format(h.values[s.key] ?? 0)}`)}
            {lines.map((l) =>
              h.lines?.[l.key] !== null && h.lines?.[l.key] !== undefined
                ? ` · ${l.label} ${format(h.lines[l.key]!)}`
                : "",
            )}
          </span>
        ) : (
          <span className="text-muted-foreground">Tap a column for its numbers</span>
        )}
      </div>
      {(series.length > 1 || lines.length > 0) && (
        <Legend
          items={[
            ...series.map((s, i) => ({ label: s.label, color: SERIES[i % SERIES.length] })),
            ...lines.map((l) => ({ label: l.label, color: l.color, line: true })),
          ]}
        />
      )}
    </div>
  );
}

/** A single line over time (for example outstanding credit), with an end label. */
export function LineChart({
  points,
  title,
  format = formatPaise,
  axis = axisRupees,
  height = 160,
  minScale = 10_000,
}: {
  points: { label: string; tick?: string; value: number }[];
  title: string;
  format?: (n: number) => string;
  axis?: (n: number) => string;
  height?: number;
  minScale?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId();
  const [ref, W] = useWidth();
  const left = 44;
  const right = 8;
  const bottom = 20;
  const top = 10;
  const plotH = height - bottom - top;
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)), minScale);
  const step = (W - left - right) / Math.max(1, points.length - 1);
  const x = (i: number) => left + step * i;
  const y = (v: number) => top + plotH - (Math.max(0, v) / max) * plotH;
  const tickEvery = Math.ceil(points.length / Math.max(2, Math.floor(W / 80)));
  const h = hover !== null ? points[hover] : points.at(-1);
  if (!points.length) return <div ref={ref} />;
  const path = points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ");
  return (
    <div className="grid gap-2" ref={ref}>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-label={title}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--series-1)" stopOpacity={0.12} />
            <stop offset="1" stopColor="var(--series-1)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line
              x1={left}
              x2={W - right}
              y1={y(max * f)}
              y2={y(max * f)}
              stroke="var(--chart-grid)"
              strokeWidth={1}
            />
            <text
              x={left - 6}
              y={y(max * f) + 4}
              textAnchor="end"
              fontSize={11}
              fill="var(--muted-foreground)"
            >
              {axis(max * f)}
            </text>
          </g>
        ))}
        <polygon
          points={`${x(0)},${y(0)} ${path} ${x(points.length - 1)},${y(0)}`}
          fill={`url(#${gid})`}
        />
        <polyline
          points={path}
          fill="none"
          stroke="var(--series-1)"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {points.map((p, i) => (
          <g key={p.label}>
            {i % tickEvery === 0 && (
              <text
                x={x(i)}
                y={height - 5}
                textAnchor="middle"
                fontSize={11}
                fill="var(--muted-foreground)"
              >
                {p.tick ?? p.label}
              </text>
            )}
            <rect
              x={x(i) - step / 2}
              y={0}
              width={Math.max(step, 6)}
              height={height - bottom}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onClick={() => setHover(i)}
            />
          </g>
        ))}
        {hover !== null && (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1={top}
            y2={top + plotH}
            stroke="var(--muted-foreground)"
            strokeWidth={1}
          />
        )}
        <circle
          cx={x(hover ?? points.length - 1)}
          cy={y((h ?? points.at(-1)!).value)}
          r={4}
          fill="var(--series-1)"
          stroke="var(--card)"
          strokeWidth={2}
        />
      </svg>
      <p className="text-xs" aria-live="polite">
        <b>{h?.label}</b> · {format(h?.value ?? 0)}
      </p>
    </div>
  );
}

/** Weekday × hour heat map, one hue light→dark by percent used. */
export function HeatMap({
  rows,
}: {
  rows: { name: string; hours: { hour: number; minutes: number; percent: number | null }[] }[];
}) {
  const max = Math.max(1, ...rows.flatMap((r) => r.hours.map((h) => h.percent ?? 0)));
  return (
    <div className="overflow-x-auto">
      <table
        className="w-full border-separate border-spacing-0.5 text-[10px]"
        aria-label="Play by weekday and hour"
      >
        <thead>
          <tr>
            <th />
            {rows[0]?.hours.map((h) => (
              <th key={h.hour} className="font-normal text-muted-foreground">
                {h.hour % 3 === 0 ? h.hour : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <th className="pr-1 text-left font-normal text-muted-foreground">{r.name}</th>
              {r.hours.map((h) => (
                <td
                  key={h.hour}
                  title={`${r.name} ${h.hour}:00 · ${h.minutes} min played · ${h.percent ?? 0}% of table time`}
                  className="h-5 min-w-3 rounded-sm"
                  style={{
                    background: h.minutes
                      ? `color-mix(in oklab, var(--series-1) ${Math.round(15 + 85 * ((h.percent ?? 0) / max))}%, var(--card))`
                      : "var(--muted)",
                  }}
                />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted-foreground">
        Darker = more of the tables in use. Hover a cell for minutes.
      </p>
    </div>
  );
}

/** "View table": the exact numbers behind a chart. */
export function ChartFrame({
  title,
  subtitle,
  chart,
  table,
  className,
  action,
}: {
  title: string;
  subtitle?: string;
  chart: React.ReactNode;
  table: { head: string[]; rows: (string | number)[][] };
  className?: string;
  action?: React.ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section
      className={cn("grid gap-3 rounded-lg border bg-card p-4", className)}
      aria-label={title}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{title}</h3>
          {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2">
          {action}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setAsTable((v) => !v)}
            aria-pressed={asTable}
          >
            <Table2 /> {asTable ? "View chart" : "View table"}
          </Button>
        </div>
      </div>
      {asTable ? <DataTable head={table.head} rows={table.rows} /> : chart}
    </section>
  );
}

export function DataTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-card">
          <tr className="border-b text-left text-xs text-muted-foreground">
            {head.map((h, i) => (
              <th key={h} className={cn("px-2 py-1 font-medium", i > 0 && "text-right")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b last:border-0">
              {r.map((c, j) => (
                <td key={j} className={cn("px-2 py-1 tabular-nums", j > 0 && "text-right")}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Day/Month (or any) toggle in one row above a chart. */
export function Toggle<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded px-2.5 py-1 text-xs font-medium",
            value === o.value ? "bg-primary text-primary-foreground" : "text-muted-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

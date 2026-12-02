"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CurrencyCode } from "@/lib/currency";
import { formatAmount, formatDate } from "@/lib/format";

/** One point of a series: a moment (epoch ms) and an amount in millimes. */
export interface TrendPoint {
  t: number;
  v: number;
}

/**
 * The app's line chart: one series drawn as a smooth curve over a soft area,
 * optionally another one to compare with (the previous cycle, in grey), a
 * dashed reference line (what was billed) or the zero line, markers on given
 * days, and a guide with a tooltip following the pointer. The curve is a
 * monotone cubic (Fritsch–Carlson): it never overshoots the data, so it never
 * shows a balance or a total that did not exist.
 *
 * Values between points are read as steps (the last point at or before the
 * moment): a total changes on the day money moves, not in between.
 */
export function TrendChart({
  start,
  end,
  main,
  compare,
  reference,
  zero = false,
  markers = [],
  ticks,
  labels,
  currency,
  ariaLabel,
  endLabel,
  extraRows,
}: {
  start: number;
  end: number;
  main: TrendPoint[];
  compare?: TrendPoint[];
  reference?: { value: number; label: string };
  zero?: boolean;
  /** Days to mark on the main curve, sized by `size` (0–1). */
  markers?: { t: number; size: number }[];
  ticks: { t: number; label: string }[];
  labels: { main: string; compare?: string };
  currency: CurrencyCode;
  ariaLabel: string;
  /** Written at the end of the main curve while nothing is hovered. */
  endLabel?: string;
  /** More tooltip lines for the moment hovered (e.g. a month's money in and out). */
  extraRows?: { t: number; rows: { label: string; value: string; tone?: "pos" | "neg" }[] }[];
}) {
  const id = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  // Drawn at the box's real width, so text and strokes keep their size on any screen.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(720);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setW(Math.max(320, Math.round(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const H = 250,
    L = 56,
    R = W - 8,
    T = 12,
    B = 226;

  const values = [...main.map((p) => p.v), ...(compare ?? []).map((p) => p.v), reference?.value ?? 0, 0];
  const step = niceStep(Math.max(...values) - Math.min(...values));
  const lo = Math.min(0, Math.floor(Math.min(...values) / step) * step);
  const hi = Math.max(step, Math.ceil(Math.max(...values) / step) * step);
  const span = Math.max(1, end - start);
  const x = (t: number) => L + ((Math.min(Math.max(t, start), end) - start) / span) * (R - L);
  const y = (v: number) => B - ((v - lo) / (hi - lo)) * (B - T);

  const mainCurve = monotone(main.map((p) => [x(p.t), y(p.v)]));
  const compareCurve = compare && compare.length > 1 ? monotone(compare.map((p) => [x(p.t), y(p.v)])) : null;
  const ticksY: number[] = [];
  for (let v = lo; v <= hi + 1; v += step) ticksY.push(v);

  const valueAt = (series: TrendPoint[], t: number) => {
    let v = series.length ? series[0].v : 0;
    for (const p of series) if (p.t <= t) v = p.v;
    return v;
  };
  // Hover snaps to the nearest point of the main series.
  const snaps = main.map((p) => p.t);
  const zones = snaps.map((t, i) => {
    const x0 = i ? (x(snaps[i - 1]) + x(t)) / 2 : L - 4;
    const x1 = i < snaps.length - 1 ? (x(t) + x(snaps[i + 1])) / 2 : R + 4;
    return { t, x0, w: Math.max(1, x1 - x0) };
  });
  const last = main[main.length - 1];
  const h = hover;
  const extra = h === null ? null : (extraRows ?? []).find((r) => r.t === h);

  return (
    <div ref={box} className="trend" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} className="trend-svg">
        <defs>
          <linearGradient id={`g${id}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--chart-1)" stopOpacity="0.22" />
            <stop offset="0.7" stopColor="var(--chart-1)" stopOpacity="0.04" />
            <stop offset="1" stopColor="var(--chart-1)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticksY.map((v) => (
          <g key={v}>
            <line x1={L - 4} x2={R} y1={y(v)} y2={y(v)} className="trend-grid" />
            <text x={L - 12} y={y(v) + 4} className="trend-axis" textAnchor="end">
              {v === 0 ? "0" : `${Math.round(v / 1e6)}k`}
            </text>
          </g>
        ))}
        {zero && lo < 0 && <line x1={L - 4} x2={R} y1={y(0)} y2={y(0)} className="trend-zero" />}
        {reference && (
          <>
            <line x1={L - 4} x2={R} y1={y(reference.value)} y2={y(reference.value)} className="trend-ref" />
            <text x={R} y={y(reference.value) - 7} className="trend-axis" textAnchor="end">
              {reference.label}
            </text>
          </>
        )}
        {compareCurve && <path d={compareCurve.d} className="trend-compare trend-draw" pathLength={1} />}
        <path d={`${mainCurve.d} L${x(last.t)},${B} L${x(main[0].t)},${B} Z`} fill={`url(#g${id})`} className="trend-area" />
        <path d={mainCurve.d} className="trend-line trend-draw" pathLength={1} />
        {markers.map((m) => (
          <circle
            key={m.t}
            cx={x(m.t)}
            cy={mainCurve.at(x(m.t))}
            r={2.5 + Math.sqrt(Math.max(0, Math.min(1, m.size))) * 3.5}
            className="trend-marker"
          />
        ))}
        {h === null && (
          <g className="trend-end">
            <circle cx={x(last.t)} cy={y(last.v)} r={9} className="trend-halo" />
            <circle cx={x(last.t)} cy={y(last.v)} r={4.5} className={last.v < 0 ? "trend-dot-neg" : "trend-dot"} />
            {endLabel && (
              <text
                x={x(last.t)}
                y={y(last.v) + (last.v < 0 ? 22 : -14)}
                className={last.v < 0 ? "trend-end-label trend-end-neg" : "trend-end-label"}
                textAnchor="end"
              >
                {endLabel}
              </text>
            )}
          </g>
        )}
        {ticks.map((tk) => (
          <text key={tk.t} x={x(tk.t)} y={H - 6} className="trend-axis" textAnchor="middle">
            {tk.label}
          </text>
        ))}
        {h !== null && (
          <g>
            <line x1={x(h)} x2={x(h)} y1={6} y2={B} className="trend-guide" />
            {compare && compare.length > 1 && (
              <circle cx={x(h)} cy={y(valueAt(compare, h))} r={3.5} className="trend-hover-compare" />
            )}
            <circle cx={x(h)} cy={y(valueAt(main, h))} r={4.5} className="trend-hover" />
          </g>
        )}
        {zones.map((z) => (
          <rect
            key={z.t}
            x={z.x0}
            y={0}
            width={z.w}
            height={B + 4}
            fill="transparent"
            className="trend-zone"
            onMouseEnter={() => setHover(z.t)}
          />
        ))}
      </svg>
      {h !== null && (
        <div className="trend-tip" style={{ left: `${Math.min(70, Math.max(2, (x(h) / W) * 100 + 2))}%` }}>
          <div className="trend-tip-title">{h >= end ? formatDate(new Date(end)) : formatDate(new Date(h))}</div>
          <div className="trend-tip-row">
            <span>
              <i className="trend-key-main" />
              {labels.main}
            </span>
            <b className="num">{formatAmount(valueAt(main, h), currency)}</b>
          </div>
          {compare && compare.length > 1 && labels.compare && (
            <div className="trend-tip-row">
              <span>
                <i className="trend-key-compare" />
                {labels.compare}
              </span>
              <span className="num">{formatAmount(valueAt(compare, h), currency)}</span>
            </div>
          )}
          {extra?.rows.map((r) => (
            <div key={r.label} className="trend-tip-row">
              <span>{r.label}</span>
              <span className={`num ${r.tone === "pos" ? "text-pos" : ""}`}>{r.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** A round step for the value axis: 1, 2 or 5 × a power of ten, about four lines. */
function niceStep(range: number): number {
  const raw = Math.max(1, range) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / pow;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow;
}

/** Monotone cubic interpolation (Fritsch–Carlson) through `p`: its path and its height at any x. */
function monotone(p: number[][]): { d: string; at: (x: number) => number } {
  const n = p.length;
  if (n < 2) return { d: n ? `M${p[0][0]},${p[0][1]}` : "", at: () => (n ? p[0][1] : 0) };
  const dx: number[] = [],
    m: number[] = [],
    t: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = p[i + 1][0] - p[i][0];
    m[i] = dx[i] ? (p[i + 1][1] - p[i][1]) / dx[i] : 0;
  }
  t[0] = m[0];
  t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) {
    t[i] =
      m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  }
  const f = (v: number) => v.toFixed(1);
  let d = `M${f(p[0][0])},${f(p[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${f(p[i][0] + h)},${f(p[i][1] + t[i] * h)} ${f(p[i + 1][0] - h)},${f(p[i + 1][1] - t[i + 1] * h)} ${f(p[i + 1][0])},${f(p[i + 1][1])}`;
  }
  const at = (xv: number) => {
    let i = 0;
    while (i < n - 2 && xv > p[i + 1][0]) i++;
    const h = dx[i] || 1;
    const s = Math.max(0, Math.min(1, (xv - p[i][0]) / h));
    const s2 = s * s,
      s3 = s2 * s;
    return (
      (2 * s3 - 3 * s2 + 1) * p[i][1] + (s3 - 2 * s2 + s) * h * t[i] + (-2 * s3 + 3 * s2) * p[i + 1][1] + (s3 - s2) * h * t[i + 1]
    );
  };
  return { d, at };
}

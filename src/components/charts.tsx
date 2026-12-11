// Graphiques SVG animés et responsives — aucune dépendance externe (100 % hors connexion).
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

const PALETTE = ["#2b57b8", "#f07800", "#23a559", "#d69e2e", "#e04444", "#5578d4", "#8fa8e4", "#ffb25e", "#1c3f8f", "#c53030"];

export interface Point {
  label: string;
  value: number;
}

export interface NamedValue {
  name: string;
  value: number;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const norm = v / pow;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return nice * pow;
}

function shortMoney(v: number): string {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(".0", "")}M`;
  if (Math.abs(v) >= 1_000) return `${(v / 1_000).toFixed(0)}k`;
  return String(Math.round(v));
}

/** Courbe évolutive avec grille, axe et animation de tracé. */
export function LineChart(props: { data: Point[]; height?: number; formatValue?: (v: number) => string; color?: string }) {
  const { t } = useTranslation();
  const height = props.height ?? 190;
  const width = 520;
  const pad = { l: 44, r: 10, t: 12, b: 26 };
  const data = props.data;
  if (!data.length || data.every((d) => d.value === 0)) {
    return <EmptyChart height={height} text={t("charts.empty")} />;
  }
  const max = niceMax(Math.max(...data.map((d) => d.value)));
  const innerW = width - pad.l - pad.r;
  const innerH = height - pad.t - pad.b;
  const x = (i: number) => pad.l + (innerW * i) / Math.max(1, data.length - 1);
  const y = (v: number) => pad.t + innerH - (innerH * v) / max;
  const path = data.map((d, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join(" ");
  const area = `${path} L${x(data.length - 1).toFixed(1)},${(pad.t + innerH).toFixed(1)} L${pad.l},${(pad.t + innerH).toFixed(1)} Z`;
  const color = props.color ?? "#2b57b8";
  const ticks = [0, 0.5, 1].map((f) => f * max);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" className="chart-svg">
      {ticks.map((tv, i) => (
        <g key={i}>
          <line x1={pad.l} x2={width - pad.r} y1={y(tv)} y2={y(tv)} stroke="var(--border)" strokeDasharray="3 3" />
          <text x={pad.l - 6} y={y(tv) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--text-3)">
            {shortMoney(tv)}
          </text>
        </g>
      ))}
      <defs>
        <linearGradient id="lc-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#lc-area)" />
      <path d={path} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
        style={{ strokeDasharray: 1200, strokeDashoffset: 0, animation: "dashIn 1s ease forwards" }} />
      {data.map((d, i) => (
        <g key={i}>
          <circle cx={x(i)} cy={y(d.value)} r="3" fill={color}>
            <title>{`${d.label} : ${props.formatValue ? props.formatValue(d.value) : d.value}`}</title>
          </circle>
          {(data.length <= 12 || i % 2 === 0) && (
            <text x={x(i)} y={height - 8} textAnchor="middle" fontSize="9.5" fill="var(--text-3)">
              {d.label}
            </text>
          )}
        </g>
      ))}
      <style>{`@keyframes dashIn { from { stroke-dashoffset: 1200; } to { stroke-dashoffset: 0; } }`}</style>
    </svg>
  );
}

/** Barres comparatives (animation de croissance). */
export function BarChart(props: { data: Point[]; height?: number; formatValue?: (v: number) => string; color?: string }) {
  const { t } = useTranslation();
  const height = props.height ?? 190;
  const width = 520;
  const pad = { l: 44, r: 10, t: 12, b: 26 };
  const data = props.data;
  if (!data.length || data.every((d) => d.value === 0)) {
    return <EmptyChart height={height} text={t("charts.empty")} />;
  }
  const max = niceMax(Math.max(...data.map((d) => d.value)));
  const innerW = width - pad.l - pad.r;
  const innerH = height - pad.t - pad.b;
  const bw = Math.min(42, (innerW / data.length) * 0.62);
  const color = props.color ?? "#f07800";
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" className="chart-svg">
      {[0, 0.5, 1].map((f, i) => (
        <g key={i}>
          <line x1={pad.l} x2={width - pad.r} y1={pad.t + innerH * (1 - f)} y2={pad.t + innerH * (1 - f)} stroke="var(--border)" strokeDasharray="3 3" />
          <text x={pad.l - 6} y={pad.t + innerH * (1 - f) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--text-3)">
            {shortMoney(f * max)}
          </text>
        </g>
      ))}
      {data.map((d, i) => {
        const cx = pad.l + (innerW * (i + 0.5)) / data.length;
        const h = (innerH * d.value) / max;
        return (
          <g key={i}>
            <rect x={cx - bw / 2} y={pad.t + innerH - h} width={bw} height={Math.max(1, h)} rx="4" fill={color}
              style={{ transformOrigin: `${cx}px ${pad.t + innerH}px`, animation: "growY 600ms ease both", animationDelay: `${i * 40}ms` }}>
              <title>{`${d.label} : ${props.formatValue ? props.formatValue(d.value) : d.value}`}</title>
            </rect>
            <text x={cx} y={height - 8} textAnchor="middle" fontSize="9.5" fill="var(--text-3)">{d.label}</text>
          </g>
        );
      })}
      <style>{`@keyframes growY { from { transform: scaleY(0); } to { transform: scaleY(1); } }`}</style>
    </svg>
  );
}

/** Donut répartition avec légende. */
export function DonutChart(props: { data: NamedValue[]; size?: number; formatValue?: (v: number) => string }) {
  const { t } = useTranslation();
  const size = props.size ?? 170;
  const data = props.data.filter((d) => d.value > 0);
  const total = data.reduce((s, d) => s + d.value, 0);
  if (!total) return <EmptyChart height={size} text={t("charts.empty")} />;
  const r = size / 2 - 14;
  const cx = size / 2;
  const cy = size / 2;
  const circ = 2 * Math.PI * r;
  let acc = 0;
  const segments = data.map((d, i) => {
    const frac = d.value / total;
    const dash = `${(circ * frac).toFixed(2)} ${circ.toFixed(2)}`;
    const offset = circ * acc;
    acc += frac;
    return { dash, offset, color: PALETTE[i % PALETTE.length], ...d, pct: Math.round(frac * 100) };
  });
  return (
    <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img">
        <g transform={`rotate(-90 ${cx} ${cy})`}>
          {segments.map((s, i) => (
            <circle key={i} cx={cx} cy={cy} r={r} fill="none" stroke={s.color} strokeWidth="18"
              strokeDasharray={s.dash} strokeDashoffset={-s.offset} style={{ animation: "fadeIn 500ms ease both", animationDelay: `${i * 90}ms` }}>
              <title>{`${s.name} : ${props.formatValue ? props.formatValue(s.value) : s.value} (${s.pct}%)`}</title>
            </circle>
          ))}
        </g>
        <text x={cx} y={cy - 2} textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--text)">
          {props.formatValue ? props.formatValue(total) : shortMoney(total)}
        </text>
        <text x={cx} y={cy + 13} textAnchor="middle" fontSize="9.5" fill="var(--text-3)">100%</text>
      </svg>
      <div className="chart-legend" style={{ flexDirection: "column", alignItems: "flex-start" }}>
        {segments.slice(0, 8).map((s, i) => (
          <span key={i} className="lg">
            <span className="swatch" style={{ background: s.color }} />
            {s.name} · {props.formatValue ? props.formatValue(s.value) : s.value} ({s.pct}%)
          </span>
        ))}
      </div>
    </div>
  );
}

function EmptyChart(props: { height: number; text: string }) {
  return (
    <div style={{ height: props.height, display: "grid", placeItems: "center", color: "var(--text-3)", fontSize: 12.5 }}>
      {props.text}
    </div>
  );
}

/** Choisit des couleurs stables par nom. */
export function paletteColor(i: number): string {
  return PALETTE[i % PALETTE.length];
}

/** Barres horizontales (top produits). */
export function HBarChart(props: { data: NamedValue[]; formatValue?: (v: number) => string; max?: number }) {
  const data = props.data.slice(0, 8);
  const max = props.max ?? Math.max(1, ...data.map((d) => d.value));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {data.map((d, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8, alignItems: "center" }}>
          <div>
            <div className="tiny muted ellipsis" style={{ marginBottom: 3 }}>{d.name}</div>
            <div style={{ height: 8, background: "var(--surface-3)", borderRadius: 4, overflow: "hidden" }}>
              <div style={{ width: `${Math.max(2, (d.value / max) * 100)}%`, height: "100%", background: paletteColor(i), borderRadius: 4, animation: "growX 700ms ease both", animationDelay: `${i * 50}ms`, transformOrigin: "left" }} />
            </div>
          </div>
          <div className="tiny nowrap" style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>
            {props.formatValue ? props.formatValue(d.value) : d.value}
          </div>
        </div>
      ))}
      <style>{`@keyframes growX { from { transform: scaleX(0); } to { transform: scaleX(1); } }`}</style>
    </div>
  );
}

/** Utilitaire : répartition triée décroissante. */
export function sortedBreakdown(rows: Array<[string, number]>): NamedValue[] {
  return useMemo(() => rows.map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value), [rows]);
}

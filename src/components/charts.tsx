// Graphiques SVG animés et responsives — aucune dépendance externe (100 % hors connexion).
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

const PALETTE = ["#36b89a", "#e5604f", "#8f6fd6", "#ef9a3c", "#e5b94a", "#2f86c6", "#b5bd44"];

export interface Point {
  label: string;
  value: number;
}

export interface NamedValue {
  name: string;
  value: number;
  color?: string;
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
  const color = props.color ?? "#36b89a";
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
  const color = props.color ?? "#36b89a";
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

export function GroupedBarChart(props: {
  data: Array<Point & { secondaryValue: number }>;
  firstLabel: string;
  secondLabel: string;
  formatValue?: (v: number) => string;
  height?: number;
}) {
  const { t } = useTranslation();
  const height = props.height ?? 190;
  const width = 520;
  const pad = { l: 44, r: 10, t: 12, b: 26 };
  const data = props.data;
  if (!data.length || data.every((d) => d.value === 0 && d.secondaryValue === 0)) {
    return <EmptyChart height={height} text={t("charts.empty")} />;
  }
  const max = niceMax(Math.max(0, ...data.flatMap((d) => [d.value, d.secondaryValue])));
  const innerW = width - pad.l - pad.r;
  const innerH = height - pad.t - pad.b;
  const groupW = innerW / data.length;
  const barW = Math.min(20, groupW * 0.34);
  const y = (v: number) => pad.t + innerH - (innerH * v) / max;
  const formatValue = props.formatValue ?? String;
  const colors = ["#36b89a", "#e5604f"];

  return (
    <div>
      <div className="chart-legend">
        {[props.firstLabel, props.secondLabel].map((label, i) => (
          <span key={label} className="lg"><span className="swatch" style={{ background: colors[i] }} />{label}</span>
        ))}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" className="chart-svg">
        {[0, 0.5, 1].map((f, i) => (
          <g key={i}>
            <line x1={pad.l} x2={width - pad.r} y1={y(f * max)} y2={y(f * max)} stroke="var(--border)" strokeDasharray="3 3" />
            <text x={pad.l - 6} y={y(f * max) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--text-3)">{shortMoney(f * max)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const center = pad.l + groupW * (i + 0.5);
          const values = [d.value, d.secondaryValue];
          return (
            <g key={d.label}>
              {values.map((value, j) => {
                const x = center + (j === 0 ? -barW : 0) - (j === 0 ? 1 : -1);
                const barHeight = (innerH * value) / max;
                return (
                  <rect key={j} x={x} y={y(value)} width={barW - 2} height={Math.max(1, barHeight)} rx="2" fill={colors[j]}>
                    <title>{`${j === 0 ? props.firstLabel : props.secondLabel} · ${d.label}: ${formatValue(value)}`}</title>
                  </rect>
                );
              })}
              <text x={center} y={height - 8} textAnchor="middle" fontSize="9.5" fill="var(--text-3)">{d.label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Donut répartition avec légende. */
export function DonutChart(props: {
  data: NamedValue[];
  size?: number;
  formatValue?: (v: number) => string;
  legendMode?: "value" | "percentage";
  showCenterValue?: boolean;
}) {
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
    return { dash, offset, ...d, color: d.color ?? PALETTE[i % PALETTE.length], pct: Math.round(frac * 100), precisePct: Math.round(frac * 1000) / 10 };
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
        {props.showCenterValue !== false && (
          <>
            <text x={cx} y={cy - 2} textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--text)">
              {props.formatValue ? props.formatValue(total) : shortMoney(total)}
            </text>
            <text x={cx} y={cy + 13} textAnchor="middle" fontSize="9.5" fill="var(--text-3)">100%</text>
          </>
        )}
      </svg>
      <div className="chart-legend" style={{ flexDirection: "column", alignItems: "flex-start" }}>
        {segments.slice(0, 8).map((s, i) => (
          <span key={i} className="lg">
            <span className="swatch" style={{ background: s.color }} />
            {props.legendMode === "percentage"
              ? <>{s.name}<strong className="chart-legend-value">{s.precisePct} %</strong></>
              : <>{s.name} · {props.formatValue ? props.formatValue(s.value) : s.value} ({s.pct}%)</>}
          </span>
        ))}
      </div>
    </div>
  );
}

export function PieChart(props: { data: NamedValue[]; size?: number; formatValue?: (v: number) => string }) {
  const { t } = useTranslation();
  const size = props.size ?? 170;
  const data = props.data.filter((d) => d.value > 0);
  const total = data.reduce((sum, d) => sum + d.value, 0);
  if (!total) return <EmptyChart height={size} text={t("charts.empty")} />;
  const center = size / 2;
  const radius = center - 5;
  const formatValue = props.formatValue ?? String;
  let start = -Math.PI / 2;
  const segments = data.map((item, i) => {
    const end = start + (item.value / total) * Math.PI * 2;
    const segment = { ...item, start, end, color: PALETTE[i % PALETTE.length], pct: Math.round((item.value / total) * 100) };
    start = end;
    return segment;
  });
  const sector = (from: number, to: number) => {
    if (to - from >= Math.PI * 2 - 0.0001) return "";
    const x1 = center + radius * Math.cos(from);
    const y1 = center + radius * Math.sin(from);
    const x2 = center + radius * Math.cos(to);
    const y2 = center + radius * Math.sin(to);
    const largeArc = to - from > Math.PI ? 1 : 0;
    return `M ${center} ${center} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
  };

  return (
    <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img">
        {segments.length === 1 ? (
          <circle cx={center} cy={center} r={radius} fill={segments[0].color}>
            <title>{`${segments[0].name} : ${formatValue(segments[0].value)} (100%)`}</title>
          </circle>
        ) : segments.map((segment) => (
          <path key={segment.name} d={sector(segment.start, segment.end)} fill={segment.color} stroke="var(--surface)" strokeWidth="1">
            <title>{`${segment.name} : ${formatValue(segment.value)} (${segment.pct}%)`}</title>
          </path>
        ))}
      </svg>
      <div className="chart-legend" style={{ flexDirection: "column", alignItems: "flex-start" }}>
        {segments.slice(0, 8).map((segment) => (
          <span key={segment.name} className="lg">
            <span className="swatch" style={{ background: segment.color }} />
            {segment.name} · {formatValue(segment.value)} ({segment.pct}%)
          </span>
        ))}
      </div>
    </div>
  );
}

export function GaugeChart(props: { value: number; target: number; formatValue?: (v: number) => string }) {
  const { t } = useTranslation();
  if (props.target <= 0) return <EmptyChart height={125} text={t("charts.empty")} />;
  const pct = Math.round((props.value / props.target) * 100);
  const progress = Math.min(100, Math.max(0, pct));
  const angle = Math.PI - (progress / 100) * Math.PI;
  const needleX = 100 + 58 * Math.cos(angle);
  const needleY = 100 - 58 * Math.sin(angle);
  const formatValue = props.formatValue ?? String;
  return (
    <svg viewBox="0 0 200 130" role="img" aria-label={`${t("dashboard.dailyTargetReached")} ${pct} %`} className="chart-svg">
      <path d="M20 100 A80 80 0 0 1 60 30" fill="none" stroke="#e5604f" strokeWidth="20" />
      <path d="M60 30 A80 80 0 0 1 140 30" fill="none" stroke="#e5b94a" strokeWidth="20" />
      <path d="M140 30 A80 80 0 0 1 180 100" fill="none" stroke="#36b89a" strokeWidth="20" />
      <line x1="100" y1="100" x2={needleX} y2={needleY} stroke="var(--text)" strokeWidth="5" strokeLinecap="round" />
      <circle cx="100" cy="100" r="8" fill="var(--text)" />
      <text x="100" y="124" textAnchor="middle" fontSize="18" fontWeight="700" fill="var(--text)">
        {`${t("dashboard.dailyTargetReached")} ${pct} %`}
      </text>
      <title>{`${formatValue(props.value)} / ${formatValue(props.target)}`}</title>
    </svg>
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

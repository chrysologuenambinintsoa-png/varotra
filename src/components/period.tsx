// Filtre de période réutilisable (aujourd'hui, semaine, mois, année, personnalisé).
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { PeriodPreset } from "@/services/format";
import { periodRange } from "@/services/format";

export function usePeriod(initial: PeriodPreset = "month") {
  const [preset, setPreset] = useState<PeriodPreset>(initial);
  const initialRange = periodRange(initial);
  const [from, setFrom] = useState<string>(initialRange.from);
  const [to, setTo] = useState<string>(initialRange.to);
  const apply = (p: PeriodPreset, f?: string, t2?: string) => {
    setPreset(p);
    const range = periodRange(p, f, t2);
    setFrom(range.from);
    setTo(range.to);
  };
  return { preset, from, to, apply, setPreset, setFrom, setTo };
}

export function PeriodBar(props: { value: ReturnType<typeof usePeriod>; onChange?: () => void }) {
  const { t } = useTranslation();
  const p = props.value;
  const options: Array<[PeriodPreset, string]> = [
    ["today", t("common.today")],
    ["yesterday", t("common.yesterday")],
    ["week", t("common.thisWeek")],
    ["month", t("common.thisMonth")],
    ["year", t("common.thisYear")],
    ["custom", t("common.customPeriod")],
  ];
  return (
    <div className="row wrap mb-2">
      {options.map(([key, label]) => (
        <button
          key={key}
          className={`cat-chip ${p.preset === key ? "active" : ""}`}
          onClick={() => {
            p.apply(key);
            props.onChange?.();
          }}
        >
          {label}
        </button>
      ))}
      {p.preset === "custom" && (
        <>
          <input
            className="input"
            type="date"
            value={p.from}
            style={{ width: 150 }}
            onChange={(e) => p.apply("custom", e.target.value, p.to)}
          />
          <span className="muted">→</span>
          <input
            className="input"
            type="date"
            value={p.to}
            style={{ width: 150 }}
            onChange={(e) => p.apply("custom", p.from, e.target.value)}
          />
        </>
      )}
    </div>
  );
}

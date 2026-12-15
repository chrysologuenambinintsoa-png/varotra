// Formatage monétaire, des dates et des quantités — cohérent avec varotra-core.
// Montants : entiers en unités mineures ; quantités : milli-unités.

export interface CurrencyInfo {
  code: string;
  name: string;
  symbol: string;
  decimals: number;
  rateToMainScaled: number;
  isMain?: boolean;
}

function group(intPart: string, useSpaces: boolean): string {
  if (!useSpaces) return intPart;
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");
}

/** Montant (unités mineures) → chaîne lisible "12 345,67 Ar". */
export function formatMoney(
  minor: number,
  currency: Pick<CurrencyInfo, "symbol" | "decimals">,
  opts?: { space?: boolean; sign?: boolean; noGroup?: boolean },
): string {
  const decimals = Math.max(0, Math.min(3, currency.decimals));
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const factor = 10 ** decimals;
  const units = Math.floor(abs / factor);
  const frac = abs % factor;
  const grouped = group(String(units), !opts?.noGroup);
  const fracStr = decimals > 0 ? "," + String(frac).padStart(decimals, "0") : "";
  const sign = neg ? "-" : opts?.sign ? "+" : "";
  const space = opts?.space === false ? "" : "\u00a0";
  return `${sign}${grouped}${fracStr}${space}${currency.symbol}`;
}

/** Saisie utilisateur ("12 500", "12500,5") → unités mineures. */
export function parseMoney(input: string, decimals: number): number | null {
  const cleaned = input.replace(/[\s\u202f\u00a0']/g, "").replace(",", ".");
  if (!cleaned || !/^-?\d*(\.\d*)?$/.test(cleaned)) return null;
  const neg = cleaned.startsWith("-");
  const abs = cleaned.replace("-", "");
  const [int, frac = ""] = abs.split(".");
  if (!int && !frac) return null;
  const factor = 10 ** decimals;
  let value = parseInt(int || "0", 10) * factor;
  if (frac) {
    const padded = (frac + "0".repeat(decimals + 1)).slice(0, decimals + 1);
    value += Math.round(parseInt(padded, 10) / 10);
  }
  return (neg ? -value : value) || (value === 0 ? 0 : value);
}

export function appendPaymentDigit(value: string, digit: string): string {
  if (!value || value === "0") return digit;
  return (value + digit).slice(0, 8);
}

/** Quantité milli-unités → décimal lisible ("1.250", "2" si decimals=0).
 *  La valeur est toujours exprimée en milli-unités (×1000) : le paramètre
 *  ne contrôle que le nombre de décimales affichées. */
export function qtyMilliToString(milli: number, decimals = 3): string {
  const scaled = Math.sign(milli) * Math.floor((Math.abs(milli) * 10 ** decimals + 500) / 1000);
  const neg = scaled < 0;
  const abs = Math.abs(scaled);
  const f = 10 ** decimals;
  const units = Math.floor(abs / f);
  if (decimals === 0) return `${neg ? "-" : ""}${units}`;
  return `${neg ? "-" : ""}${units}.${String(abs % f).padStart(decimals, "0")}`;
}

/** Saisie quantité ("1.25", "1,25 kg") → milli-unités. */
export function parseQtyMilli(input: string): number | null {
  const cleaned = input.replace(/[a-zA-Z]/g, "").trim().replace(",", ".");
  if (!cleaned || !/^-?\d*(\.\d*)?$/.test(cleaned)) return null;
  return Math.round(parseFloat(cleaned) * 1000);
}

// ---- Dates ----

export function todayISO(): string {
  const d = new Date();
  return isoOf(d);
}

function isoOf(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDaysISO(iso: string, days: number): string {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + days);
  return isoOf(d);
}

export function monthStartISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

export function yearStartISO(): string {
  return `${new Date().getFullYear()}-01-01`;
}

export function weekStartISO(): string {
  const d = new Date();
  const day = (d.getDay() + 6) % 7; // lundi = 0
  return addDaysISO(isoOf(d), -day);
}

/** "2026-12-06T18:22:41" → "06/12/2026" ou selon le format choisi. */
export function formatDate(value: string | undefined | null, format = "dd/MM/yyyy"): string {
  if (!value) return "—";
  const date = value.slice(0, 10);
  const [y, m, d] = date.split("-");
  if (!y || !m || !d) return value;
  switch (format) {
    case "MM/dd/yyyy":
      return `${m}/${d}/${y}`;
    case "yyyy-MM-dd":
      return date;
    default:
      return `${d}/${m}/${y}`;
  }
}

export function formatDateTime(value: string | undefined | null, format = "dd/MM/yyyy"): string {
  if (!value) return "—";
  const time = value.length > 10 ? value.slice(11, 16) : "";
  return `${formatDate(value, format)}${time ? " " + time : ""}`;
}

export function formatMonthLabel(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: "short" }).format(new Date(`${value}T12:00:00`));
}

/** Filtres de période → bornes ISO. */
export type PeriodPreset = "today" | "yesterday" | "week" | "month" | "year" | "custom";
export function periodRange(preset: PeriodPreset, from?: string, to?: string): { from: string; to: string } {
  switch (preset) {
    case "today":
      return { from: todayISO(), to: todayISO() };
    case "yesterday": {
      const y = addDaysISO(todayISO(), -1);
      return { from: y, to: y };
    }
    case "week":
      return { from: weekStartISO(), to: todayISO() };
    case "month":
      return { from: monthStartISO(), to: todayISO() };
    case "year":
      return { from: yearStartISO(), to: todayISO() };
    default:
      return { from: from || todayISO(), to: to || todayISO() };
  }
}

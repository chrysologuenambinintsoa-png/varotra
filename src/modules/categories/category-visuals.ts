import { paletteColor } from "@/components/charts";

function normalizeCategoryName(name: string): string {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function categoryColor(name: string, index: number): string {
  const normalized = normalizeCategoryName(name);
  if (normalized.includes("epicerie") || normalized.includes("grocery")) return "#ef9a3c";
  if (normalized.includes("frais") || normalized.includes("fresh")) return "#43a047";
  if (normalized.includes("boisson") || normalized.includes("drink")) return "#8e44ad";
  if (normalized.includes("hygiene")) return "#e5604f";
  return paletteColor(index);
}

export function categoryOrder(name: string): number {
  const normalized = normalizeCategoryName(name);
  if (normalized.includes("epicerie") || normalized.includes("grocery")) return 0;
  if (normalized.includes("frais") || normalized.includes("fresh")) return 1;
  if (normalized.includes("boisson") || normalized.includes("drink")) return 2;
  if (normalized.includes("hygiene")) return 3;
  return 4;
}

import type { StockLevelRow } from "@/services/api";

export function stockLevelStatus(level: Pick<StockLevelRow, "quantity" | "minStock">): "out" | "near" | "low" | "available" {
  if (level.quantity <= 0) return "out";
  if (level.minStock > 0 && level.quantity <= level.minStock / 3) return "near";
  if (level.minStock > 0 && level.quantity <= level.minStock) return "low";
  return "available";
}

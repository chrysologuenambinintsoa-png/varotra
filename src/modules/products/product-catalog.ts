import type { ProductRow } from "@/services/api";

type MarginPrices = Pick<ProductRow, "costPrice" | "salePrice">;
type StockLevels = Pick<ProductRow, "trackStock" | "stockQty" | "minStock">;

export function productMarginPercent(product: MarginPrices): number {
  return product.salePrice > 0
    ? ((product.salePrice - product.costPrice) / product.salePrice) * 100
    : 0;
}

export function productStockStatus(product: StockLevels): "untracked" | "out" | "low" | "available" {
  if (!product.trackStock) return "untracked";
  if (product.stockQty <= 0) return "out";
  if (product.stockQty <= product.minStock) return "low";
  return "available";
}

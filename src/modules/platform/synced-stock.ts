import type { OfflineStoreCopyEntity } from "@/services/api";

export interface SyncedStockRow {
  id: string;
  productName: string;
  sku: string;
  warehouseId: string;
  warehouseName: string;
  quantityMilli: number;
  minimumMilli: number;
  valueMinor: number;
}

export interface SyncedStockSummary {
  rows: SyncedStockRow[];
  totalQuantityMilli: number;
  totalValueMinor: number;
  outOfStockCount: number;
  lowStockCount: number;
}

function text(payload: Record<string, unknown>, key: string, fallback = ""): string {
  const value = payload[key];
  return typeof value === "string" ? value : fallback;
}

function amount(payload: Record<string, unknown>, key: string): number {
  const value = payload[key];
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function summarizeSyncedStock(
  levels: OfflineStoreCopyEntity[],
  products: OfflineStoreCopyEntity[],
  warehouses: OfflineStoreCopyEntity[],
): SyncedStockSummary {
  const productById = new Map(products.map((entity) => [entity.entityId, entity.payload]));
  const warehouseById = new Map(warehouses.map((entity) => [entity.entityId, entity.payload]));
  const rows = levels.map((entity) => {
    const productId = text(entity.payload, "product_id");
    const warehouseId = text(entity.payload, "warehouse_id");
    const product = productById.get(productId);
    const warehouse = warehouseById.get(warehouseId);
    const quantityMilli = amount(entity.payload, "quantity");
    const minimumMilli = amount(product ?? {}, "min_stock");
    const unitCostMinor = amount(entity.payload, "cump_cost");
    return {
      id: entity.entityId,
      productName: text(product ?? {}, "name", productId || "—"),
      sku: text(product ?? {}, "sku", "—") || "—",
      warehouseId,
      warehouseName: text(warehouse ?? {}, "name", warehouseId || "—"),
      quantityMilli,
      minimumMilli,
      valueMinor: Math.round(quantityMilli * unitCostMinor / 1000),
    };
  });
  return {
    rows,
    totalQuantityMilli: rows.reduce((total, row) => total + row.quantityMilli, 0),
    totalValueMinor: rows.reduce((total, row) => total + row.valueMinor, 0),
    outOfStockCount: rows.filter((row) => row.quantityMilli <= 0).length,
    lowStockCount: rows.filter((row) =>
      row.quantityMilli > 0 && row.minimumMilli > 0 && row.quantityMilli <= row.minimumMilli,
    ).length,
  };
}

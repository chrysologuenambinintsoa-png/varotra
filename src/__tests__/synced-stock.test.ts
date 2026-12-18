import { describe, expect, it } from "vitest";

import { summarizeSyncedStock } from "../modules/platform/synced-stock";
import type { OfflineStoreCopyEntity } from "../services/api";

function entity(entityType: string, entityId: string, payload: Record<string, unknown>): OfflineStoreCopyEntity {
  return { entityType, entityId, payload, rowVersion: 1, serverSeq: 1 };
}

describe("summarizeSyncedStock", () => {
  it("joins product and warehouse details and calculates quantities, valuation, and stock alerts", () => {
    const summary = summarizeSyncedStock(
      [
        entity("stock_levels", "level-a", { product_id: "product-a", warehouse_id: "warehouse-a", quantity: 1500, cump_cost: 2000 }),
        entity("stock_levels", "level-b", { product_id: "product-b", warehouse_id: "warehouse-a", quantity: 0, cump_cost: 500 }),
      ],
      [
        entity("products", "product-a", { name: "Riz", sku: "RIZ-1", min_stock: 2000 }),
        entity("products", "product-b", { name: "Huile", sku: "HUI-1", min_stock: 0 }),
      ],
      [entity("warehouses", "warehouse-a", { name: "Dépôt central" })],
    );

    expect(summary.totalQuantityMilli).toBe(1500);
    expect(summary.totalValueMinor).toBe(3000);
    expect(summary.lowStockCount).toBe(1);
    expect(summary.outOfStockCount).toBe(1);
    expect(summary.rows[0]).toMatchObject({
      productName: "Riz",
      sku: "RIZ-1",
      warehouseName: "Dépôt central",
    });
  });
});

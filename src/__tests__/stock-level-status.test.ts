import { describe, expect, it } from "vitest";
import { stockLevelStatus } from "@/modules/inventory/stock-level-status";

describe("stock level status", () => {
  it("uses the product minimum to distinguish near-rupture and low stock", () => {
    expect(stockLevelStatus({ quantity: 0, minStock: 15_000 })).toBe("out");
    expect(stockLevelStatus({ quantity: 5_000, minStock: 15_000 })).toBe("near");
    expect(stockLevelStatus({ quantity: 9_000, minStock: 15_000 })).toBe("low");
    expect(stockLevelStatus({ quantity: 15_001, minStock: 15_000 })).toBe("available");
  });

  it("treats a positive quantity as available when no minimum is configured", () => {
    expect(stockLevelStatus({ quantity: 1, minStock: 0 })).toBe("available");
  });
});

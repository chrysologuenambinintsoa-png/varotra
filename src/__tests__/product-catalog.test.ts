import { describe, expect, it } from "vitest";
import { productMarginPercent, productStockStatus } from "@/modules/products/product-catalog";

describe("catalogue product calculations", () => {
  it("calculates margin against the sale price, including losses and zero prices", () => {
    expect(productMarginPercent({ costPrice: 74, salePrice: 100 })).toBe(26);
    expect(productMarginPercent({ costPrice: 110, salePrice: 100 })).toBe(-10);
    expect(productMarginPercent({ costPrice: 50, salePrice: 0 })).toBe(0);
  });

  it("classifies stock against the configured minimum", () => {
    expect(productStockStatus({ trackStock: false, stockQty: 0, minStock: 5_000 })).toBe("untracked");
    expect(productStockStatus({ trackStock: true, stockQty: 0, minStock: 5_000 })).toBe("out");
    expect(productStockStatus({ trackStock: true, stockQty: 5_000, minStock: 5_000 })).toBe("low");
    expect(productStockStatus({ trackStock: true, stockQty: 5_001, minStock: 5_000 })).toBe("available");
  });
});

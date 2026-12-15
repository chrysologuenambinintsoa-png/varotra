// Tests unitaires — arithmétique monétaire exacte (miroir des tests Rust).
import { describe, it, expect } from "vitest";
import { appendPaymentDigit, formatMoney, formatMonthLabel, parseMoney, qtyMilliToString, parseQtyMilli, formatDate, periodRange, monthStartISO, addDaysISO, todayISO } from "@/services/format";
import { lineAmount, discountAmount, taxFromTtc, taxFromHt, computeTotals, useCart, type CartLine, type PaymentLine, type PosProduct } from "@/stores/cart";

const Ar = { symbol: "Ar", decimals: 0 };
const Eur = { symbol: "€", decimals: 2 };

describe("formatMoney", () => {
  it("formate en unités mineures", () => {
    expect(formatMoney(12_345, Eur)).toBe("123,45\u00a0€");
    expect(formatMoney(3_500_000, Ar)).toBe("3\u202f500\u202f000\u00a0Ar");
    expect(formatMoney(-500, Eur)).toBe("-5,00\u00a0€");
  });
});

describe("parseMoney", () => {
  it("analyse les saisies locales", () => {
    expect(parseMoney("3 500", 0)).toBe(3500);
    expect(parseMoney("12,50", 2)).toBe(1250);
    expect(parseMoney("1234.5", 2)).toBe(123_450);
    expect(parseMoney("abc", 2)).toBeNull();
    // arrondi : 12,567 → 1256.5 → 1257
    expect(parseMoney("12,567", 2)).toBe(1257);
  });
});

describe("saisie du montant reçu", () => {
  it("ajoute les chiffres après un montant initial de 1", () => {
    const entered = ["1", "2", "3"].reduce(appendPaymentDigit, "");
    expect(entered).toBe("123");
  });

  it("remplace le zéro initial et conserve la limite de saisie", () => {
    expect(appendPaymentDigit("0", "1")).toBe("1");
    expect(appendPaymentDigit("12345678", "9")).toBe("12345678");
  });
});

describe("quantités", () => {
  it("convertit milli-unités et saisies", () => {
    expect(parseQtyMilli("1,5")).toBe(1500);
    expect(parseQtyMilli("0.250")).toBe(250);
    expect(qtyMilliToString(1500)).toBe("1.500");
    expect(qtyMilliToString(2000, 0)).toBe("2");
  });
});

describe("formatMonthLabel", () => {
  it("formats an ISO month-start date without appending a second day", () => {
    expect(formatMonthLabel("2026-03-01", "en")).toBe("Mar");
  });
});

describe("ligne de vente", () => {
  it("calcule la ligne exactement (entiers)", () => {
    expect(lineAmount(2500, 3_500_000)).toBe(8_750_000); // 2,5 kg × 3500 Ar
    expect(lineAmount(1000, 1600)).toBe(1600);
    expect(lineAmount(999, 1)).toBe(1); // arrondi demi-supérieur
  });
  it("calcule remise et taxes", () => {
    expect(discountAmount(10_000, 500)).toBe(500); // 5 %
    expect(taxFromHt(10_000, 2000)).toBe(2000); // TVA 20 %
    expect(taxFromTtc(12_000, 2000)).toBe(2000); // TTC → HT
    expect(taxFromTtc(16_000, 1400)).toBe(1965); // TVA 14 %
  });
});

describe("panier", () => {
  const line = (over: Partial<CartLine>): CartLine => ({
    productId: "p1", variantId: null, name: "Produit", saleType: "unit", unitCode: "piece",
    quantityMilli: 2000, unitPrice: 3500, discountBp: 0, taxBp: 2000, taxInclusive: true,
    deposit: 0, trackStock: true, stockQty: 100, notes: null, ...over,
  });
  const pay = (amount: number): PaymentLine => ({ methodId: "s_p_cash", methodName: "Espèces", amount, currency: "MGA", exchangeRateScaled: 1_000_000, reference: null });

  it("total TTC avec TVA incluse", () => {
    const t = computeTotals([line({})], []);
    // 2 × 3500 = 7000 TTC ; taxe = 7000×2000/12000 = 1167 ; HT = 5833
    expect(t.total).toBe(7000);
    expect(t.taxTotal).toBe(1167);
    expect(t.subtotalHt).toBe(5833);
  });
  it("remise ligne + monnaie à rendre", () => {
    const t = computeTotals([line({ discountBp: 1000 })], [pay(7000)]);
    // 7000 − 10 % = 6300
    expect(t.total).toBe(6300);
    expect(t.discountTotal).toBe(700);
    expect(t.changeDue).toBe(700);
    expect(t.remaining).toBe(0);
  });
  it("paiement partiel → reste à payer", () => {
    const t = computeTotals([line({})], [pay(2000)]);
    expect(t.remaining).toBe(5000);
    expect(t.changeDue).toBe(0);
  });
  it("consigne incluse au total", () => {
    const t = computeTotals([line({ deposit: 500 })], []);
    expect(t.depositTotal).toBe(1000); // 2 × 500
    expect(t.total).toBe(8000);
  });
  it("hors-taxe : taxe ajoutée après remise", () => {
    const t = computeTotals([line({ taxInclusive: false })], []);
    // HT = 7000, TVA = 1400, TTC = 8400
    expect(t.subtotalHt).toBe(7000);
    expect(t.taxTotal).toBe(1400);
    expect(t.total).toBe(8400);
  });

  it("recalcule le prix des fractions de poids et retire une ligne à quantité nulle", () => {
    const product: PosProduct = {
      id: "weight-product", variantId: null, name: "Riz", variantName: null, sku: null, barcode: null,
      categoryId: null, saleType: "weight", unitCode: "kg", price: 8000, taxBp: 0, taxInclusive: true,
      deposit: 0, stockQty: 10_000, imagePath: null, trackStock: true,
    };
    const cart = useCart.getState();
    cart.clear();
    cart.addProduct(product, 250);
    expect(useCart.getState().totals().total).toBe(2000);
    useCart.getState().setQty(0, 500);
    expect(useCart.getState().totals().total).toBe(4000);
    useCart.getState().setQty(0, 0);
    expect(useCart.getState().lines).toHaveLength(0);
  });

  it("conserve la quantité demandée pour une vente en pack", () => {
    const product: PosProduct = {
      id: "drink-pack", variantId: null, name: "Eau", variantName: null, sku: null, barcode: null,
      categoryId: null, saleType: "unit", unitCode: "piece", price: 2500, taxBp: 0, taxInclusive: true,
      deposit: 0, stockQty: 24_000, imagePath: null, trackStock: true,
    };
    useCart.getState().clear();
    useCart.getState().addProduct(product, 6_000);
    expect(useCart.getState().lines[0].quantityMilli).toBe(6_000);
    expect(useCart.getState().totals().total).toBe(15_000);
  });
});

describe("dates", () => {
  it("formate et manipule les périodes", () => {
    expect(formatDate("2026-12-06T18:20:00")).toBe("06/12/2026");
    expect(formatDate("2026-12-06", "yyyy-MM-dd")).toBe("2026-12-06");
    expect(addDaysISO("2026-12-06", 5)).toBe("2026-12-11");
    const { from, to } = periodRange("today");
    expect(from).toBe(todayISO());
    expect(to).toBe(todayISO());
    expect(monthStartISO()).toMatch(/^\d{4}-\d{2}-01$/);
  });
});

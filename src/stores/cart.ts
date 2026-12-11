// Panier de la caisse — calculs en entiers (unités mineures), jamais en flottant.
// La logique ici reflète exactement le moteur Rust (tax_from_ttc / remise bp / ligne).
import { create } from "zustand";

export interface PosProduct {
  id: string;
  variantId: string | null;
  name: string;
  variantName: string | null;
  sku: string | null;
  barcode: string | null;
  categoryId: string | null;
  saleType: string;
  unitCode: string | null;
  price: number;
  taxBp: number;
  taxInclusive: boolean;
  deposit: number;
  stockQty: number;
  imagePath: string | null;
  trackStock: boolean;
}

export interface CartLine {
  productId: string;
  variantId: string | null;
  name: string;
  saleType: string;
  unitCode: string | null;
  quantityMilli: number; // milli-unités
  unitPrice: number; // unités mineures
  discountBp: number;
  taxBp: number;
  taxInclusive: boolean;
  deposit: number;
  trackStock: boolean;
  stockQty: number;
  notes: string | null;
}

export interface PaymentLine {
  methodId: string;
  methodName: string;
  amount: number;
  currency: string;
  exchangeRateScaled: number;
  reference: string | null;
}

function divRoundHalfUp(n: number, d: number): number {
  if (n >= 0) return Math.floor((n + d / 2) / d);
  return -Math.floor((-n + d / 2) / d);
}

export function lineAmount(qtyMilli: number, unitPrice: number): number {
  return divRoundHalfUp(qtyMilli * unitPrice, 1000);
}

export function discountAmount(base: number, bp: number): number {
  return divRoundHalfUp(base * bp, 10_000);
}

export function taxFromTtc(ttc: number, bp: number): number {
  return divRoundHalfUp(ttc * bp, 10_000 + bp);
}

export function taxFromHt(ht: number, bp: number): number {
  return divRoundHalfUp(ht * bp, 10_000);
}

export interface CartTotals {
  grossTotal: number; // avant remises
  discountTotal: number;
  subtotalHt: number;
  taxTotal: number;
  total: number; // TTC
  depositTotal: number;
  paidTotal: number;
  changeDue: number;
  remaining: number;
}

export function computeTotals(lines: CartLine[], payments: PaymentLine[]): CartTotals {
  let grossTotal = 0;
  let discountTotal = 0;
  let taxTotal = 0;
  let subtotalHt = 0;
  let depositTotal = 0;
  let total = 0;
  for (const l of lines) {
    const gross = lineAmount(l.quantityMilli, l.unitPrice);
    const discount = discountAmount(gross, l.discountBp);
    grossTotal += gross;
    discountTotal += discount;
    depositTotal += divRoundHalfUp(l.quantityMilli * l.deposit, 1000);
    const net = gross - discount;
    if (l.taxInclusive) {
      // TTC : la taxe est contenue dans le net
      const tax = taxFromTtc(net, l.taxBp);
      taxTotal += tax;
      subtotalHt += net - tax;
      total += net;
    } else {
      // HT : la taxe s'ajoute
      const tax = taxFromHt(net, l.taxBp);
      taxTotal += tax;
      subtotalHt += net;
      total += net + tax;
    }
  }
  total += depositTotal;
  const paidTotal = payments.reduce((s, p) => s + p.amount, 0);
  const changeDue = Math.max(0, paidTotal - total);
  const remaining = Math.max(0, total - paidTotal);
  return { grossTotal, discountTotal, subtotalHt, taxTotal, total, depositTotal, paidTotal, changeDue, remaining };
}

interface CartState {
  lines: CartLine[];
  payments: PaymentLine[];
  customerId: string | null;
  customerName: string | null;
  activeLineId: string | null;
  addProduct: (p: PosProduct, quantityMilli?: number) => void;
  setQty: (index: number, qtyMilli: number) => void;
  setPrice: (index: number, price: number) => void;
  setDiscount: (index: number, bp: number) => void;
  removeLine: (index: number) => void;
  clear: () => void;
  addPayment: (p: PaymentLine) => void;
  updatePayment: (index: number, amount: number) => void;
  removePayment: (index: number) => void;
  setCustomer: (id: string | null, name: string | null) => void;
  totals: () => CartTotals;
}

export const useCart = create<CartState>((set, get) => ({
  lines: [],
  payments: [],
  customerId: null,
  customerName: null,
  activeLineId: null,

  addProduct: (p, quantityMilli = 1000) => {
    const state = get();
    // même produit → incrémente la quantité d'une unité
    const existing = state.lines.findIndex((l) => l.productId === p.id && (l.variantId ?? "") === (p.variantId ?? "") && l.discountBp === 0);
    if (existing >= 0) {
      const lines = [...state.lines];
      lines[existing] = { ...lines[existing], quantityMilli: lines[existing].quantityMilli + quantityMilli };
      set({ lines });
      return;
    }
    set({
      lines: [
        ...state.lines,
        {
          productId: p.id,
          variantId: p.variantId,
          name: p.variantName ? `${p.name} (${p.variantName})` : p.name,
          saleType: p.saleType,
          unitCode: p.unitCode,
          quantityMilli,
          unitPrice: p.price,
          discountBp: 0,
          taxBp: p.taxBp,
          taxInclusive: p.taxInclusive,
          deposit: p.deposit,
          trackStock: p.trackStock,
          stockQty: p.stockQty,
          notes: null,
        },
      ],
    });
  },

  setQty: (index, qtyMilli) => {
    const lines = [...get().lines];
    if (!Number.isFinite(qtyMilli) || !lines[index]) return;
    if (qtyMilli <= 0) lines.splice(index, 1);
    else lines[index] = { ...lines[index], quantityMilli: qtyMilli };
    set({ lines });
  },
  setPrice: (index, price) => {
    const lines = [...get().lines];
    if (lines[index]) lines[index] = { ...lines[index], unitPrice: Math.max(0, price) };
    set({ lines });
  },
  setDiscount: (index, bp) => {
    const lines = [...get().lines];
    if (lines[index]) lines[index] = { ...lines[index], discountBp: Math.max(0, Math.min(10000, bp)) };
    set({ lines });
  },
  removeLine: (index) => set({ lines: get().lines.filter((_, i) => i !== index) }),
  clear: () => set({ lines: [], payments: [], customerId: null, customerName: null, activeLineId: null }),

  addPayment: (p) => set({ payments: [...get().payments, p] }),
  updatePayment: (index, amount) => {
    const payments = [...get().payments];
    if (payments[index]) payments[index] = { ...payments[index], amount: Math.max(0, amount) };
    set({ payments });
  },
  removePayment: (index) => set({ payments: get().payments.filter((_, i) => i !== index) }),
  setCustomer: (id, name) => set({ customerId: id, customerName: name }),

  totals: () => computeTotals(get().lines, get().payments),
}));

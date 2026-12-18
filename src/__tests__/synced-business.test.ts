import { describe, expect, it } from "vitest";
import type { OfflineStoreCopyEntity } from "@/services/api";
import {
  summarizeSyncedBusiness,
  SYNCED_ENTITY_VIEWS,
  type SyncedBusinessData,
} from "@/modules/platform/synced-business";

function entity(entityType: string, entityId: string, payload: Record<string, unknown>): OfflineStoreCopyEntity {
  return { entityType, entityId, payload, rowVersion: 1, serverSeq: 1 };
}

describe("summarizeSyncedBusiness", () => {
  it("exposes every synchronized business entity in an admin module", () => {
    const synchronizedEntities = [
      "currencies", "exchange_rates", "units", "unit_conversions", "tax_rates", "payment_modes",
      "expense_categories", "accounting_accounts", "accounting_journals", "accounting_periods",
      "categories", "brands", "warehouses", "suppliers", "customers", "products", "product_variants",
      "product_barcodes", "price_history", "stock_levels", "stock_lots", "stock_movement",
      "purchase_orders", "purchase_items", "goods_receipts", "goods_receipt_items", "supplier_payments",
      "sales", "sale_items", "sale_payments", "refunds", "refund_items", "customer_payments",
      "held_baskets", "cash_registers", "register_session", "cash_movement", "expenses", "revenues",
      "losses", "invoices", "accounting_entries", "accounting_entry_lines", "count_sessions",
      "count_session_items", "count_rotation",
    ];
    const visibleEntities = new Set(
      Object.values(SYNCED_ENTITY_VIEWS).flatMap((types) => types ?? []),
    );

    expect(synchronizedEntities.filter((entityType) => !visibleEntities.has(entityType))).toEqual([]);
  });

  it("summarizes synchronized register sessions and cash movement directions", () => {
    const data: SyncedBusinessData = {
      cash_registers: [entity("cash_registers", "register-1", { name: "Front" })],
      register_session: [
        entity("register_session", "session-1", { status: "open", variance: 0 }),
        entity("register_session", "session-2", { status: "closed", variance: -250 }),
      ],
      cash_movement: [
        entity("cash_movement", "movement-1", { movement_type: "sale", amount: 5000 }),
        entity("cash_movement", "movement-2", { movement_type: "out", amount: -700 }),
      ],
    };

    expect(summarizeSyncedBusiness("pos", data)).toEqual([
      { key: "registers", value: 1, kind: "count" },
      { key: "cashSessions", value: 2, kind: "count" },
      { key: "openSessions", value: 1, kind: "count" },
      { key: "cashIn", value: 5000, kind: "money" },
      { key: "cashOut", value: 700, kind: "money" },
      { key: "cashVariance", value: -250, kind: "money" },
    ]);
  });

  it("summarizes sales, payments, and refunds while excluding voided sales", () => {
    const data: SyncedBusinessData = {
      sales: [
        entity("sales", "sale-1", { status: "completed", total: 12500 }),
        entity("sales", "sale-2", { status: "cancelled", total: 8000 }),
      ],
      refunds: [entity("refunds", "refund-1", { amount: 1500 })],
      sale_payments: [entity("sale_payments", "payment-1", { amount_main: "10000" })],
    };

    expect(summarizeSyncedBusiness("sales", data)).toEqual([
      { key: "tickets", value: 1, kind: "count" },
      { key: "salesAmount", value: 12500, kind: "money" },
      { key: "refundAmount", value: 1500, kind: "money" },
      { key: "paymentsAmount", value: 10000, kind: "money" },
    ]);
  });

  it("summarizes purchase receipts and partner balances from their distinct entities", () => {
    const data: SyncedBusinessData = {
      purchase_orders: [entity("purchase_orders", "po-1", { total_amount: 9000 })],
      goods_receipts: [entity("goods_receipts", "receipt-1", { total_amount: 6000 })],
      supplier_payments: [entity("supplier_payments", "supplier-payment-1", { amount: 2000 })],
      customers: [entity("customers", "customer-1", { balance: 3500 })],
      customer_payments: [entity("customer_payments", "customer-payment-1", { amount: 1500 })],
      suppliers: [entity("suppliers", "supplier-1", { balance: 7000 })],
    };

    expect(summarizeSyncedBusiness("purchases", data)).toEqual([
      { key: "orders", value: 1, kind: "count" },
      { key: "ordersAmount", value: 9000, kind: "money" },
      { key: "receipts", value: 1, kind: "count" },
      { key: "supplierPaymentsAmount", value: 2000, kind: "money" },
    ]);
    expect(summarizeSyncedBusiness("customers", data)).toEqual([
      { key: "customers", value: 1, kind: "count" },
      { key: "customerBalance", value: 3500, kind: "money" },
      { key: "customerPaymentsAmount", value: 1500, kind: "money" },
    ]);
    expect(summarizeSyncedBusiness("suppliers", data)).toEqual([
      { key: "suppliers", value: 1, kind: "count" },
      { key: "supplierBalance", value: 7000, kind: "money" },
      { key: "ordersAmount", value: 9000, kind: "money" },
      { key: "supplierPaymentsAmount", value: 2000, kind: "money" },
    ]);
  });

  it("reports accounting imbalance per entry and totals both sides", () => {
    const data: SyncedBusinessData = {
      accounting_entries: [
        entity("accounting_entries", "entry-1", { amount_debit: 2500, amount_credit: "2500" }),
        entity("accounting_entries", "entry-2", { amount_debit: 4000, amount_credit: 3900 }),
      ],
    };

    expect(summarizeSyncedBusiness("accounting", data)).toEqual([
      { key: "entries", value: 2, kind: "count" },
      { key: "debitTotal", value: 6500, kind: "money" },
      { key: "creditTotal", value: 6400, kind: "money" },
      { key: "unbalancedEntries", value: 1, kind: "count" },
    ]);
  });

  it("provides cross-domain report totals from the synchronized copy", () => {
    const data: SyncedBusinessData = {
      sales: [entity("sales", "sale-1", { total: 7000 })],
      refunds: [entity("refunds", "refund-1", { amount: 500 })],
      purchase_orders: [entity("purchase_orders", "po-1", { total_amount: 3000 })],
      expenses: [entity("expenses", "expense-1", { amount: 600 })],
      revenues: [entity("revenues", "revenue-1", { amount: 200 })],
      losses: [entity("losses", "loss-1", { total_cost: 100 })],
    };

    expect(summarizeSyncedBusiness("reports", data)).toEqual([
      { key: "salesAmount", value: 7000, kind: "money" },
      { key: "refundAmount", value: 500, kind: "money" },
      { key: "ordersAmount", value: 3000, kind: "money" },
      { key: "expensesAmount", value: 600, kind: "money" },
      { key: "revenuesAmount", value: 200, kind: "money" },
      { key: "lossesAmount", value: 100, kind: "money" },
    ]);
  });
});

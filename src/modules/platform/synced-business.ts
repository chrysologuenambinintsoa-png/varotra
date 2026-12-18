import type { OfflineStoreCopyEntity } from "@/services/api";
import type { ViewKey } from "@/layouts/AppLayout";

export type SyncedBusinessMetric = {
  key: string;
  value: number;
  kind: "count" | "money";
};

export type SyncedBusinessData = Record<string, OfflineStoreCopyEntity[]>;

export const SYNCED_ENTITY_VIEWS: Partial<Record<ViewKey, string[]>> = {
  dashboard: ["sales", "sale", "stock_levels", "products", "register_session", "cash_movement", "expenses", "revenues", "losses"],
  pos: ["sales", "sale", "sale_items", "sale_payments", "cash_registers", "register_session", "cash_movement", "held_baskets"],
  products: ["products", "product_variants", "product_barcodes", "price_history", "units", "unit_conversions", "tax_rates", "currencies"],
  categories: ["categories", "brands"],
  inventory: ["stock_levels", "stock_lots", "stock_movement", "stock_movements", "warehouses", "products", "count_sessions", "count_session_items", "count_rotation"],
  suppliers: ["suppliers", "supplier_payments", "purchase_orders", "goods_receipts"],
  purchases: ["purchase_orders", "purchase_items", "goods_receipts", "goods_receipt_items", "supplier_payments"],
  customers: ["customers", "customer_payments", "invoices"],
  sales: ["sales", "sale", "sale_items", "sale_payments", "refunds", "refund_items", "invoices"],
  expenses: ["expenses", "expense_categories", "cash_movement", "accounting_entries"],
  revenues: ["revenues", "cash_movement", "accounting_entries"],
  losses: ["losses", "stock_movements", "stock_movement", "accounting_entries"],
  accounting: ["accounting_accounts", "accounting_journals", "accounting_periods", "accounting_entries", "accounting_entry_lines"],
  reports: ["sales", "sale", "refunds", "stock_levels", "purchase_orders", "register_session", "cash_movement", "expenses", "revenues", "losses", "accounting_entries", "invoices"],
  settings: ["currencies", "exchange_rates", "units", "unit_conversions", "tax_rates", "payment_modes", "expense_categories", "accounting_accounts", "accounting_journals", "accounting_periods"],
};

export const BUSINESS_OVERVIEW_ENTITY_TYPES: Partial<Record<ViewKey, string[]>> = {
  pos: ["cash_registers", "register_session", "cash_movement", "sales", "currencies"],
  sales: ["sales", "refunds", "sale_payments", "currencies"],
  purchases: ["purchase_orders", "goods_receipts", "supplier_payments", "currencies"],
  customers: ["customers", "customer_payments", "currencies"],
  suppliers: ["suppliers", "purchase_orders", "supplier_payments", "currencies"],
  accounting: ["accounting_entries", "currencies"],
  expenses: ["expenses", "currencies"],
  revenues: ["revenues", "currencies"],
  losses: ["losses", "currencies"],
  reports: ["sales", "refunds", "purchase_orders", "expenses", "revenues", "losses", "currencies"],
};

function numericValue(payload: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

function sum(data: SyncedBusinessData, entityType: string, ...fields: string[]): number {
  return (data[entityType] ?? []).reduce(
    (total, entity) => total + numericValue(entity.payload, ...fields),
    0,
  );
}

function metric(key: string, value: number, kind: SyncedBusinessMetric["kind"]): SyncedBusinessMetric {
  return { key, value, kind };
}

function activeSales(data: SyncedBusinessData): OfflineStoreCopyEntity[] {
  return (data.sales ?? []).filter((entity) => {
    const status = String(entity.payload.status ?? "").toLocaleLowerCase();
    return !["cancelled", "canceled", "void", "reversed"].includes(status);
  });
}

function salesTotal(data: SyncedBusinessData): number {
  return activeSales(data).reduce(
    (total, entity) => total + numericValue(entity.payload, "total"),
    0,
  );
}

function expenseTotal(data: SyncedBusinessData): number {
  return sum(data, "expenses", "amount", "total_amount");
}

function revenueTotal(data: SyncedBusinessData): number {
  return sum(data, "revenues", "amount", "total_amount");
}

function lossTotal(data: SyncedBusinessData): number {
  return sum(data, "losses", "total_cost", "amount");
}

function cashMovementTotal(
  data: SyncedBusinessData,
  movementTypes: string[],
): number {
  return (data.cash_movement ?? []).reduce((total, entity) => {
    const movementType = String(entity.payload.movement_type ?? "").toLocaleLowerCase();
    return movementTypes.includes(movementType)
      ? total + Math.abs(numericValue(entity.payload, "amount"))
      : total;
  }, 0);
}

export function summarizeSyncedBusiness(
  view: ViewKey,
  data: SyncedBusinessData,
): SyncedBusinessMetric[] {
  switch (view) {
    case "pos": {
      const sessions = data.register_session ?? [];
      return [
        metric("registers", (data.cash_registers ?? []).length, "count"),
        metric("cashSessions", sessions.length, "count"),
        metric("openSessions", sessions.filter((session) =>
          String(session.payload.status ?? "").toLocaleLowerCase() === "open",
        ).length, "count"),
        metric("cashIn", cashMovementTotal(data, ["sale", "revenue", "customer_payment", "in"]), "money"),
        metric("cashOut", cashMovementTotal(data, ["refund", "expense", "supplier_payment", "out"]), "money"),
        metric("cashVariance", sum(data, "register_session", "variance"), "money"),
      ];
    }
    case "sales":
      return [
        metric("tickets", activeSales(data).length, "count"),
        metric("salesAmount", salesTotal(data), "money"),
        metric("refundAmount", sum(data, "refunds", "amount"), "money"),
        metric("paymentsAmount", sum(data, "sale_payments", "amount_main", "amount"), "money"),
      ];
    case "purchases":
      return [
        metric("orders", (data.purchase_orders ?? []).length, "count"),
        metric("ordersAmount", sum(data, "purchase_orders", "total_amount"), "money"),
        metric("receipts", (data.goods_receipts ?? []).length, "count"),
        metric("supplierPaymentsAmount", sum(data, "supplier_payments", "amount_main", "amount"), "money"),
      ];
    case "customers":
      return [
        metric("customers", (data.customers ?? []).length, "count"),
        metric("customerBalance", sum(data, "customers", "balance"), "money"),
        metric("customerPaymentsAmount", sum(data, "customer_payments", "amount_main", "amount"), "money"),
      ];
    case "suppliers":
      return [
        metric("suppliers", (data.suppliers ?? []).length, "count"),
        metric("supplierBalance", sum(data, "suppliers", "balance"), "money"),
        metric("ordersAmount", sum(data, "purchase_orders", "total_amount"), "money"),
        metric("supplierPaymentsAmount", sum(data, "supplier_payments", "amount_main", "amount"), "money"),
      ];
    case "accounting": {
      const entries = data.accounting_entries ?? [];
      const debits = sum(data, "accounting_entries", "amount_debit");
      const credits = sum(data, "accounting_entries", "amount_credit");
      const unbalanced = entries.filter((entry) =>
        numericValue(entry.payload, "amount_debit") !== numericValue(entry.payload, "amount_credit"),
      ).length;
      return [
        metric("entries", entries.length, "count"),
        metric("debitTotal", debits, "money"),
        metric("creditTotal", credits, "money"),
        metric("unbalancedEntries", unbalanced, "count"),
      ];
    }
    case "expenses":
      return [
        metric("expenses", (data.expenses ?? []).length, "count"),
        metric("expensesAmount", expenseTotal(data), "money"),
      ];
    case "revenues":
      return [
        metric("revenues", (data.revenues ?? []).length, "count"),
        metric("revenuesAmount", revenueTotal(data), "money"),
      ];
    case "losses":
      return [
        metric("losses", (data.losses ?? []).length, "count"),
        metric("lossesAmount", lossTotal(data), "money"),
      ];
    case "reports":
      return [
        metric("salesAmount", salesTotal(data), "money"),
        metric("refundAmount", sum(data, "refunds", "amount"), "money"),
        metric("ordersAmount", sum(data, "purchase_orders", "total_amount"), "money"),
        metric("expensesAmount", expenseTotal(data), "money"),
        metric("revenuesAmount", revenueTotal(data), "money"),
        metric("lossesAmount", lossTotal(data), "money"),
      ];
    default:
      return [];
  }
}

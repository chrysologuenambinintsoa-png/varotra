// Couche d'accès aux commandes backend — wrappers typés par domaine.
// Chaque fonction renvoie les données sérialisées par serde (camelCase).
import { invoke } from "./ipc";
import type { PageData } from "@/components/ui";

// ---------- Noyau ----------

export interface SaleItemPayload {
  productId: string;
  variantId?: string | null;
  quantityMilli: number;
  unitPrice?: number | null;
  discountBp: number;
  notes?: string | null;
}
export interface PaymentPayload {
  methodId: string;
  amount: number;
  currency: string;
  exchangeRateScaled: number;
  reference?: string | null;
}
export interface SalePayload {
  warehouseId: string;
  registerId?: string | null;
  customerId?: string | null;
  items: SaleItemPayload[];
  payments: PaymentPayload[];
  note?: string | null;
  heldBasketId?: string | null;
}
export interface SaleResult {
  saleId: string;
  saleNo: string;
  invoiceId: string | null;
  invoiceNo: string | null;
  subtotalHt: number;
  discountTotal: number;
  taxTotal: number;
  total: number;
  paidTotal: number;
  changeDue: number;
  creditAdded: number;
}

export const api = {
  // système
  bootStatus: () => invoke<import("@/stores/app").BootStatus>("boot_status"),
  appInfo: () => invoke<{ name: string; version: string; installId: string; dataDir: string }>("app_info"),
  dbIntegrity: () => invoke<{ result: string }>("db_integrity"),
  importFile: (sourcePath: string, kind: string) => invoke<string>("import_file", { sourcePath, kind }),
  saveFile: (path: string, contentB64: string) => invoke<string>("save_file", { path, contentB64 }),
  readFileB64: (path: string) => invoke<string>("read_file_b64", { path }),
  openPath: (path: string) => invoke<void>("open_path", { path }),

  // auth
  login: (username: string, password: string) =>
    invoke<{ token: string; context: import("@/stores/app").AuthContext }>("login", { username, password }),
  unlockPin: (username: string, pin: string) =>
    invoke<{ token: string; context: import("@/stores/app").AuthContext }>("unlock_pin", { username, pin }),
  me: (token: string) => invoke<import("@/stores/app").AuthContext>("me", { token }),
  changePassword: (token: string, targetUser: string | null, newPassword: string) =>
    invoke<void>("change_password", { token, targetUser, newPassword }),
  setPin: (token: string, targetUser: string | null, pin: string) =>
    invoke<void>("set_pin", { token, targetUser, pin }),
  generateRecoveryCode: (token: string, targetUser: string | null) =>
    invoke<string>("generate_recovery_code", { token, targetUser }),
  recoverAdmin: (username: string, recoveryCode: string, newPassword: string) =>
    invoke<void>("recover_admin", { username, recoveryCode, newPassword }),
  helloStatus: (token: string, username: string | null) =>
    invoke<{ registered: boolean; available: boolean }>("hello_status", { token, username }),
  helloRegisterStart: (token: string, username: string, rpId: string) =>
    invoke<{ challenge: string }>("hello_register_start", { token, username, rpId }),
  helloRegisterFinish: (token: string, username: string, attestation: unknown) =>
    invoke<void>("hello_register_finish", { token, username, attestation }),
  helloAssertStart: (username: string) =>
    invoke<{ challenge: string; credentialId: string }>("hello_assert_start", { username }),
  helloAssertFinish: (username: string, rpId: string, assertion: unknown) =>
    invoke<{ token: string; context: import("@/stores/app").AuthContext }>("hello_assert_finish", { username, rpId, assertion }),

  // magasin & assistant
  getStore: () => invoke<import("@/stores/app").StoreInfo | null>("get_store"),
  completeSetup: (payload: unknown) => invoke<{ storeId: string; adminUserId: string; recoveryCode: string | null }>("complete_setup", { payload }),
  updateStore: (token: string, store: unknown) => invoke<void>("update_store", { token, store }),
  resetBusinessData: (token: string) => invoke<void>("reset_business_data", { token }),
  deleteStoreAccount: (token: string) => invoke<void>("delete_store_account", { token }),
  loadDemoData: (token: string) => invoke<{ products: number; suppliers: number } | unknown>("load_demo_data", { token }),

  // licence
  licenseStatus: () => invoke<LicenseStatus>("license_status"),
  licenseActivate: (tokenPayload: string) => invoke<LicenseStatus>("license_activate", { tokenPayload }),
  licenseHistory: () => invoke<Array<{ id: string; event: string; detail: string | null; occurredAt: string }>>("license_history"),
  licenseDeactivate: (token: string) => invoke<void>("license_deactivate", { token }),

  // paramètres
  settingsGet: (token: string) => invoke<Record<string, unknown>>("settings_get", { token }),
  settingsSet: (token: string, values: Record<string, unknown>) => invoke<void>("settings_set", { token, values }),
  currenciesList: () => invoke<CurrencyRow[]>("currencies_list"),
  currencySave: (token: string, currency: Record<string, unknown>) => invoke<void>("currency_save", { token, currency }),
  currencySetMain: (token: string, code: string) => invoke<void>("currency_set_main", { token, code }),
  exchangeRates: (code: string) => invoke<Array<{ code: string; rate: number; date: string }>>("exchange_rates", { code }),
  taxesList: () => invoke<TaxRow[]>("taxes_list"),
  taxSave: (token: string, tax: Record<string, unknown>) => invoke<string>("tax_save", { token, tax }),
  paymentModesList: () => invoke<PaymentModeRow[]>("payment_modes_list"),
  paymentModeSave: (token: string, mode: Record<string, unknown>) => invoke<string>("payment_mode_save", { token, mode }),
  expenseCategoriesList: () => invoke<ExpenseCategoryRow[]>("expense_categories_list"),
  expenseCategorySave: (token: string, category: Record<string, unknown>) => invoke<string>("expense_category_save", { token, category }),
  unitsList: () => invoke<UnitRow[]>("units_list"),
  unitSave: (token: string, unit: Record<string, unknown>) => invoke<string>("unit_save", { token, unit }),
  warehousesList: () => invoke<WarehouseRow[]>("warehouses_list"),

  // catalogue
  categoriesList: () => invoke<CategoryRow[]>("categories_list"),
  categorySave: (token: string, category: Record<string, unknown>) => invoke<string>("category_save", { token, category }),
  categoryDelete: (token: string, id: string) => invoke<void>("category_delete", { token, id }),
  brandsList: () => invoke<BrandRow[]>("brands_list"),
  brandSave: (token: string, brand: Record<string, unknown>) => invoke<string>("brand_save", { token, brand }),
  productsList: (args: { token: string; query?: string; categoryId?: string; status?: string; warehouseId?: string; page?: number; pageSize?: number }) =>
    invoke<PageData<ProductRow>>("products_list", args),
  productGet: (token: string, id: string) => invoke<ProductRow>("product_get", { token, id }),
  productSave: (token: string, product: unknown) => invoke<string>("product_save", { token, product }),
  productArchive: (token: string, id: string, archive: boolean) => invoke<void>("product_archive", { token, id, archive }),
  productDelete: (token: string, id: string) => invoke<void>("product_delete", { token, id }),
  productDuplicate: (token: string, id: string) => invoke<string>("product_duplicate", { token, id }),
  productPriceHistory: (token: string, id: string) => invoke<Array<{ field: string; oldValue: string | null; newValue: string | null; changedBy: string | null; changedAt: string }>>("product_price_history", { token, id }),
  productMovements: (token: string, id: string, page?: number) => invoke<PageData<MovementRow>>("product_movements", { token, id, page }),
  productPurchaseHistory: (token: string, id: string) => invoke<Array<{ date: string; supplier: string; qty: number; cost: number }>>("product_purchase_history", { token, id }),
  barcodeGenerate: (token: string, prefix?: string) => invoke<string>("barcode_generate", { token, prefix }),
  productsImportCsv: (token: string, content: string, warehouseId?: string) => invoke<{ created: number; skipped: number }>("products_import_csv", { token, content, warehouseId }),
  productsExportCsv: (token: string) => invoke<string>("products_export_csv", { token }),
  posSearch: (token: string, query?: string, categoryId?: string, warehouseId?: string) => invoke<PosProductRow[]>("pos_search", { token, query, categoryId, warehouseId }),

  // stock
  stockLevels: (args: { token: string; warehouseId?: string; query?: string; filter?: string; page?: number; pageSize?: number }) => invoke<PageData<StockLevelRow>>("stock_levels", args),
  stockAdjust: (token: string, input: unknown) => invoke<{ costDelta: number }>("stock_adjust", { token, input }),
  stockTransfer: (token: string, input: unknown) => invoke<void>("stock_transfer", { token, input }),
  stockLoss: (token: string, input: unknown) => invoke<{ lossId: string; lossNo: string; totalCost: number; entryId: string }>("stock_loss", { token, input }),
  inventoryCount: (token: string, warehouseId: string, items: Array<{ productId: string; countedMilli: number }>) => invoke<{ adjusted: number; lossTotal: number; gainTotal: number }>("inventory_count", { token, warehouseId, items }),
  stockAlerts: (token: string, warehouseId?: string) => invoke<AlertRow[]>("stock_alerts", { token, warehouseId }),
  restockSuggestions: (token: string, warehouseId?: string) => invoke<RestockRow[]>("restock_suggestions", { token, warehouseId }),
  stockLots: (token: string, productId?: string, warehouseId?: string) => invoke<LotRow[]>("stock_lots", { token, productId, warehouseId }),
  stockMovements: (args: { token: string; productId?: string; warehouseId?: string; page?: number; pageSize?: number }) => invoke<PageData<MovementRow>>("stock_movements", args),
  stockValuation: (token: string, warehouseId?: string) => invoke<ValuationRow>("stock_valuation", { token, warehouseId }),
  stockAddInitial: (token: string, productId: string, warehouseId: string, quantityMilli: number, unitCost: number) => invoke<void>("stock_add_initial", { token, productId, warehouseId, quantityMilli, unitCost }),

  // partenaires
  suppliersList: (token: string, query?: string) => invoke<SupplierRow[]>("suppliers_list", { token, query }),
  supplierSave: (token: string, supplier: unknown) => invoke<string>("supplier_save", { token, supplier }),
  supplierPay: (token: string, input: unknown) => invoke<string>("supplier_pay", { token, input }),
  supplierStatement: (token: string, supplierId: string, from: string, to: string) => invoke<Array<{ date: string; label: string; debit: number; credit: number }>>("supplier_statement", { token, supplierId, from, to }),
  supplierDocumentImport: (token: string, input: unknown) => invoke<string>("supplier_document_import", { token, input }),
  supplierDocumentsList: (token: string, supplierId?: string) => invoke<SupplierDocRow[]>("supplier_documents_list", { token, supplierId }),
  supplierDocumentMatch: (token: string, docId: string, purchaseId: string) => invoke<void>("supplier_document_match", { token, docId, purchaseId }),
  supplierDebts: (token: string) => invoke<Array<{ id: string; name: string; balance: number; creditDays: number }>>("supplier_debts", { token }),
  customersList: (token: string, query?: string, withDebtOnly?: boolean) => invoke<CustomerRow[]>("customers_list", { token, query, withDebtOnly }),
  customerSave: (token: string, customer: unknown) => invoke<string>("customer_save", { token, customer }),
  customerPay: (token: string, input: unknown) => invoke<string>("customer_pay", { token, input }),
  customerStatement: (token: string, customerId: string, from: string, to: string) => invoke<Array<{ date: string; label: string; debit: number; credit: number }>>("customer_statement", { token, customerId, from, to }),
  customerDebts: (token: string) => invoke<Array<{ id: string; name: string; phone: string | null; balance: number; creditLimit: number }>>("customer_debts", { token }),

  // achats
  poCreate: (token: string, input: unknown) => invoke<{ id: string; poNo: string; totalAmount: number }>("po_create", { token, input }),
  poCancel: (token: string, poId: string) => invoke<void>("po_cancel", { token, poId }),
  poList: (token: string, status?: string, page?: number, pageSize?: number) => invoke<PageData<PoRow>>("po_list", { token, status, page, pageSize }),
  poGet: (token: string, poId: string) => invoke<PoDetail>("po_get", { token, poId }),
  goodsReceive: (token: string, input: unknown) => invoke<{ receiptId: string; receiptNo: string }>("goods_receive", { token, input }),
  receiptsList: (token: string, page?: number, pageSize?: number) => invoke<PageData<ReceiptRow>>("receipts_list", { token, page, pageSize }),

  // ventes
  saleCreate: (token: string, input: SalePayload) => invoke<SaleResult>("sale_create", { token, input }),
  salesList: (args: { token: string; from: string; to: string; status?: string; userId?: string; query?: string; page?: number; pageSize?: number }) => invoke<PageData<SaleRow>>("sales_list", args),
  saleGet: (token: string, saleId: string) => invoke<Record<string, unknown>>("sale_get", { token, saleId }),
  saleRefund: (token: string, input: { saleId: string; refundType: string; items: Array<{ saleItemId: string; quantityMilli: number }>; reason: string; restock: boolean }) => invoke<{ refundId: string; refundNo: string; amount: number }>("sale_refund", { token, input }),
  heldBasketHold: (token: string, name: string, registerId: string, payload: unknown) => invoke<string>("held_basket_hold", { token, name, registerId, payload }),
  heldBasketList: (token: string, registerId: string) => invoke<Array<{ id: string; name: string; payload: string; userName: string; createdAt: string }>>("held_basket_list", { token, registerId }),
  heldBasketDelete: (token: string, id: string) => invoke<void>("held_basket_delete", { token, id }),

  // caisse
  registersList: (token: string) => invoke<RegisterRow[]>("registers_list", { token }),
  cashOpenSession: (token: string, registerId: string, openingFloat: number) => invoke<string>("cash_open_session", { token, registerId, openingFloat }),
  cashCurrentSession: (token: string, registerId: string) => invoke<CashSessionRow | null>("cash_current_session", { token, registerId }),
  cashCloseSession: (token: string, sessionId: string, countedCash: number, countedJson: unknown, note: string | null) => invoke<{ sessionId: string; expectedCash: number; countedCash: number; variance: number }>("cash_close_session", { token, sessionId, countedCash, countedJson, note }),
  cashManualMovement: (token: string, sessionId: string, movementType: string, amount: number, reason: string) => invoke<void>("cash_manual_movement", { token, sessionId, movementType, amount, reason }),
  cashSessionsHistory: (token: string, page?: number, pageSize?: number) => invoke<PageData<CashSessionRow>>("cash_sessions_history", { token, page, pageSize }),

  // finance
  expenseAdd: (token: string, input: unknown) => invoke<{ id: string; entryId: string }>("expense_add", { token, input }),
  expenseDelete: (token: string, expenseId: string) => invoke<void>("expense_delete", { token, expenseId }),
  expensesList: (args: { token: string; from: string; to: string; categoryId?: string; page?: number; pageSize?: number }) => invoke<PageData<ExpenseRow>>("expenses_list", args),
  revenuesList: (args: { token: string; from: string; to: string; page?: number; pageSize?: number }) => invoke<RevenueEventsPage>("revenues_list", args),
  lossesList: (args: { token: string; from: string; to: string; page?: number; pageSize?: number }) => invoke<LossesPage>("losses_list", args),
  financeTotals: (token: string, from: string, to: string) => invoke<{ expenses: number; revenues: number; losses: number }>("finance_totals", { token, from, to }),

  // comptabilité
  accountingAccounts: (token: string) => invoke<AccountRow[]>("accounting_accounts", { token }),
  accountingJournals: (token: string) => invoke<JournalRow[]>("accounting_journals", { token }),
  entriesList: (args: { token: string; from: string; to: string; journalId?: string; page?: number; pageSize?: number }) => invoke<PageData<EntryRow>>("entries_list", args),
  entryManualCreate: (token: string, input: unknown) => invoke<string>("entry_manual_create", { token, input }),
  entryValidate: (token: string, entryId: string) => invoke<void>("entry_validate", { token, entryId }),
  entryReverse: (token: string, entryId: string) => invoke<string>("entry_reverse", { token, entryId }),
  trialBalance: (token: string, from: string, to: string) => invoke<Array<{ accountCode: string; accountName: string; accType: string; debit: number; credit: number; balance: number }>>("trial_balance", { token, from, to }),
  ledger: (token: string, accountCode: string, from: string, to: string) => invoke<Array<{ date: string; entryNo: string; memo: string; debit: number; credit: number; balance: number }>>("ledger", { token, accountCode, from, to }),
  incomeStatement: (token: string, from: string, to: string) => invoke<{ revenues: number; expenses: number; result: number }>("income_statement", { token, from, to }),
  vatReport: (token: string, from: string, to: string) => invoke<{ collected: number; deductible: number; payable: number }>("vat_report", { token, from, to }),
  periodClose: (token: string, year: number) => invoke<void>("period_close", { token, year }),
  periodsList: (token: string) => invoke<Array<{ year: number; startDate: string; endDate: string; status: string; closedAt: string | null }>>("periods_list", { token }),

  // rapports
  dashboard: (token: string, warehouseId?: string) => invoke<DashboardData>("dashboard", { token, warehouseId }),
  reportSales: (token: string, from: string, to: string) => invoke<Array<{ date: string; count: number; revenue: number; cost: number; margin: number }>>("report_sales", { token, from, to }),
  reportProducts: (token: string, from: string, to: string, ascending?: boolean, limit?: number) => invoke<Array<{ name: string; qty: number; revenue: number }>>("report_products", { token, from, to, ascending, limit }),
  reportMargins: (token: string, from: string, to: string, limit?: number) => invoke<Array<{ name: string; qty: number; revenue: number; cost: number; margin: number; rate: number }>>("report_margins", { token, from, to, limit }),
  reportEmployees: (token: string, from: string, to: string) => invoke<Array<{ name: string; sales: number; revenue: number }>>("report_employees", { token, from, to }),


  notificationsList: (token: string) => invoke<Array<{ id: string; level: string; title: string; message: string | null; module: string | null; isRead: boolean; createdAt: string }>>("notifications_list", { token }),
  notificationsMarkRead: (token: string, id: string | null) => invoke<void>("notifications_mark_read", { token, id }),

  // sauvegardes
  backupCreate: (token: string, destDir: string, kind?: string) => invoke<BackupRow>("backup_create", { token, destDir, kind }),
  backupsList: (token: string) => invoke<BackupRow[]>("backups_list", { token }),
  backupVerify: (token: string, path: string) => invoke<{ integrity: string }>("backup_verify", { token, path }),
  backupRestore: (token: string, backupPath: string) => invoke<{ integrity: string; safetyCopy: string }>("backup_restore", { token, backupPath }),

  // PDF
  invoicePdf: (token: string, saleId: string, format?: string) => invoke<string>("invoice_pdf", { token, saleId, format }),
  ticketPdf: (token: string, saleId: string, format?: string) => invoke<string>("ticket_pdf", { token, saleId, format }),
  reportPdf: (token: string, title: string, subtitle: string, columns: string[], rows: string[][]) => invoke<string>("report_pdf", { token, title, subtitle, columns, rows }),
};

// ---------- Types ----------

export interface LicenseStatus {
  state: "none" | "valid" | "expired" | "invalid";
  licensee: string | null;
  licenseType: string | null;
  edition: string | null;
  activatedAt: string | null;
  expiresAt: string | null;
  features: string[];
  installId: string;
}

export interface CurrencyRow { id: string; code: string; name: string; symbol: string; decimals: number; isMain: boolean; rateToMainScaled: number; isActive: boolean; }
export interface TaxRow { id: string; name: string; rateBp: number; isDefault: boolean; isActive: boolean; }
export interface PaymentModeRow { id: string; code: string; name: string; requiresRef: boolean; isCashLike: boolean; sort: number; isActive: boolean; }
export interface ExpenseCategoryRow { id: string; code: string; name: string; isSystem: boolean; isActive: boolean; }
export interface UnitRow { id: string; code: string; name: string; kind: string; isActive: boolean; }
export interface WarehouseRow { id: string; code: string | null; name: string; location: string | null; isDefault: boolean; isActive: boolean; }
export interface CategoryRow { id: string; name: string; parentId: string | null; code: string | null; sort: number; isActive: boolean; }
export interface BrandRow { id: string; name: string; isActive: boolean; }
export interface ProductRow {
  id: string; sku: string | null; name: string; description: string | null; imagePath: string | null;
  categoryId: string | null; categoryName: string | null; brandId: string | null; brandName: string | null;
  unitId: string | null; unitCode: string | null; saleUnitId: string | null; packSize: number | null; packPrice: number | null; saleType: string; trackStock: boolean; trackLot: boolean; trackExpiry: boolean;
  isDrink: boolean; costPrice: number; salePrice: number; promoPrice: number | null; promoStarts: string | null; promoEnds: string | null;
  taxRateId: string | null; taxBp: number; taxInclusive: boolean; minStock: number; maxStock: number;
  defaultWarehouseId: string | null; defaultSupplierId: string | null; supplierName: string | null; valuationMethod: string; deposit: number; shelfLifeDays: number | null; status: string;
  stockQty: number; barcodes: string[]; variants: Array<{ id: string; name: string; sku: string | null; costPrice: number; salePrice: number; promoPrice: number | null }>;
}
export interface PosProductRow {
  id: string; variantId: string | null; name: string; variantName: string | null; sku: string | null; barcode: string | null;
  categoryId: string | null; saleType: string; unitCode: string | null; price: number; packSize: number | null; packPrice: number | null; taxBp: number; taxInclusive: boolean;
  deposit: number; stockQty: number; imagePath: string | null; trackStock: boolean;
}
export interface StockLevelRow { productId: string; variantId: string; productName: string; warehouseId: string; quantity: number; cumpCost: number; minStock: number; maxStock: number; }
export interface MovementRow { id: string; occurredAt: string; movementType: string; productName: string; quantity: number; unitCost: number; totalCost: number; refType: string | null; userName: string | null; }
export interface AlertRow { kind: string; severity: string; productId: string; productName: string; message: string; }
export interface RestockRow { productId: string; productName: string; avgPerDay: number; stock: number; suggestedQty: number; }
export interface LotRow { id: string; productId: string; productName: string; warehouseId: string; lotCode: string; quantity: number; unitCost: number; expiresAt: string | null; status: string; }
export interface ValuationRow { totalValue: number; totalQuantity: number; productCount: number; }
export interface SupplierRow { id: string; name: string; contactName: string | null; phone: string | null; email: string | null; address: string | null; city: string | null; country: string | null; nif: string | null; stat: string | null; paymentTerms: string | null; creditDays: number; balance: number; notes: string | null; }
export interface SupplierDocRow { id: string; supplierId: string; docType: string; fileName: string; path: string; docDate: string | null; amount: number | null; currency: string | null; extracted: Record<string, unknown> | null; status: string; notes: string | null; createdAt: string; }
export interface CustomerRow { id: string; name: string; phone: string | null; email: string | null; address: string | null; city: string | null; notes: string | null; creditLimit: number; balance: number; totalPurchases: number; }
export interface PoRow { id: string; poNo: string; supplierName: string; status: string; createdAt: string; total: number; receivedTotal: number; itemCount: number; }
export interface PoDetail { id: string; poNo: string; supplierId: string; supplierName: string; warehouseId: string; status: string; createdAt: string; expectedDate: string | null; totalAmount: number; items: Array<{ id: string; productId: string; productName: string; quantityMilli: number; unitCost: number; receivedMilli: number; lineTotal: number }>; }
export interface ReceiptRow { id: string; receiptNo: string; supplierName: string; createdAt: string; invoiceNo: string | null; totalCost: number; itemCount: number; }
export interface SaleRow { id: string; saleNo: string; invoiceNo: string | null; saleDate: string; userName: string | null; customerName: string | null; status: string; total: number; costTotal: number; paymentSummary: string | null; }
export interface RegisterRow { id: string; name: string; location: string | null; isActive: boolean; openSessionId: string | null; }
export interface CashSessionRow { id: string; registerId: string; registerName: string; userName: string; openedAt: string; closedAt: string | null; openingFloat: number; expectedCash: number | null; countedCash: number | null; variance: number | null; status: string; note: string | null; }
export interface ExpenseRow { id: string; expenseDate: string; categoryName: string | null; amount: number; methodName: string | null; description: string | null; receiptPath: string | null; userName: string | null; }
export interface RevenueEventRow { id: string; eventType: "sale" | "return" | "cancellation"; revenueDate: string; label: string; amount: number; description: string | null; methodName: string | null; }
export type RevenueEventsPage = PageData<RevenueEventRow> & { totalAmount: number };
export type LossesPage = PageData<LossRow> & { totalAmount: number };
export interface LossRow { id: string; lossNo: string; lossDate: string; lossType: string; productName: string | null; quantity: number | null; totalCost: number; amount: number; reason: string | null; userName: string | null; }
export interface AccountRow { code: string; name: string; accType: string; isActive: boolean; }
export interface JournalRow { id: string; code: string; name: string; }
export interface EntryRow { id: string; entryNo: string; journalCode: string; entryDate: string; reference: string | null; memo: string | null; originType: string; originId: string | null; status: string; amount: number; lines: Array<{ accountCode: string; accountName: string; debit: number; credit: number; label: string | null }>; }
export interface BackupRow { path: string; sizeBytes: number; sha256: string; createdAt: string; kind: string; appVersion: string; }
export interface DashboardData {
  revenueToday: number; revenueMonth: number; salesCountToday: number; avgBasketToday: number;
  grossProfitMonth: number; expensesMonth: number; lossesMonth: number;
  stockValue: number; outOfStock: number; nearExpiry: number;
  customerDebts: number; supplierDebts: number;
  seriesDaily: Array<[string, number]>;
  seriesHourly: Array<[string, number]>;
  byCategory: Array<[string, number]>;
  byPayment: Array<[string, number]>;
  expenseByCategory: Array<[string, number]>;
  topProducts: Array<[string, number, number]>;
}

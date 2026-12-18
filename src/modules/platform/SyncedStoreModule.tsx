import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, EmptyState, Field, Spinner } from "@/components/ui";
import { Select } from "@/components/Select";
import { api, type OfflineStoreCopy, type OfflineStoreCopyEntity, type OfflineStoreCopyEntityType } from "@/services/api";
import type { CloudClient } from "@/services/cloud";
import type { RegisterDto, RegisterSummaryDto, StoreDto, StoreSummaryDto } from "@/services/cloud-types";
import type { ViewKey } from "@/layouts/AppLayout";
import { formatMoney, qtyMilliToString } from "@/services/format";
import { platformErrorMessage } from "@/modules/platform/errors";
import { summarizeSyncedStock, type SyncedStockSummary } from "@/modules/platform/synced-stock";
import {
  BUSINESS_OVERVIEW_ENTITY_TYPES,
  SYNCED_ENTITY_VIEWS,
  summarizeSyncedBusiness,
  type SyncedBusinessMetric,
} from "@/modules/platform/synced-business";

const VIEW_METRICS: Partial<Record<ViewKey, Array<{ label: string; entityTypes: string[] }>>> = {
  products: [
    { label: "products", entityTypes: ["products"] },
    { label: "variants", entityTypes: ["product_variants"] },
    { label: "barcodes", entityTypes: ["product_barcodes"] },
  ],
  categories: [
    { label: "categories", entityTypes: ["categories"] },
    { label: "brands", entityTypes: ["brands"] },
  ],
  sales: [
    { label: "tickets", entityTypes: ["sales", "sale"] },
    { label: "refunds", entityTypes: ["refunds", "refund_items"] },
    { label: "saleLines", entityTypes: ["sale_items"] },
    { label: "payments", entityTypes: ["sale_payments"] },
    { label: "invoices", entityTypes: ["invoices"] },
  ],
  purchases: [
    { label: "orders", entityTypes: ["purchase_orders"] },
    { label: "orderLines", entityTypes: ["purchase_items"] },
    { label: "receipts", entityTypes: ["goods_receipts"] },
    { label: "receiptLines", entityTypes: ["goods_receipt_items"] },
    { label: "payments", entityTypes: ["supplier_payments"] },
  ],
  customers: [
    { label: "customers", entityTypes: ["customers"] },
    { label: "payments", entityTypes: ["customer_payments"] },
  ],
  suppliers: [
    { label: "suppliers", entityTypes: ["suppliers"] },
    { label: "payments", entityTypes: ["supplier_payments"] },
  ],
  accounting: [
    { label: "accounts", entityTypes: ["accounting_accounts"] },
    { label: "journals", entityTypes: ["accounting_journals"] },
    { label: "periods", entityTypes: ["accounting_periods"] },
    { label: "entries", entityTypes: ["accounting_entries"] },
    { label: "entryLines", entityTypes: ["accounting_entry_lines"] },
  ],
  expenses: [{ label: "expenses", entityTypes: ["expenses"] }],
  revenues: [{ label: "revenues", entityTypes: ["revenues"] }],
  losses: [{ label: "losses", entityTypes: ["losses"] }],
  settings: [
    { label: "currencies", entityTypes: ["currencies"] },
    { label: "exchangeRates", entityTypes: ["exchange_rates"] },
    { label: "units", entityTypes: ["units"] },
    { label: "taxRates", entityTypes: ["tax_rates"] },
    { label: "paymentModes", entityTypes: ["payment_modes"] },
    { label: "expenseCategories", entityTypes: ["expense_categories"] },
    { label: "journals", entityTypes: ["accounting_journals"] },
  ],
};

const DEFAULT_ENTITY_TYPE: Partial<Record<ViewKey, string>> = {
  dashboard: "sales",
  pos: "sales",
  products: "products",
  categories: "categories",
  inventory: "stock_levels",
  suppliers: "suppliers",
  purchases: "purchase_orders",
  customers: "customers",
  sales: "sales",
  expenses: "expenses",
  revenues: "revenues",
  losses: "losses",
  accounting: "accounting_entries",
  reports: "sales",
  settings: "currencies",
};

const ENTITY_FIELD_ORDER: Record<string, string[]> = {
  currencies: ["code", "name", "symbol", "decimals", "is_main", "rate_to_main", "is_active"],
  exchange_rates: ["currency_code", "rate_scaled", "source", "applied_at"],
  units: ["code", "name", "kind", "decimals", "is_system", "is_active"],
  unit_conversions: ["from_unit_id", "to_unit_id", "factor_scaled"],
  tax_rates: ["name", "rate_bp", "is_default", "is_active"],
  payment_modes: ["name", "is_cash_like", "is_active"],
  expense_categories: ["name", "is_active"],
  products: ["name", "sku", "sale_price", "cost_price", "min_stock", "status", "track_stock"],
  product_variants: ["name", "sku", "product_id", "sale_price", "is_active"],
  categories: ["name", "parent_id", "is_active"],
  sales: ["sale_no", "sale_date", "status", "total", "total_currency", "customer_id", "register_id", "warehouse_id"],
  sale: ["sale_no", "kind", "total", "occurred_at", "register_id"],
  sale_items: ["sale_id", "name_snapshot", "quantity", "unit_price", "line_total"],
  sale_payments: ["sale_id", "method_id", "amount_main", "currency", "paid_at", "reference"],
  refunds: ["refund_no", "sale_id", "amount", "refund_type", "reason", "created_at"],
  refund_items: ["refund_id", "sale_item_id", "quantity", "amount"],
  invoices: ["invoice_no", "sale_id", "customer_id", "status", "issued_at", "total", "currency"],
  purchase_orders: ["po_no", "order_date", "expected_date", "status", "total_amount", "supplier_id", "warehouse_id"],
  purchase_items: ["po_id", "product_id", "quantity", "unit_cost", "line_total"],
  goods_receipts: ["receipt_no", "receipt_date", "invoice_no", "total_amount", "supplier_id", "po_id"],
  goods_receipt_items: ["receipt_id", "product_id", "quantity", "unit_cost", "line_total"],
  supplier_payments: ["supplier_id", "amount_main", "currency", "payment_date", "reference"],
  customer_payments: ["customer_id", "amount_main", "currency", "payment_date", "reference"],
  customers: ["name", "phone", "email", "balance", "credit_limit", "is_active"],
  suppliers: ["name", "contact_name", "phone", "email", "balance", "is_active"],
  accounting_entries: ["entry_no", "entry_date", "memo", "origin_type", "status", "amount_debit", "amount_credit"],
  accounting_entry_lines: ["entry_id", "line_no", "account_id", "label", "debit", "credit"],
  accounting_accounts: ["code", "name", "account_type", "is_active"],
  accounting_journals: ["code", "name", "is_active"],
  accounting_periods: ["period_month", "status", "closed_at", "reconciled_at"],
  expenses: ["expense_no", "expense_date", "category_id", "description", "amount", "currency", "payment_method_id"],
  revenues: ["revenue_no", "revenue_date", "category_id", "description", "amount", "currency", "payment_method_id"],
  losses: ["loss_no", "loss_date", "loss_type", "total_cost", "reason", "warehouse_id"],
  cash_registers: ["name", "location", "is_active"],
  register_session: ["register_id", "opened_at", "closed_at", "opening_float", "expected_cash", "counted_cash", "variance", "status"],
  cash_movement: ["register_id", "movement_type", "amount", "reference", "occurred_at"],
  held_baskets: ["name", "register_id", "created_at"],
  stock_movement: ["product_id", "warehouse_id", "movement_type", "quantity", "unit_cost", "occurred_at"],
  stock_lots: ["product_id", "warehouse_id", "lot_code", "quantity", "expiry_date"],
  count_sessions: ["warehouse_id", "status", "started_at", "completed_at"],
  count_session_items: ["session_id", "product_id", "expected_quantity", "counted_quantity", "variance"],
  count_rotation: ["product_id", "warehouse_id", "last_counted_at", "next_count_at"],
};

const ENTITY_LABEL_FIELDS: Record<string, string[]> = {
  products: ["name", "sku"],
  product_variants: ["name", "sku"],
  product_barcodes: ["barcode", "code"],
  categories: ["name"],
  brands: ["name"],
  sales: ["sale_no"],
  sale: ["sale_no"],
  sale_items: ["name_snapshot"],
  refunds: ["refund_no"],
  purchase_orders: ["po_no"],
  goods_receipts: ["receipt_no"],
  invoices: ["invoice_no"],
  customers: ["name"],
  suppliers: ["name"],
  stock_levels: ["product_name"],
  stock_movements: ["product_name", "movement_type"],
  stock_movement: ["product_name", "movement_type"],
  stock_lots: ["lot_code"],
  cash_registers: ["name"],
  accounting_accounts: ["code", "name"],
  accounting_journals: ["code", "name"],
  accounting_periods: ["period_month"],
  accounting_entries: ["entry_no", "memo"],
  expenses: ["expense_no", "description"],
  revenues: ["revenue_no", "description"],
  losses: ["loss_type", "reason"],
};

const FALLBACK_LABEL_FIELDS = [
  "name",
  "code",
  "reference",
  "number",
  "description",
  "date",
];

const MONEY_FIELDS = new Set([
  "sale_price",
  "cost_price",
  "unit_price",
  "unit_cost",
  "line_total",
  "total",
  "total_amount",
  "total_cost",
  "amount",
  "amount_main",
  "amount_debit",
  "amount_credit",
  "balance",
  "credit_limit",
  "variance",
  "opening_float",
  "expected_cash",
  "counted_cash",
  "cump_cost",
]);

const QUANTITY_FIELDS = new Set(["quantity", "expected_quantity", "counted_quantity", "min_stock"]);

function displayValue(value: unknown, affirmative: string, negative: string): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") return value.toLocaleString();
  if (typeof value === "boolean") return value ? affirmative : negative;
  if (typeof value === "string") return value;
  return "—";
}

function displayFieldValue(
  field: string,
  value: unknown,
  affirmative: string,
  negative: string,
  language: string,
  currencyCode: string,
): string {
  if (typeof value === "number") {
    if (QUANTITY_FIELDS.has(field)) {
      return new Intl.NumberFormat(language, { maximumFractionDigits: 3 })
        .format(Number(qtyMilliToString(value, 3)));
    }
    if (MONEY_FIELDS.has(field)) {
      const code = currencyCode.toUpperCase();
      return formatMoney(value, { symbol: code === "MGA" ? "Ar" : code, decimals: code === "MGA" ? 0 : 2 });
    }
    return value.toLocaleString(language);
  }
  if (typeof value === "string" && /(?:_date|_at)$/.test(field)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      const options: Intl.DateTimeFormatOptions = field.endsWith("_at")
        ? { dateStyle: "short", timeStyle: "short" }
        : { dateStyle: "medium" };
      return new Intl.DateTimeFormat(language, options).format(date);
    }
  }
  return displayValue(value, affirmative, negative);
}

function isDisplayField(field: string): boolean {
  return !["_sync_pk", "id", "created_at", "updated_at"].includes(field)
    && !field.endsWith("_id");
}

function entityLabel(
  entity: OfflineStoreCopyEntity,
  affirmative: string,
  negative: string,
): string {
  const fields = [...(ENTITY_LABEL_FIELDS[entity.entityType] ?? []), ...FALLBACK_LABEL_FIELDS];
  const field = fields.find((key) => {
    const value = entity.payload[key];
    return value !== null && value !== undefined && value !== "" && typeof value !== "object";
  });
  return field
    ? displayValue(entity.payload[field], affirmative, negative)
    : entity.entityId.slice(-8);
}

async function loadAllCopyEntities(
  token: string,
  storeId: string,
  entityType: string,
): Promise<OfflineStoreCopyEntity[]> {
  const result: OfflineStoreCopyEntity[] = [];
  for (let offset = 0; ; offset += 200) {
    const page = await api.offlineStoreCopyEntities(token, storeId, entityType, offset, 200);
    result.push(...page);
    if (page.length < 200) return result;
  }
}

export function SyncedStoreModule(props: {
  client: CloudClient;
  localToken: string;
  store: StoreDto;
  view: ViewKey;
}) {
  const { t, i18n } = useTranslation();
  const [types, setTypes] = useState<OfflineStoreCopyEntityType[]>([]);
  const [selectedType, setSelectedType] = useState("");
  const [entities, setEntities] = useState<OfflineStoreCopyEntity[]>([]);
  const [copy, setCopy] = useState<OfflineStoreCopy | null>(null);
  const [summary, setSummary] = useState<StoreSummaryDto | null>(null);
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const syncInProgress = useRef(false);
  const viewTypes = SYNCED_ENTITY_VIEWS[props.view] ?? [];
  const availableTypes = types.filter((item) => viewTypes.includes(item.entityType));
  const entityType = availableTypes.some((item) => item.entityType === selectedType)
    ? selectedType
    : availableTypes.find((item) => item.entityType === DEFAULT_ENTITY_TYPE[props.view])?.entityType
      ?? availableTypes[0]?.entityType
      ?? "";

  const synchronize = useCallback(async () => {
    if (syncInProgress.current || !navigator.onLine) return;
    syncInProgress.current = true;
    setSyncing(true);
    try {
      const copies = await api.offlineStoreCopiesList(props.localToken);
      let cursor = copies.find((item) => item.storeId === props.store.id)?.cursor ?? 0;
      await api.offlineStoreCopyApply(props.localToken, props.store.id, props.store.name, [], cursor);
      let hasMore = true;
      while (hasMore) {
        const page = await props.client.api.offlineCopyPull(props.store.id, cursor, 500);
        await api.offlineStoreCopyApply(
          props.localToken,
          props.store.id,
          props.store.name,
          page.events,
          page.next_cursor,
        );
        cursor = page.next_cursor;
        hasMore = page.has_more;
      }
      const updatedCopies = await api.offlineStoreCopiesList(props.localToken);
      setCopy(updatedCopies.find((item) => item.storeId === props.store.id) ?? null);
      const updatedTypes = await api.offlineStoreCopyTypes(props.localToken, props.store.id);
      setTypes(updatedTypes);
      setError(null);
    } catch (cause) {
      const message = platformErrorMessage(cause, t("platform.connectionError"));
      setError(message);
    } finally {
      syncInProgress.current = false;
      setSyncing(false);
    }
  }, [props.client, props.localToken, props.store.id, props.store.name, t]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setSelectedType("");
    setOffset(0);
    setQuery("");
    void Promise.all([
      api.offlineStoreCopiesList(props.localToken),
      api.offlineStoreCopyTypes(props.localToken, props.store.id),
    ])
      .then(([copies, nextTypes]) => {
        if (!active) return;
        setCopy(copies.find((item) => item.storeId === props.store.id) ?? null);
        setTypes(nextTypes);
      })
      .catch((cause: unknown) => {
        if (active) setError(platformErrorMessage(cause, t("platform.connectionError")));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [props.localToken, props.store.id, t]);

  useEffect(() => {
    void synchronize();
    const timer = window.setInterval(() => { void synchronize(); }, 60_000);
    window.addEventListener("online", synchronize);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", synchronize);
    };
  }, [synchronize]);

  useEffect(() => {
    if (!entityType) {
      setEntities([]);
      return;
    }
    let active = true;
    setEntities([]);
    void api.offlineStoreCopyEntities(props.localToken, props.store.id, entityType, offset, 100)
      .then((rows) => { if (active) setEntities(rows); })
      .catch((cause: unknown) => {
        if (active) setError(platformErrorMessage(cause, t("platform.connectionError")));
      });
    return () => { active = false; };
  }, [entityType, offset, props.localToken, props.store.id, copy?.cursor, t]);

  useEffect(() => {
    if (props.view !== "dashboard" && props.view !== "reports") {
      setSummary(null);
      return;
    }
    let active = true;
    void props.client.api.storeSummary(props.store.id, 30)
      .then((result) => { if (active) setSummary(result); })
      .catch((cause: unknown) => {
        if (active) setError(platformErrorMessage(cause, t("platform.connectionError")));
      });
    return () => { active = false; };
  }, [props.client, props.store.id, props.view, t]);

  const visibleEntities = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    if (!normalizedQuery) return entities;
    return entities.filter((entity) =>
      `${entity.entityType} ${entity.entityId} ${JSON.stringify(entity.payload)}`
        .toLocaleLowerCase()
        .includes(normalizedQuery),
    );
  }, [entities, query]);
  const fields = useMemo(
    () => {
      const available = Array.from(new Set(entities.flatMap((entity) =>
        Object.entries(entity.payload)
          .filter(([, value]) => value === null || typeof value !== "object")
          .map(([key]) => key),
      ))).filter(isDisplayField);
      const preferred = (ENTITY_FIELD_ORDER[entityType] ?? []).filter((key) => available.includes(key));
      return [...preferred, ...available.filter((key) => !preferred.includes(key))].slice(0, 6);
    },
    [entities, entityType],
  );
  const heading = t(`nav.${props.view}`);
  const moduleMetrics = (VIEW_METRICS[props.view] ?? []).flatMap((metric) => {
    const type = metric.entityTypes.map((name) => types.find((item) => item.entityType === name && item.count > 0))
      .find((item) => item !== undefined)
      ?? metric.entityTypes.map((name) => types.find((item) => item.entityType === name))
        .find((item) => item !== undefined);
    return type ? [{ label: t(`platform.syncedMetrics.${metric.label}`), count: type.count }] : [];
  });
  const hasBusinessOverview = BUSINESS_OVERVIEW_ENTITY_TYPES[props.view] !== undefined;

  return (
    <section className="synced-store-module">
      <header className="page-header synced-store-page-header">
        <div>
          <h1>{heading}</h1>
          <div className="subtitle">
            <strong>{props.store.name}</strong>
            <span> · {t("layout.syncedReadOnly")}</span>
          </div>
        </div>
        <div className="row wrap">
          {copy && <span className="tiny muted">{t("platform.offlineCopiesLastSync", { date: new Date(copy.lastSyncedAt).toLocaleString() })}</span>}
          <button className="btn ghost sm" type="button" onClick={() => void synchronize()} disabled={syncing || !navigator.onLine}>
            {syncing ? t("common.loading") : t("common.refresh")}
          </button>
        </div>
      </header>

      {summary && (props.view === "dashboard" || props.view === "reports") && (
        <div className="dashboard-kpis-primary synced-store-kpis">
          <SyncedKpi label={t("platform.revenue30d")} value={`${summary.revenue.toLocaleString()} ${props.store.main_currency}`} />
          <SyncedKpi label={t("platform.sales30d")} value={String(summary.sales_count)} />
          <SyncedKpi label={t("platform.pendingConflicts")} value={String(summary.sync_conflicts_pending)} />
          <SyncedKpi label={t("platform.deviceCount")} value={String(summary.devices_active)} />
        </div>
      )}
      {props.view === "settings" && (
        <p className="muted">{t("platform.syncedSettingsHint")}</p>
      )}
      {moduleMetrics.length > 0 && !hasBusinessOverview && (
        <div className="dashboard-kpis-primary synced-store-kpis">
          {moduleMetrics.map((metric) => (
            <SyncedKpi key={metric.label} label={metric.label} value={metric.count.toLocaleString(i18n.language)} />
          ))}
        </div>
      )}

      {props.view === "inventory" ? (
        <SyncedInventorySnapshot
          localToken={props.localToken}
          store={props.store}
          cursor={copy?.cursor ?? null}
        />
      ) : (
      <>
      {props.view === "pos" && (
        <SyncedRegistersOverview client={props.client} store={props.store} />
      )}
      {hasBusinessOverview && (
        <SyncedBusinessOverview
          localToken={props.localToken}
          store={props.store}
          cursor={copy?.cursor ?? null}
          view={props.view}
        />
      )}
      <section className="card synced-store-data">
        <div className="card-head">
          <h3>{t(`platform.entityTypes.${entityType}`, { defaultValue: t("platform.offlineCopiesData") })}</h3>
          <span className="spacer" />
          <Badge tone={syncing ? "blue" : "gray"}>
            {syncing ? t("sync.phase.syncing") : t("layout.syncedReadOnly")}
          </Badge>
        </div>
        {error && <div className="card-body"><div className="license-error" role="alert">{error}</div></div>}
        {loading ? <div className="card-body"><Spinner label={t("common.loading")} /></div> : availableTypes.length === 0 ? (
          <div className="card-body"><EmptyState icon="offlineCopy" title={t("platform.offlineCopiesEmpty")} /></div>
        ) : (
          <>
            <div className="card-body synced-store-filters">
              <Field label={t("platform.offlineCopiesType")}>
                <Select
                  className="select"
                  value={entityType}
                  onChange={(event) => {
                    setSelectedType(event.target.value);
                    setOffset(0);
                  }}
                >
                  {availableTypes.map((item) => (
                    <option key={item.entityType} value={item.entityType}>
                      {t(`platform.entityTypes.${item.entityType}`, { defaultValue: item.entityType })} ({item.count})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("common.search")}>
                <input
                  className="input"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("platform.businessSearchHint")}
                />
              </Field>
            </div>
            <div className="table-wrap platform-copy-table synced-store-table">
              <table className="data">
                <thead><tr>
                  <th>{t(`platform.entityTypes.${entityType}`, { defaultValue: t("platform.offlineCopiesData") })}</th>
                  {fields.map((field) => (
                    <th key={field}>{t(`platform.fieldLabels.${field}`, { defaultValue: field.replace(/_/g, " ") })}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {visibleEntities.map((entity) => (
                    <tr key={`${entity.entityType}:${entity.entityId}`}>
                      <td><strong>{entityLabel(
                        entity,
                        t("platform.businessYes"),
                        t("platform.businessNo"),
                      )}</strong></td>
                      {fields.map((field) => (
                        <td key={field} title={displayFieldValue(
                          field,
                          entity.payload[field],
                          t("platform.businessYes"),
                          t("platform.businessNo"),
                          i18n.language,
                          props.store.main_currency,
                        )}>
                          {displayFieldValue(
                            field,
                            entity.payload[field],
                            t("platform.businessYes"),
                            t("platform.businessNo"),
                            i18n.language,
                            props.store.main_currency,
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {visibleEntities.length === 0 && (
                    <tr><td colSpan={fields.length + 1} className="muted">{t(query ? "platform.businessNoResults" : "platform.offlineCopiesEmpty")}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="row mt-1 synced-store-pagination">
              <button
                className="btn ghost sm"
                disabled={offset === 0}
                onClick={() => setOffset((current) => Math.max(0, current - 100))}
              >{t("common.previous")}</button>
              <span className="spacer" />
              <button
                className="btn ghost sm"
                disabled={entities.length < 100}
                onClick={() => setOffset((current) => current + 100)}
              >{t("common.next")}</button>
            </div>
          </>
        )}
      </section>
      </>
      )}
    </section>
  );
}

function SyncedBusinessOverview(props: {
  localToken: string;
  store: StoreDto;
  cursor: number | null;
  view: ViewKey;
}) {
  const { t, i18n } = useTranslation();
  const [metrics, setMetrics] = useState<SyncedBusinessMetric[]>([]);
  const [currencies, setCurrencies] = useState<OfflineStoreCopyEntity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const entityTypes = BUSINESS_OVERVIEW_ENTITY_TYPES[props.view] ?? [];

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void Promise.all(entityTypes.map(async (entityType) => [
      entityType,
      await loadAllCopyEntities(props.localToken, props.store.id, entityType),
    ] as const))
      .then((entries) => {
        if (!active) return;
        const data = Object.fromEntries(entries) as Record<string, OfflineStoreCopyEntity[]>;
        setMetrics(summarizeSyncedBusiness(props.view, data));
        setCurrencies(data.currencies ?? []);
      })
      .catch((cause: unknown) => {
        if (active) setError(platformErrorMessage(cause, t("platform.connectionError")));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [entityTypes, props.cursor, props.localToken, props.store.id, props.view, t]);

  const currencyCode = props.store.main_currency.toUpperCase();
  const currency = currencies.find((entity) =>
    String(entity.payload.code ?? entity.payload.currency_code ?? "").toUpperCase() === currencyCode,
  );
  const decimalsValue = currency?.payload.decimals ?? currency?.payload.minor_units;
  const decimals = typeof decimalsValue === "number" && Number.isInteger(decimalsValue)
    ? Math.max(0, Math.min(3, decimalsValue))
    : currencyCode === "MGA" ? 0 : 2;
  const symbol = typeof currency?.payload.symbol === "string" && currency.payload.symbol
    ? currency.payload.symbol
    : currencyCode;

  if (loading) return <div className="card"><div className="card-body"><Spinner label={t("common.loading")} /></div></div>;
  if (error) return <div className="license-error mb-1" role="alert">{error}</div>;
  if (!metrics.length) return null;

  return (
    <div className="dashboard-kpis-primary synced-store-kpis">
      {metrics.map((item, index) => (
        <div className="kpi dashboard-kpi synced-store-kpi" key={`${item.key}-${index}`}>
          <div className="dashboard-kpi-content">
            <div className="kpi-label">{t(`platform.syncedMetrics.${item.key}`)}</div>
            <div className="kpi-value">
              {item.kind === "money"
                ? formatMoney(item.value, { symbol, decimals })
                : item.value.toLocaleString(i18n.language)}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function SyncedInventorySnapshot(props: { localToken: string; store: StoreDto; cursor: number | null }) {
  const { t, i18n } = useTranslation();
  const [summary, setSummary] = useState<SyncedStockSummary | null>(null);
  const [warehouse, setWarehouse] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void Promise.all([
      loadAllCopyEntities(props.localToken, props.store.id, "stock_levels"),
      loadAllCopyEntities(props.localToken, props.store.id, "products"),
      loadAllCopyEntities(props.localToken, props.store.id, "warehouses"),
    ])
      .then(([levels, products, warehouses]) => {
        if (active) setSummary(summarizeSyncedStock(levels, products, warehouses));
      })
      .catch((cause: unknown) => {
        if (active) setError(platformErrorMessage(cause, t("platform.connectionError")));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [props.localToken, props.store.id, props.cursor, t]);

  const warehouses = useMemo(
    () => Array.from(new Map(
      (summary?.rows ?? []).map((row) => [row.warehouseId, row.warehouseName]),
    )).sort((a, b) => a[1].localeCompare(b[1])),
    [summary],
  );
  const rows = useMemo(() => (summary?.rows ?? []).filter((row) => {
    const matchesWarehouse = !warehouse || row.warehouseId === warehouse;
    const matchesQuery = !query.trim()
      || `${row.productName} ${row.sku} ${row.warehouseName}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
    return matchesWarehouse && matchesQuery;
  }), [query, summary, warehouse]);
  const formatQuantity = (milli: number) => (milli / 1000).toLocaleString(i18n.language, { maximumFractionDigits: 3 });
  const formatMoney = (minor: number) => `${minor.toLocaleString(i18n.language)} ${props.store.main_currency}`;

  return (
    <section className="synced-stock-view">
      {error && <div className="license-error mb-1" role="alert">{error}</div>}
      {loading ? <div className="card"><div className="card-body"><Spinner label={t("common.loading")} /></div></div> : summary ? (
        <>
          <div className="dashboard-kpis-primary synced-store-kpis">
            <SyncedKpi label={t("inventory.references")} value={String(summary.rows.length)} />
            <SyncedKpi label={t("inventory.stockValue")} value={formatMoney(summary.totalValueMinor)} />
            <SyncedKpi label={t("dashboard.outOfStock")} value={String(summary.outOfStockCount)} />
            <SyncedKpi label={t("inventory.stockNear")} value={String(summary.lowStockCount)} />
          </div>
          <section className="card synced-store-data">
            <div className="card-head">
              <h3>{t("inventory.levels")} · {props.store.name}</h3>
              <span className="spacer" />
              <Badge tone="blue">{t("layout.syncedReadOnly")}</Badge>
            </div>
            <div className="card-body synced-store-filters">
              <Field label={t("common.search")}>
                <input
                  className="input"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("platform.businessSearchHint")}
                />
              </Field>
              <Field label={t("inventory.warehouse")}>
                <Select className="select" value={warehouse} onChange={(event) => setWarehouse(event.target.value)}>
                  <option value="">{t("inventory.allWarehouses")}</option>
                  {warehouses.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </Select>
              </Field>
            </div>
            <div className="table-wrap platform-copy-table synced-store-table">
              <table className="data">
                <thead><tr>
                  <th>{t("inventory.product")}</th>
                  <th>{t("inventory.warehouse")}</th>
                  <th className="num">{t("inventory.available")}</th>
                  <th className="num">{t("inventory.minimumStock")}</th>
                  <th className="num">{t("inventory.stockValue")}</th>
                  <th>{t("common.status")}</th>
                </tr></thead>
                <tbody>
                  {rows.map((row) => {
                    const outOfStock = row.quantityMilli <= 0;
                    const lowStock = !outOfStock && row.minimumMilli > 0 && row.quantityMilli <= row.minimumMilli;
                    return (
                      <tr key={row.id}>
                        <td><strong>{row.productName}</strong><div className="tiny muted">{row.sku}</div></td>
                        <td>{row.warehouseName}</td>
                        <td className="num">{formatQuantity(row.quantityMilli)}</td>
                        <td className="num">{row.minimumMilli > 0 ? formatQuantity(row.minimumMilli) : "—"}</td>
                        <td className="num">{formatMoney(row.valueMinor)}</td>
                        <td>{outOfStock
                          ? <Badge tone="red">{t("dashboard.outOfStock")}</Badge>
                          : lowStock
                            ? <Badge tone="amber">{t("inventory.stockNear")}</Badge>
                            : <Badge tone="green">{t("inventory.inStock")}</Badge>}
                        </td>
                      </tr>
                    );
                  })}
                  {rows.length === 0 && (
                    <tr><td colSpan={6} className="muted">{t(query || warehouse ? "platform.businessNoResults" : "platform.offlineCopiesEmpty")}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <div className="card"><div className="card-body"><EmptyState icon="inventory" title={t("platform.offlineCopiesEmpty")} /></div></div>
      )}
    </section>
  );
}

function SyncedRegistersOverview(props: { client: CloudClient; store: StoreDto }) {
  const { t, i18n } = useTranslation();
  const [registers, setRegisters] = useState<RegisterDto[]>([]);
  const [summaries, setSummaries] = useState<RegisterSummaryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void Promise.all([
      props.client.api.listRegisters(props.store.id),
      props.client.api.registersSummary(props.store.id, 30),
    ])
      .then(([nextRegisters, nextSummaries]) => {
        if (!active) return;
        setRegisters(nextRegisters);
        setSummaries(nextSummaries);
      })
      .catch((cause: unknown) => {
        if (active) setError(platformErrorMessage(cause, t("platform.connectionError")));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [props.client, props.store.id, t]);

  const formatMoney = (minor: number) => `${minor.toLocaleString(i18n.language)} ${props.store.main_currency}`;

  return (
    <section className="synced-registers-view">
      {error && <div className="license-error mb-1" role="alert">{error}</div>}
      {loading ? <div className="card"><div className="card-body"><Spinner label={t("common.loading")} /></div></div> : registers.length === 0 ? (
        <div className="card"><div className="card-body"><EmptyState icon="pos" title={t("organization.noRegisters")} /></div></div>
      ) : (
        <section className="card synced-store-data">
          <div className="card-head">
            <h3>{t("organization.registers")} · {props.store.name}</h3>
            <span className="spacer" />
            <Badge tone="blue">{t("platform.registersPeriod")}</Badge>
          </div>
          <div className="table-wrap synced-register-table">
            <table className="data">
              <thead><tr>
                <th>{t("organization.register")}</th>
                <th>{t("organization.assignedDevice")}</th>
                <th>{t("organization.assignedMember")}</th>
                <th className="num">{t("platform.sales30d")}</th>
                <th className="num">{t("platform.revenue30d")}</th>
                <th className="num">{t("platform.variance")}</th>
                <th>{t("platform.lastActivity")}</th>
              </tr></thead>
              <tbody>
                {registers.map((register) => {
                  const summary = summaries.find((item) => item.register_id === register.id);
                  return (
                    <tr key={register.id}>
                      <td><strong>{register.name}</strong><div className="tiny muted">{register.location || register.local_id}</div></td>
                      <td>{register.bound_device_name ?? "—"}</td>
                      <td>{register.bound_user_name ?? "—"}</td>
                      <td className="num">{summary?.sales_count ?? 0}</td>
                      <td className="num">{formatMoney(summary?.sales_total ?? 0)}</td>
                      <td className="num">{formatMoney(summary?.variance_total ?? 0)}</td>
                      <td>{summary?.last_activity ? new Date(summary.last_activity).toLocaleString(i18n.language) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </section>
  );
}

function SyncedKpi(props: { label: string; value: string }) {
  return (
    <div className="kpi dashboard-kpi synced-store-kpi">
      <div className="dashboard-kpi-content">
        <div className="kpi-label">{props.label}</div>
        <div className="kpi-value">{props.value}</div>
      </div>
    </div>
  );
}

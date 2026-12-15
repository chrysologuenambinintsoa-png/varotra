import { Select } from "@/components/Select";
// Achats — commandes fournisseurs (PO) et réceptions de marchandises avec lots.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, Field, Modal, OverviewMetrics, TableSkeleton, pagesCount, toastError, toastSuccess, toastWarning, type PageData } from "@/components/ui";
import { BarChart } from "@/components/charts";
import { api, type SupplierRow, type WarehouseRow, type ProductRow, type PoRow, type PoDetail, type ReceiptRow, type PoGapOrder, type PurchaseSummary } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, formatMonthLabel, parseMoney, parseQtyMilli, qtyMilliToString, todayISO } from "@/services/format";

interface PoLineDraft {
  productId: string;
  productName: string;
  quantityMilli: number;
  qtyText: string;
  unitCost: number;
  costText: string;
}

export function PurchasesModule() {
  const { t, i18n } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [tab, setTab] = useState<"orders" | "receipts">("orders");
  const [orders, setOrders] = useState<PageData<PoRow> | null>(null);
  const [receipts, setReceipts] = useState<PageData<ReceiptRow> | null>(null);
  const [summary, setSummary] = useState<PurchaseSummary | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState("");
  const [pageNum, setPageNum] = useState(1);
  const [newPoOpen, setNewPoOpen] = useState(false);
  const [gapsOpen, setGapsOpen] = useState(false);
  const [detail, setDetail] = useState<(PoDetail & { __receive?: boolean }) | null>(null);

  const today = todayISO();
  const [yearText, monthText] = today.split("-");
  const yearNumber = Number(yearText);
  const monthNumber = Number(monthText);
  const monthFrom = `${today.slice(0, 7)}-01`;
  const monthTo = new Date(Date.UTC(yearNumber, monthNumber, 0)).toISOString().slice(0, 10);
  const firstChartMonth = new Date(Date.UTC(yearNumber, monthNumber - 6, 1));
  const seriesFrom = `${firstChartMonth.toISOString().slice(0, 7)}-01`;
  const seriesTo = monthTo;
  const chartMonths = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(Date.UTC(firstChartMonth.getUTCFullYear(), firstChartMonth.getUTCMonth() + index, 1));
    const month = date.toISOString().slice(0, 7);
    return { month, label: formatMonthLabel(`${month}-01`, i18n.language) };
  });

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    try {
      setLoadFailed(false);
      if (tab === "orders") {
        setOrders(null);
        setSummary(null);
        const [page, purchaseSummary] = await Promise.all([
          api.poList(session.token, status || undefined, pageNum, 25),
          api.poSummary(session.token, monthFrom, monthTo, seriesFrom, seriesTo),
        ]);
        setOrders(page);
        setSummary(purchaseSummary);
      } else {
        setReceipts(null);
        setReceipts(await api.receiptsList(session.token, pageNum, 25));
      }
    } catch (e) {
      setLoadFailed(true);
      toastError((e as Error).message);
    }
  }, [session.token, tab, status, pageNum, monthFrom, monthTo, seriesFrom, seriesTo]);

  useEffect(() => { void load(); }, [load]);

  const pages = tab === "orders" && orders ? pagesCount(orders.total, orders.pageSize) : receipts ? pagesCount(receipts.total, receipts.pageSize) : 1;
  const visibleReceiptValue = receipts?.items.reduce((sum, receipt) => sum + receipt.totalAmount, 0) ?? 0;
  const monthlyPurchases = chartMonths.map(({ month, label }) => ({
    label,
    value: summary?.monthly.find((row) => row.month === month)?.amount ?? 0,
  }));
  const previousMonth = chartMonths[chartMonths.length - 2];
  const previousMonthOrderCount = summary?.monthly.find((row) => row.month === previousMonth?.month)?.count ?? 0;
  const monthOrderChange = (summary?.monthOrderCount ?? 0) - previousMonthOrderCount;
  const openOrder = (poId: string, receive = false) => {
    if (!session.token) return;
    void api.poGet(session.token, poId)
      .then((po) => setDetail({ ...po, __receive: receive }))
      .catch((e) => toastError((e as Error).message));
  };
  const loadErrorState = (
    <EmptyState
      icon="purchases"
      title={t("common.error")}
      action={<button className="btn ghost sm" onClick={() => void load()}>{t("common.refresh")}</button>}
    />
  );
  const purchaseSectionSwitch = (
    <div className="purchases-section-switch" role="group" aria-label={t("purchases.title")}>
      <button type="button" className={tab === "orders" ? "active" : ""} onClick={() => { setTab("orders"); setPageNum(1); }}>{t("purchases.orders")}</button>
      <button type="button" className={tab === "receipts" ? "active" : ""} onClick={() => { setTab("receipts"); setPageNum(1); }}>{t("purchases.receipts")}</button>
    </div>
  );
  const purchaseActions = (
    <>
      {session.can("purchases.view") && (
        <button className="btn ghost sm" onClick={() => setGapsOpen(true)}>
          <FontAwesomeIcon icon={Icons.losses} /> {t("purchases.gaps")}
        </button>
      )}
      {session.can("purchases.manage") && (
        <button className="btn accent sm" onClick={() => setNewPoOpen(true)}>
          <FontAwesomeIcon icon={Icons.add} /> {t("purchases.newOrder")}
        </button>
      )}
    </>
  );

  return (
    <>
      {tab === "orders" && summary && (
        <div className="purchases-reference-metrics">
          <div className="purchase-stat">
            <span>{t("purchases.monthOrders")}</span>
            <strong>{summary.monthOrderCount}</strong>
            <small className={monthOrderChange >= 0 ? "purchase-positive" : "purchase-negative"}>
              {t("purchases.ordersVsPrevious", { direction: monthOrderChange >= 0 ? "▲" : "▼", count: Math.abs(monthOrderChange), month: previousMonth?.label ?? "" })}
            </small>
          </div>
          <div className="purchase-stat">
            <span>{t("purchases.monthAmount")}</span>
            <strong>{money(summary.monthOrderTotal)}</strong>
            <small>{formatMonthLabel(`${today.slice(0, 7)}-01`, i18n.language)}</small>
          </div>
          <div className="purchase-stat">
            <span>{t("purchases.inTransit")}</span>
            <strong>{summary.inTransitCount}</strong>
            <small>{money(summary.inTransitTotal)}</small>
          </div>
          <div className="purchase-stat">
            <span>{t("purchases.payable")}</span>
            <strong className="purchase-negative">{money(summary.payableTotal)}</strong>
            <small>{t("purchases.suppliersDue", { count: summary.payableSuppliers })}</small>
          </div>
        </div>
      )}
      {tab === "receipts" && receipts && (
        <OverviewMetrics items={[
          { label: t("purchases.receipts"), value: String(receipts.total), icon: "clipboard", tone: "icon-navy" },
          { label: t("common.total"), value: money(visibleReceiptValue), icon: "moneyBills", tone: "icon-green", detail: t("common.page", { page: receipts.page, pages }) },
          { label: t("purchases.invoiceCount"), value: String(receipts.items.filter((receipt) => Boolean(receipt.invoiceNo)).length), icon: "clipboard", tone: "icon-orange", detail: t("common.page", { page: receipts.page, pages }) },
          { label: t("purchases.supplierRef"), value: String(new Set(receipts.items.map((receipt) => receipt.supplierName)).size), icon: "suppliers", tone: "icon-green", detail: t("common.page", { page: receipts.page, pages }) },
        ]} />
      )}

      {tab === "orders" && (
        <div className="purchases-reference-grid">
          <section className="card">
            <div className="card-head purchases-card-head">
              <h3>{t("purchases.ordersTitle")}</h3>
              <span className="spacer" />
              <div className="purchases-card-actions">
                {purchaseSectionSwitch}
                {purchaseActions}
                <Select className="select purchases-status-filter" aria-label={t("common.status")} value={status} onChange={(e) => { setStatus(e.target.value); setPageNum(1); }}>
                  <option value="">{t("common.all")}</option>
                  {["draft", "sent", "partial", "received", "cancelled"].map((s) => <option key={s} value={s}>{t(`purchases.orderStatus.${s}`)}</option>)}
                </Select>
              </div>
            </div>
            <div className="card-body">
              {!orders ? loadFailed ? loadErrorState : <TableSkeleton /> : orders.items.length === 0 ? (
                <EmptyState icon="purchases" title={t("common.emptyTitle")} text={t("common.emptyText")} />
              ) : (
                <>
                  <div className="table-wrap purchases-table-wrap">
                    <table className="data">
                      <thead><tr>
                        <th>{t("purchases.poNo")}</th>
                        <th>{t("suppliers.title")}</th>
                        <th>{t("common.date")}</th>
                        <th className="num">{t("common.amount")}</th>
                        <th>{t("common.status")}</th>
                        <th>{t("purchases.viewDetails")}</th>
                      </tr></thead>
                      <tbody>
                        {orders.items.map((po) => (
                          <tr
                            key={po.id}
                            className="purchase-order-row"
                            tabIndex={0}
                            onClick={() => openOrder(po.id)}
                            onKeyDown={(event) => {
                              if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                                event.preventDefault();
                                openOrder(po.id);
                              }
                            }}
                          >
                            <td className="mono tiny">
                              <button type="button" className="purchase-order-link" onClick={(event) => { event.stopPropagation(); openOrder(po.id); }}>{po.poNo}</button>
                            </td>
                            <td>{po.supplierName}</td>
                            <td className="tiny nowrap">{formatDate(po.orderDate)}</td>
                            <td className="num"><strong>{money(po.totalAmount)}</strong></td>
                            <td><Badge tone={po.status === "received" ? "green" : po.status === "cancelled" ? "red" : po.status === "partial" ? "amber" : po.status === "draft" ? "gray" : "blue"}>{t(`purchases.orderStatus.${po.status}`)}</Badge></td>
                            <td>
                              <button type="button" className="btn ghost sm purchase-order-detail-button" onClick={(event) => { event.stopPropagation(); openOrder(po.id); }}>
                                <FontAwesomeIcon icon={Icons.info} /> {t("purchases.viewDetails")}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="table-footer">
                    <span>{t("common.page", { page: orders.page, pages })}</span>
                    <span className="spacer" />
                    <button className="btn ghost sm" disabled={orders.page <= 1} onClick={() => setPageNum((n) => n - 1)}><FontAwesomeIcon icon={Icons.chevronLeft} /></button>
                    <button className="btn ghost sm" disabled={orders.page >= pages} onClick={() => setPageNum((n) => n + 1)}><FontAwesomeIcon icon={Icons.chevronRight} /></button>
                  </div>
                </>
              )}
            </div>
          </section>
          <section className="card">
            <div className="card-head"><h3>{t("purchases.monthlyOrders")}</h3></div>
            <div className="card-body">
              {summary ? <BarChart data={monthlyPurchases} color="#00acc1" formatValue={money} height={220} /> : loadFailed ? loadErrorState : <TableSkeleton />}
            </div>
          </section>
        </div>
      )}
      {tab === "receipts" && (
        <section className="card purchases-receipts-card">
          <div className="card-head purchases-card-head">
            <h3>{t("purchases.receipts")}</h3>
            <span className="spacer" />
            <div className="purchases-card-actions">
              {purchaseSectionSwitch}
              {purchaseActions}
            </div>
          </div>
          <div className="card-body">
            {!receipts ? loadFailed ? loadErrorState : <TableSkeleton /> : receipts.items.length === 0 ? <EmptyState icon="clipboard" title={t("common.emptyTitle")} /> : (
              <div className="table-wrap purchases-table-wrap">
                <table className="data">
                  <thead><tr><th>{t("purchases.receiptNo")}</th><th>{t("suppliers.title")}</th><th>{t("purchases.invoiceNo")}</th><th>{t("common.date")}</th><th className="num">{t("accounting.vatDeductible")}</th><th className="num">{t("common.total")}</th></tr></thead>
                  <tbody>
                    {receipts.items.map((receipt) => (
                      <tr key={receipt.receiptNo}>
                        <td className="mono tiny">{receipt.receiptNo}</td>
                        <td>{receipt.supplierName}</td>
                        <td className="tiny">{receipt.invoiceNo ?? "—"}</td>
                        <td className="tiny nowrap">{formatDate(receipt.receiptDate)}</td>
                        <td className="num">{money(receipt.taxTotal)}</td>
                        <td className="num">{money(receipt.totalAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {newPoOpen && (
        <NewPoModal
          onClose={() => { setNewPoOpen(false); void load(); }}
          onCreated={async () => { setNewPoOpen(false); await load(); }}
        />
      )}

      {detail && (
        <PoDetailModal
          po={detail}
          money={money}
          onClose={() => setDetail(null)}
          onReceived={async () => { setDetail(null); await load(); }}
        />
      )}

      {gapsOpen && (
        <PoGapsModal
          money={money}
          onClose={() => setGapsOpen(false)}
        />
      )}
    </>
  );
}

function NewPoModal(props: { onClose: () => void; onCreated: () => Promise<void> }) {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [expected, setExpected] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<PoLineDraft[]>([]);
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<ProductRow[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const decimals = app.mainCurrency?.decimals ?? 0;
  const supplier = suppliers.find((item) => item.id === supplierId);
  const currency = { symbol: app.mainCurrency?.symbol ?? "Ar", decimals };
  const money = (value: number) => formatMoney(value, currency);

  useEffect(() => {
    let active = true;
    const loadOptions = async () => {
      if (!session.token) {
        setOptionsFailed(true);
        setOptionsLoading(false);
        return;
      }
      setOptionsLoading(true);
      setOptionsFailed(false);
      try {
        const [sups, whs] = await Promise.all([api.suppliersList(session.token, ""), api.warehousesList()]);
        if (!active) return;
        const activeSuppliers = sups.filter((item) => item.isActive);
        const activeWarehouses = whs.filter((item) => item.isActive);
        setSuppliers(activeSuppliers);
        setWarehouses(activeWarehouses);
        setSupplierId(activeSuppliers[0]?.id ?? "");
        setWarehouseId(activeWarehouses.find((item) => item.isDefault)?.id ?? activeWarehouses[0]?.id ?? "");
      } catch (error) {
        if (active) {
          setOptionsFailed(true);
          toastError((error as Error).message);
        }
      } finally {
        if (active) setOptionsLoading(false);
      }
    };
    void loadOptions();
    return () => { active = false; };
  }, [session.token, optionsAttempt]);

  useEffect(() => {
    const search = query.trim();
    setSearchFailed(false);
    setCandidates([]);
    setSearchLoading(false);
    if (!session.token || !search) {
      return;
    }
    const token = session.token;
    let active = true;
    const timer = window.setTimeout(async () => {
      setSearchLoading(true);
      try {
        const page = await api.productsList({ token, query: search, page: 1, pageSize: 8 });
        if (active) setCandidates(page.items);
      } catch (error) {
        if (active) {
          setCandidates([]);
          setSearchFailed(true);
          toastError((error as Error).message);
        }
      } finally {
        if (active) setSearchLoading(false);
      }
    }, 220);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, session.token]);

  const total = lines.reduce((s, l) => s + Math.round((l.quantityMilli * l.unitCost) / 1000), 0);
  const canCreate = !optionsLoading && !optionsFailed && !busy && Boolean(supplierId && warehouseId)
    && lines.length > 0
    && lines.every((line) => {
      const quantity = parseQtyMilli(line.qtyText);
      const cost = parseMoney(line.costText, decimals);
      return quantity !== null && quantity > 0 && cost !== null && cost >= 0;
    });

  const addProduct = (product: ProductRow) => {
    if (lines.some((line) => line.productId === product.id)) return;
    setLines((current) => [...current, {
      productId: product.id,
      productName: product.name,
      quantityMilli: 1000,
      qtyText: "1",
      unitCost: product.costPrice,
      costText: String(product.costPrice / (10 ** decimals)),
    }]);
    setQuery("");
    setCandidates([]);
  };

  const submitOrder = async () => {
    if (!session.token) return;
    setBusy(true);
    try {
      const order = await api.poCreate(session.token, {
        supplierId, warehouseId, expectedDate: expected || null,
        currency: app.mainCurrency?.code ?? "MGA", exchangeRateScaled: app.mainCurrency?.rateToMainScaled ?? 1_000_000,
        notes: notes.trim() || null,
        items: lines.map((line) => ({ productId: line.productId, quantityMilli: line.quantityMilli, unitCost: line.unitCost })),
      });
      toastSuccess(t("purchases.orderCreated", { no: order.poNo }));
      await props.onCreated();
    } catch (error) {
      toastError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal wide className="purchase-order-modal"
      title={t("purchases.newOrder")}
      onClose={props.onClose}
      footer={
        <>
          <div className="purchase-order-footer-total">
            <span>{t("common.total")}</span>
            <strong>{money(total)}</strong>
          </div>
          <button className="btn ghost" disabled={busy} onClick={props.onClose}>{t("common.cancel")}</button>
          <button className="btn accent" disabled={!canCreate} onClick={() => void submitOrder()}>
            <FontAwesomeIcon icon={busy ? Icons.clock : Icons.save} /> {busy ? t("common.loading") : t("purchases.createOrder")}
          </button>
        </>
      }
    >
      <div className="purchase-order-form">
        <section className="purchase-order-section">
          <div className="purchase-order-section-head">
            <h4>{t("purchases.orderInfoTitle")}</h4>
            <p>{t("purchases.supplierDetails")}</p>
          </div>
          {optionsFailed ? (
            <div className="purchase-order-error" role="alert">
              <span>{t("purchases.optionsLoadError")}</span>
              <button className="btn ghost sm" onClick={() => setOptionsAttempt((attempt) => attempt + 1)}>{t("common.refresh")}</button>
            </div>
          ) : optionsLoading ? (
            <div className="purchase-order-loading">{t("common.loading")}</div>
          ) : (
            <>
              <div className="form-grid purchase-order-fields">
                <Field label={t("purchases.supplierRef")} required>
                  <Select className="select" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} disabled={suppliers.length === 0}>
                    {suppliers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </Select>
                </Field>
                <Field label={t("inventory.warehouse")} required>
                  <Select className="select" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} disabled={warehouses.length === 0}>
                    {warehouses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </Select>
                </Field>
                <Field label={t("purchases.expectedDate")}>
                  <input className="input" type="date" value={expected} onChange={(e) => setExpected(e.target.value)} />
                </Field>
              </div>
              {!suppliers.length && <div className="purchase-order-hint">{t("purchases.noActiveSuppliers")}</div>}
              {!warehouses.length && <div className="purchase-order-hint">{t("purchases.noActiveWarehouses")}</div>}
              {supplier && (
                <div className="purchase-order-supplier">
                  <span className="purchase-order-supplier-icon"><FontAwesomeIcon icon={Icons.suppliers} /></span>
                  <div className="purchase-order-supplier-info">
                    <strong>{supplier.contactName || supplier.name}</strong>
                    <span>{[supplier.phone, supplier.email].filter(Boolean).join(" · ") || supplier.city || "—"}</span>
                  </div>
                  <div className="purchase-order-supplier-balance">
                    <span>{t("purchases.supplierBalance")}</span>
                    <strong className={supplier.balance > 0 ? "purchase-negative" : ""}>{money(supplier.balance)}</strong>
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        <section className="purchase-order-section">
          <div className="purchase-order-section-head">
            <h4>{t("purchases.addItem")}</h4>
            <p>{t("purchases.articleSearchHint")}</p>
          </div>
          <div className="search-box purchase-order-search">
            <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("purchases.lineProduct")} aria-label={t("purchases.lineProduct")} />
            {searchLoading && <span className="purchase-order-search-loading">{t("common.loading")}</span>}
          </div>
          {query.trim() && !searchLoading && (
            <div className="purchase-order-results">
              {searchFailed ? <p className="purchase-order-hint">{t("purchases.searchError")}</p> : candidates.length > 0 ? candidates.map((product) => {
                const alreadyAdded = lines.some((line) => line.productId === product.id);
                return (
                  <button type="button" className="purchase-order-result" key={product.id} disabled={alreadyAdded} onClick={() => addProduct(product)}>
                    <span className="purchase-order-result-icon"><FontAwesomeIcon icon={alreadyAdded ? Icons.check : Icons.add} /></span>
                    <span className="purchase-order-result-info">
                      <strong>{product.name}</strong>
                      <small>{[product.sku, product.categoryName].filter(Boolean).join(" · ") || t("purchases.lineProduct")}</small>
                    </span>
                    <span className="purchase-order-result-cost">{money(product.costPrice)}</span>
                  </button>
                );
              }) : <p className="purchase-order-hint">{t("purchases.searchNoProduct")}</p>}
            </div>
          )}

          {lines.length > 0 ? (
            <div className="table-wrap purchase-order-lines-wrap">
              <table className="data purchase-order-lines">
                <thead><tr><th>{t("purchases.lineProduct")}</th><th>{t("purchases.lineQty")}</th><th>{t("purchases.lineCost")}</th><th className="num">{t("purchases.lineTotal")}</th><th /></tr></thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.productId}>
                      <td><strong>{line.productName}</strong></td>
                      <td>
                        <input className="input purchase-order-number" type="text" inputMode="decimal" aria-label={`${t("purchases.lineQty")} — ${line.productName}`} value={line.qtyText} onChange={(e) => {
                          const quantity = parseQtyMilli(e.target.value);
                          setLines((current) => current.map((item) => item.productId === line.productId ? { ...item, qtyText: e.target.value, quantityMilli: quantity ?? 0 } : item));
                        }} />
                      </td>
                      <td>
                        <input className="input purchase-order-number purchase-order-cost" type="text" inputMode="decimal" aria-label={`${t("purchases.lineCost")} — ${line.productName}`} value={line.costText} onChange={(e) => {
                          const cost = parseMoney(e.target.value, decimals);
                          setLines((current) => current.map((item) => item.productId === line.productId ? { ...item, costText: e.target.value, unitCost: cost ?? 0 } : item));
                        }} />
                      </td>
                      <td className="num"><strong>{money(Math.round((line.quantityMilli * line.unitCost) / 1000))}</strong></td>
                      <td><button type="button" className="btn ghost sm icon-only purchase-order-remove" aria-label={`${t("purchases.removeItem")} — ${line.productName}`} onClick={() => setLines((current) => current.filter((item) => item.productId !== line.productId))}><FontAwesomeIcon icon={Icons.trash} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="purchase-order-empty">
              <FontAwesomeIcon icon={Icons.boxesStacked} />
              <strong>{t("purchases.noArticlesAdded")}</strong>
              <span>{t("purchases.addArticlesMessage")}</span>
            </div>
          )}
        </section>

        <section className="purchase-order-notes">
          <Field label={t("purchases.orderNotes")}>
            <textarea className="textarea" value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} placeholder={t("purchases.orderNotesPlaceholder")} />
          </Field>
        </section>
      </div>
    </Modal>
  );
}

function PoDetailModal(props: { po: PoDetail & { __receive?: boolean }; money: (v: number) => string; onClose: () => void; onReceived: () => Promise<void> }) {
  const { t } = useTranslation();
  const session = useSession();
  const openReceive = props.po.__receive === true;
  const [receiveOpen, setReceiveOpen] = useState(openReceive);
  const [invoiceNo, setInvoiceNo] = useState("");
  const [received, setReceived] = useState<Record<string, { qty: string; cost: string; lot: string; expiry: string }>>({});

  const toggle = (itemId: string, remaining: number, unitCost: number) => {
    setReceived((r) => {
      const next = { ...r };
      if (next[itemId]) delete next[itemId];
      else next[itemId] = { qty: qtyMilliToString(remaining, 0), cost: String(unitCost), lot: "", expiry: "" };
      return next;
    });
  };

  const submitReceive = async () => {
    if (!session.token) return;
    const items = Object.entries(received)
      .map(([itemId, v]) => {
        const item = props.po.items.find((i) => i.id === itemId)!;
        return {
          productId: item.productId,
          poItemId: itemId,
          quantityMilli: parseQtyMilli(v.qty) ?? 0,
          unitCost: parseMoney(v.cost, 0) ?? item.unitCost,
          lotCode: v.lot || null,
          manufacturedAt: null,
          expiresAt: v.expiry || null,
        };
      })
      .filter((i) => i.quantityMilli > 0);
    if (items.length === 0) {
      toastWarning(t("purchases.partialReceive"));
      return;
    }
    try {
      const res = await api.goodsReceive(session.token, {
        poId: props.po.id, supplierId: props.po.supplierId, warehouseId: props.po.warehouseId,
        invoiceNo: invoiceNo || null, invoiceDate: todayISO(), notes: null, items,
      });
      toastSuccess(t("purchases.received", { no: res.receiptNo }));
      await props.onReceived();
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  return (
    <Modal wide title={`${t("purchases.poNo")} ${props.po.poNo}`} onClose={props.onClose}
      footer={
        receiveOpen ? (
          <>
            <button className="btn ghost" onClick={() => setReceiveOpen(false)}>{t("common.back")}</button>
            <button className="btn accent" onClick={() => void submitReceive()}>
              <FontAwesomeIcon icon={Icons.check} /> {t("purchases.receive")}
            </button>
          </>
        ) : (
          <>
            <button className="btn ghost" onClick={props.onClose}>{t("common.close")}</button>
            {session.can("purchases.manage") && props.po.status !== "cancelled" && props.po.status !== "received" && (
              <button className="btn ghost danger" onClick={async () => {
                if (!session.token) return;
                try {
                  await api.poCancel(session.token, props.po.id);
                  toastSuccess(t("purchases.orderCancelled", { no: props.po.poNo }));
                  await props.onReceived();
                } catch (e) {
                  toastError((e as Error).message);
                }
              }}>
                <FontAwesomeIcon icon={Icons.ban} /> {t("purchases.cancelOrder")}
              </button>
            )}
            {session.can("purchases.receive") && props.po.status !== "cancelled" && props.po.status !== "received" && (
              <button className="btn primary" onClick={() => setReceiveOpen(true)}>
                <FontAwesomeIcon icon={Icons.check} /> {t("purchases.receive")}
              </button>
            )}
          </>
        )
      }
    >
      <div className="row wrap mb-2">
        <Badge tone="blue">{props.po.supplierName}</Badge>
        <Badge tone="gray">{formatDate(props.po.orderDate)}</Badge>
        <Badge tone="green">{t("common.total")} : {props.money(props.po.totalAmount)}</Badge>
        <Badge tone="gray">{t("purchases.purchaseVatEstimate")} : {props.money(props.po.taxTotal)}</Badge>
        <Badge tone="gray">{t(`purchases.orderStatus.${props.po.status}`)}</Badge>
      </div>

      {!receiveOpen && (
        <table className="data">
          <thead><tr><th>{t("purchases.lineProduct")}</th><th className="num">{t("purchases.lineQty")}</th><th className="num">{t("purchases.lineCost")}</th><th className="num">{t("purchases.lineTotal")}</th><th className="num">{t("purchases.receivedQty")}</th></tr></thead>
          <tbody>
            {props.po.items.map((it) => (
              <tr key={it.id}>
                <td>{it.productName}</td>
                <td className="num">{qtyMilliToString(it.quantity, 0)}</td>
                <td className="num">{props.money(it.unitCost)}</td>
                <td className="num">{props.money(it.lineTotal)}</td>
                <td className="num">{qtyMilliToString(it.receivedQuantity, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {receiveOpen && (
        <>
          <div className="tiny muted mb-1">{t("purchases.purchaseVatNote")}</div>
          <Field label={t("purchases.invoiceNo")}>
            <input className="input" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
          </Field>
          <table className="data">
            <thead>
              <tr><th>{t("purchases.lineProduct")}</th><th className="num">{t("purchases.poVsReceived", { ordered: "", received: "" }) ? t("purchases.lineQty") : ""}</th><th>{t("purchases.receivedQty")}</th><th>{t("purchases.lineCost")}</th><th>{t("purchases.lotCode")}</th><th>{t("purchases.expiresAt")}</th></tr>
            </thead>
            <tbody>
              {props.po.items.map((it) => {
                const remaining = it.quantity - it.receivedQuantity;
                const editing = received[it.id];
                return (
                  <tr key={it.id}>
                    <td>{it.productName}</td>
                    <td className="num tiny">
                      {qtyMilliToString(it.quantity, 0)} / {qtyMilliToString(it.receivedQuantity, 0)}
                      {remaining > 0 && <button className="btn ghost sm icon-only" style={{ marginLeft: 6 }} onClick={() => toggle(it.id, remaining, it.unitCost)}>
                        <FontAwesomeIcon icon={editing ? Icons.remove : Icons.add} />
                      </button>}
                    </td>
                    <td className="num">{editing ? <input className="input qty-input" value={editing.qty} onChange={(e) => setReceived((r) => ({ ...r, [it.id]: { ...r[it.id], qty: e.target.value } }))} /> : "—"}</td>
                    <td className="num">{editing ? <input className="input price-input" value={editing.cost} onChange={(e) => setReceived((r) => ({ ...r, [it.id]: { ...r[it.id], cost: e.target.value } }))} /> : props.money(it.unitCost)}</td>
                    <td>{editing ? <input className="input" style={{ width: 110 }} value={editing.lot} onChange={(e) => setReceived((r) => ({ ...r, [it.id]: { ...r[it.id], lot: e.target.value } }))} /> : "—"}</td>
                    <td>{editing ? <input className="input" type="date" style={{ width: 140 }} value={editing.expiry} onChange={(e) => setReceived((r) => ({ ...r, [it.id]: { ...r[it.id], expiry: e.target.value } }))} /> : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Écarts de réception (Phase 7) : commandé vs reçu, valeur manquante
// ---------------------------------------------------------------------------

function PoGapsModal(props: { money: (v: number) => string; onClose: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const [orders, setOrders] = useState<PoGapOrder[] | null>(null);
  const [totalMissing, setTotalMissing] = useState(0);

  useEffect(() => {
    (async () => {
      try {
        const r = await api.poGaps(session.token!);
        setOrders(r.orders);
        setTotalMissing(r.totalMissingValue);
      } catch (e) { toastError((e as Error).message); props.onClose(); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal wide title={t("purchases.gapsTitle")} onClose={props.onClose}
      footer={<button className="btn ghost" onClick={props.onClose}>{t("common.close")}</button>}
    >
      {!orders ? <TableSkeleton /> : orders.length === 0 ? (
        <EmptyState icon="check" title={t("common.emptyTitle")} text={t("purchases.gapsEmpty")} />
      ) : (
        <>
          <div className="row wrap mb-2">
            <Badge tone="red">{t("purchases.gapsTotal", { value: props.money(totalMissing) })}</Badge>
          </div>
          <div className="table-wrap" style={{ maxHeight: 380, overflowY: "auto" }}>
            <table className="data">
              <thead><tr>
                <th>{t("purchases.poNo")}</th><th>{t("suppliers.title")}</th>
                <th className="num">{t("purchases.lineQty")}</th><th className="num">{t("purchases.receivedQty")}</th>
                <th className="num">{t("purchases.gapsMissing")}</th><th className="num">{t("common.amount")}</th>
              </tr></thead>
              <tbody>
                {orders.map((o) => (
                  o.lines.map((l, i) => (
                    <tr key={`${o.poId}-${l.itemId}`}>
                      {i === 0 ? (
                        <>
                          <td className="mono tiny" rowSpan={o.lines.length}>{o.poNo}</td>
                          <td rowSpan={o.lines.length}>{o.supplierName}</td>
                        </>
                      ) : null}
                      <td className="num">{qtyMilliToString(l.ordered, 0)}</td>
                      <td className="num">{qtyMilliToString(l.received, 0)}</td>
                      <td className="num text-red">{qtyMilliToString(l.missing, 0)}</td>
                      <td className="num">{props.money(l.missingValue)}</td>
                    </tr>
                  ))
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

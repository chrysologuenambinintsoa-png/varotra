import { Select } from "@/components/Select";
// Stock — niveaux, mouvements, lots, alertes, inventaire, ajustements, transferts, pertes.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { ProductImage } from "@/components/ProductImage";
import { Badge, EmptyState, Field, Modal, OverviewMetrics, TableSkeleton, pagesCount, toastError, toastSuccess, type PageData } from "@/components/ui";
import { DonutChart, type NamedValue } from "@/components/charts";
import { api, type StockLevelRow, type MovementRow, type AlertRow, type LotRow, type WarehouseRow, type ValuationRow, type CountSessionRow, type CountItemRow, type RotationEntry } from "@/services/api";
import { stockLevelStatus } from "@/modules/inventory/stock-level-status";
import { categoryColor, categoryOrder } from "@/modules/categories/category-visuals";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatMoney, parseMoney, parseQtyMilli, qtyMilliToString, formatDate } from "@/services/format";

type Tab = "levels" | "movements" | "lots" | "alerts" | "count" | "cycle" | "valuation";

export function InventoryModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [tab, setTab] = useState<Tab>("levels");
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [wh, setWh] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [levels, setLevels] = useState<PageData<StockLevelRow> | null>(null);
  const [summaryLevels, setSummaryLevels] = useState<StockLevelRow[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [movements, setMovements] = useState<PageData<MovementRow> | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [alerts, setAlerts] = useState<AlertRow[] | null>(null);
  const [restockRows, setRestockRows] = useState<Array<{ productId: string; productName: string; avgPerDay: number; stock: number; suggestedQty: number }> | null>(null);
  const [lots, setLots] = useState<LotRow[] | null>(null);
  const [valuation, setValuation] = useState<ValuationRow | null>(null);
  const [sessions, setSessions] = useState<PageData<CountSessionRow> | null>(null);
  const [plan, setPlan] = useState<RotationEntry[] | null>(null);
  const [sessionOpen, setSessionOpen] = useState<null | { sessionId: string }>(null);
  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [countOpen, setCountOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState<null | { productId: string; productName: string }>(null);
  const [lossOpen, setLossOpen] = useState<null | { productId: string; productName: string }>(null);
  const [transferOpen, setTransferOpen] = useState(false);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  useEffect(() => {
    (async () => {
      const ws = await api.warehousesList();
      setWarehouses(ws);
      const def = ws.find((w) => w.isDefault) ?? ws[0];
      if (def) setWh(def.id);
    })();
  }, []);

  const loadTab = useCallback(async () => {
    if (!session.token || !wh) return;
    try {
      if (tab === "levels") {
        const [stockLevels, stockValuation, stockAlerts, restock] = await Promise.all([
          api.stockLevels({ token: session.token, warehouseId: wh, query, filter, page: pageNum, pageSize: 25 }),
          api.stockValuation(session.token, wh),
          api.stockAlerts(session.token, wh),
          api.restockSuggestions(session.token, wh),
        ]);
        setLevels(stockLevels);
        setValuation(stockValuation);
        setAlerts(stockAlerts);
        setRestockRows(restock);
      }
      else if (tab === "movements") setMovements(await api.stockMovements({ token: session.token, warehouseId: wh, page: pageNum, pageSize: 25 }));
      else if (tab === "alerts") setAlerts(await api.stockAlerts(session.token, wh));
      else if (tab === "lots") setLots(await api.stockLots(session.token, undefined, wh));
      else if (tab === "valuation") setValuation(await api.stockValuation(session.token, wh));
      else if (tab === "cycle") {
        setSessions(await api.countSessionsList(session.token, wh, undefined, pageNum, 25));
        setPlan(await api.countRotationPlan(session.token, wh, 50));
      }
      setLoadFailed(false);
    } catch (e) {
      setLoadFailed(true);
      toastError((e as Error).message);
    }
  }, [session.token, wh, tab, query, filter, pageNum]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  useEffect(() => {
    let active = true;
    setSummaryLevels(null);
    if (session.token && wh) {
      void (async () => {
        try {
          const firstPage = await api.stockLevels({ token: session.token!, warehouseId: wh, page: 1, pageSize: 25 });
          const allLevels = firstPage.total > firstPage.items.length
            ? await api.stockLevels({ token: session.token!, warehouseId: wh, page: 1, pageSize: firstPage.total })
            : firstPage;
          if (active) setSummaryLevels(allLevels.items);
        } catch (e) {
          if (active) toastError((e as Error).message);
        }
      })();
    }
    return () => { active = false; };
  }, [session.token, wh]);

  const pages = tab === "levels" && levels ? pagesCount(levels.total, levels.pageSize) : tab === "movements" && movements ? pagesCount(movements.total, movements.pageSize) : 1;
  const stockAlertsCount = alerts?.filter((alert) => ["out_of_stock", "low"].includes(alert.kind)).length ?? 0;
  const stockBarMax = Math.max(1000, ...(summaryLevels ?? levels?.items ?? []).map((level) => level.maxStock > 0 ? level.maxStock : level.quantity));
  const stockValueByCategory = new Map<string, number>();
  for (const level of summaryLevels ?? []) {
    const category = level.categoryName || "—";
    stockValueByCategory.set(category, (stockValueByCategory.get(category) ?? 0) + level.stockValue);
  }
  const categoryValueBreakdown: NamedValue[] = Array.from(stockValueByCategory, ([name, value], index) => ({
    name,
    value,
    color: categoryColor(name, index),
  })).sort((a, b) => categoryOrder(a.name) - categoryOrder(b.name) || a.name.localeCompare(b.name));
  const loadErrorState = (
    <EmptyState
      icon="inventory"
      title={t("common.error")}
      action={<button className="btn ghost sm" onClick={() => void loadTab()}>{t("common.refresh")}</button>}
    />
  );

  return (
    <>
      <div className="page-header">
        <div><h1>{t("inventory.title")}</h1></div>
        <span className="spacer" />
        <Select className="select" style={{ width: 200 }} value={wh} onChange={(e) => setWh(e.target.value)}>
          {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </Select>
        {session.can("inventory.count") && (
          <button className="btn ghost sm" onClick={() => setCountOpen(true)}><FontAwesomeIcon icon={Icons.clipboard} /> {t("inventory.count")}</button>
        )}
        {session.can("inventory.transfer") && (
          <button className="btn ghost sm" onClick={() => setTransferOpen(true)}><FontAwesomeIcon icon={Icons.arrowUp} /> {t("inventory.transfer")}</button>
        )}
      </div>

      <div className="tabs">
        {([
          ["levels", "inventory.levels"], ["movements", "inventory.movements"], ["lots", "inventory.lots"],
          ["alerts", "inventory.alerts"], ["cycle", "inventory.cycle"], ["valuation", "inventory.valuation"],
        ] as const).map(([key, label]) => (
          <button key={key} className={`tab ${tab === key ? "active" : ""}`} onClick={() => { setTab(key); setPageNum(1); }}>{t(label)}</button>
        ))}
      </div>

      {tab === "levels" && levels && (
        <OverviewMetrics items={[
          { label: t("inventory.references"), value: String(valuation?.productCount ?? 0), icon: "products", tone: "icon-navy", detail: summaryLevels ? t("inventory.categoryCount", { count: categoryValueBreakdown.length }) : undefined },
          { label: t("inventory.stockValue"), value: money(valuation?.totalValue ?? 0), icon: "moneyBills", tone: "icon-green", detail: t("inventory.atPurchaseCost") },
          { label: t("inventory.nearStockout"), value: String(stockAlertsCount), icon: "losses", tone: stockAlertsCount ? "icon-red" : "icon-green" },
          { label: t("inventory.toOrder"), value: String(restockRows?.length ?? 0), icon: "purchases", tone: restockRows?.length ? "icon-orange" : "icon-green" },
        ]} />
      )}

      {tab === "cycle" && (
        <>
          <div className="row wrap mb-2" style={{ gap: 8 }}>
            <span className="tiny muted">{t("inventory.cycleHint")}</span>
            <span className="spacer" />
            {session.can("inventory.count") && (
              <>
                <button className="btn ghost sm" onClick={async () => {
                  try {
                    const r = await api.countRotationRecalculate(session.token!, wh);
                    toastSuccess(t("inventory.rotationRecalced", { updated: r.updated }));
                    void loadTab();
                  } catch (e) { toastError((e as Error).message); }
                }}><FontAwesomeIcon icon={Icons.restore} /> {t("inventory.rotationRecalc")}</button>
                <button className="btn primary sm" onClick={() => setNewSessionOpen(true)}>
                  <FontAwesomeIcon icon={Icons.plus} /> {t("inventory.sessionNew")}
                </button>
              </>
            )}
          </div>
          {plan && plan.length > 0 && (
            <div className="card mb-2">
              <div className="card-head"><h3>{t("inventory.cyclePlan")}</h3></div>
              <div className="card-body row wrap" style={{ gap: 6 }}>
                {plan.slice(0, 8).map((p) => (
                  <Badge key={p.productId} tone={p.stockClass === "A" ? "red" : p.stockClass === "B" ? "amber" : "blue"}>
                    {p.name} · {t(`inventory.class${p.stockClass}`)}{p.lastCountedAt ? ` · ${formatDate(p.lastCountedAt)}` : ""}
                  </Badge>
                ))}
                {plan.length > 8 && <span className="tiny muted">+{plan.length - 8}…</span>}
              </div>
            </div>
          )}
          <div className="table-wrap">
            {!sessions ? loadFailed ? loadErrorState : <TableSkeleton /> : sessions.items.length === 0 ? (
              <EmptyState icon="clipboard" title={t("common.emptyTitle")} text={t("inventory.scopeEmpty")} />
            ) : (
              <>
                <table className="data">
                  <thead><tr>
                    <th>{t("inventory.sessionNo")}</th><th>{t("common.name")}</th><th>{t("inventory.sessionScope")}</th>
                    <th>{t("common.status")}</th><th className="num">{t("inventory.sessionProgress")}</th>
                    <th className="num">{t("inventory.difference")}</th><th className="num">{t("common.actions")}</th>
                  </tr></thead>
                  <tbody>
                    {sessions.items.map((s) => {
                      const pct = s.itemsTotal > 0 ? Math.round((s.itemsCounted / s.itemsTotal) * 100) : 0;
                      return (
                        <tr key={s.id}>
                          <td className="mono tiny">{s.sessionNo}</td>
                          <td>{s.name}</td>
                          <td><Badge tone={s.scopeType === "rotation" ? "blue" : s.scopeType === "category" ? "green" : "gray"}>{t(`inventory.scope${s.scopeType.charAt(0).toUpperCase()}${s.scopeType.slice(1)}`, { defaultValue: s.scopeType })}</Badge></td>
                          <td><Badge tone={s.status === "open" ? "amber" : s.status === "validated" ? "green" : "gray"}>{t(`inventory.sessionStatus.${s.status}`, { defaultValue: s.status })}</Badge></td>
                          <td className="num">{pct}% <span className="tiny muted">({s.itemsCounted}/{s.itemsTotal})</span></td>
                          <td className="num"><span className={s.lossTotal > 0 ? "text-red" : ""}>{money(s.lossTotal - s.gainTotal)}</span></td>
                          <td className="row-actions">
                            <button className="btn ghost sm" onClick={() => setSessionOpen({ sessionId: s.id })}>{t("inventory.sessionOpen")}</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="table-footer">
                  <span>{t("common.page", { page: sessions.page, pages: pagesCount(sessions.total, sessions.pageSize) })}</span>
                  <span className="spacer" />
                  <button className="btn ghost sm" disabled={sessions.page <= 1} onClick={() => setPageNum((n) => n - 1)}><FontAwesomeIcon icon={Icons.chevronLeft} /></button>
                  <button className="btn ghost sm" disabled={sessions.page >= pagesCount(sessions.total, sessions.pageSize)} onClick={() => setPageNum((n) => n + 1)}><FontAwesomeIcon icon={Icons.chevronRight} /></button>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {tab === "levels" && (
        <>
          <div className="row wrap mb-2">
            <div className="search-box" style={{ minWidth: 240, flex: 1 }}>
              <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
              <input className="input" value={query} onChange={(e) => { setQuery(e.target.value); setPageNum(1); }} placeholder={t("common.search")} />
            </div>
            <Select className="select" style={{ width: 190 }} value={filter} onChange={(e) => { setFilter(e.target.value); setPageNum(1); }}>
              {["all", "low", "out", "over"].map((f) => <option key={f} value={f}>{t(`inventory.filters.${f}`)}</option>)}
            </Select>
          </div>
          <div className="module-record-layout">
            <section className="card inventory-levels-card">
              <div className="card-head"><h3>{t("inventory.levels")}</h3></div>
              <div className="card-body inventory-levels-body">
                <div className="table-wrap">
                  {!levels ? loadFailed ? loadErrorState : <TableSkeleton /> : levels.items.length === 0 ? <EmptyState icon="inventory" title={t("common.emptyTitle")} /> : (
                    <>
                      <table className="data">
                        <thead><tr><th>{t("common.name")}</th><th>{t("products.category")}</th><th>{t("common.quantity")}</th><th>{t("common.status")}</th><th className="num">{t("common.actions")}</th></tr></thead>
                        <tbody>
                          {levels.items.map((l) => {
                            const status = stockLevelStatus(l);
                            return (
                              <tr key={`${l.productId}-${l.warehouseId}`}>
                                <td>
                                  <div className="product-name-cell">
                                    <ProductImage path={l.imagePath} alt={l.productName} className="product-image product-image-thumb" />
                                    <strong>{l.productName}</strong>
                                  </div>
                                </td>
                                <td><span className="stock-category-label">{l.categoryName || "—"}</span></td>
                                <td>
                                  <div className="stock-quantity-cell">
                                    <span className="stock-quantity-bar" aria-hidden="true">
                                      <span
                                        className={status === "out" ? "out" : status === "near" ? "near" : status === "low" ? "low" : ""}
                                        style={{ width: `${Math.min(100, Math.max(0, (l.quantity / stockBarMax) * 100))}%` }}
                                      />
                                    </span>
                                    <strong className={status === "out" || status === "near" ? "text-red" : status === "low" ? "text-orange" : ""}>
                                      {qtyMilliToString(l.quantity, 0)}
                                    </strong>
                                  </div>
                                </td>
                                <td>
                                  <Badge tone={status === "out" || status === "near" ? "red" : status === "low" ? "amber" : "green"}>
                                    {status === "out"
                                      ? t("inventory.filters.out")
                                      : status === "near"
                                        ? t("inventory.stockNear")
                                        : status === "low"
                                          ? t("inventory.filters.low")
                                          : t("inventory.available")}
                                  </Badge>
                                </td>
                                <td className="row-actions">
                                  {session.can("inventory.adjust") && (
                                    <button className="btn ghost sm icon-only" title={t("inventory.adjust")} onClick={() => setAdjustOpen({ productId: l.productId, productName: l.productName })}><FontAwesomeIcon icon={Icons.edit} /></button>
                                  )}
                                  {session.can("inventory.loss") && (
                                    <button className="btn ghost sm icon-only" title={t("inventory.loss")} onClick={() => setLossOpen({ productId: l.productId, productName: l.productName })}><FontAwesomeIcon icon={Icons.losses} /></button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      <div className="table-footer">
                        <span>{t("common.page", { page: levels.page, pages })}</span>
                        <span className="spacer" />
                        <button className="btn ghost sm" disabled={levels.page <= 1} onClick={() => setPageNum((n) => n - 1)}><FontAwesomeIcon icon={Icons.chevronLeft} /></button>
                        <button className="btn ghost sm" disabled={levels.page >= pages} onClick={() => setPageNum((n) => n + 1)}><FontAwesomeIcon icon={Icons.chevronRight} /></button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </section>
            <section className="card">
              <div className="card-head"><h3>{t("inventory.valueByCategory")}</h3></div>
              <div className="card-body"><DonutChart data={categoryValueBreakdown} size={150} legendMode="percentage" showCenterValue={false} /></div>
            </section>
          </div>
        </>
      )}

      {tab === "movements" && (
        <div className="table-wrap">
          {!movements ? loadFailed ? loadErrorState : <TableSkeleton /> : movements.items.length === 0 ? <EmptyState icon="history" title={t("common.emptyTitle")} /> : (
            <>
              <table className="data">
                <thead><tr><th>{t("common.date")}</th><th>{t("inventory.movements")}</th><th>{t("common.name")}</th><th className="num">{t("common.quantity")}</th><th className="num">{t("common.amount")}</th><th>{t("employees.auditUser")}</th></tr></thead>
                <tbody>
                  {movements.items.map((m) => (
                    <tr key={m.id}>
                      <td className="tiny nowrap">{formatDate(m.occurredAt)}</td>
                      <td><Badge tone={m.movementType === "sale" ? "blue" : ["in", "purchase", "initial"].includes(m.movementType) ? "green" : m.movementType === "loss" ? "red" : "amber"}>
                        {t(`inventory.movementTypes.${m.movementType}`, { defaultValue: m.movementType })}
                      </Badge></td>
                      <td>{m.productName}</td>
                      <td className="num">{qtyMilliToString(m.quantity, 0)}</td>
                      <td className="num">{money(m.totalCost)}</td>
                      <td className="tiny muted">{m.userName ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="table-footer">
                <span>{t("common.page", { page: movements.page, pages })}</span>
                <span className="spacer" />
                <button className="btn ghost sm" disabled={movements.page <= 1} onClick={() => setPageNum((n) => n - 1)}><FontAwesomeIcon icon={Icons.chevronLeft} /></button>
                <button className="btn ghost sm" disabled={movements.page >= pages} onClick={() => setPageNum((n) => n + 1)}><FontAwesomeIcon icon={Icons.chevronRight} /></button>
              </div>
            </>
          )}
        </div>
      )}

      {tab === "lots" && (
        <div className="table-wrap">
          {!lots ? loadFailed ? loadErrorState : <TableSkeleton /> : lots.length === 0 ? <EmptyState icon="boxesStacked" title={t("inventory.noLots")} /> : (
            <table className="data">
              <thead><tr><th>{t("inventory.lotCode")}</th><th>{t("common.name")}</th><th className="num">{t("inventory.available")}</th><th className="num">{t("products.costPrice")}</th><th>{t("inventory.expiresAt")}</th><th>{t("common.status")}</th></tr></thead>
              <tbody>
                {lots.map((l) => (
                  <tr key={l.id}>
                    <td className="mono tiny">{l.lotCode}</td>
                    <td>{l.productName}</td>
                    <td className="num">{qtyMilliToString(l.quantity, 0)}</td>
                    <td className="num">{money(l.unitCost)}</td>
                    <td className="tiny">{l.expiresAt ? formatDate(l.expiresAt) : "—"}</td>
                    <td><Badge tone={l.status === "available" ? "green" : "gray"}>{l.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === "alerts" && (
        <div className="card">
          {!alerts ? loadFailed ? loadErrorState : <TableSkeleton /> : alerts.length === 0 ? <EmptyState icon="check" title={t("common.emptyTitle")} text={t("common.emptyText")} /> : (
            alerts.map((a, i) => (
              <div key={i} className="row" style={{ padding: "10px 16px", borderBottom: "1px solid var(--border)" }}>
                <Badge tone={a.severity === "danger" ? "red" : a.severity === "warning" ? "amber" : "blue"}>
                  {t(`inventory.alertTypes.${a.kind}`, { defaultValue: a.kind })}
                </Badge>
                <strong className="tiny">{a.productName}</strong>
                <span className="tiny muted ellipsis">{a.message}</span>
              </div>
            ))
          )}
        </div>
      )}

      {tab === "valuation" && (
        !valuation ? loadFailed ? loadErrorState : <TableSkeleton /> : (
          <div className="card">
            <div className="card-head"><h3>{t("inventory.valuation")}</h3></div>
            <div className="card-body">
              <div className="kpi-row">
                <div className="kpi icon-navy">
                  <div className="kpi-icon"><FontAwesomeIcon icon={Icons.inventory} /></div>
                  <div>
                    <div className="kpi-label">{t("inventory.available")}</div>
                    <div className="kpi-value">{qtyMilliToString(valuation.totalQuantity, 0)}</div>
                  </div>
                </div>
                <div className="kpi icon-green">
                  <div className="kpi-icon"><FontAwesomeIcon icon={Icons.moneyBills} /></div>
                  <div>
                    <div className="kpi-label">{t("inventory.value")}</div>
                    <div className="kpi-value">{money(valuation.totalValue)}</div>
                  </div>
                </div>
                <div className="kpi icon-orange">
                  <div className="kpi-icon"><FontAwesomeIcon icon={Icons.products} /></div>
                  <div>
                    <div className="kpi-label">{t("products.title")}</div>
                    <div className="kpi-value">{valuation.productCount}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )
      )}

      {adjustOpen && (
        <AdjustModal
          target={adjustOpen}
          warehouseId={wh}
          onClose={() => setAdjustOpen(null)}
          onDone={() => { setAdjustOpen(null); void loadTab(); }}
        />
      )}
      {lossOpen && (
        <LossModal
          target={lossOpen}
          warehouseId={wh}
          money={money}
          onClose={() => setLossOpen(null)}
          onDone={() => { setLossOpen(null); void loadTab(); }}
        />
      )}
      {transferOpen && <TransferModal warehouses={warehouses} onClose={() => setTransferOpen(false)} />}
      {countOpen && (
        <CountModal
          warehouseId={wh}
          onClose={() => setCountOpen(false)}
          onDone={() => { setCountOpen(false); void loadTab(); }}
        />
      )}
      {newSessionOpen && (
        <NewSessionModal
          warehouseId={wh}
          onClose={() => setNewSessionOpen(false)}
          onDone={() => { setNewSessionOpen(false); void loadTab(); }}
        />
      )}
      {sessionOpen && (
        <CycleSessionModal
          sessionId={sessionOpen.sessionId}
          onClose={() => setSessionOpen(null)}
          onDone={() => { setSessionOpen(null); void loadTab(); }}
        />
      )}
    </>
  );
}

function AdjustModal(props: { target: { productId: string; productName: string }; warehouseId: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState("");
  const [reason, setReason] = useState("");
  return (
    <Modal
      title={`${t("inventory.adjust")} — ${props.target.productName}`}
      onClose={props.onClose}
      footer={<button className="btn primary" onClick={async () => {
        const q = parseQtyMilli(qty);
        if (!session.token || !q || q <= 0) return;
        try {
          await api.stockAdjust(session.token, {
            productId: props.target.productId, variantId: null, warehouseId: props.warehouseId,
            direction, quantityMilli: q, unitCost: parseMoney(cost, 0) ?? 0, reason: reason.trim(),
          });
          toastSuccess(t("common.savedOk"));
          props.onDone();
        } catch (e) { toastError((e as Error).message); }
      }}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button>}
    >
      <Field label={t("inventory.adjust")}>
        <Select className="select" value={direction} onChange={(e) => setDirection(e.target.value as "in" | "out")}>
          <option value="in">{t("inventory.adjustIn")}</option>
          <option value="out">{t("inventory.adjustOut")}</option>
        </Select>
      </Field>
      <Field label={t("common.quantity")} required>
        <input className="input" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus inputMode="decimal" />
      </Field>
      {direction === "in" && (
        <Field label={t("inventory.unitCost")}>
          <input className="input" value={cost} onChange={(e) => setCost(e.target.value)} inputMode="decimal" />
        </Field>
      )}
      <Field label={t("inventory.adjustReason")} required>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
}

function LossModal(props: { target: { productId: string; productName: string }; warehouseId: string; money: (v: number) => string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const [lossType, setLossType] = useState("damage");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  return (
    <Modal
      title={`${t("inventory.loss")} — ${props.target.productName}`}
      onClose={props.onClose}
      footer={<button className="btn danger" onClick={async () => {
        const q = parseQtyMilli(qty);
        if (!session.token || !q || q <= 0 || !reason.trim()) return;
        try {
          const res = await api.stockLoss(session.token, {
            productId: props.target.productId, variantId: null, warehouseId: props.warehouseId,
            lotId: null, lossType, quantityMilli: q, reason: reason.trim(),
          });
          toastSuccess(t("inventory.lossRegistered", { amount: props.money(res.totalCost) }));
          props.onDone();
        } catch (e) { toastError((e as Error).message); }
      }}><FontAwesomeIcon icon={Icons.losses} /> {t("common.confirm")}</button>}
    >
      <Field label={t("inventory.lossType")}>
        <Select className="select" value={lossType} onChange={(e) => setLossType(e.target.value)}>
          {["damage", "expiry", "theft", "inventory", "other"].map((l) => <option key={l} value={l}>{t(`inventory.lossTypes.${l}`)}</option>)}
        </Select>
      </Field>
      <Field label={t("common.quantity")} required>
        <input className="input" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus inputMode="decimal" />
      </Field>
      <Field label={t("inventory.lossReason")} required>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
}

function TransferModal(props: { warehouses: WarehouseRow[]; onClose: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const [productId, setProductId] = useState("");
  const [productName, setProductName] = useState("");
  const [from, setFrom] = useState(props.warehouses[0]?.id ?? "");
  const [to, setTo] = useState(props.warehouses[1]?.id ?? "");
  const [qty, setQty] = useState("");
  const [results, setResults] = useState<Array<{ id: string; name: string }> | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    (async () => {
      if (!session.token || !query.trim()) { setResults(null); return; }
      const page = await api.productsList({ token: session.token, query, page: 1, pageSize: 8 });
      setResults(page.items.map((p) => ({ id: p.id, name: p.name })));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  return (
    <Modal title={t("inventory.transfer")} onClose={props.onClose}
      footer={<button className="btn primary" onClick={async () => {
        const q = parseQtyMilli(qty);
        if (!session.token || !productId || !from || !to || from === to || !q) return;
        try {
          await api.stockTransfer(session.token, { productId, variantId: null, fromWarehouseId: from, toWarehouseId: to, quantityMilli: q });
          toastSuccess(t("common.savedOk"));
          props.onClose();
        } catch (e) { toastError((e as Error).message); }
      }}><FontAwesomeIcon icon={Icons.check} /> {t("common.confirm")}</button>}
    >
      <div className="search-box mb-1">
        <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
        <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("common.search")} />
      </div>
      {results && (
        <div className="mb-2" style={{ display: "grid", gap: 4 }}>
          {results.map((r) => (
            <button key={r.id} className={`btn ${productId === r.id ? "primary" : "ghost"} sm`} onClick={() => { setProductId(r.id); setProductName(r.name); setQuery(r.name); }}>
              {r.name}
            </button>
          ))}
        </div>
      )}
      <Field label={t("common.name")}>
        <input className="input" value={productName} disabled />
      </Field>
      <Field label={t("inventory.from")}>
        <Select className="select" value={from} onChange={(e) => setFrom(e.target.value)}>
          {props.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </Select>
      </Field>
      <Field label={t("inventory.toWarehouse")}>
        <Select className="select" value={to} onChange={(e) => setTo(e.target.value)}>
          {props.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </Select>
      </Field>
      <Field label={t("common.quantity")} required>
        <input className="input" value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" />
      </Field>
    </Modal>
  );
}

function CountModal(props: { warehouseId: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const [items, setItems] = useState<Array<{ productId: string; productName: string; expected: number; counted: string }>>([]);
  const [query, setQuery] = useState("");
  const [loaded, setLoaded] = useState(false);

  const loadItems = useCallback(async () => {
    if (!session.token) return;
    const page = await api.stockLevels({ token: session.token, warehouseId: props.warehouseId, query, page: 1, pageSize: 40 });
    setItems(page.items.map((l) => ({ productId: l.productId, productName: l.productName, expected: l.quantity, counted: qtyMilliToString(l.quantity, 0) })));
    setLoaded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.token, props.warehouseId, query]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  return (
    <Modal wide title={t("inventory.countTitle")} onClose={props.onClose}
      footer={
        <>
          <button className="btn ghost" onClick={props.onClose}>{t("common.cancel")}</button>
          <button className="btn primary" disabled={!loaded} onClick={async () => {
            if (!session.token) return;
            try {
              const payload = items.map((i) => ({ productId: i.productId, countedMilli: parseQtyMilli(i.counted) ?? 0 }));
              const res = await api.inventoryCount(session.token, props.warehouseId, payload);
              toastSuccess(t("inventory.countApplied", { adjusted: res.adjusted, loss: res.lossTotal }));
              props.onDone();
            } catch (e) { toastError((e as Error).message); }
          }}><FontAwesomeIcon icon={Icons.clipboard} /> {t("common.confirm")}</button>
        </>
      }
    >
      <div className="search-box mb-2">
        <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
        <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("common.search")} />
      </div>
      <div className="table-wrap" style={{ maxHeight: 380, overflowY: "auto" }}>
        <table className="data">
          <thead><tr><th>{t("common.name")}</th><th className="num">{t("inventory.available")}</th><th className="num">{t("inventory.countedQty")}</th><th className="num">{t("inventory.difference")}</th></tr></thead>
          <tbody>
            {items.map((i, idx) => {
              const counted = parseQtyMilli(i.counted) ?? 0;
              const diff = counted - i.expected;
              return (
                <tr key={i.productId}>
                  <td>{i.productName}</td>
                  <td className="num">{qtyMilliToString(i.expected, 0)}</td>
                  <td className="num">
                    <input className="input qty-input" value={i.counted}
                      onChange={(e) => setItems((arr) => arr.map((x, j) => (j === idx ? { ...x, counted: e.target.value } : x)))} />
                  </td>
                  <td className="num"><span className={diff === 0 ? "" : diff > 0 ? "text-green" : "text-red"}>{diff >= 0 ? "+" : ""}{diff / 1000}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Inventaires tournants (Phase 7)
// ---------------------------------------------------------------------------

function NewSessionModal(props: { warehouseId: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const [name, setName] = useState("");
  const [scopeType, setScopeType] = useState<"rotation" | "category" | "list">("rotation");
  const [categoryId, setCategoryId] = useState("");
  const [maxItems, setMaxItems] = useState("50");
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [results, setResults] = useState<Array<{ id: string; name: string }> | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    void api.categoriesList().then(setCategories).catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    (async () => {
      if (!session.token || scopeType !== "list" || !query.trim()) { setResults(null); return; }
      const page = await api.productsList({ token: session.token, query, page: 1, pageSize: 8 });
      setResults(page.items.map((p) => ({ id: p.id, name: p.name })));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, scopeType]);

  const canSubmit = name.trim().length > 0 && (scopeType === "rotation" || scopeType === "category" ? !!categoryId : picked.size > 0);

  return (
    <Modal
      title={t("inventory.sessionNew")}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn ghost" onClick={props.onClose}>{t("common.cancel")}</button>
          <button className="btn primary" disabled={!canSubmit} onClick={async () => {
            if (!session.token) return;
            try {
              const res = await api.countSessionOpen(session.token, {
                warehouseId: props.warehouseId, name: name.trim(), scopeType,
                scopeValue: scopeType === "category" ? categoryId : null,
                productIds: Array.from(picked.keys()),
                maxItems: scopeType === "rotation" ? (parseQtyMilli(maxItems) ?? 50) : null,
              });
              toastSuccess(t("inventory.sessionCreated", { no: res.sessionNo, items: res.itemsTotal }));
              props.onDone();
            } catch (e) { toastError((e as Error).message); }
          }}><FontAwesomeIcon icon={Icons.check} /> {t("common.confirm")}</button>
        </>
      }
    >
      <Field label={t("common.name")} required>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("inventory.sessionPlaceholder")} autoFocus />
      </Field>
      <Field label={t("inventory.sessionScope")} required>
        <Select className="select" value={scopeType} onChange={(e) => setScopeType(e.target.value as typeof scopeType)}>
          <option value="rotation">{t("inventory.scopeRotation")}</option>
          <option value="category">{t("inventory.scopeCategory")}</option>
          <option value="list">{t("inventory.scopeList")}</option>
        </Select>
      </Field>
      {scopeType === "rotation" && (
        <Field label={t("inventory.sessionMax")}>
          <input className="input" value={maxItems} onChange={(e) => setMaxItems(e.target.value)} inputMode="numeric" />
        </Field>
      )}
      {scopeType === "category" && (
        <Field label={t("categories.title")} required>
          <Select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">—</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
      )}
      {scopeType === "list" && (
        <>
          <div className="search-box mb-1">
            <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("common.search")} />
          </div>
          {results && (
            <div className="mb-2" style={{ display: "grid", gap: 4 }}>
              {results.map((r) => (
                <button key={r.id} className={`btn ${picked.has(r.id) ? "primary" : "ghost"} sm`} onClick={() => {
                  setPicked((m) => {
                    const next = new Map(m);
                    if (next.has(r.id)) next.delete(r.id); else next.set(r.id, r.name);
                    return next;
                  });
                }}>
                  {picked.has(r.id) ? "✓ " : ""}{r.name}
                </button>
              ))}
            </div>
          )}
          {picked.size > 0 && <p className="tiny muted">{t("inventory.pickedCount", { count: picked.size })}</p>}
        </>
      )}
    </Modal>
  );
}

function CycleSessionModal(props: { sessionId: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [sess, setSess] = useState<CountSessionRow | null>(null);
  const [items, setItems] = useState<CountItemRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const money = (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 });

  useEffect(() => {
    (async () => {
      try {
        const d = await api.countSessionGet(session.token!, props.sessionId);
        setSess(d.session);
        setItems(d.items);
        const dft: Record<string, string> = {};
        for (const it of d.items) if (it.counted !== null) dft[`${it.productId}::${it.variantId}`] = qtyMilliToString(it.counted, 0);
        setDrafts(dft);
        setLoaded(true);
      } catch (e) { toastError((e as Error).message); props.onClose(); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.sessionId]);

  const isOpen = sess?.status === "open";
  const countedDrafts = items.filter((it) => drafts[`${it.productId}::${it.variantId}`] !== undefined);

  const record = async () => {
    if (!sess || !isOpen || countedDrafts.length === 0) return;
    const entries = countedDrafts.map((it) => ({
      productId: it.productId, variantId: it.variantId || null,
      countedMilli: parseQtyMilli(drafts[`${it.productId}::${it.variantId}`]) ?? 0,
    }));
    try {
      await api.countRecord(session.token!, sess.id, entries);
      toastSuccess(t("inventory.countRecorded", { counted: entries.length }));
      props.onDone();
      props.onClose();
    } catch (e) { toastError((e as Error).message); }
  };

  return (
    <Modal
      wide
      title={`${t("inventory.sessionTitle")} ${sess?.sessionNo ?? ""} — ${sess?.name ?? ""}`}
      onClose={props.onClose}
      footer={
        sess && isOpen ? (
          <>
            <button className="btn ghost" onClick={async () => {
              try {
                await api.countSessionCancel(session.token!, sess.id);
                toastSuccess(t("inventory.sessionCancelled"));
                props.onDone(); props.onClose();
              } catch (e) { toastError((e as Error).message); }
            }}>{t("inventory.sessionCancel")}</button>
            <button className="btn ghost" disabled={countedDrafts.length === 0} onClick={() => void record()}>
              <FontAwesomeIcon icon={Icons.save} /> {t("inventory.sessionRecord")}
            </button>
            <button className="btn primary" disabled={countedDrafts.length === 0} onClick={async () => {
              try {
                await record();
                const v = await api.countSessionValidate(session.token!, sess.id);
                toastSuccess(t("inventory.sessionValidated", { adjusted: v.adjusted, loss: money(v.lossTotal) }));
                props.onDone(); props.onClose();
              } catch (e) { toastError((e as Error).message); }
            }}><FontAwesomeIcon icon={Icons.check} /> {t("inventory.sessionValidate")}</button>
          </>
        ) : <button className="btn ghost" onClick={props.onClose}>{t("common.close")}</button>
      }
    >
      {!loaded ? <TableSkeleton /> : (
        <>
          <p className="tiny muted mb-2">
            {t("inventory.sessionProgress")}: {sess?.itemsCounted}/{sess?.itemsTotal}
            {sess?.status === "validated" && sess.validatedAt ? ` — ${formatDate(sess.validatedAt)}` : ""}
          </p>
          <div className="table-wrap" style={{ maxHeight: 380, overflowY: "auto" }}>
            <table className="data">
              <thead><tr>
                <th>{t("common.name")}</th><th className="num">{t("inventory.theoretical")}</th>
                <th className="num">{t("inventory.countedQty")}</th><th className="num">{t("inventory.difference")}</th>
              </tr></thead>
              <tbody>
                {items.map((it) => {
                  const key = `${it.productId}::${it.variantId}`;
                  const draft = drafts[key];
                  const counted = draft !== undefined ? (parseQtyMilli(draft) ?? 0) : it.counted;
                  const diff = counted !== null ? counted - it.theoretical : null;
                  return (
                    <tr key={key}>
                      <td>{it.productName}{it.variantId ? <span className="tiny muted"> · {it.variantId}</span> : null}</td>
                      <td className="num">{qtyMilliToString(it.theoretical, 0)}</td>
                      <td className="num">
                        {isOpen ? (
                          <input className="input qty-input" value={draft ?? ""} placeholder="—"
                            onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))} />
                        ) : counted !== null ? qtyMilliToString(counted, 0) : "—"}
                      </td>
                      <td className="num">{diff === null ? "—" : <span className={diff === 0 ? "" : diff > 0 ? "text-green" : "text-red"}>{diff >= 0 ? "+" : ""}{qtyMilliToString(diff, 0)}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

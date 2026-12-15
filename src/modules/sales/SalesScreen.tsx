import { Select } from "@/components/Select";
// Ventes & factures — historique, détail, réimpression, retours/remboursements.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, Field, Modal, OverviewMetrics, TableSkeleton, pagesCount, toastError, toastSuccess, type PageData } from "@/components/ui";
import { BarChart, DonutChart, type NamedValue, type Point } from "@/components/charts";
import { api, type SaleRow, type SalesSummary } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatMoney, parseQtyMilli, qtyMilliToString } from "@/services/format";
import { printPdfWindow, savePdf } from "@/services/printing";
import { usePeriod, PeriodBar } from "@/components/period";

export function SalesModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const period = usePeriod("today");
  const [sales, setSales] = useState<PageData<SaleRow> | null>(null);
  const [summary, setSummary] = useState<SalesSummary | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [pageNum, setPageNum] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [refundTarget, setRefundTarget] = useState<SaleRow | null>(null);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );
  const saleTime = useCallback((value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: app.store?.timezone || undefined,
    }).format(date);
  }, [app.store?.timezone]);

  const loadSales = useCallback(async () => {
    if (!session.token) return;
    try {
      setSales(await api.salesList({ token: session.token, from: period.from, to: period.to, query, page: pageNum, pageSize: 6 }));
      setLoadFailed(false);
    } catch (e) {
      setLoadFailed(true);
      toastError((e as Error).message);
    }
  }, [session.token, period.from, period.to, query, pageNum]);

  const loadSummary = useCallback(async () => {
    if (!session.token) return;
    setSummary(null);
    try {
      setSummary(await api.salesSummary(session.token, period.from, period.to));
    } catch (e) {
      toastError((e as Error).message);
    }
  }, [session.token, period.from, period.to]);

  useEffect(() => { void loadSales(); }, [loadSales]);
  useEffect(() => { void loadSummary(); }, [loadSummary]);

  const pages = sales ? pagesCount(sales.total, sales.pageSize) : 1;
  const paymentColors: Record<string, string> = {
    cash: "#36b89a", espèces: "#36b89a", mvola: "#8f6fd6", card: "#2f86c6", carte: "#2f86c6",
  };
  const paymentBreakdown: NamedValue[] = (summary?.paymentBreakdown ?? []).map(([name, value], index) => ({
    name,
    value,
    color: paymentColors[name.toLowerCase()] ?? ["#36b89a", "#8f6fd6", "#2f86c6", "#e5604f", "#ef9a3c"][index % 5],
  }));
  const series: Point[] = (summary?.series ?? []).map(([label, value]) => ({
    label: summary?.seriesType === "hour"
      ? `${new Intl.DateTimeFormat(undefined, {
          hour: "2-digit",
          hourCycle: "h23",
          timeZone: app.store?.timezone || "UTC",
        }).format(new Date(`${period.from}T${label.padStart(2, "0")}:00:00Z`))}h`
      : label.slice(8, 10),
    value,
  }));
  const salesChange = summary && summary.previousTotal > 0
    ? Math.round(((summary.salesTotal - summary.previousTotal) / summary.previousTotal) * 100)
    : null;

  return (
    <>
      <OverviewMetrics items={[
        {
          label: period.preset === "today" ? t("sales.todayRevenue") : t("sales.periodRevenue"),
          value: money(summary?.salesTotal ?? 0),
          icon: "moneyBills",
          tone: "icon-green",
          detail: salesChange === null ? t("sales.noPreviousSales") : t("sales.vsPrevious", { percent: `${salesChange > 0 ? "+" : ""}${salesChange}` }),
        },
        {
          label: t("sales.ticketCount"),
          value: String(summary?.ticketCount ?? 0),
          icon: "sales",
          tone: "icon-navy",
          detail: `${t("sales.averageBasket")} : ${money(summary?.ticketCount ? Math.round(summary.salesTotal / summary.ticketCount) : 0)}`,
        },
        {
          label: t("sales.articlesSold"),
          value: qtyMilliToString(summary?.itemsSoldMilli ?? 0, 0),
          icon: "products",
          tone: "icon-orange",
          detail: summary?.ticketCount ? `${qtyMilliToString(Math.round(summary.itemsSoldMilli / summary.ticketCount), 1)} ${t("sales.perTicket")}` : t("sales.noTickets"),
        },
        {
          label: t("sales.refunds"),
          value: String(summary?.refundCount ?? 0),
          icon: "restore",
          tone: "icon-red",
          detail: money(summary?.refundTotal ?? 0),
        },
      ]} />
      <PeriodBar value={period} onChange={() => setPageNum(1)} />
      <div className="search-box mb-2" style={{ maxWidth: 420 }}>
        <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
        <input className="input" value={query} onChange={(e) => { setQuery(e.target.value); setPageNum(1); }} placeholder={t("common.search")} />
      </div>

      <div className="sales-reference-grid">
        <section className="card">
          <div className="card-head"><h3>{period.preset === "today" ? t("sales.ticketsToday") : t("sales.ticketsPeriod")}</h3></div>
          <div className="table-wrap">
            {!sales ? loadFailed ? (
              <EmptyState
                icon="sales"
                title={t("common.error")}
                action={<button className="btn ghost sm" onClick={() => void loadSales()}>{t("common.refresh")}</button>}
              />
            ) : <TableSkeleton /> : sales.items.length === 0 ? <EmptyState icon="sales" title={t("common.emptyTitle")} text={t("common.emptyText")} /> : (
              <>
                <table className="data">
                  <thead><tr>
                    <th>{t("sales.saleNo")}</th><th>{t("common.time")}</th><th>{t("pos.customer")}</th>
                    <th>{t("pos.payment")}</th><th className="num">{t("common.total")}</th>
                  </tr></thead>
                  <tbody>
                    {sales.items.map((s) => (
                      <tr key={s.id}>
                        <td className="mono tiny">{s.saleNo}</td>
                        <td className="tiny nowrap">{saleTime(s.createdAt)}</td>
                        <td className="tiny">{s.customerName ?? t("pos.walkIn")}</td>
                        <td className="tiny muted ellipsis" style={{ maxWidth: 140 }}>{s.paymentSummary || "—"}</td>
                        <td className="num">
                          <strong>{money(s.total)}</strong>
                          <div className="row-actions sales-row-actions">
                            <button className="btn ghost sm" onClick={() => setDetailId(s.id)}>{t("common.view")}</button>
                            {session.can("pos.refund") && ["completed", "partially_refunded"].includes(s.status) && (
                              <button className="btn ghost sm icon-only" title={t("sales.refund")} aria-label={t("sales.refund")} onClick={() => setRefundTarget(s)}>
                                <FontAwesomeIcon icon={Icons.restore} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="table-footer">
                  <span>{t("common.page", { page: sales.page, pages })}</span>
                  <span className="spacer" />
                  <button className="btn ghost sm" disabled={sales.page <= 1} onClick={() => setPageNum((n) => n - 1)}><FontAwesomeIcon icon={Icons.chevronLeft} /></button>
                  <button className="btn ghost sm" disabled={sales.page >= pages} onClick={() => setPageNum((n) => n + 1)}><FontAwesomeIcon icon={Icons.chevronRight} /></button>
                </div>
              </>
            )}
          </div>
        </section>
        <section className="card">
          <div className="card-head"><h3>{t("sales.paymentBreakdown")}</h3></div>
          <div className="card-body"><DonutChart data={paymentBreakdown} formatValue={money} legendMode="percentage" /></div>
        </section>
      </div>
      <section className="card mt-2">
        <div className="card-head"><h3>{t(summary?.seriesType === "hour" ? "sales.byHour" : "sales.byDay")}</h3></div>
        <div className="card-body">
          <BarChart data={series} color="#1e88e5" formatValue={money} height={220} />
        </div>
      </section>

      {detailId && (
        <SaleDetailModal saleId={detailId} money={money} onClose={() => setDetailId(null)} />
      )}
      {refundTarget && (
        <RefundModal
          sale={refundTarget}
          money={money}
          onClose={() => setRefundTarget(null)}
          onDone={() => { setRefundTarget(null); void loadSales(); void loadSummary(); }}
        />
      )}
    </>
  );
}

function SaleDetailModal(props: { saleId: string; money: (v: number) => string; onClose: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [sale, setSale] = useState<Record<string, unknown> | null>(null);
  const [fmt, setFmt] = useState("ticket80");

  useEffect(() => {
    let active = true;
    if (!session.token) return () => { active = false; };
    void api.saleGet(session.token, props.saleId)
      .then((result) => { if (active) setSale(result); })
      .catch((error: unknown) => { if (active) toastError((error as Error).message); });
    return () => { active = false; };
  }, [session.token, props.saleId]);

  if (!sale) return <Modal title="…" onClose={props.onClose}><TableSkeleton /></Modal>;

  const items = (sale["items"] as Array<Record<string, unknown>>) ?? [];
  const payments = (sale["payments"] as Array<Record<string, unknown>>) ?? [];

  return (
    <Modal wide title={`${t("sales.saleNo")} ${String(sale["saleNo"] ?? "")}`} onClose={props.onClose}
      footer={
        <>
          <Select className="select" style={{ width: 140 }} value={fmt} onChange={(e) => setFmt(e.target.value)}>
            {["ticket58", "ticket80", "a5", "a4"].map((f) => <option key={f} value={f}>{t(`print.formats.${f}`, { defaultValue: f })}</option>)}
          </Select>
          <button className="btn ghost" onClick={async () => {
            try {
              const isTicket = fmt.startsWith("ticket");
              const b64 = isTicket
                ? await api.ticketPdf(session.token!, props.saleId, fmt)
                : await api.invoicePdf(session.token!, props.saleId, fmt);
              await printPdfWindow(b64, isTicket ? "Ticket" : "Facture");
            } catch (e) { toastError((e as Error).message); }
          }}>
            <FontAwesomeIcon icon={Icons.print} /> {t("common.print")}
          </button>
          <button className="btn primary" onClick={async () => {
            try {
              const isTicket = fmt.startsWith("ticket");
              const b64 = isTicket
                ? await api.ticketPdf(session.token!, props.saleId, fmt)
                : await api.invoicePdf(session.token!, props.saleId, fmt);
              const path = await savePdf(b64, `VAROTRA-${String(sale["saleNo"] ?? "doc")}.pdf`);
              if (path) toastSuccess(t("common.exportPdf") + " : " + path);
            } catch (e) { toastError((e as Error).message); }
          }}>
            <FontAwesomeIcon icon={Icons.pdf} /> {t("common.exportPdf")}
          </button>
        </>
      }
    >
      <div className="row wrap mb-2">
        <Badge tone="blue">{String(sale["saleDate"] ?? "")}</Badge>
        <Badge tone="gray">{String(sale["userName"] ?? "")}</Badge>
        {!!sale["invoiceNo"] && <Badge tone="green">{t("sales.invoiceNo")} {String(sale["invoiceNo"])}</Badge>}
      </div>
      <table className="data">
        <thead><tr><th>{t("common.name")}</th><th className="num">{t("common.quantity")}</th><th className="num">{t("products.salePrice")}</th><th className="num">{t("pos.discount")}</th><th className="num">{t("common.total")}</th></tr></thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={i}>
              <td>{String(it["name"] ?? "")}</td>
              <td className="num">{qtyMilliToString(Number(it["quantity"] ?? 0), it["saleType"] === "unit" ? 0 : 3)}</td>
              <td className="num">{props.money(Number(it["unitPrice"] ?? 0))}</td>
              <td className="num">{Number(it["discountAmount"] ?? 0) ? "−" + props.money(Number(it["discountAmount"])) : "—"}</td>
              <td className="num"><strong>{props.money(Number(it["lineTotal"] ?? 0))}</strong></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="card mt-2">
        <div className="card-body">
          <div className="tot-row"><span>{t("pos.subtotalHt")}</span><span>{props.money(Number(sale["subtotalHt"] ?? 0))}</span></div>
          <div className="tot-row"><span>{t("pos.tax")}</span><span>{props.money(Number(sale["taxTotal"] ?? 0))}</span></div>
          <div className="tot-row grand"><span>{t("pos.totalTtc")}</span><span>{props.money(Number(sale["total"] ?? 0))}</span></div>
          {payments.map((p, i) => (
            <div key={i} className="tot-row tiny">
              <span>{t("pos.payment")} : {String(p["methodName"] ?? "")}</span>
              <span>{props.money(Number(p["amountMain"] ?? 0))}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="tiny muted mt-1">{app.store?.name}</div>
    </Modal>
  );
}

function RefundModal(props: { sale: SaleRow; money: (v: number) => string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const [sale, setSale] = useState<Record<string, unknown> | null>(null);
  const [refundType, setRefundType] = useState("return");
  const [restock, setRestock] = useState(true);
  const [reason, setReason] = useState("");
  const [selected, setSelected] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    if (!session.token) return () => { active = false; };
    void api.saleGet(session.token, props.sale.id)
      .then((result) => { if (active) setSale(result); })
      .catch((error: unknown) => { if (active) toastError((error as Error).message); });
    return () => { active = false; };
  }, [session.token, props.sale.id]);

  const items = sale ? ((sale["items"] as Array<Record<string, unknown>>) ?? []) : [];

  const submit = async () => {
    if (!session.token || !sale) return;
    const refundItems = Object.entries(selected)
      .map(([itemId, qtyText]) => ({ saleItemId: itemId, quantityMilli: parseQtyMilli(qtyText) ?? 0 }))
      .filter((i) => i.quantityMilli > 0);
    if (!reason.trim()) {
      toastError(t("sales.refundReasonRequired"));
      return;
    }
    if (refundItems.length === 0) {
      toastError(t("sales.refundQuantityRequired"));
      return;
    }
    const invalidQuantity = refundItems.some((item) => {
      const line = items.find((candidate) => String(candidate["id"] ?? "") === item.saleItemId);
      return !line || item.quantityMilli > Number(line["quantity"] ?? 0) - Number(line["refundedQuantity"] ?? 0);
    });
    if (invalidQuantity) {
      toastError(t("sales.refundQuantityExceeded"));
      return;
    }
    try {
      const res = await api.saleRefund(session.token, {
        saleId: props.sale.id,
        refundType,
        items: refundItems,
        reason: reason.trim(),
        restock,
      });
      toastSuccess(t("sales.refundDone", { amount: props.money(res.amount) }));
      props.onDone();
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const selectedRefundTotal = items.reduce((sum, item) => {
    const originalQty = Number(item["quantity"] ?? 0);
    const requestedQty = parseQtyMilli(selected[String(item["id"] ?? "")] ?? "") ?? 0;
    const lineTotal = Number(item["lineTotal"] ?? 0);
    return sum + (originalQty > 0 ? Math.round((lineTotal * requestedQty) / originalQty) : 0);
  }, 0);
  return (
    <Modal wide title={t("sales.refundTitle", { no: props.sale.saleNo })} onClose={props.onClose}
      footer={
        <>
          <button className="btn ghost" onClick={props.onClose}>{t("common.cancel")}</button>
          <button className="btn danger" onClick={() => void submit()}>
            <FontAwesomeIcon icon={Icons.restore} /> {t("sales.refund")}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label={t("sales.refundType")}>
          <Select className="select" value={refundType} onChange={(e) => setRefundType(e.target.value)}>
            <option value="return">{t("sales.refundTypes.return")}</option>
            <option value="cancellation">{t("sales.refundTypes.cancellation")}</option>
          </Select>
        </Field>
        <Field label={t("sales.refundQty")}>
          <label className="checkbox-row"><input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} /> {t("sales.restock")}</label>
        </Field>
        <Field label={t("pos.reason")} required className="full">
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
      <div className="card mt-2">
        <div className="card-body">
          <div className="tot-row grand"><span>{t("sales.refundAmount")}</span><strong>{props.money(selectedRefundTotal)}</strong></div>
        </div>
      </div>
      <table className="data mt-2">
        <thead><tr><th>{t("common.name")}</th><th className="num">{t("common.quantity")}</th><th className="num">{t("sales.refundQty")}</th><th className="num">{t("common.total")}</th></tr></thead>
        <tbody>
          {items.map((it, i) => {
            const id = String(it["id"] ?? i);
            const maxQty = Number(it["quantity"] ?? 0) - Number(it["refundedQuantity"] ?? 0);
            const originalQty = Number(it["quantity"] ?? 0);
            const maxAmount = originalQty > 0 ? Math.round((Number(it["lineTotal"] ?? 0) * maxQty) / originalQty) : 0;
            return (
              <tr key={i}>
                <td>{String(it["name"] ?? "")}</td>
                <td className="num">{qtyMilliToString(Number(it["quantity"] ?? 0), 0)}</td>
                <td className="num">
                  <input className="input qty-input" placeholder="0"
                    type="number" min="0" max={maxQty / 1000} step="0.001"
                    value={selected[id] ?? ""}
                    onChange={(e) => setSelected((s) => ({ ...s, [id]: e.target.value }))} />
                </td>
                <td className="num tiny muted">{t("sales.maxRefund")}: {qtyMilliToString(maxQty, it["saleType"] === "unit" ? 0 : 3)} · {props.money(maxAmount)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Modal>
  );
}

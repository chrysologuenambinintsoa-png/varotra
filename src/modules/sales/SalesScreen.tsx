// Ventes & factures — historique, détail, réimpression, retours/remboursements.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, Field, Modal, TableSkeleton, pagesCount, toastError, toastSuccess, type PageData } from "@/components/ui";
import { api, type SaleRow } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, parseQtyMilli, qtyMilliToString } from "@/services/format";
import { printPdfWindow, savePdf } from "@/services/printing";
import { usePeriod, PeriodBar } from "@/components/period";

export function SalesModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const period = usePeriod("month");
  const [sales, setSales] = useState<PageData<SaleRow> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [pageNum, setPageNum] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [refundTarget, setRefundTarget] = useState<SaleRow | null>(null);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    try {
      setSales(await api.salesList({ token: session.token, from: period.from, to: period.to, query, page: pageNum, pageSize: 25 }));
      setLoadFailed(false);
    } catch (e) {
      setLoadFailed(true);
      toastError((e as Error).message);
    }
  }, [session.token, period.from, period.to, query, pageNum]);

  useEffect(() => { void load(); }, [load]);

  const pages = sales ? pagesCount(sales.total, sales.pageSize) : 1;

  return (
    <>
      <div className="page-header">
        <div><h1>{t("sales.title")}</h1></div>
        <span className="spacer" />
      </div>
      <PeriodBar value={period} onChange={() => setPageNum(1)} />
      <div className="search-box mb-2" style={{ maxWidth: 420 }}>
        <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
        <input className="input" value={query} onChange={(e) => { setQuery(e.target.value); setPageNum(1); }} placeholder={t("common.search")} />
      </div>

      <div className="table-wrap">
        {!sales ? loadFailed ? (
          <EmptyState
            icon="sales"
            title={t("common.error")}
            action={<button className="btn ghost sm" onClick={() => void load()}>{t("common.refresh")}</button>}
          />
        ) : <TableSkeleton /> : sales.items.length === 0 ? <EmptyState icon="sales" title={t("common.emptyTitle")} text={t("common.emptyText")} /> : (
          <>
            <table className="data">
              <thead>
                <tr>
                  <th>{t("sales.saleNo")}</th><th>{t("common.date")}</th><th>{t("sales.cashier")}</th>
                  <th>{t("pos.customer")}</th><th className="num">{t("common.total")}</th>
                  <th>{t("pos.payment")}</th><th>{t("common.status")}</th><th className="num">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {sales.items.map((s) => (
                  <tr key={s.id}>
                    <td className="mono tiny">{s.saleNo}</td>
                    <td className="tiny nowrap">{formatDate(s.saleDate)}</td>
                    <td className="tiny">{s.userName ?? "—"}</td>
                    <td className="tiny">{s.customerName ?? t("pos.walkIn")}</td>
                    <td className="num"><strong>{money(s.total)}</strong></td>
                    <td className="tiny muted ellipsis" style={{ maxWidth: 140 }}>{s.paymentSummary ?? "—"}</td>
                    <td>
                      <Badge tone={s.status === "completed" ? "green" : s.status === "cancelled" ? "red" : "amber"}>
                        {t(`sales.status.${s.status}`, { defaultValue: s.status })}
                      </Badge>
                    </td>
                    <td className="row-actions">
                      <button className="btn ghost sm" onClick={() => setDetailId(s.id)}>{t("common.view")}</button>
                      {session.can("pos.refund") && s.status === "completed" && (
                        <button className="btn ghost sm icon-only" title={t("sales.refund")} onClick={() => setRefundTarget(s)}>
                          <FontAwesomeIcon icon={Icons.restore} />
                        </button>
                      )}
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

      {detailId && (
        <SaleDetailModal saleId={detailId} money={money} onClose={() => setDetailId(null)} />
      )}
      {refundTarget && (
        <RefundModal
          sale={refundTarget}
          money={money}
          onClose={() => setRefundTarget(null)}
          onDone={() => { setRefundTarget(null); void load(); }}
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
    (async () => {
      if (!session.token) return;
      setSale(await api.saleGet(session.token, props.saleId));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!sale) return <Modal title="…" onClose={props.onClose}><TableSkeleton /></Modal>;

  const items = (sale["items"] as Array<Record<string, unknown>>) ?? [];
  const payments = (sale["payments"] as Array<Record<string, unknown>>) ?? [];

  return (
    <Modal wide title={`${t("sales.saleNo")} ${String(sale["saleNo"] ?? "")}`} onClose={props.onClose}
      footer={
        <>
          <select className="select" style={{ width: 140 }} value={fmt} onChange={(e) => setFmt(e.target.value)}>
            {["ticket58", "ticket80", "a5", "a4"].map((f) => <option key={f} value={f}>{t(`print.formats.${f}`, { defaultValue: f })}</option>)}
          </select>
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
              <td className="num">{qtyMilliToString(Number(it["quantity"] ?? 0), 0)}</td>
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
    (async () => {
      if (!session.token) return;
      setSale(await api.saleGet(session.token, props.sale.id));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async () => {
    if (!session.token || !sale || !reason.trim()) return;
    const items = Object.entries(selected)
      .map(([itemId, qtyText]) => ({ saleItemId: itemId, quantityMilli: parseQtyMilli(qtyText) ?? 0 }))
      .filter((i) => i.quantityMilli > 0);
    if (items.length === 0) return;
    try {
      const res = await api.saleRefund(session.token, {
        saleId: props.sale.id,
        refundType,
        items,
        reason: reason.trim(),
        restock,
      });
      toastSuccess(t("sales.refundDone", { amount: props.money(res.amount) }));
      props.onDone();
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const items = sale ? ((sale["items"] as Array<Record<string, unknown>>) ?? []) : [];
  const refundableTotal = items.reduce((s, it) => {
    const qty = Number(it["quantity"] ?? 0) - Number(it["refundedQuantity"] ?? 0);
    const unit = Number(it["unitPrice"] ?? 0);
    return s + Math.round((qty * unit) / 1000);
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
          <select className="select" value={refundType} onChange={(e) => setRefundType(e.target.value)}>
            <option value="return">{t("sales.refundTypes.return")}</option>
            <option value="cancellation">{t("sales.refundTypes.cancellation")}</option>
          </select>
        </Field>
        <Field label={t("sales.refundQty")}>
          <label className="checkbox-row"><input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} /> {t("sales.restock")}</label>
        </Field>
        <Field label={t("pos.reason")} required className="full">
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
      <table className="data mt-2">
        <thead><tr><th>{t("common.name")}</th><th className="num">{t("common.quantity")}</th><th className="num">{t("sales.refundQty")}</th><th className="num">{t("common.total")}</th></tr></thead>
        <tbody>
          {items.map((it, i) => {
            const id = String(it["id"] ?? i);
            const maxQty = Number(it["quantity"] ?? 0) - Number(it["refundedQuantity"] ?? 0);
            return (
              <tr key={i}>
                <td>{String(it["name"] ?? "")}</td>
                <td className="num">{qtyMilliToString(Number(it["quantity"] ?? 0), 0)}</td>
                <td className="num">
                  <input className="input qty-input" placeholder="0"
                    value={selected[id] ?? ""}
                    onChange={(e) => setSelected((s) => ({ ...s, [id]: e.target.value }))} />
                </td>
                <td className="num tiny muted">max {maxQty / 1000} · {props.money(refundableTotal)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Modal>
  );
}

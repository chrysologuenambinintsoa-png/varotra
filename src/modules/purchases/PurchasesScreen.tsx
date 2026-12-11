// Achats — commandes fournisseurs (PO) et réceptions de marchandises avec lots.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, Field, Modal, TableSkeleton, pagesCount, toastError, toastSuccess, toastWarning, type PageData } from "@/components/ui";
import { api, type SupplierRow, type WarehouseRow, type ProductRow, type PoRow, type PoDetail, type ReceiptRow } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, parseMoney, parseQtyMilli, qtyMilliToString, todayISO } from "@/services/format";

interface PoLineDraft {
  productId: string;
  productName: string;
  quantityMilli: number;
  qtyText: string;
  unitCost: number;
  costText: string;
}

export function PurchasesModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [tab, setTab] = useState<"orders" | "receipts">("orders");
  const [orders, setOrders] = useState<PageData<PoRow> | null>(null);
  const [receipts, setReceipts] = useState<PageData<ReceiptRow> | null>(null);
  const [status, setStatus] = useState("");
  const [pageNum, setPageNum] = useState(1);
  const [newPoOpen, setNewPoOpen] = useState(false);
  const [detail, setDetail] = useState<PoDetail | null>(null);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    try {
      if (tab === "orders") setOrders(await api.poList(session.token, status || undefined, pageNum, 25));
      else setReceipts(await api.receiptsList(session.token, pageNum, 25));
    } catch (e) {
      toastError((e as Error).message);
    }
  }, [session.token, tab, status, pageNum]);

  useEffect(() => { void load(); }, [load]);

  const pages = tab === "orders" && orders ? pagesCount(orders.total, orders.pageSize) : receipts ? pagesCount(receipts.total, receipts.pageSize) : 1;

  return (
    <>
      <div className="page-header">
        <div><h1>{t("purchases.title")}</h1></div>
        <span className="spacer" />
        {session.can("purchases.manage") && (
          <button className="btn accent" onClick={() => setNewPoOpen(true)}>
            <FontAwesomeIcon icon={Icons.add} /> {t("purchases.newOrder")}
          </button>
        )}
      </div>

      <div className="tabs">
        <button className={`tab ${tab === "orders" ? "active" : ""}`} onClick={() => { setTab("orders"); setPageNum(1); }}>{t("purchases.orders")}</button>
        <button className={`tab ${tab === "receipts" ? "active" : ""}`} onClick={() => { setTab("receipts"); setPageNum(1); }}>{t("purchases.receipts")}</button>
      </div>

      {tab === "orders" && (
        <div className="row wrap mb-2">
          <select className="select" style={{ width: 180 }} value={status} onChange={(e) => { setStatus(e.target.value); setPageNum(1); }}>
            <option value="">{t("common.all")}</option>
            {["draft", "sent", "partial", "received", "cancelled"].map((s) => <option key={s} value={s}>{t(`purchases.orderStatus.${s}`)}</option>)}
          </select>
        </div>
      )}

      <div className="table-wrap">
        {tab === "orders" && (
          !orders ? <TableSkeleton /> : orders.items.length === 0 ? <EmptyState icon="purchases" title={t("common.emptyTitle")} text={t("common.emptyText")} /> : (
            <>
              <table className="data">
                <thead><tr><th>{t("purchases.poNo")}</th><th>{t("suppliers.title")}</th><th>{t("common.date")}</th><th>{t("common.status")}</th><th className="num">{t("common.total")}</th><th className="num">{t("common.actions")}</th></tr></thead>
                <tbody>
                  {orders.items.map((po) => (
                    <tr key={po.id}>
                      <td className="mono tiny">{po.poNo}</td>
                      <td>{po.supplierName}</td>
                      <td className="tiny nowrap">{formatDate(po.createdAt)}</td>
                      <td><Badge tone={po.status === "received" ? "green" : po.status === "cancelled" ? "red" : po.status === "partial" ? "amber" : "blue"}>{t(`purchases.orderStatus.${po.status}`)}</Badge></td>
                      <td className="num"><strong>{money(po.total)}</strong></td>
                      <td className="row-actions">
                        <button className="btn ghost sm" onClick={() => void api.poGet(session.token!, po.id).then(setDetail).catch((e) => toastError((e as Error).message))}>
                          {t("common.view")}
                        </button>
                        {session.can("purchases.receive") && po.status !== "cancelled" && po.status !== "received" && (
                          <button className="btn primary sm" onClick={() => void api.poGet(session.token!, po.id).then((d) => setDetail({ ...d, __receive: true } as never)).catch((e) => toastError((e as Error).message))}>
                            <FontAwesomeIcon icon={Icons.check} /> {t("purchases.receive")}
                          </button>
                        )}
                        {session.can("purchases.manage") && po.status !== "cancelled" && po.status !== "received" && (
                          <button className="btn ghost sm icon-only" title={t("purchases.cancelOrder")} onClick={async () => {
                            try { await api.poCancel(session.token!, po.id); await load(); } catch (e) { toastError((e as Error).message); }
                          }}><FontAwesomeIcon icon={Icons.ban} /></button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="table-footer">
                <span>{t("common.page", { page: orders.page, pages })}</span>
                <span className="spacer" />
                <button className="btn ghost sm" disabled={orders.page <= 1} onClick={() => setPageNum((n) => n - 1)}><FontAwesomeIcon icon={Icons.chevronLeft} /></button>
                <button className="btn ghost sm" disabled={orders.page >= pages} onClick={() => setPageNum((n) => n + 1)}><FontAwesomeIcon icon={Icons.chevronRight} /></button>
              </div>
            </>
          )
        )}
        {tab === "receipts" && (
          !receipts ? <TableSkeleton /> : receipts.items.length === 0 ? <EmptyState icon="clipboard" title={t("common.emptyTitle")} /> : (
            <table className="data">
              <thead><tr><th>{t("purchases.receiptNo")}</th><th>{t("suppliers.title")}</th><th>{t("purchases.invoiceNo")}</th><th>{t("common.date")}</th><th className="num">{t("common.total")}</th></tr></thead>
              <tbody>
                {receipts.items.map((r) => (
                  <tr key={r.id}>
                    <td className="mono tiny">{r.receiptNo}</td>
                    <td>{r.supplierName}</td>
                    <td className="tiny">{r.invoiceNo ?? "—"}</td>
                    <td className="tiny nowrap">{formatDate(r.createdAt)}</td>
                    <td className="num">{money(r.totalCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
      </div>

      {newPoOpen && (
        <NewPoModal
          onClose={() => setNewPoOpen(false)}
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
    </>
  );
}

function NewPoModal(props: { onClose: () => void; onCreated: () => Promise<void> }) {
  const { t } = useTranslation();
  const session = useSession();
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [expected, setExpected] = useState("");
  const [lines, setLines] = useState<PoLineDraft[]>([]);
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<ProductRow[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      if (!session.token) return;
      const [sups, whs] = await Promise.all([api.suppliersList(session.token, ""), api.warehousesList()]);
      setSuppliers(sups);
      setWarehouses(whs);
      setSupplierId(sups[0]?.id ?? "");
      setWarehouseId(whs.find((w) => w.isDefault)?.id ?? whs[0]?.id ?? "");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    (async () => {
      if (!session.token || !query.trim()) { setCandidates([]); return; }
      const page = await api.productsList({ token: session.token, query, page: 1, pageSize: 8 });
      setCandidates(page.items);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const total = lines.reduce((s, l) => s + Math.round((l.quantityMilli * l.unitCost) / 1000), 0);

  return (
    <Modal wide
      title={t("purchases.newOrder")}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn ghost" onClick={props.onClose}>{t("common.cancel")}</button>
          <button className="btn accent" disabled={busy || !supplierId || lines.length === 0} onClick={async () => {
            if (!session.token) return;
            setBusy(true);
            try {
              const res = await api.poCreate(session.token, {
                supplierId, warehouseId, expectedDate: expected || null,
                currency: "MGA", exchangeRateScaled: 1_000_000, notes: null,
                items: lines.map((l) => ({ productId: l.productId, quantityMilli: l.quantityMilli, unitCost: l.unitCost })),
              });
              toastSuccess(t("purchases.orderCreated", { no: res.poNo }));
              await props.onCreated();
            } catch (e) { toastError((e as Error).message); } finally { setBusy(false); }
          }}>
            <FontAwesomeIcon icon={Icons.save} /> {t("purchases.createOrder")} · {total.toLocaleString("fr-FR")}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label={t("purchases.supplierRef")} required>
          <select className="select" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label={t("inventory.warehouse")} required>
          <select className="select" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </Field>
        <Field label={t("purchases.expectedDate")}>
          <input className="input" type="date" value={expected} onChange={(e) => setExpected(e.target.value)} />
        </Field>
      </div>

      <div className="search-box mb-1 mt-2">
        <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
        <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("purchases.lineProduct")} />
      </div>
      <div className="row wrap mb-2" style={{ gap: 6 }}>
        {candidates.map((c) => (
          <button key={c.id} className="btn ghost sm" onClick={() => {
            setLines((ls) => [...ls, { productId: c.id, productName: c.name, quantityMilli: 0, qtyText: "", unitCost: c.costPrice, costText: String(c.costPrice) }]);
            setQuery("");
            setCandidates([]);
          }}>
            <FontAwesomeIcon icon={Icons.add} /> {c.name}
          </button>
        ))}
      </div>

      {lines.length > 0 && (
        <table className="data">
          <thead><tr><th>{t("purchases.lineProduct")}</th><th className="num">{t("purchases.lineQty")}</th><th className="num">{t("purchases.lineCost")}</th><th className="num">{t("purchases.lineTotal")}</th><th /></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{l.productName}</td>
                <td className="num">
                  <input className="input qty-input" value={l.qtyText} onChange={(e) => {
                    const q = parseQtyMilli(e.target.value);
                    setLines((ls) => ls.map((x, j) => j === i ? { ...x, qtyText: e.target.value, quantityMilli: q ?? 0 } : x));
                  }} />
                </td>
                <td className="num">
                  <input className="input price-input" value={l.costText} onChange={(e) => {
                    const c = parseMoney(e.target.value, 0);
                    setLines((ls) => ls.map((x, j) => j === i ? { ...x, costText: e.target.value, unitCost: c ?? 0 } : x));
                  }} />
                </td>
                <td className="num">{Math.round((l.quantityMilli * l.unitCost) / 1000).toLocaleString("fr-FR")}</td>
                <td><button className="btn ghost sm icon-only" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><FontAwesomeIcon icon={Icons.trash} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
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

  const toggle = (itemId: string, orderedMilli: number, remaining: number, unitCost: number) => {
    setReceived((r) => {
      const next = { ...r };
      if (next[itemId]) delete next[itemId];
      else next[itemId] = { qty: qtyMilliToString(remaining, 0), cost: String(unitCost), lot: "", expiry: "" };
      void orderedMilli;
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
        <Badge tone="gray">{formatDate(props.po.createdAt)}</Badge>
        <Badge tone="green">{t("common.total")} : {props.money(props.po.totalAmount)}</Badge>
        <Badge tone="gray">{t(`purchases.orderStatus.${props.po.status}`)}</Badge>
      </div>

      {!receiveOpen && (
        <table className="data">
          <thead><tr><th>{t("purchases.lineProduct")}</th><th className="num">{t("purchases.lineQty")}</th><th className="num">{t("purchases.lineCost")}</th><th className="num">{t("purchases.lineTotal")}</th><th className="num">{t("purchases.receivedQty")}</th></tr></thead>
          <tbody>
            {props.po.items.map((it) => (
              <tr key={it.id}>
                <td>{it.productName}</td>
                <td className="num">{qtyMilliToString(it.quantityMilli, 0)}</td>
                <td className="num">{props.money(it.unitCost)}</td>
                <td className="num">{props.money(it.lineTotal)}</td>
                <td className="num">{qtyMilliToString(it.receivedMilli, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {receiveOpen && (
        <>
          <Field label={t("purchases.invoiceNo")}>
            <input className="input" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
          </Field>
          <table className="data">
            <thead>
              <tr><th>{t("purchases.lineProduct")}</th><th className="num">{t("purchases.poVsReceived", { ordered: "", received: "" }) ? t("purchases.lineQty") : ""}</th><th>{t("purchases.receivedQty")}</th><th>{t("purchases.lineCost")}</th><th>{t("purchases.lotCode")}</th><th>{t("purchases.expiresAt")}</th></tr>
            </thead>
            <tbody>
              {props.po.items.map((it) => {
                const remaining = it.quantityMilli - it.receivedMilli;
                const editing = received[it.id];
                return (
                  <tr key={it.id}>
                    <td>{it.productName}</td>
                    <td className="num tiny">
                      {qtyMilliToString(it.quantityMilli, 0)} / {qtyMilliToString(it.receivedMilli, 0)}
                      {remaining > 0 && <button className="btn ghost sm icon-only" style={{ marginLeft: 6 }} onClick={() => toggle(it.id, it.quantityMilli, remaining, it.unitCost)}>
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

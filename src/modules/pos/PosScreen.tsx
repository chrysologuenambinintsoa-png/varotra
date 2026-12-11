// Caisse POS — recherche instantanée, panier, paiements mixtes, crédit, sessions de caisse.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { ProductImage } from "@/components/ProductImage";
import { Badge, ConfirmDialog, EmptyState, Modal, Field, Spinner, toastSuccess, toastError, toastWarning } from "@/components/ui";
import { api, type PosProductRow, type RegisterRow, type CashSessionRow, type PaymentModeRow, type CustomerRow, type SaleResult } from "@/services/api";
import { useApp, useSession } from "@/stores/app";
import { useCart, computeTotals, lineAmount, type CartLine } from "@/stores/cart";
import { formatMoney, parseMoney, parseQtyMilli, qtyMilliToString } from "@/services/format";
import { printTicketHtml, printInvoiceHtml } from "@/services/printing";

export function PosModule() {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const cart = useCart();
  const [products, setProducts] = useState<PosProductRow[]>([]);
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [scanState, setScanState] = useState<"scanning" | "not-found" | null>(null);
  const [loading, setLoading] = useState(true);
  const [registers, setRegisters] = useState<RegisterRow[]>([]);
  const [registerId, setRegisterId] = useState<string | null>(null);
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [currentSession, setCurrentSession] = useState<CashSessionRow | null>(null);
  const [paymentModes, setPaymentModes] = useState<PaymentModeRow[]>([]);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [held, setHeld] = useState<Array<{ id: string; name: string; payload: string; userName: string; createdAt: string }>>([]);
  const [heldOpen, setHeldOpen] = useState(false);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [sessionModal, setSessionModal] = useState<null | "open" | "close" | "movement">(null);
  const [lastSale, setLastSale] = useState<SaleResult | null>(null);
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );
  const totals = computeTotals(cart.lines, cart.payments);

  const loadProducts = useCallback(async () => {
    if (!session.token || !registerId) return;
    try {
      const rows = await api.posSearch(session.token, query || undefined, categoryId ?? undefined, undefined);
      setProducts(rows);
    } catch (e) {
      toastError((e as Error).message);
    }
  }, [session.token, query, categoryId, registerId]);

  // Chargements initiaux
  useEffect(() => {
    (async () => {
      if (!session.token) return;
      try {
        const [regs, modes, cats, warehouses] = await Promise.all([
          api.registersList(session.token),
          api.paymentModesList(),
          api.categoriesList(),
          api.warehousesList(),
        ]);
        setRegisters(regs.filter((r) => r.isActive));
        setPaymentModes(modes.filter((m) => m.isActive));
        setCategories(cats.map((c) => ({ id: c.id, name: c.name })));
        const warehouse = warehouses.find((w) => w.isDefault) ?? warehouses[0];
        setWarehouseId(warehouse?.id ?? null);
        const first = regs.find((r) => r.isActive);
        if (first) {
          setRegisterId(first.id);
          const sess = await api.cashCurrentSession(session.token, first.id);
          setCurrentSession(sess);
        }
      } catch (e) {
        toastError((e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.token]);

  useEffect(() => {
    if (!loading) searchRef.current?.focus();
  }, [loading]);

  useEffect(() => {
    const id = setTimeout(() => void loadProducts(), query ? 180 : 0);
    return () => clearTimeout(id);
  }, [loadProducts, query]);

  // Raccourcis clavier + scanner (code-barres complet + Entrée)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "F4") {
        e.preventDefault();
        setCustomerOpen(true);
      } else if (e.key === "F8") {
        e.preventDefault();
        void doCheckout();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, query, cart.lines, cart.payments]);

  const addProduct = (p: PosProductRow, sellPack = false) => {
    const qty = sellPack
      ? (p.packSize ?? 0) * 1000
      : p.saleType === "weight" || p.saleType === "volume" ? 500 : 1000;
    const alreadyInCart = cart.lines
      .filter((line) => line.productId === p.id && (line.variantId ?? "") === (p.variantId ?? ""))
      .reduce((sum, line) => sum + line.quantityMilli, 0);
    if (sellPack && p.packSize == null) return;
    if (p.trackStock && p.stockQty < alreadyInCart + qty) {
      toastWarning(t("pos.outOfStockItem", { name: p.name }));
      return;
    }
    cart.addProduct(
      {
        id: p.id,
        variantId: p.variantId,
        name: p.variantName ? `${p.name} (${p.variantName})` : p.name,
        variantName: p.variantName,
        sku: p.sku,
        barcode: p.barcode,
        categoryId: p.categoryId,
        saleType: p.saleType,
        unitCode: p.unitCode,
        price: p.price,
        taxBp: p.taxBp,
        taxInclusive: p.taxInclusive,
        deposit: p.deposit,
        stockQty: p.stockQty,
        imagePath: p.imagePath,
        trackStock: p.trackStock,
      },
      qty,
    );
  };

  const scanProduct = async (value: string) => {
    const code = value.trim();
    if (!code || !session.token) return;

    setScanState("scanning");
    try {
      const matches = await api.posSearch(session.token, code);
      const normalizedCode = code.toLowerCase();
      const exact = matches.find(
        (p) => p.barcode?.trim().toLowerCase() === normalizedCode || p.sku?.trim().toLowerCase() === normalizedCode,
      );
      if (exact) {
        addProduct(exact);
        setQuery("");
        setScanState(null);
      } else {
        setScanState("not-found");
      }
    } catch (e) {
      setScanState(null);
      toastError((e as Error).message);
    }
  };

  const switchRegister = async (id: string) => {
    setRegisterId(id);
    if (session.token) setCurrentSession(await api.cashCurrentSession(session.token, id));
  };

  const refreshHeld = async () => {
    if (!session.token || !registerId) return;
    setHeld(await api.heldBasketList(session.token, registerId));
  };

  const doCheckout = async () => {
    if (!session.token) return;
    if (cart.lines.length === 0) return;
    if (busy) return;
    if (!warehouseId) {
      toastError(t("errors.NOT_FOUND", { message: t("inventory.warehouse") }));
      return;
    }
    if (!currentSession) {
      toastWarning(t("pos.requiresSession"));
      setSessionModal("open");
      return;
    }
    if (totals.remaining > 0 && !cart.customerId) {
      toastWarning(t("pos.remaining") + " : " + money(totals.remaining));
      return;
    }
    setBusy(true);
    try {
      const input = {
        warehouseId,
        registerId,
        customerId: cart.customerId,
        items: cart.lines.map((l) => ({
          productId: l.productId,
          variantId: l.variantId,
          quantityMilli: l.quantityMilli,
          unitPrice: l.unitPrice,
          discountBp: l.discountBp,
          notes: l.notes,
        })),
        payments: cart.payments.map((p) => ({
          methodId: p.methodId,
          amount: p.amount,
          currency: app.mainCurrency?.code ?? "MGA",
          exchangeRateScaled: 1_000_000,
          reference: p.reference,
        })),
      };
      const result = await api.saleCreate(session.token, input);
      setLastSale(result);
      toastSuccess(t("pos.saleDone"), t("pos.saleDoneDetail", { no: result.saleNo, change: money(result.changeDue) }));
      cart.clear();
      await Promise.all([loadProducts(), refreshHeld()]);
      try {
        if (app.settings["app.pos.document_type"] === "invoice") {
          const b64 = await api.invoicePdf(session.token, result.saleId, "a5");
          await printInvoiceHtml(b64);
        } else {
          const format = app.settings["app.ticket.format"] === "ticket58" ? "ticket58" : "ticket80";
          const b64 = await api.ticketPdf(session.token, result.saleId, format);
          await printTicketHtml(b64);
        }
      } catch (e) {
        toastError((e as Error).message);
      }
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const holdBasket = async () => {
    if (!session.token || !registerId || cart.lines.length === 0) return;
    try {
      const name = window.prompt(t("pos.hold"), cart.customerName || "Panier " + new Date().toLocaleTimeString());
      if (!name) return;
      await api.heldBasketHold(session.token, name, registerId, {
        lines: cart.lines,
        payments: cart.payments,
        customerId: cart.customerId,
        customerName: cart.customerName,
      });
      cart.clear();
      await refreshHeld();
      toastSuccess(t("pos.hold"));
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const restoreBasket = async (h: { id: string; name: string; payload: string }) => {
    try {
      const parsed = JSON.parse(h.payload) as { lines: CartLine[]; payments: typeof cart.payments; customerId: string | null; customerName: string | null };
      cart.clear();
      useCart.setState({ lines: parsed.lines ?? [], payments: parsed.payments ?? [], customerId: parsed.customerId ?? null, customerName: parsed.customerName ?? null });
      await api.heldBasketDelete(session.token!, h.id);
      setHeldOpen(false);
      await refreshHeld();
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const categoryChips = useMemo(
    () => [{ id: null as string | null, name: t("pos.allProducts") }, ...categories],
    [categories, t],
  );

  if (loading) return <Spinner lg label={t("common.loading")} />;

  return (
    <>
      <div className="page-header pos-page-header">
        <div>
          <h1 className="pos-page-title">
            <span className="pos-title-icon"><FontAwesomeIcon icon={Icons.pos} /></span>
            {t("pos.title")}
          </h1>
          <div className="subtitle">{t("pos.keyboardShortcuts")}</div>
        </div>
        <span className="spacer" />
        <select className="select" style={{ width: 170 }} value={registerId ?? ""} onChange={(e) => void switchRegister(e.target.value)}>
          {registers.map((r) => <option key={r.id} value={r.id}>{t("pos.register")} : {r.name}</option>)}
        </select>
        {currentSession ? (
          <>
            <Badge tone="green">{t("pos.registerSession")} · {t("pos.expected")} {money(currentSession.expectedCash ?? 0)}</Badge>
            <button className="btn danger sm" onClick={() => setSessionModal("close")}>
              <FontAwesomeIcon icon={Icons.lock} /> {t("pos.closeSession")}
            </button>
            <button className="btn ghost sm" onClick={() => setSessionModal("movement")}>
              <FontAwesomeIcon icon={Icons.wallet} /> {t("pos.cashMovement")}
            </button>
          </>
        ) : (
          <button className="btn primary sm" disabled={!registerId} onClick={() => setSessionModal("open")}>
            <FontAwesomeIcon icon={Icons.unlock} /> {t("pos.openSession")}
          </button>
        )}
      </div>

      <div className="pos-shell">
        <div className="pos-left">
          <div className="pos-search-row">
            <div className="pos-scanner-control">
              <label className="pos-scanner-label" htmlFor="pos-scanner-input">
                <FontAwesomeIcon icon={Icons.barcode} />
                <span>{t("pos.scannerLabel")}</span>
              </label>
              <div className="search-box">
                <span className="search-icon"><FontAwesomeIcon icon={Icons.barcode} /></span>
                <input
                  id="pos-scanner-input"
                  ref={searchRef}
                  className="input"
                  placeholder={t("pos.searchPlaceholder")}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setScanState(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void scanProduct(query);
                    }
                  }}
                />
              </div>
              <span className={`pos-scanner-help ${scanState === "not-found" ? "error" : ""}`} role={scanState === "not-found" ? "status" : undefined}>
                {scanState === "scanning" ? t("pos.scanning") : scanState === "not-found" ? t("pos.scanNotFound") : t("pos.scannerHelp")}
              </span>
            </div>
            <button className="btn ghost" onClick={() => setHeldOpen(true)}>
              <FontAwesomeIcon icon={Icons.history} /> {t("pos.held")} {held.length > 0 && `(${held.length})`}
            </button>
          </div>
          <div className="pos-cats">
            {categoryChips.map((c) => (
              <button key={c.id ?? "all"} className={`cat-chip ${categoryId === c.id ? "active" : ""}`} onClick={() => setCategoryId(c.id)}>
                {c.name}
              </button>
            ))}
          </div>
          <div className="pos-grid">
            {products.length === 0 ? (
              <div className="pos-empty-state">
                <span className="pos-empty-icon"><FontAwesomeIcon icon={Icons.barcode} /></span>
                <h3>{query.trim() ? t("pos.noProductMatch") : t("pos.noProducts")}</h3>
                <p>{query.trim() ? t("pos.noProductMatchHint") : t("pos.scanHint")}</p>
              </div>
            ) : (
              products.map((p) => {
                const reservedQty = cart.lines
                  .filter((line) => line.productId === p.id && (line.variantId ?? "") === (p.variantId ?? ""))
                  .reduce((sum, line) => sum + line.quantityMilli, 0);
                const availableStock = Math.max(0, p.stockQty - reservedQty);
                return (
                  <div className="pos-product-option" key={p.id}>
                    <button className="pos-product" onClick={() => addProduct(p)}>
                      <ProductImage path={p.imagePath} alt={p.name} className="pos-product-image" />
                      <span className="p-name">{p.variantName ? `${p.name} (${p.variantName})` : p.name}</span>
                      <span className="p-price">{money(p.price)}{p.packSize ? ` / ${p.unitCode ?? t("pos.saleTypeUnit")}` : ""}</span>
                      <span className={`p-stock ${p.trackStock ? (availableStock <= 0 ? "out" : availableStock < 5000 ? "low" : "") : ""}`}>
                        {p.trackStock ? `${t("products.stock")} : ${qtyMilliToString(availableStock, p.saleType === "unit" ? 0 : 3)}` : t("pos.saleTypeUnit")}
                      </span>
                    </button>
                    {p.packSize != null && (
                      <button
                        className="pos-pack-action"
                        disabled={p.trackStock && availableStock < p.packSize * 1000}
                        onClick={() => addProduct(p, true)}
                      >
                        {t("pos.addPack", { count: p.packSize })} · {money(p.packPrice ?? p.price * p.packSize)}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="pos-cart">
          <div className="cart-head">
            <h3>{t("pos.cart")} ({cart.lines.length})</h3>
            <span className="spacer" />
            <button className="btn ghost sm" onClick={() => void holdBasket()} disabled={cart.lines.length === 0}>
              <FontAwesomeIcon icon={Icons.history} /> {t("pos.hold")}
            </button>
            <button className="btn ghost sm" onClick={() => cart.clear()} disabled={cart.lines.length === 0}>
              <FontAwesomeIcon icon={Icons.trash} /> {t("pos.clearCart")}
            </button>
          </div>
          <div className="cart-lines">
            {cart.lines.length === 0 ? (
              <EmptyState icon="pos" title={t("pos.emptyCart")} />
            ) : (
              cart.lines.map((l, i) => (
                <CartLineRow key={`${l.productId}-${i}`} index={i} line={l} money={money} saleTypeLabel={l.saleType === "weight" ? t("pos.weightSale") : l.saleType === "volume" ? t("pos.volumeSale") : undefined} />
              ))
            )}
          </div>
          <div className="cart-totals">
            <div className="tot-row"><span>{t("pos.subtotalHt")}</span><span>{money(totals.subtotalHt)}</span></div>
            <div className="tot-row"><span>{t("pos.discount")}</span><span>−{money(totals.discountTotal)}</span></div>
            <div className="tot-row"><span>{t("pos.tax")}</span><span>{money(totals.taxTotal)}</span></div>
            <div className="tot-row grand"><span>{t("pos.totalTtc")}</span><span>{money(totals.total)}</span></div>
            {cart.payments.length > 0 && (
              <>
                <div className="tot-row"><span>{t("pos.received")}</span><span>{money(totals.paidTotal)}</span></div>
                {totals.remaining > 0 ? (
                  <div className="tot-row text-red"><span>{t("pos.remaining")}</span><span>{money(totals.remaining)}</span></div>
                ) : (
                  <div className="tot-row text-green"><span>{t("pos.change")}</span><span>{money(totals.changeDue)}</span></div>
                )}
              </>
            )}
          </div>
          <div className="cart-actions">
            <div className="pay-row">
              <select className="select" id="pay-method" defaultValue={paymentModes[0]?.id ?? ""}>
                {paymentModes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
              <input className="input" id="pay-amount" placeholder={t("pos.received")}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const methodId = (document.getElementById("pay-method") as HTMLSelectElement).value;
                    const amount = parseMoney((document.getElementById("pay-amount") as HTMLInputElement).value, app.mainCurrency?.decimals ?? 0);
                    if (amount && amount > 0 && methodId) {
                      cart.addPayment({ methodId, methodName: paymentModes.find((m) => m.id === methodId)?.name ?? "", amount, currency: app.mainCurrency?.code ?? "MGA", exchangeRateScaled: 1_000_000, reference: null });
                      (document.getElementById("pay-amount") as HTMLInputElement).value = "";
                    }
                  }
                }}
              />
              <button className="btn subtle icon-only" title={t("pos.addPayment")}
                onClick={() => {
                  const methodId = (document.getElementById("pay-method") as HTMLSelectElement).value;
                  const amount = parseMoney((document.getElementById("pay-amount") as HTMLInputElement).value, app.mainCurrency?.decimals ?? 0);
                  if (amount && amount > 0 && methodId) {
                    cart.addPayment({ methodId, methodName: paymentModes.find((m) => m.id === methodId)?.name ?? "", amount, currency: app.mainCurrency?.code ?? "MGA", exchangeRateScaled: 1_000_000, reference: null });
                    (document.getElementById("pay-amount") as HTMLInputElement).value = "";
                  }
                }}
              >
                <FontAwesomeIcon icon={Icons.plus} />
              </button>
            </div>
            <button className="btn accent lg" disabled={cart.lines.length === 0 || busy} onClick={() => void doCheckout()}>
              <FontAwesomeIcon icon={Icons.check} /> {t("pos.pay")} · {money(totals.total)}
            </button>
            <button className="btn ghost sm" onClick={() => setCustomerOpen(true)}>
              <FontAwesomeIcon icon={Icons.customers} /> {cart.customerName || t("pos.walkIn")}
              {cart.customerId && <Badge tone="blue">{t("pos.creditNote", { limit: money(customers.find((c) => c.id === cart.customerId)?.creditLimit ?? 0) })}</Badge>}
            </button>
          </div>
        </div>
      </div>

      {/* Modale fin de vente : monnaie à rendre + impression */}
      {lastSale && (
        <Modal
          title={t("pos.saleDone")}
          onClose={() => setLastSale(null)}
          footer={
            <>
              <button
                className="btn ghost"
                onClick={async () => {
                  try {
                    const b64 = await api.ticketPdf(session.token!, lastSale.saleId, "ticket80");
                    printTicketHtml(b64);
                  } catch (e) {
                    toastError((e as Error).message);
                  }
                }}
              >
                <FontAwesomeIcon icon={Icons.print} /> {t("pos.ticket")}
              </button>
              <button
                className="btn ghost"
                onClick={async () => {
                  try {
                    const b64 = await api.invoicePdf(session.token!, lastSale.saleId, "a5");
                    printInvoiceHtml(b64);
                  } catch (e) {
                    toastError((e as Error).message);
                  }
                }}
              >
                <FontAwesomeIcon icon={Icons.invoice} /> {t("pos.invoice")}
              </button>
              <button className="btn primary" onClick={() => setLastSale(null)}>
                <FontAwesomeIcon icon={Icons.plus} /> {t("pos.newSale")}
              </button>
            </>
          }
        >
          <div style={{ textAlign: "center", padding: "10px 0" }}>
            <div className="muted">{t("pos.saleDoneDetail", { no: lastSale.saleNo, change: money(lastSale.changeDue) })}</div>
            <div style={{ fontSize: 40, fontWeight: 800, color: "var(--accent)", margin: "10px 0" }}>{money(lastSale.changeDue)}</div>
            <div className="row" style={{ justifyContent: "center", gap: 16 }}>
              <span><strong>{t("common.total")}</strong> : {money(lastSale.total)}</span>
              <span><strong>{t("pos.received")}</strong> : {money(lastSale.paidTotal)}</span>
            </div>
          </div>
        </Modal>
      )}

      {/* Paniers en attente */}
      {heldOpen && (
        <Modal title={t("pos.heldBaskets")} onClose={() => setHeldOpen(false)}>
          {held.length === 0 ? (
            <EmptyState icon="history" title={t("common.emptyTitle")} />
          ) : (
            held.map((h) => (
              <div key={h.id} className="row" style={{ padding: "10px 4px", borderBottom: "1px solid var(--border)" }}>
                <div>
                  <strong className="tiny">{h.name}</strong>
                  <div className="tiny muted">{h.userName} · {new Date(h.createdAt).toLocaleString()}</div>
                </div>
                <span className="spacer" />
                <button className="btn primary sm" onClick={() => void restoreBasket(h)}>{t("pos.restoreBasket")}</button>
                <button className="btn ghost sm icon-only" onClick={async () => { await api.heldBasketDelete(session.token!, h.id); await refreshHeld(); }}>
                  <FontAwesomeIcon icon={Icons.trash} />
                </button>
              </div>
            ))
          )}
        </Modal>
      )}

      {/* Sélection client */}
      {customerOpen && (
        <CustomerPicker
          onClose={() => setCustomerOpen(false)}
          onSelect={async (c) => {
            cart.setCustomer(c?.id ?? null, c?.name ?? null);
            setCustomerOpen(false);
            if (c && session.token) {
              const list = await api.customersList(session.token, "");
              setCustomers(list);
            }
          }}
        />
      )}

      {/* Session de caisse */}
      {sessionModal === "open" && registerId && (
        <SessionModal
          mode="open"
          registerId={registerId}
          onClose={() => setSessionModal(null)}
          onOpened={async (id) => {
            setSessionModal(null);
            if (session.token && registerId) setCurrentSession(await api.cashCurrentSession(session.token, registerId));
            void id;
          }}
        />
      )}
      {sessionModal === "close" && currentSession && (
        <SessionModal
          mode="close"
          session={currentSession}
          expected={currentSession.expectedCash ?? 0}
          money={money}
          onClose={() => setSessionModal(null)}
          onClosed={async () => {
            setSessionModal(null);
            setCurrentSession(null);
          }}
        />
      )}
      {sessionModal === "movement" && currentSession && (
        <SessionModal
          mode="movement"
          session={currentSession}
          money={money}
          onClose={() => setSessionModal(null)}
          onOpened={() => setSessionModal(null)}
        />
      )}
    </>
  );
}

function CartLineRow(props: {
  index: number;
  line: CartLine;
  money: (v: number) => string;
  saleTypeLabel?: string;
}) {
  const { t } = useTranslation();
  const cart = useCart();
  const session = useSession();
  const l = props.line;
  const [quantityDraft, setQuantityDraft] = useState(qtyMilliToString(l.quantityMilli, l.saleType === "unit" ? 0 : 3));
  const quantityText = qtyMilliToString(l.quantityMilli, l.saleType === "unit" ? 0 : 3);
  const gross = lineAmount(l.quantityMilli, l.unitPrice);
  const discount = Math.round((gross * l.discountBp) / 10000);
  const net = gross - discount;
  const isFractional = l.saleType === "weight" || l.saleType === "volume";
  const unitLabel = l.unitCode ?? (l.saleType === "weight" ? "kg" : "L");

  useEffect(() => {
    setQuantityDraft(quantityText);
  }, [quantityText]);

  const commitQuantity = () => {
    const input = quantityDraft.trim();
    if (!input) {
      setQuantityDraft(quantityText);
      return;
    }
    const quantity = parseQtyMilli(input);
    if (quantity === 0) {
      cart.removeLine(props.index);
      return;
    }
    if (quantity === null || quantity < 0 || (l.saleType === "unit" && quantity % 1000 !== 0)) {
      setQuantityDraft(quantityText);
      toastWarning(t("pos.invalidQuantity"));
      return;
    }
    cart.setQty(props.index, quantity);
  };

  const canEditPrice = session.can("pos.price_edit");
  const canDiscount = session.can("pos.discount");

  return (
    <div className="cart-line">
      <div className="cl-top">
        <span className="cl-name">{l.name}</span>
        <span className="cl-amount">{props.money(net)}</span>
        <button className="qty-btn" onClick={() => cart.removeLine(props.index)} title={t("common.delete")} aria-label={t("common.delete")}>
          <FontAwesomeIcon icon={Icons.close} style={{ fontSize: 10 }} />
        </button>
      </div>
      <div className="cl-controls">
        <button className="qty-btn" onClick={() => cart.setQty(props.index, l.quantityMilli - (l.saleType === "unit" ? 1000 : 100))}>−</button>
        <input
          className="input qty-input"
          type="text"
          inputMode={l.saleType === "unit" ? "numeric" : "decimal"}
          value={quantityDraft}
          aria-label={t("pos.qty")}
          onChange={(e) => setQuantityDraft(e.target.value)}
          onBlur={commitQuantity}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        <button className="qty-btn" onClick={() => cart.setQty(props.index, l.quantityMilli + (l.saleType === "unit" ? 1000 : 100))}>+</button>
        {canEditPrice && (
          <input
            className="input price-input"
            value={String(l.unitPrice)}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              if (!Number.isNaN(v)) cart.setPrice(props.index, v);
            }}
            title={t("products.salePrice")}
          />
        )}
        {canDiscount && (
          <select className="select" style={{ width: 78, padding: "4px 6px" }} value={l.discountBp} onChange={(e) => cart.setDiscount(props.index, parseInt(e.target.value, 10))}>
            {[0, 500, 1000, 1500, 2000, 3000, 5000].map((bp) => (
              <option key={bp} value={bp}>{bp / 100}%</option>
            ))}
          </select>
        )}
        <span className="tiny muted">
          {t("products.salePrice")} {props.money(l.unitPrice)}
          {isFractional ? ` / ${unitLabel}` : ""}
        </span>
      </div>
      {isFractional && (
        <div className="cl-fractions" aria-label={props.saleTypeLabel}>
          {[{ label: "¼", quantity: 250 }, { label: "½", quantity: 500 }, { label: "¾", quantity: 750 }, { label: "1", quantity: 1000 }].map(({ label, quantity }) => (
            <button
              key={quantity}
              type="button"
              className="cl-fraction"
              title={`${qtyMilliToString(quantity)} ${unitLabel}`}
              aria-label={`${t("pos.qty")} ${qtyMilliToString(quantity)} ${unitLabel}`}
              onClick={() => cart.setQty(props.index, quantity)}
            >
              {label}
            </button>
          ))}
          <span className="tiny muted">{unitLabel}</span>
        </div>
      )}
    </div>
  );
}

function CustomerPicker(props: { onClose: () => void; onSelect: (c: CustomerRow | null) => Promise<void> | void }) {
  const { t } = useTranslation();
  const session = useSession();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<CustomerRow[]>([]);
  useEffect(() => {
    (async () => {
      if (!session.token) return;
      setRows(await api.customersList(session.token, query));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  return (
    <Modal title={t("pos.selectCustomer")} onClose={props.onClose}>
      <div className="search-box mb-2">
        <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
        <input className="input" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("common.search")} />
      </div>
      <div style={{ maxHeight: 300, overflowY: "auto" }}>
        <div className="row" style={{ padding: "8px 4px", borderBottom: "1px solid var(--border)" }}>
          <button className="btn ghost sm" onClick={() => void props.onSelect(null)}>
            <FontAwesomeIcon icon={Icons.users} /> {t("pos.walkIn")}
          </button>
        </div>
        {rows.map((c) => (
          <div key={c.id} className="row" style={{ padding: "8px 4px", borderBottom: "1px solid var(--border)", cursor: "pointer" }} onClick={() => void props.onSelect(c)}>
            <div style={{ minWidth: 0 }}>
              <strong className="tiny">{c.name}</strong>
              <div className="tiny muted">{c.phone ?? "—"}</div>
            </div>
            <span className="spacer" />
            {c.balance > 0 && <Badge tone="red">{t("customers.balance")} : {c.balance}</Badge>}
            <Badge tone="gray">{t("customers.creditLimit")} : {c.creditLimit}</Badge>
          </div>
        ))}
      </div>
    </Modal>
  );
}

type SessionModalProps = {
  expected?: number;
  money?: (v: number) => string;
  onClose: () => void;
  onOpened?: (id: string) => void | Promise<void>;
  onClosed?: () => void | Promise<void>;
} & (
  | { mode: "open"; registerId: string; session?: never }
  | { mode: "close" | "movement"; session: CashSessionRow; registerId?: never }
);

function SessionModal(props: SessionModalProps) {
  const { t } = useTranslation();
  const app = useApp();
  const auth = useSession();
  const [float, setFloat] = useState("0");
  const [counted, setCounted] = useState("0");
  const [movementType, setMovementType] = useState("in");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const dec = app.mainCurrency?.decimals ?? 0;
  const money = props.money ?? ((v: number) => formatMoney(v, { symbol: "Ar", decimals: dec }));
  const expected = props.expected ?? 0;

  const submit = async () => {
    if (!auth.token) return;
    try {
      if (props.mode === "open") {
        const amountParsed = parseMoney(float, dec) ?? 0;
        const id = await api.cashOpenSession(auth.token, props.registerId, amountParsed);
        toastSuccess(t("pos.openSession"));
        await props.onOpened?.(id);
      } else if (props.mode === "close") {
        const countedParsed = parseMoney(counted, dec) ?? 0;
        const result = await api.cashCloseSession(auth.token, props.session.id, countedParsed, null, null);
        toastSuccess(t("pos.sessionClosed", { variance: money(result.variance) }));
        await props.onClosed?.();
      } else {
        const amountParsed = parseMoney(amount, dec) ?? 0;
        if (!reason.trim() || amountParsed <= 0) return;
        await api.cashManualMovement(auth.token, props.session.id, movementType, amountParsed, reason.trim());
        toastSuccess(t("pos.cashMovement"));
        await props.onOpened?.("");
      }
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  return (
    <Modal
      title={props.mode === "open" ? t("pos.openSession") : props.mode === "close" ? t("pos.closeSession") : t("pos.cashMovement")}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn ghost" onClick={props.onClose}>{t("common.cancel")}</button>
          {props.mode === "close" ? (
            <button className="btn danger" onClick={() => setConfirmClose(true)}>
              <FontAwesomeIcon icon={Icons.lock} /> {t("pos.closeSession")}
            </button>
          ) : (
            <button className="btn primary" onClick={() => void submit()}>
              <FontAwesomeIcon icon={Icons.check} /> {t("common.confirm")}
            </button>
          )}
        </>
      }
    >
      {props.mode === "open" && (
        <Field label={t("pos.openingFloat")} required>
          <input className="input" value={float} onChange={(e) => setFloat(e.target.value)} autoFocus inputMode="decimal" />
        </Field>
      )}
      {props.mode === "close" && (
        <>
          <div className="tot-row"><span>{t("pos.expected")}</span><span>{money(expected)}</span></div>
          <Field label={t("pos.counted")} required>
            <input className="input" value={counted} onChange={(e) => setCounted(e.target.value)} autoFocus inputMode="decimal" />
          </Field>
          <div className="tot-row">
            <span>{t("pos.variance")}</span>
            <span>{money((parseMoney(counted, dec) ?? 0) - expected)}</span>
          </div>
        </>
      )}
      {props.mode === "movement" && (
        <>
          <Field label={t("pos.payment")}>
            <select className="select" value={movementType} onChange={(e) => setMovementType(e.target.value)}>
              <option value="in">{t("pos.movementIn")}</option>
              <option value="out">{t("pos.movementOut")}</option>
            </select>
          </Field>
          <Field label={t("common.amount")} required>
            <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label={t("pos.reason")} required>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </>
      )}
      {confirmClose && (
        <ConfirmDialog
          title={t("pos.closeSession")}
          message={t("pos.sessionClosed", { variance: money((parseMoney(counted, dec) ?? 0) - expected) })} 
          danger
          onConfirm={async () => {
            setConfirmClose(false);
            await submit();
          }}
          onCancel={() => setConfirmClose(false)}
        />
      )}
    </Modal>
  );
}

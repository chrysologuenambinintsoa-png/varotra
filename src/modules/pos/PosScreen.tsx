import { Select } from "@/components/Select";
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
import { appendPaymentDigit, formatMoney, parseMoney, parseQtyMilli, qtyMilliToString } from "@/services/format";
import { printTicketHtml, printInvoiceHtml } from "@/services/printing";

const POS_TILE_COLORS = ["#36b89a", "#e5604f", "#8f6fd6", "#ef9a3c", "#e5b94a", "#2f86c6", "#b5bd44"];
const POS_PRODUCTS_PAGE_SIZE = 60;
function contrastTextColor(background: string): string {
  const hex = /^#([\da-f]{6})$/i.exec(background)?.[1];
  if (!hex) return "#ffffff";
  const linearChannel = (channel: string) => {
    const value = parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * linearChannel(hex.slice(0, 2)) +
    0.7152 * linearChannel(hex.slice(2, 4)) +
    0.0722 * linearChannel(hex.slice(4, 6));
  return luminance > 0.24 ? "#263238" : "#ffffff";
}
const formatQuantityEntry = (quantityMilli: number, saleType: string) =>
  qtyMilliToString(quantityMilli, saleType === "unit" ? 0 : 3).replace(".", ",");

export function PosModule() {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const cart = useCart();
  const [products, setProducts] = useState<PosProductRow[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [hasMoreProducts, setHasMoreProducts] = useState(false);
  const [productPage, setProductPage] = useState(0);
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [keypadValue, setKeypadValue] = useState("1");
  const [quantityEntryFresh, setQuantityEntryFresh] = useState(true);
  const [keypadMode, setKeypadMode] = useState<"quantity" | "payment">("quantity");
  const [activeLineIndex, setActiveLineIndex] = useState<number | null>(null);
  const [paymentValue, setPaymentValue] = useState("");
  const [paymentModeId, setPaymentModeId] = useState("");
  const [scanState, setScanState] = useState<"scanning" | "not-found" | null>(null);
  const [loading, setLoading] = useState(true);
  const [registers, setRegisters] = useState<RegisterRow[]>([]);
  const [registerId, setRegisterId] = useState<string | null>(null);
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [currentSession, setCurrentSession] = useState<CashSessionRow | null>(null);
  const [paymentModes, setPaymentModes] = useState<PaymentModeRow[]>([]);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [creditMode, setCreditMode] = useState(false);
  const [held, setHeld] = useState<Array<{ id: string; name: string; payload: string; userName: string; createdAt: string }>>([]);
  const [heldOpen, setHeldOpen] = useState(false);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [sessionModal, setSessionModal] = useState<null | "open" | "close" | "movement">(null);
  const [lastSale, setLastSale] = useState<SaleResult | null>(null);
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const productRequestId = useRef(0);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );
  const totals = computeTotals(cart.lines, cart.payments);
  const selectedCustomer = customers.find((customer) => customer.id === cart.customerId);
  const mobileMoneyModes = paymentModes.filter((mode) =>
    ["mvola", "airtel_money", "orange_money"].includes(mode.code),
  );
  const categoryColors = useMemo(
    () => new Map(categories.map((category, index) => [
      category.id,
      POS_TILE_COLORS[index] ?? `hsl(${(index * 137.508) % 360} 60% 34%)`,
    ])),
    [categories],
  );

  const loadProducts = useCallback(async () => {
    if (!session.token || !registerId) return;
    const requestId = ++productRequestId.current;
    setProductsLoading(true);
    setProducts([]);
    setHasMoreProducts(false);
    try {
      const rows = await api.posSearch(
        session.token,
        query || undefined,
        categoryId ?? undefined,
        undefined,
        productPage * POS_PRODUCTS_PAGE_SIZE,
        POS_PRODUCTS_PAGE_SIZE + 1,
      );
      if (requestId !== productRequestId.current) return;
      setProducts(rows.slice(0, POS_PRODUCTS_PAGE_SIZE));
      setHasMoreProducts(rows.length > POS_PRODUCTS_PAGE_SIZE);
    } catch (e) {
      if (requestId === productRequestId.current) toastError((e as Error).message);
    } finally {
      if (requestId === productRequestId.current) setProductsLoading(false);
    }
  }, [session.token, query, categoryId, registerId, productPage]);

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
        setPaymentModeId((current) => current || modes.find((m) => m.isActive)?.id || "");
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

  const selectCartLine = (index: number) => {
    const line = cart.lines[index];
    if (!line) return;
    setActiveLineIndex(index);
    setKeypadValue(formatQuantityEntry(line.quantityMilli, line.saleType));
    setQuantityEntryFresh(true);
    setKeypadMode("quantity");
  };

  const changeCartLineQuantity = (index: number, quantityMilli: number) => {
    const line = cart.lines[index];
    if (!line) return false;
    if (quantityMilli <= 0) {
      cart.removeLine(index);
      setActiveLineIndex(null);
      setKeypadValue("1");
      setQuantityEntryFresh(true);
      return true;
    }
    const reservedByOtherLines = cart.lines.reduce((sum, other, otherIndex) => (
      otherIndex !== index && other.productId === line.productId && (other.variantId ?? "") === (line.variantId ?? "")
        ? sum + other.quantityMilli
        : sum
    ), 0);
    if (line.trackStock && quantityMilli + reservedByOtherLines > line.stockQty) {
      toastWarning(t("pos.outOfStockItem", { name: line.name }));
      return false;
    }
    cart.setQty(index, quantityMilli);
    setActiveLineIndex(index);
    setKeypadValue(formatQuantityEntry(quantityMilli, line.saleType));
    setQuantityEntryFresh(true);
    return true;
  };

  const clearCart = () => {
    cart.clear();
    setCreditMode(false);
    setActiveLineIndex(null);
    setKeypadValue("1");
    setQuantityEntryFresh(true);
  };

  const applyKeypadQuantity = (index: number, value: string) => {
    const line = cart.lines[index];
    if (!line) return;
    const quantity = parseQtyMilli(value);
    if (quantity === null || quantity <= 0) return;
    if (line.saleType === "unit" && quantity % 1000 !== 0) {
      toastWarning(t("pos.invalidQuantity"));
      return;
    }
    changeCartLineQuantity(index, quantity);
    setKeypadValue(value);
    setQuantityEntryFresh(false);
  };

  const addProduct = (p: PosProductRow, sellPack = false) => {
    const qty = sellPack ? (p.packSize ?? 0) * 1000 : 1000;
    const alreadyInCart = cart.lines
      .filter((line) => line.productId === p.id && (line.variantId ?? "") === (p.variantId ?? ""))
      .reduce((sum, line) => sum + line.quantityMilli, 0);
    if (sellPack && p.packSize == null) return;
    if (p.trackStock && p.stockQty < alreadyInCart + qty) {
      toastWarning(t("pos.outOfStockItem", { name: p.name }));
      return;
    }
    const existingIndex = cart.lines.findIndex(
      (line) => line.productId === p.id && (line.variantId ?? "") === (p.variantId ?? "") && line.discountBp === 0,
    );
    const lineIndex = existingIndex >= 0 ? existingIndex : cart.lines.length;
    const resultingQuantity = (existingIndex >= 0 ? cart.lines[existingIndex].quantityMilli : 0) + qty;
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
    setActiveLineIndex(lineIndex);
    setKeypadValue(formatQuantityEntry(resultingQuantity, p.saleType));
    setQuantityEntryFresh(true);
    setKeypadMode("quantity");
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
        setProductPage(0);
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
    setProductPage(0);
    if (session.token) setCurrentSession(await api.cashCurrentSession(session.token, id));
  };

  const addManualPayment = () => {
    const method = paymentModes.find((mode) => mode.id === paymentModeId);
    const amount = parseMoney(paymentValue, app.mainCurrency?.decimals ?? 0);
    if (!method) {
      toastWarning(t("pos.paymentMethods"));
      return;
    }
    if (amount === null || amount <= 0) {
      toastWarning(t("pos.invalidPaymentAmount"));
      return;
    }
    cart.addPayment({
      methodId: method.id,
      methodName: method.name,
      amount,
      currency: app.mainCurrency?.code ?? "MGA",
      exchangeRateScaled: 1_000_000,
      reference: null,
    });
    setPaymentValue("");
  };

  const handleKeypad = (key: string) => {
    if (keypadMode === "quantity") {
      if (key === "C") {
        setKeypadValue("");
        setQuantityEntryFresh(true);
        return;
      }
      if (key === "↵") {
        setQuantityEntryFresh(true);
        return;
      }
      if (key === ",") {
        const selectedLine = activeLineIndex === null ? null : cart.lines[activeLineIndex];
        if (selectedLine?.saleType === "unit") {
          toastWarning(t("pos.invalidQuantity"));
          return;
        }
        const next = quantityEntryFresh ? "0," : keypadValue.includes(",") ? keypadValue : `${keypadValue},`;
        setKeypadValue(next);
        setQuantityEntryFresh(false);
        if (activeLineIndex !== null) applyKeypadQuantity(activeLineIndex, next);
        return;
      }
      if (key === "<") {
        const erasedValue = keypadValue.length <= 1 ? "" : keypadValue.slice(0, -1);
        const parsedValue = parseQtyMilli(erasedValue);
        const next = parsedValue === null || parsedValue <= 0 ? "1" : erasedValue;
        setKeypadValue(next);
        setQuantityEntryFresh(false);
        if (activeLineIndex !== null) applyKeypadQuantity(activeLineIndex, next);
        return;
      }
      if (/^\d+$/.test(key)) {
        const next = quantityEntryFresh || !keypadValue ? key : `${keypadValue}${key}`.slice(0, 8);
        setKeypadValue(next);
        setQuantityEntryFresh(false);
        if (activeLineIndex !== null) applyKeypadQuantity(activeLineIndex, next);
      }
      return;
    }

    if (key === "C") {
      setPaymentValue("");
    } else if (key === "<") {
      setPaymentValue((value) => value.length <= 1 ? "" : value.slice(0, -1));
    } else if (key === "↵") {
      addManualPayment();
    } else if (key === ",") {
      setPaymentValue((value) => !value ? "0," : value.includes(",") ? value : value + ",");
    } else if (/^\d+$/.test(key)) {
      setPaymentValue((value) => appendPaymentDigit(value, key));
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target;
      const isEditable = target instanceof HTMLElement
        && Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
      const isNumpadDigit = /^Numpad\d$/.test(event.code);
      const isNumpadDecimal = event.code === "NumpadDecimal";
      if (isEditable && !(target === searchRef.current && (isNumpadDigit || isNumpadDecimal))) return;

      const key = /^\d$/.test(event.key)
        ? event.key
        : event.key === "Backspace" ? "<"
          : event.key === "Delete" ? "C"
            : event.key === "Enter" && !isEditable ? "↵"
              : (event.key === "," || event.key === "." || isNumpadDecimal) ? ","
                : null;
      if (key === null) return;
      event.preventDefault();
      handleKeypad(key);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleKeypad]);

  const quickPayment = (method: string) => {
    const mode = paymentModes.find((payment) => payment.id === method)
      ?? paymentModes.find((payment) => payment.name.toLowerCase().includes(method.toLowerCase()))
      ?? paymentModes.find((payment) => payment.name.toLowerCase().includes(method === "Espèces" ? "cash" : method.toLowerCase()));
    if (!mode) {
      toastWarning(t("pos.paymentMethods"));
      return;
    }
    const amount = totals.remaining;
    if (amount <= 0) return;
    cart.addPayment({
      methodId: mode.id,
      methodName: mode.name,
      amount,
      currency: app.mainCurrency?.code ?? "MGA",
      exchangeRateScaled: 1_000_000,
      reference: null,
    });
  };

  const applyCartDiscount = () => {
    if (cart.lines.length === 0) return;
    cart.lines.forEach((_, index) => cart.setDiscount(index, 500));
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
    if (totals.remaining > 0 && !creditMode) {
      toastWarning(t("pos.creditActionRequired"));
      return;
    }
    if (totals.remaining > 0 && !cart.customerId) {
      setCustomerOpen(true);
      toastWarning(t("pos.creditSelectCustomer"));
      return;
    }
    if (totals.remaining > 0) {
      const customer = customers.find((item) => item.id === cart.customerId);
      if (!customer) {
        setCustomerOpen(true);
        toastError(t("pos.creditCustomerUnavailable"));
        return;
      }
      const availableCredit = Math.max(0, customer.creditLimit - customer.balance);
      if (totals.remaining > availableCredit) {
        toastError(t("pos.creditLimitExceeded", { available: money(availableCredit) }));
        return;
      }
    }
    if (creditMode && !session.can("pos.credit")) {
      toastError(t("pos.creditPermissionRequired"));
      return;
    }
    setBusy(true);
    try {
      const input = {
        warehouseId,
        registerId,
        customerId: cart.customerId,
        allowCredit: creditMode,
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
      toastSuccess(
        t("pos.saleDone"),
        result.creditAdded > 0
          ? t("pos.saleDoneCreditDetail", {
              no: result.saleNo,
              amount: money(result.creditAdded),
              dueDate: result.creditDueDate ?? "—",
            })
          : t("pos.saleDoneDetail", { no: result.saleNo, change: money(result.changeDue) }),
      );
      clearCart();
      await Promise.all([loadProducts(), refreshHeld()]);
      try {
        if (app.settings["app.pos.document_type"] === "invoice") {
          const b64 = await api.invoicePdf(session.token, result.saleId);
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
      clearCart();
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
      const restoredLines = parsed.lines ?? [];
      useCart.setState({ lines: restoredLines, payments: parsed.payments ?? [], customerId: parsed.customerId ?? null, customerName: parsed.customerName ?? null });
      const restoredIndex = restoredLines.length - 1;
      setActiveLineIndex(restoredIndex >= 0 ? restoredIndex : null);
      setKeypadValue(restoredIndex >= 0
        ? formatQuantityEntry(restoredLines[restoredIndex].quantityMilli, restoredLines[restoredIndex].saleType)
        : "1");
      setQuantityEntryFresh(true);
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
      <div className="pos-shell">
        <div className="pos-left">
          <div className="pos-reference-workspace">
            <div className="pos-keypad">
              <div className="pos-keypad-head">
                <div className="pos-keypad-modes">
                  <button
                    type="button"
                    className={keypadMode === "quantity" ? "active" : ""}
                    aria-pressed={keypadMode === "quantity"}
                    onClick={() => {
                      setKeypadMode("quantity");
                      setQuantityEntryFresh(true);
                    }}
                  >
                    {t("pos.quantityToAdd")}
                  </button>
                  <button
                    type="button"
                    className={keypadMode === "payment" ? "active" : ""}
                    aria-pressed={keypadMode === "payment"}
                    onClick={() => setKeypadMode("payment")}
                  >
                    {t("pos.received")}
                  </button>
                </div>
                <strong>{keypadMode === "quantity" ? keypadValue || "0" : money(parseMoney(paymentValue, app.mainCurrency?.decimals ?? 0) ?? 0)}</strong>
              </div>
              <div className="pos-keypad-grid" aria-label={keypadMode === "quantity" ? t("pos.quantityToAdd") : t("pos.received")}>
                {["7", "8", "9", "<", "4", "5", "6", "C", "1", "2", "3", "↵", "0", ",", "00"].map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={`pos-keypad-key ${key === "<" || key === "C" ? "danger" : ""} ${key === "↵" ? "confirm" : ""}`}
                    onClick={() => handleKeypad(key)}
                  >
                    {key}
                  </button>
                ))}
              </div>
            </div>
            <div className="pos-products-workspace">
              <div className="pos-search-row">
                <div className="pos-scanner-control">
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
                        setProductPage(0);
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
                    {scanState === "scanning" ? t("pos.scanning") : scanState === "not-found" ? t("pos.scanNotFound") : ""}
                  </span>
                </div>
                <button className="btn ghost pos-held-button" onClick={() => setHeldOpen(true)} title={t("pos.held")}>
                  <FontAwesomeIcon icon={Icons.history} />
                  {held.length > 0 && <span>{held.length}</span>}
                </button>
              </div>
              <div className="pos-cats">
                {categoryChips.map((c) => {
                  const color = c.id ? categoryColors.get(c.id) ?? POS_TILE_COLORS[0] : "#546e7a";
                  return (
                    <button
                      key={c.id ?? "all"}
                      className={`cat-chip ${categoryId === c.id ? "active" : ""}`}
                      style={{ backgroundColor: color, color: contrastTextColor(color) }}
                      onClick={() => {
                        setCategoryId(c.id);
                        setProductPage(0);
                      }}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
              <div className="pos-grid">
            {products.length === 0 ? (
              productsLoading ? (
                <div className="pos-products-loading"><Spinner label={t("common.loading")} /></div>
              ) : (
                <div className="pos-empty-state">
                  <span className="pos-empty-icon"><FontAwesomeIcon icon={Icons.barcode} /></span>
                  <h3>{query.trim() ? t("pos.noProductMatch") : t("pos.noProducts")}</h3>
                  <p>{query.trim() ? t("pos.noProductMatchHint") : t("pos.scanHint")}</p>
                </div>
              )
            ) : (
              products.map((p) => {
                const reservedQty = cart.lines
                  .filter((line) => line.productId === p.id && (line.variantId ?? "") === (p.variantId ?? ""))
                  .reduce((sum, line) => sum + line.quantityMilli, 0);
                const availableStock = Math.max(0, p.stockQty - reservedQty);
                const tileColor = p.categoryId ? categoryColors.get(p.categoryId) ?? POS_TILE_COLORS[0] : POS_TILE_COLORS[0];
                return (
                  <div className="pos-product-option" key={p.id} style={{ backgroundColor: tileColor, color: contrastTextColor(tileColor) }}>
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
            <div className="pos-product-pagination">
              <button
                type="button"
                className="pos-product-page-button"
                disabled={productPage === 0 || productsLoading}
                onClick={() => setProductPage((page) => Math.max(0, page - 1))}
              >
                {t("pos.previousProducts")}
              </button>
              <span>{t("pos.productPage", { page: productPage + 1 })}</span>
              <button
                type="button"
                className="pos-product-page-button"
                disabled={!hasMoreProducts || productsLoading}
                onClick={() => setProductPage((page) => page + 1)}
              >
                {t("pos.nextProducts")}
              </button>
            </div>
            </div>
          </div>
        </div>

        <div className="pos-cart">
          <div className="cart-head">
            <div className="pos-ticket-title">
              <strong>{t("pos.ticket")} {lastSale?.saleNo ? `n° ${lastSale.saleNo}` : ""}</strong>
              <span>{cart.customerName || t("pos.walkIn")} · {registers.find((register) => register.id === registerId)?.name ?? t("pos.register")}</span>
            </div>
            <span className="spacer" />
            <div className="pos-session-controls">
              <Select className="select" aria-label={t("pos.register")} value={registerId ?? ""} onChange={(e) => void switchRegister(e.target.value)}>
                {registers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
              {currentSession ? (
                <>
                  <span className="pos-session-expected" title={`${t("pos.expected")} : ${money(currentSession.expectedCash ?? 0)}`}>
                    {money(currentSession.expectedCash ?? 0)}
                  </span>
                  <button className="btn danger sm icon-only" aria-label={t("pos.closeSession")} title={t("pos.closeSession")} onClick={() => setSessionModal("close")}>
                    <FontAwesomeIcon icon={Icons.lock} />
                  </button>
                  <button className="btn ghost sm icon-only" aria-label={t("pos.cashMovement")} title={t("pos.cashMovement")} onClick={() => setSessionModal("movement")}>
                    <FontAwesomeIcon icon={Icons.wallet} />
                  </button>
                </>
              ) : (
                <button className="btn primary sm pos-open-session" disabled={!registerId} onClick={() => setSessionModal("open")}>
                  <FontAwesomeIcon icon={Icons.unlock} /> {t("pos.openSession")}
                </button>
              )}
            </div>
            <button className="btn ghost sm pos-ticket-hold" onClick={() => void holdBasket()} disabled={cart.lines.length === 0} title={t("pos.hold")}>
              <FontAwesomeIcon icon={Icons.history} />
            </button>
          </div>
          <div className="cart-lines">
            {cart.lines.length === 0 ? (
              <div className="pos-ticket-empty">
                <FontAwesomeIcon icon={Icons.pos} />
                <p>{t("pos.touchToAdd")}</p>
              </div>
            ) : (
              cart.lines.map((l, i) => (
                <CartLineRow
                  key={`${l.productId}-${i}`}
                  index={i}
                  line={l}
                  money={money}
                  selected={activeLineIndex === i}
                  onSelect={selectCartLine}
                  onQuantityChange={changeCartLineQuantity}
                  saleTypeLabel={l.saleType === "weight" ? t("pos.weightSale") : l.saleType === "volume" ? t("pos.volumeSale") : undefined}
                />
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
            {creditMode && totals.remaining > 0 && (
              <div className="tot-row text-red">
                <span>{t("pos.credit")}</span>
                <span>{money(totals.remaining)}</span>
              </div>
            )}
          </div>
          <div className="cart-actions">
            <div className="pay-row">
              <Select className="select" id="pay-method" defaultValue={paymentModes[0]?.id ?? ""}>
                {paymentModes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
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
              {selectedCustomer && <Badge tone="blue">{t("pos.creditNote", { limit: money(Math.max(0, selectedCustomer.creditLimit - selectedCustomer.balance)) })}</Badge>}
            </button>
          </div>
        </div>
      </div>

      <div className={`pos-reference-actions${session.can("pos.credit") ? " pos-reference-actions-credit" : ""}`}>
        <button type="button" className="pos-reference-action" disabled={cart.lines.length === 0} onClick={() => quickPayment("Espèces")}>
          Espèces
        </button>
        <Select
          className="select pos-payment-method pos-mobile-money"
          aria-label={t("pos.mobileMoney")}
          value=""
          disabled={cart.lines.length === 0 || mobileMoneyModes.length === 0}
          onChange={(e) => quickPayment(e.target.value)}
        >
          <option value="" disabled>{t("pos.mobileMoney")}</option>
          {mobileMoneyModes.length === 0
            ? null
            : mobileMoneyModes.map((mode) => <option key={mode.id} value={mode.id}>{mode.name}</option>)}
        </Select>
        <button type="button" className="pos-reference-action" disabled={cart.lines.length === 0} onClick={() => quickPayment("Carte")}>
          Carte
        </button>
        {session.can("pos.credit") && (
          <button
            type="button"
            className={`pos-reference-action${creditMode ? " active" : ""}`}
            disabled={cart.lines.length === 0 || busy}
            onClick={() => {
              if (creditMode) setCreditMode(false);
              else { setCreditMode(true); setCustomerOpen(true); }
            }}
          >
            {t("pos.credit")}
          </button>
        )}
        <button type="button" className="pos-reference-action" onClick={applyCartDiscount}>
          {t("pos.discount")} 5 %
        </button>
        <button type="button" className="pos-reference-action danger" onClick={clearCart} disabled={cart.lines.length === 0}>
          {t("common.cancel")}
        </button>
        <button type="button" className="pos-reference-checkout" disabled={cart.lines.length === 0 || busy} onClick={() => void doCheckout()}>
          <span>{t("pos.pay")}</span>
          <strong>{money(totals.total)}</strong>
        </button>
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
                    const b64 = await api.invoicePdf(session.token!, lastSale.saleId);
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
            <div className="muted">
              {lastSale.creditAdded > 0
                ? t("pos.saleDoneCreditDetail", {
                    no: lastSale.saleNo,
                    amount: money(lastSale.creditAdded),
                    dueDate: lastSale.creditDueDate ?? "—",
                  })
                : t("pos.saleDoneDetail", { no: lastSale.saleNo, change: money(lastSale.changeDue) })}
            </div>
            <div className="muted" style={{ marginTop: 10 }}>
              {lastSale.creditAdded > 0 ? t("pos.credit") : t("pos.change")}
            </div>
            <div style={{ fontSize: 40, fontWeight: 800, color: "var(--accent)", margin: "10px 0" }}>
              {money(lastSale.creditAdded > 0 ? lastSale.creditAdded : lastSale.changeDue)}
            </div>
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
          creditOnly={creditMode}
          money={money}
          onCustomersLoaded={setCustomers}
          onClose={() => setCustomerOpen(false)}
          onSelect={(c) => {
            cart.setCustomer(c?.id ?? null, c?.name ?? null);
            setCreditMode(creditMode && Boolean(c));
            setCustomerOpen(false);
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
  selected: boolean;
  onSelect: (index: number) => void;
  onQuantityChange: (index: number, quantityMilli: number) => void;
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
      props.onQuantityChange(props.index, 0);
      return;
    }
    if (quantity === null || quantity < 0 || (l.saleType === "unit" && quantity % 1000 !== 0)) {
      setQuantityDraft(quantityText);
      toastWarning(t("pos.invalidQuantity"));
      return;
    }
    props.onQuantityChange(props.index, quantity);
  };

  const canEditPrice = session.can("pos.price_edit");
  const canDiscount = session.can("pos.discount");

  return (
    <div className={`cart-line ${props.selected ? "selected" : ""}`}>
      <div className="cl-top">
        <button type="button" className="cl-name" aria-pressed={props.selected} onClick={() => props.onSelect(props.index)}>{l.name}</button>
        <span className="cl-amount">{props.money(net)}</span>
        <button className="qty-btn" onClick={() => props.onQuantityChange(props.index, 0)} title={t("common.delete")} aria-label={t("common.delete")}>
          <FontAwesomeIcon icon={Icons.close} style={{ fontSize: 10 }} />
        </button>
      </div>
      <div className="cl-controls">
        <button className="qty-btn" onClick={() => props.onQuantityChange(props.index, l.quantityMilli - (l.saleType === "unit" ? 1000 : 100))}>−</button>
        <input
          className="input qty-input"
          type="text"
          inputMode={l.saleType === "unit" ? "numeric" : "decimal"}
          value={quantityDraft}
          aria-label={t("pos.qty")}
          onFocus={() => props.onSelect(props.index)}
          onChange={(e) => setQuantityDraft(e.target.value)}
          onBlur={commitQuantity}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        <button className="qty-btn" onClick={() => props.onQuantityChange(props.index, l.quantityMilli + (l.saleType === "unit" ? 1000 : 100))}>+</button>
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
          <Select className="select" style={{ width: 78, padding: "4px 6px" }} value={l.discountBp} onChange={(e) => cart.setDiscount(props.index, parseInt(e.target.value, 10))}>
            {[0, 500, 1000, 1500, 2000, 3000, 5000].map((bp) => (
              <option key={bp} value={bp}>{bp / 100}%</option>
            ))}
          </Select>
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
              onClick={() => props.onQuantityChange(props.index, quantity)}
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

function CustomerPicker(props: {
  creditOnly: boolean;
  money: (amount: number) => string;
  onCustomersLoaded: (customers: CustomerRow[]) => void;
  onClose: () => void;
  onSelect: (customer: CustomerRow | null) => void;
}) {
  const { t } = useTranslation();
  const session = useSession();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<CustomerRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!session.token) {
        setRows([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const customers = await api.customersList(session.token, query);
        if (!active) return;
        setRows(customers);
        props.onCustomersLoaded(customers);
      } catch (error) {
        if (active) toastError((error as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [props.onCustomersLoaded, query, session.token]);

  const visibleRows = props.creditOnly
    ? rows.filter((customer) => customer.creditLimit > customer.balance)
    : rows;

  return (
    <Modal title={t("pos.selectCustomer")} onClose={props.onClose}>
      <div className="search-box mb-2">
        <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
        <input className="input" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("common.search")} />
      </div>
      <div style={{ maxHeight: 300, overflowY: "auto" }}>
        {!props.creditOnly && (
          <div className="row" style={{ padding: "8px 4px", borderBottom: "1px solid var(--border)" }}>
            <button className="btn ghost sm" onClick={() => props.onSelect(null)}>
              <FontAwesomeIcon icon={Icons.users} /> {t("pos.walkIn")}
            </button>
          </div>
        )}
        {loading ? <Spinner label={t("common.loading")} /> : visibleRows.length === 0 ? (
          <EmptyState
            icon="customers"
            title={props.creditOnly ? t("pos.noCreditCustomers") : t("common.noResults")}
          />
        ) : visibleRows.map((c) => (
          <div key={c.id} className="row" style={{ padding: "8px 4px", borderBottom: "1px solid var(--border)", cursor: "pointer" }} onClick={() => void props.onSelect(c)}>
            <div style={{ minWidth: 0 }}>
              <strong className="tiny">{c.name}</strong>
              <div className="tiny muted">{c.phone ?? "—"}</div>
            </div>
            <span className="spacer" />
            {c.balance > 0 && <Badge tone="red">{t("customers.balance")} : {props.money(c.balance)}</Badge>}
            <Badge tone="gray">{t("customers.creditLimit")} : {props.money(c.creditLimit)}</Badge>
            <Badge tone="green">{t("pos.creditAvailable")} : {props.money(Math.max(0, c.creditLimit - c.balance))}</Badge>
            <span className="tiny muted">{t("customers.creditDays", { count: c.creditDays })}</span>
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
  const [counted, setCounted] = useState(() => {
    const decimals = app.mainCurrency?.decimals ?? 0;
    return props.mode === "close"
      ? ((props.expected ?? 0) / 10 ** decimals).toFixed(decimals)
      : "0";
  });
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
            <Select className="select" value={movementType} onChange={(e) => setMovementType(e.target.value)}>
              <option value="in">{t("pos.movementIn")}</option>
              <option value="out">{t("pos.movementOut")}</option>
            </Select>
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

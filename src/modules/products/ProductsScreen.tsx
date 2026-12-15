import { Select } from "@/components/Select";
// Catalogue produits — liste filtrable, formulaire complet, import/export, historiques.
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { ProductImage } from "@/components/ProductImage";
import { Badge, ConfirmDialog, EmptyState, Field, Modal, TableSkeleton, pagesCount, toastError, toastSuccess, toastWarning, type PageData } from "@/components/ui";
import { DonutChart, HBarChart, type NamedValue } from "@/components/charts";
import { api, type ProductRow, type CategoryRow, type BrandRow, type UnitRow, type SupplierRow, type WarehouseRow, type TaxRow, type MovementRow } from "@/services/api";
import { productMarginPercent, productStockStatus } from "@/modules/products/product-catalog";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatMoney, parseMoney, parseQtyMilli, qtyMilliToString, formatDate } from "@/services/format";
import { saveText } from "@/services/printing";

const emptyProduct = () => ({
  id: null as string | null,
  sku: "", name: "", description: "", imagePath: "",
  categoryId: "", brandId: "", unitId: "s_u_piece", saleUnitId: "s_u_piece",
  initialStock: "",
  packSize: "",
  saleType: "unit", trackStock: true, trackLot: false, trackExpiry: false, isDrink: false,
  costPrice: "", salePrice: "", promoPrice: "", promoStarts: "", promoEnds: "",
  taxRateId: "", taxInclusive: true, minStock: "", maxStock: "",
  defaultWarehouseId: "", defaultSupplierId: "", valuationMethod: "cump", deposit: "",
  shelfLifeDays: "", barcodes: "", variants: [] as Array<{ id?: string; name: string; sku: string; costPrice: string; salePrice: string; promoPrice: string }>,
});

export function ProductsModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [page, setPage] = useState<PageData<ProductRow> | null>(null);
  const [catalogueSummary, setCatalogueSummary] = useState<ProductRow[]>([]);
  const loadRequest = useRef(0);
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [status, setStatus] = useState("active");
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [brands, setBrands] = useState<BrandRow[]>([]);
  const [units, setUnits] = useState<UnitRow[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [taxes, setTaxes] = useState<TaxRow[]>([]);
  const [pageNum, setPageNum] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(emptyProduct());
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProductRow | null>(null);
  const [detail, setDetail] = useState<ProductRow | null>(null);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    const requestId = ++loadRequest.current;
    try {
      const listArgs = { token: session.token, query, categoryId: categoryId || undefined, status, page: pageNum, pageSize: 25 };
      const [p, cats, brs, us, sups, whs, tx] = await Promise.all([
        api.productsList(listArgs),
        api.categoriesList(),
        api.brandsList(),
        api.unitsList(),
        api.suppliersList(session.token, ""),
        api.warehousesList(),
        api.taxesList(),
      ]);
      const summary = p.total > p.items.length
        ? await api.productsList({ ...listArgs, page: 1, pageSize: p.total })
        : p;
      if (requestId !== loadRequest.current) return;
      setPage(p);
      setCatalogueSummary(summary.items);
      setCategories(cats);
      setBrands(brs);
      setUnits(us);
      setSuppliers(sups);
      setWarehouses(whs);
      setTaxes(tx);
    } catch (e) {
      if (requestId !== loadRequest.current) return;
      setCatalogueSummary([]);
      toastError((e as Error).message);
    }
  }, [session.token, query, categoryId, status, pageNum]);

  useEffect(() => {
    void load();
  }, [load]);

  const openForm = (p?: ProductRow) => {
    if (p) {
      setForm({
        id: p.id, sku: p.sku ?? "", name: p.name, description: p.description ?? "", imagePath: p.imagePath ?? "",
        categoryId: p.categoryId ?? "", brandId: p.brandId ?? "", unitId: p.unitId ?? "s_u_piece", saleUnitId: p.saleUnitId ?? p.unitId ?? "s_u_piece",
        initialStock: "",
        packSize: p.packSize == null ? "" : String(p.packSize),
        saleType: p.saleType, trackStock: p.trackStock, trackLot: p.trackLot, trackExpiry: p.trackExpiry, isDrink: p.isDrink,
        costPrice: String(p.packSize ? p.costPrice * p.packSize : p.costPrice),
        salePrice: String(p.packSize ? p.packPrice ?? p.salePrice * p.packSize : p.salePrice),
        promoPrice: p.promoPrice ? String(p.packSize ? p.promoPrice * p.packSize : p.promoPrice) : "",
        promoStarts: p.promoStarts?.slice(0, 10) ?? "", promoEnds: p.promoEnds?.slice(0, 10) ?? "",
        taxRateId: p.taxRateId ?? "", taxInclusive: p.taxInclusive, minStock: String(p.minStock), maxStock: String(p.maxStock),
        defaultWarehouseId: p.defaultWarehouseId ?? "", defaultSupplierId: p.defaultSupplierId ?? "", valuationMethod: p.valuationMethod,
        deposit: String(p.deposit), shelfLifeDays: p.shelfLifeDays == null ? "" : String(p.shelfLifeDays),
        barcodes: p.barcodes.join(", "), variants: p.variants.map((v) => ({
          id: v.id, name: v.name, sku: v.sku ?? "", costPrice: String(v.costPrice),
          salePrice: String(v.salePrice), promoPrice: v.promoPrice == null ? "" : String(v.promoPrice),
        })),
      });
    } else {
      const defWh = warehouses.find((w) => w.isDefault)?.id ?? "";
      const defTax = taxes.find((x) => x.isDefault)?.id ?? taxes[0]?.id ?? "";
      setForm(emptyProduct());
      setForm((f) => ({ ...f, defaultWarehouseId: defWh, taxRateId: defTax }));
    }
    setFormOpen(true);
  };

  const save = async () => {
    if (!session.token) return;
    if (!form.name.trim()) {
      toastWarning(t("common.required"));
      return;
    }
    const packSize = form.packSize.trim() ? Number(form.packSize) : null;
    if (packSize !== null && (!Number.isInteger(packSize) || packSize < 2)) {
      toastWarning(t("products.packSizeInvalid"));
      return;
    }
    if (packSize !== null && form.saleType !== "unit") {
      toastWarning(t("products.packRequiresUnitSale"));
      return;
    }
    const initialStock = form.initialStock.trim() ? parseQtyMilli(form.initialStock) : 0;
    if (initialStock === null || initialStock < 0) {
      toastWarning(t("products.initialStockInvalid"));
      return;
    }
    if (!form.id && initialStock > 0 && !form.defaultWarehouseId) {
      toastWarning(t("products.initialStockWarehouseRequired"));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        id: form.id,
        sku: form.sku || null,
        name: form.name.trim(),
        description: form.description || null,
        imagePath: form.imagePath || null,
        categoryId: form.categoryId || null,
        brandId: form.brandId || null,
        unitId: form.unitId || null,
        saleUnitId: form.saleUnitId || null,
        packSize,
        saleType: form.saleType,
        trackStock: form.trackStock,
        trackLot: form.trackLot,
        trackExpiry: form.trackExpiry,
        isDrink: form.isDrink,
        costPrice: packSize
          ? Math.round((parseMoney(form.costPrice, 0) ?? 0) / packSize)
          : parseMoney(form.costPrice, 0) ?? 0,
        salePrice: packSize
          ? Math.round((parseMoney(form.salePrice, 0) ?? 0) / packSize)
          : parseMoney(form.salePrice, 0) ?? 0,
        packPrice: packSize ? parseMoney(form.salePrice, 0) ?? 0 : null,
        promoPrice: form.promoPrice
          ? packSize
            ? Math.round((parseMoney(form.promoPrice, 0) ?? 0) / packSize)
            : parseMoney(form.promoPrice, 0)
          : null,
        promoStarts: form.promoStarts || null,
        promoEnds: form.promoEnds || null,
        taxRateId: form.taxRateId || null,
        taxInclusive: form.taxInclusive,
        minStock: parseMoney(form.minStock, 0) ?? 0,
        maxStock: parseMoney(form.maxStock, 0) ?? 0,
        defaultWarehouseId: form.defaultWarehouseId || null,
        defaultSupplierId: form.defaultSupplierId || null,
        valuationMethod: form.valuationMethod,
        deposit: parseMoney(form.deposit, 0) ?? 0,
        shelfLifeDays: form.shelfLifeDays ? parseInt(form.shelfLifeDays, 10) : null,
        barcodes: form.barcodes.split(",").map((b) => b.trim()).filter(Boolean),
        variants: form.variants
          .filter((v) => v.name.trim())
          .map((v) => ({
            id: v.id ?? null,
            name: v.name.trim(),
            sku: v.sku || null,
            costPrice: parseMoney(v.costPrice, 0) ?? parseMoney(form.costPrice, 0) ?? 0,
            salePrice: parseMoney(v.salePrice, 0) ?? 0,
            promoPrice: v.promoPrice ? parseMoney(v.promoPrice, 0) : null,
          })),
      };
      const productId = await api.productSave(session.token, payload);
      let stockError: unknown = null;
      if (!form.id && initialStock > 0) {
        try {
          await api.stockAddInitial(
            session.token,
            productId,
            form.defaultWarehouseId,
            initialStock,
            payload.costPrice,
          );
        } catch (e) {
          stockError = e;
        }
      }
      setFormOpen(false);
      await load();
      if (stockError) {
        toastError(`${t("products.createdStockFailed")}: ${(stockError as Error).message}`);
      } else {
        toastSuccess(t("common.savedOk"));
      }
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const pickImage = async () => {
    const path = await open({ multiple: false, filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }] });
    if (!path) return;
    try {
      const stored = await api.importFile(path as string, "product");
      setForm((f) => ({ ...f, imagePath: stored }));
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const exportCsv = async () => {
    if (!session.token) return;
    try {
      const content = await api.productsExportCsv(session.token);
      const path = await saveText(content, "products.csv");
      if (path) toastSuccess(t("common.export") + " : " + path);
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const importCsv = async () => {
    if (!session.token) return;
    const path = await open({ multiple: false, filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (!path) return;
    try {
      const b64 = await api.readFileB64(path as string);
      const content = decodeURIComponent(escape(atob(b64)));
      const wh = warehouses.find((w) => w.isDefault)?.id;
      const res = await api.productsImportCsv(session.token, content, wh);
      toastSuccess(t("products.importResult", { created: res.created, skipped: res.skipped }));
      await load();
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const importExcel = async () => {
    if (!session.token) return;
    const path = await open({ multiple: false, filters: [{ name: "Excel", extensions: ["xlsx", "xls"] }] });
    if (!path) return;
    try {
      const wh = warehouses.find((w) => w.isDefault)?.id;
      const res = await invokeExcelImport(session.token, path as string, wh);
      toastSuccess(t("products.importResult", { created: res.created, skipped: res.skipped }));
      await load();
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const pages = page ? pagesCount(page.total, page.pageSize) : 1;
  const categoryBreakdown: NamedValue[] = Array.from(
    catalogueSummary.reduce((groups, product) => {
      const category = product.categoryName ?? "—";
      groups.set(category, (groups.get(category) ?? 0) + 1);
      return groups;
    }, new Map<string, number>()),
    ([name, value]) => ({ name, value }),
  ).sort((a, b) => b.value - a.value);
  const highestPriced = catalogueSummary
    .slice()
    .sort((a, b) => b.salePrice - a.salePrice)
    .slice(0, 5)
    .map((product) => ({ name: product.name, value: product.salePrice }));
  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t("products.title")}</h1>
          <div className="subtitle">{page ? `${page.total} ${t("products.title").toLowerCase()}` : ""}</div>
        </div>
        <span className="spacer" />
        {session.can("products.import") && (
          <>
            <button className="btn ghost sm" onClick={() => void importCsv()}><FontAwesomeIcon icon={Icons.csv} /> {t("products.importCsv")}</button>
            <button className="btn ghost sm" onClick={() => void importExcel()}><FontAwesomeIcon icon={Icons.excel} /> {t("products.importExcel")}</button>
          </>
        )}
        {session.can("products.view") && (
          <button className="btn ghost sm" onClick={() => void exportCsv()}><FontAwesomeIcon icon={Icons.csv} /> {t("products.exportCsv")}</button>
        )}
        {session.can("products.manage") && (
          <button className="btn accent" onClick={() => openForm()}><FontAwesomeIcon icon={Icons.add} /> {t("products.addProduct")}</button>
        )}
      </div>
      <section className="card products-catalogue">
        <div className="card-head products-catalogue-head">
          <h3>{t("products.catalogue")}</h3>
          <div className="row wrap products-catalogue-filters">
            <div className="search-box">
              <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
              <input className="input" value={query} onChange={(e) => { setQuery(e.target.value); setPageNum(1); }} placeholder={t("products.searchPlaceholder")} />
            </div>
            <Select className="select" aria-label={t("products.category")} value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPageNum(1); }}>
              <option value="">{t("common.all")}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <Select className="select" aria-label={t("common.status")} value={status} onChange={(e) => { setStatus(e.target.value); setPageNum(1); }}>
              <option value="active">{t("common.active")}</option>
              <option value="archived">{t("common.archived")}</option>
              <option value="all">{t("common.all")}</option>
            </Select>
          </div>
        </div>
        <div className="card-body products-catalogue-body">
          <div className="table-wrap">
        {!page ? (
          <TableSkeleton />
        ) : page.items.length === 0 ? (
          <EmptyState icon="products" title={t("common.emptyTitle")} text={t("common.emptyText")}
            action={session.can("products.manage") ? <button className="btn accent" onClick={() => openForm()}><FontAwesomeIcon icon={Icons.add} /> {t("products.addProduct")}</button> : undefined} />
        ) : (
          <>
            <table className="data">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("products.category")}</th>
                  <th className="num">{t("products.salePrice")}</th>
                  <th className="num">{t("products.costPrice")}</th>
                  <th>{t("products.margin")}</th>
                  <th>{t("products.stock")}</th>
                  <th className="num">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((p) => {
                  const margin = productMarginPercent(p);
                  const stockStatus = productStockStatus(p);
                  return (
                  <tr key={p.id}>
                    <td>
                      <div className="product-name-cell">
                        <ProductImage path={p.imagePath} alt={p.name} className="product-image product-image-thumb" />
                        <button className="btn subtle sm" style={{ border: "none", background: "transparent", padding: "2px 4px" }} onClick={() => setDetail(p)}>
                          {p.name}
                        </button>
                        {p.status !== "active" && <Badge tone="gray">{t("common.archived")}</Badge>}
                      </div>
                    </td>
                    <td>{p.categoryName ?? "—"}</td>
                    <td className="num"><strong>{money(p.salePrice)}</strong></td>
                    <td className="num">{money(p.costPrice)}</td>
                    <td>
                      <div className="product-margin-cell" aria-label={`${t("products.margin")}: ${Math.round(margin)}%`}>
                        <span className="product-margin-track">
                          <span className={`product-margin-fill${margin < 0 ? " negative" : ""}`} style={{ width: `${Math.min(100, Math.max(0, margin / 40 * 100))}%` }} />
                        </span>
                        <strong>{Math.round(margin)} %</strong>
                      </div>
                    </td>
                    <td>
                      {stockStatus === "untracked" ? (
                        <span className="muted">—</span>
                      ) : (
                        <Badge tone={stockStatus === "out" ? "red" : stockStatus === "low" ? "amber" : "green"}>
                          {stockStatus === "out"
                            ? t("inventory.filters.out")
                            : stockStatus === "low"
                              ? t("inventory.alertTypes.low")
                              : t("inventory.available")}
                        </Badge>
                      )}
                    </td>
                    <td className="row-actions">
                      {session.can("products.manage") && (
                        <>
                          <button className="btn ghost sm icon-only" title={t("common.edit")} onClick={() => openForm(p)}><FontAwesomeIcon icon={Icons.edit} /></button>
                          <button className="btn ghost sm icon-only" title={t("products.duplicates")} onClick={async () => {
                            try {
                              await api.productDuplicate(session.token!, p.id);
                              toastSuccess(t("products.duplicates"));
                              await load();
                            } catch (e) { toastError((e as Error).message); }
                          }}><FontAwesomeIcon icon={Icons.clone} /></button>
                        </>
                      )}
                      {session.can("products.archive") && (
                        p.status === "active" ? (
                          <button className="btn ghost sm icon-only" title={t("products.archive")} onClick={async () => {
                            try { await api.productArchive(session.token!, p.id, true); await load(); } catch (e) { toastError((e as Error).message); }
                          }}><FontAwesomeIcon icon={Icons.ban} /></button>
                        ) : (
                          <button className="btn ghost sm icon-only" title={t("products.restore")} onClick={async () => {
                            try { await api.productArchive(session.token!, p.id, false); await load(); } catch (e) { toastError((e as Error).message); }
                          }}><FontAwesomeIcon icon={Icons.restore} /></button>
                        )
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="table-footer">
              <span>{t("common.page", { page: page.page, pages })}</span>
              <span className="spacer" />
              <button className="btn ghost sm" disabled={page.page <= 1} onClick={() => setPageNum((n) => n - 1)}><FontAwesomeIcon icon={Icons.chevronLeft} /></button>
              <button className="btn ghost sm" disabled={page.page >= pages} onClick={() => setPageNum((n) => n + 1)}><FontAwesomeIcon icon={Icons.chevronRight} /></button>
            </div>
          </>
        )}
          </div>
        </div>
      </section>
      <div className="grid-2 mt-2">
        <section className="card">
          <div className="card-head"><h3>{t("products.referencesByCategory")}</h3></div>
          <div className="card-body"><DonutChart data={categoryBreakdown} /></div>
        </section>
        <section className="card">
          <div className="card-head"><h3>{t("products.highestPrices")}</h3></div>
          <div className="card-body"><HBarChart data={highestPriced} formatValue={money} /></div>
        </section>
      </div>

      {formOpen && (
        <Modal
          wide
          title={form.id ? t("products.editProduct") : t("products.addProduct")}
          onClose={() => setFormOpen(false)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setFormOpen(false)}>{t("common.cancel")}</button>
              <button className="btn primary" disabled={saving} onClick={() => void save()}>
                <FontAwesomeIcon icon={Icons.save} /> {saving ? t("common.saving") : t("common.save")}
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label={t("common.name")} required><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label={t("products.sku")}>
              <div className="row">
                <input className="input" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
              </div>
            </Field>
            <Field label={t("products.barcode")}>
              <div className="row">
                <input className="input" value={form.barcodes} onChange={(e) => setForm({ ...form, barcodes: e.target.value })} />
                <button className="btn ghost sm icon-only" title={t("products.generateBarcode")} onClick={async () => {
                  try {
                    const bc = await api.barcodeGenerate(session.token!);
                    setForm((f) => ({ ...f, barcodes: f.barcodes ? f.barcodes + ", " + bc : bc }));
                  } catch (e) { toastError((e as Error).message); }
                }}><FontAwesomeIcon icon={Icons.barcode} /></button>
              </div>
            </Field>
            <Field label={t("products.category")}>
              <Select className="select" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                <option value="">—</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label={t("products.brand")}>
              <Select className="select" value={form.brandId} onChange={(e) => setForm({ ...form, brandId: e.target.value })}>
                <option value="">—</option>
                {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label={t("products.unit")}>
              <Select className="select" value={form.unitId} onChange={(e) => setForm({ ...form, unitId: e.target.value, saleUnitId: e.target.value })}>
                {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </Select>
            </Field>
            <Field label={t("products.saleType")}>
              <Select className="select" value={form.saleType} onChange={(e) => setForm({ ...form, saleType: e.target.value, packSize: e.target.value === "unit" ? form.packSize : "" })}>
                {["unit", "weight", "volume", "lot"].map((s) => <option key={s} value={s}>{t(`products.saleTypes.${s}`)}</option>)}
              </Select>
            </Field>
            <Field label={t(form.packSize ? "products.packCost" : "products.costPrice")}>
              <input className="input" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label={t(form.packSize ? "products.packPrice" : "products.salePrice")}>
              <input className="input" value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label={t("products.packSize")} hint={t("products.packSizeHint")}>
              <input
                className="input"
                type="number"
                min="2"
                step="1"
                value={form.packSize}
                onChange={(e) => setForm({ ...form, packSize: e.target.value })}
                inputMode="numeric"
              />
            </Field>
            <Field label={t("products.promoPrice")}>
              <input className="input" value={form.promoPrice} onChange={(e) => setForm({ ...form, promoPrice: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label={t("products.tax")}>
              <div className="row">
                <Select className="select" style={{ flex: 1 }} value={form.taxRateId} onChange={(e) => setForm({ ...form, taxRateId: e.target.value })}>
                  <option value="">—</option>
                  {taxes.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.rateBp / 100}%)</option>)}
                </Select>
                <label className="checkbox-row"><input type="checkbox" checked={form.taxInclusive} onChange={(e) => setForm({ ...form, taxInclusive: e.target.checked })} /> TTC</label>
              </div>
            </Field>
            {!form.id && form.trackStock && (
              <>
                <Field label={t("products.initialStock")}>
                  <input
                    className="input"
                    value={form.initialStock}
                    onChange={(e) => setForm({ ...form, initialStock: e.target.value })}
                    inputMode="decimal"
                  />
                </Field>
                <Field label={t("inventory.warehouse")}>
                  <Select
                    className="select"
                    value={form.defaultWarehouseId}
                    onChange={(e) => setForm({ ...form, defaultWarehouseId: e.target.value })}
                  >
                    <option value="">—</option>
                    {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </Select>
                </Field>
              </>
            )}
            <Field label={t("products.minStock")}><input className="input" value={form.minStock} onChange={(e) => setForm({ ...form, minStock: e.target.value })} inputMode="decimal" /></Field>
            <Field label={t("products.maxStock")}><input className="input" value={form.maxStock} onChange={(e) => setForm({ ...form, maxStock: e.target.value })} inputMode="decimal" /></Field>
            <Field label={t("products.valuation")}>
              <Select className="select" value={form.valuationMethod} onChange={(e) => setForm({ ...form, valuationMethod: e.target.value })}>
                {["fifo", "cump"].map((m) => <option key={m} value={m}>{t(`products.valuationMethods.${m}`)}</option>)}
              </Select>
            </Field>
            <Field label={t("products.supplier")}>
              <Select className="select" value={form.defaultSupplierId} onChange={(e) => setForm({ ...form, defaultSupplierId: e.target.value })}>
                <option value="">—</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label={t("products.deposit")}>
              <input className="input" value={form.deposit} onChange={(e) => setForm({ ...form, deposit: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label={t("products.image")}>
              <div className="row">
                <button className="btn ghost sm" onClick={() => void pickImage()}><FontAwesomeIcon icon={Icons.image} /> {t("import")}</button>
                {form.imagePath && (
                  <>
                    <ProductImage path={form.imagePath} alt={form.name || t("products.image")} className="product-image product-image-preview" />
                    <button className="btn ghost sm" onClick={() => setForm({ ...form, imagePath: "" })}>{t("common.delete")}</button>
                  </>
                )}
              </div>
            </Field>
            <Field label={t("common.description")} className="full">
              <textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </Field>
          </div>
          <div className="row wrap mt-2">
            {([
              ["trackStock", "trackStock"], ["trackLot", "trackLot"], ["trackExpiry", "trackExpiry"], ["isDrink", "isDrink"],
            ] as const).map(([key, label]) => (
              <label key={key} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={form[key] as boolean}
                  onChange={(e) => setForm({
                    ...form,
                    [key]: e.target.checked,
                    ...(key === "trackStock" && !e.target.checked ? { initialStock: "" } : {}),
                  })}
                />
                {t(`products.${label}`)}
              </label>
            ))}
          </div>
          {form.id && <StockAddForm productId={form.id} warehouses={warehouses} onDone={() => void load()} />}
        </Modal>
      )}

      {detail && <ProductDetail product={detail} onClose={() => setDetail(null)} money={money} />}

      {deleteTarget && (
        <ConfirmDialog
          title={t("common.delete")}
          message={t("common.confirmDelete", { name: deleteTarget.name })}
          danger
          onConfirm={async () => {
            try {
              await api.productDelete(session.token!, deleteTarget.id);
              toastSuccess(t("common.deletedOk"));
              setDeleteTarget(null);
              await load();
            } catch (e) {
              toastError((e as Error).message);
              setDeleteTarget(null);
            }
          }}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </>
  );
}

async function invokeExcelImport(token: string, path: string, warehouseId?: string) {
  const { invoke } = await import("@/services/ipc");
  return invoke<{ created: number; skipped: number }>("products_import_excel", { token, path, warehouseId });
}

function StockAddForm(props: { productId: string; warehouses: WarehouseRow[]; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState("");
  const [wh, setWh] = useState(props.warehouses.find((w) => w.isDefault)?.id ?? "");
  return (
    <div className="card mt-3">
      <div className="card-head"><h3>{t("products.addStock")}</h3></div>
      <div className="card-body">
        <div className="row wrap">
          <Select className="select" style={{ width: 180 }} value={wh} onChange={(e) => setWh(e.target.value)}>
            {props.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
          <input className="input" style={{ width: 130 }} placeholder={t("common.quantity")} value={qty} onChange={(e) => setQty(e.target.value)} />
          <input className="input" style={{ width: 150 }} placeholder={t("products.costPrice")} value={cost} onChange={(e) => setCost(e.target.value)} />
          <button className="btn primary sm" onClick={async () => {
            const q = parseQtyMilli(qty);
            if (!session.token || !wh || !q || q <= 0) return;
            try {
              await api.stockAddInitial(session.token, props.productId, wh, q, parseMoney(cost, 0) ?? 0);
              toastSuccess(t("products.addStock"));
              setQty("");
              setCost("");
              props.onDone();
            } catch (e) { toastError((e as Error).message); }
          }}><FontAwesomeIcon icon={Icons.add} /> {t("common.add")}</button>
        </div>
      </div>
    </div>
  );
}

function ProductDetail(props: { product: ProductRow; onClose: () => void; money: (v: number) => string }) {
  const { t } = useTranslation();
  const session = useSession();
  const [tab, setTab] = useState<"movements" | "prices" | "purchases">("movements");
  const [movements, setMovements] = useState<MovementRow[] | null>(null);
  const [prices, setPrices] = useState<Array<{ field: string; oldValue: string | null; newValue: string | null; changedBy: string | null; changedAt: string }> | null>(null);
  const [purchases, setPurchases] = useState<Array<{ date: string; supplier: string; qty: number; cost: number }> | null>(null);

  useEffect(() => {
    (async () => {
      if (!session.token) return;
      if (tab === "movements" && !movements) {
        const p = await api.productMovements(session.token, props.product.id, 1);
        setMovements(p.items);
      } else if (tab === "prices" && !prices) {
        setPrices(await api.productPriceHistory(session.token, props.product.id));
      } else if (tab === "purchases" && !purchases) {
        setPurchases(await api.productPurchaseHistory(session.token, props.product.id));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  return (
    <Modal wide title={props.product.name} onClose={props.onClose}>
      <div className="row wrap mb-2">
        <Badge tone="gray">{props.product.sku ?? "—"}</Badge>
        <Badge tone="blue">{props.product.categoryName ?? "—"}</Badge>
        <Badge tone="gray">{t("products.valuation")} : {t(`products.valuationMethods.${props.product.valuationMethod}`)}</Badge>
        <Badge tone="green">{t("products.salePrice")} : {props.money(props.product.salePrice)}</Badge>
      </div>
      <div className="tabs">
        <button className={`tab ${tab === "movements" ? "active" : ""}`} onClick={() => setTab("movements")}>{t("products.movements")}</button>
        <button className={`tab ${tab === "prices" ? "active" : ""}`} onClick={() => setTab("prices")}>{t("products.priceHistory")}</button>
        <button className={`tab ${tab === "purchases" ? "active" : ""}`} onClick={() => setTab("purchases")}>{t("products.purchaseHistory")}</button>
      </div>
      <div style={{ maxHeight: 340, overflowY: "auto" }} className="table-wrap">
        {tab === "movements" && (
          !movements ? <TableSkeleton rows={4} /> : movements.length === 0 ? <EmptyState icon="history" title={t("products.noMovements")} /> : (
            <table className="data">
              <thead><tr><th>{t("common.date")}</th><th>{t("inventory.movements")}</th><th className="num">{t("common.quantity")}</th><th className="num">{t("common.amount")}</th><th>{t("common.view")}</th></tr></thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="tiny nowrap">{formatDate(m.occurredAt)}</td>
                    <td><Badge tone={m.movementType === "sale" ? "blue" : m.movementType === "purchase" || m.movementType === "in" ? "green" : "amber"}>{t(`inventory.movementTypes.${m.movementType}`, { defaultValue: m.movementType })}</Badge></td>
                    <td className="num">{qtyMilliToString(m.quantity, 0)}</td>
                    <td className="num">{props.money(m.totalCost)}</td>
                    <td className="tiny muted">{m.refType ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
        {tab === "prices" && (
          !prices ? <TableSkeleton rows={4} /> : prices.length === 0 ? <EmptyState icon="history" title={t("common.emptyTitle")} /> : (
            <table className="data">
              <thead><tr><th>{t("common.date")}</th><th>{t("common.code")}</th><th className="num">{t("products.priceHistory")}</th><th>{t("employees.auditUser")}</th></tr></thead>
              <tbody>
                {prices.map((p, i) => (
                  <tr key={i}>
                    <td className="tiny nowrap">{formatDate(p.changedAt)}</td>
                    <td className="tiny">{p.field}</td>
                    <td className="num tiny">{p.oldValue ?? "—"} → <strong>{p.newValue ?? "—"}</strong></td>
                    <td className="tiny muted">{p.changedBy ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
        {tab === "purchases" && (
          !purchases ? <TableSkeleton rows={4} /> : purchases.length === 0 ? <EmptyState icon="history" title={t("common.emptyTitle")} /> : (
            <table className="data">
              <thead><tr><th>{t("common.date")}</th><th>{t("suppliers.title")}</th><th className="num">{t("common.quantity")}</th><th className="num">{t("products.costPrice")}</th></tr></thead>
              <tbody>
                {purchases.map((p, i) => (
                  <tr key={i}>
                    <td className="tiny nowrap">{formatDate(p.date)}</td>
                    <td>{p.supplier}</td>
                    <td className="num">{qtyMilliToString(p.qty, 0)}</td>
                    <td className="num">{props.money(p.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
      </div>
    </Modal>
  );
}

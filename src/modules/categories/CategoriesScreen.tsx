import { Select } from "@/components/Select";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { DonutChart, type NamedValue } from "@/components/charts";
import { Icons } from "@/components/icons";
import { EmptyState, Field, Modal, OverviewMetrics, TableSkeleton, pagesCount, toastError, toastSuccess } from "@/components/ui";
import { api, type BrandRow, type CategoryOverviewRow, type CategoryRow, type CategoriesOverview } from "@/services/api";
import { formatMoney, qtyMilliToString } from "@/services/format";
import { useApp } from "@/stores/app";
import { useSession } from "@/stores/session";
import { categoryColor, categoryOrder } from "@/modules/categories/category-visuals";

const PAGE_SIZE = 25;

const emptyCategoryForm = () => ({
  open: false, id: null as string | null, name: "", parentId: "", code: null as string | null, sort: 0, isActive: true,
});
const emptyBrandForm = () => ({ open: false, id: null as string | null, name: "", isActive: true });

export function CategoriesModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [overview, setOverview] = useState<CategoriesOverview | null>(null);
  const [brands, setBrands] = useState<BrandRow[] | null>(null);
  const [parentCategories, setParentCategories] = useState<CategoryRow[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [brandsOpen, setBrandsOpen] = useState(false);
  const [categoryQuery, setCategoryQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [catForm, setCatForm] = useState(emptyCategoryForm);
  const [brandForm, setBrandForm] = useState(emptyBrandForm);
  const [deleteCat, setDeleteCat] = useState<CategoryOverviewRow | null>(null);
  const requestId = useRef(0);

  const money = useCallback(
    (value: number) => formatMoney(value, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    const request = ++requestId.current;
    setIsLoading(true);
    try {
      const result = await api.categoriesOverview({
        token: session.token,
        query: appliedQuery,
        page,
        pageSize: PAGE_SIZE,
      });
      if (request !== requestId.current) return;
      const lastPage = pagesCount(result.categories.total, result.categories.pageSize);
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setOverview(result);
      setLoadError(false);
    } catch (error) {
      if (request !== requestId.current) return;
      setLoadError(true);
      toastError((error as Error).message);
    } finally {
      if (request === requestId.current) setIsLoading(false);
    }
  }, [session.token, appliedQuery, page]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setAppliedQuery(categoryQuery.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [categoryQuery]);

  const categoryValueBreakdown: NamedValue[] = useMemo(
    () => (overview?.values ?? []).map((item, index) => {
      const isOther = item.name === "__other__";
      const name = isOther ? t("categories.other") : item.name;
      return { name, value: item.value, color: isOther ? "#607d8b" : categoryColor(name, index) };
    }).sort((a, b) => categoryOrder(a.name) - categoryOrder(b.name) || a.name.localeCompare(b.name)),
    [overview, t],
  );

  const openCategoryForm = async (category?: CategoryOverviewRow) => {
    if (!session.token) return;
    try {
      const options = parentCategories ?? await api.categoriesList();
      if (parentCategories === null) setParentCategories(options);
      setCatForm({
        open: true,
        id: category?.id ?? null,
        name: category?.name ?? "",
        parentId: category?.parentId ?? "",
        code: category?.code ?? null,
        sort: category?.sort ?? 0,
        isActive: category?.isActive ?? true,
      });
    } catch (error) {
      toastError((error as Error).message);
    }
  };

  const openBrands = async () => {
    setBrandsOpen(true);
    setBrands(null);
    try {
      setBrands(await api.brandsList());
    } catch (error) {
      toastError((error as Error).message);
    }
  };

  const saveCategory = async () => {
    if (!session.token || !catForm.name.trim()) return;
    try {
      await api.categorySave(session.token, {
        id: catForm.id, name: catForm.name.trim(), parentId: catForm.parentId || null,
        code: catForm.code, sort: catForm.sort, isActive: catForm.isActive,
      });
      toastSuccess(t("common.savedOk"));
      setCatForm(emptyCategoryForm());
      setParentCategories(null);
      await load();
    } catch (error) {
      toastError((error as Error).message);
    }
  };

  const saveBrand = async () => {
    if (!session.token || !brandForm.name.trim()) return;
    try {
      await api.brandSave(session.token, { id: brandForm.id, name: brandForm.name.trim(), isActive: brandForm.isActive });
      toastSuccess(t("common.savedOk"));
      setBrandForm(emptyBrandForm());
      setBrands(await api.brandsList());
    } catch (error) {
      toastError((error as Error).message);
    }
  };

  const categoryPage = overview?.categories;
  const categoryRows = categoryPage?.items ?? [];
  const pageTotal = categoryPage ? pagesCount(categoryPage.total, categoryPage.pageSize) : 1;
  const loadingFailed = loadError && !overview;

  return (
    <>
      {loadingFailed ? (
        <EmptyState
          icon="categories"
          title={t("common.error")}
          action={<button className="btn ghost sm" onClick={() => void load()}>{t("common.refresh")}</button>}
        />
      ) : (
        <>
          <OverviewMetrics items={[
            {
              label: t("categories.categories"),
              value: overview ? String(overview.categoryCount) : "—",
              icon: "categories",
              detail: overview ? t("categories.referencesCount", { count: overview.referenceCount }) : undefined,
            },
            {
              label: t("categories.largest"),
              value: overview?.largestCategory ?? "—",
              icon: "products",
              detail: overview?.largestProductCount ? t("categories.productsCount", { count: overview.largestProductCount }) : undefined,
            },
            {
              label: t("categories.stockValue"),
              value: overview ? money(overview.stockValue) : "—",
              icon: "moneyBills",
              detail: t("categories.atSalePrice"),
            },
            {
              label: t("categories.withoutProducts"),
              value: overview ? String(overview.withoutProducts) : "—",
              icon: "check",
              tone: overview?.withoutProducts ? "icon-orange" : "icon-green",
              detail: overview && !overview.withoutProducts ? t("categories.allClassified") : undefined,
            },
          ]} />

          <div className="categories-dashboard">
            <section className="card categories-list-card">
              <div className="card-head">
                <h3>{t("categories.listTitle")}</h3>
                <span className="spacer" />
                {session.can("products.manage") && (
                  <>
                    <button className="btn accent sm" onClick={() => void openCategoryForm()}>
                      <FontAwesomeIcon icon={Icons.add} /> {t("categories.addCategory")}
                    </button>
                    <button className="btn ghost sm" onClick={() => void openBrands()}>
                      <FontAwesomeIcon icon={Icons.tags} /> {t("categories.brands")}
                    </button>
                  </>
                )}
              </div>
              <div className="categories-toolbar">
                <div className="search-box">
                  <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
                  <input
                    className="input"
                    value={categoryQuery}
                    onChange={(event) => setCategoryQuery(event.target.value)}
                    placeholder={t("common.search")}
                    aria-label={t("categories.searchCategories")}
                  />
                </div>
                {overview && <span className="tiny muted">{t("categories.resultsCount", { count: categoryPage?.total ?? 0 })}</span>}
              </div>
              <div className="table-wrap categories-table-scroll">
                {isLoading && !categoryRows.length ? <TableSkeleton rows={5} /> : categoryRows.length === 0 ? (
                  <EmptyState
                    icon="categories"
                    title={appliedQuery ? t("common.noResults") : t("common.emptyTitle")}
                    action={!appliedQuery && session.can("products.manage") ? (
                      <button className="btn accent" onClick={() => void openCategoryForm()}>
                        <FontAwesomeIcon icon={Icons.add} /> {t("categories.addCategory")}
                      </button>
                    ) : undefined}
                  />
                ) : (
                  <table className="data categories-table">
                    <thead>
                      <tr>
                        <th>{t("categories.category")}</th>
                        <th className="num">{t("categories.references")}</th>
                        <th className="num">{t("categories.totalStock")}</th>
                        <th className="num">{t("categories.value")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {categoryRows.map((item, index) => (
                        <tr key={item.id}>
                          <td>
                            <div className="categories-name-cell">
                              <span className="categories-color-mark" style={{ backgroundColor: categoryColor(item.name, index) }}>
                                <FontAwesomeIcon icon={Icons.categories} />
                              </span>
                              <strong>{item.name}</strong>
                              {session.can("products.manage") && (
                                <span className="categories-row-actions">
                                  <button
                                    className="btn ghost sm icon-only"
                                    aria-label={`${t("common.edit")} ${item.name}`}
                                    onClick={() => void openCategoryForm(item)}
                                  >
                                    <FontAwesomeIcon icon={Icons.edit} />
                                  </button>
                                  <button
                                    className="btn ghost sm icon-only"
                                    aria-label={`${t("common.delete")} ${item.name}`}
                                    onClick={() => setDeleteCat(item)}
                                  >
                                    <FontAwesomeIcon icon={Icons.trash} />
                                  </button>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="num">{item.productCount}</td>
                          <td className="num">{qtyMilliToString(item.stockQuantity, 0)}</td>
                          <td className="num">{money(item.stockValue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              {categoryPage && categoryPage.total > 0 && (
                <div className="table-footer">
                  <span>{t("common.page", { page: categoryPage.page, pages: pageTotal })}</span>
                  <span className="spacer" />
                  <button
                    className="btn ghost sm"
                    aria-label={t("common.previous")}
                    disabled={page <= 1 || isLoading}
                    onClick={() => setPage((current) => current - 1)}
                  >
                    <FontAwesomeIcon icon={Icons.chevronLeft} />
                  </button>
                  <button
                    className="btn ghost sm"
                    aria-label={t("common.next")}
                    disabled={page >= pageTotal || isLoading}
                    onClick={() => setPage((current) => current + 1)}
                  >
                    <FontAwesomeIcon icon={Icons.chevronRight} />
                  </button>
                </div>
              )}
            </section>

            <section className="card categories-value-card">
              <div className="card-head"><h3>{t("categories.valueByCategory")}</h3></div>
              <div className="card-body">
                {overview ? (
                  <DonutChart data={categoryValueBreakdown} size={190} legendMode="percentage" showCenterValue={false} />
                ) : <TableSkeleton rows={3} />}
              </div>
            </section>
          </div>
        </>
      )}

      {catForm.open && (
        <Modal
          title={catForm.id ? t("common.edit") : t("categories.addCategory")}
          onClose={() => setCatForm(emptyCategoryForm())}
          footer={<button className="btn primary" onClick={() => void saveCategory()}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button>}
        >
          <Field label={t("common.name")} required>
            <input className="input" value={catForm.name} onChange={(event) => setCatForm({ ...catForm, name: event.target.value })} autoFocus />
          </Field>
          <Field label={t("categories.parent")}>
            <Select className="select" value={catForm.parentId} onChange={(event) => setCatForm({ ...catForm, parentId: event.target.value })}>
              <option value="">—</option>
              {parentCategories?.filter((category) => category.id !== catForm.id).map((category) => (
                <option key={category.id} value={category.id}>{category.name}</option>
              ))}
            </Select>
          </Field>
        </Modal>
      )}

      {brandsOpen && (
        <Modal
          title={t("categories.brandManagement")}
          onClose={() => setBrandsOpen(false)}
          footer={<button className="btn accent" onClick={() => setBrandForm({ ...emptyBrandForm(), open: true })}><FontAwesomeIcon icon={Icons.add} /> {t("categories.addBrand")}</button>}
        >
          {brands === null ? <TableSkeleton rows={4} /> : brands.length === 0 ? (
            <EmptyState icon="tags" title={t("common.emptyTitle")} />
          ) : (
            <table className="data">
              <thead><tr><th>{t("common.name")}</th><th className="num">{t("common.actions")}</th></tr></thead>
              <tbody>
                {brands.map((brand) => (
                  <tr key={brand.id}>
                    <td>{brand.name}</td>
                    <td className="row-actions">
                      <button
                        className="btn ghost sm icon-only"
                        aria-label={`${t("common.edit")} ${brand.name}`}
                        onClick={() => setBrandForm({ open: true, id: brand.id, name: brand.name, isActive: brand.isActive })}
                      >
                        <FontAwesomeIcon icon={Icons.edit} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Modal>
      )}

      {brandForm.open && (
        <Modal
          title={brandForm.id ? t("common.edit") : t("categories.addBrand")}
          onClose={() => setBrandForm(emptyBrandForm())}
          footer={<button className="btn primary" onClick={() => void saveBrand()}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button>}
        >
          <Field label={t("common.name")} required>
            <input className="input" value={brandForm.name} onChange={(event) => setBrandForm({ ...brandForm, name: event.target.value })} autoFocus />
          </Field>
        </Modal>
      )}

      {deleteCat && (
        <Modal
          title={t("common.delete")}
          onClose={() => setDeleteCat(null)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setDeleteCat(null)}>{t("common.cancel")}</button>
              <button className="btn danger" onClick={async () => {
                try {
                  await api.categoryDelete(session.token!, deleteCat.id);
                  toastSuccess(t("common.deletedOk"));
                  setDeleteCat(null);
                  setParentCategories(null);
                  await load();
                } catch (error) {
                  toastError(t("categories.deleteInUse") + " — " + (error as Error).message);
                }
              }}><FontAwesomeIcon icon={Icons.trash} /> {t("common.delete")}</button>
            </>
          }
        >
          <p>{t("common.confirmDelete", { name: deleteCat.name })}</p>
        </Modal>
      )}
    </>
  );
}

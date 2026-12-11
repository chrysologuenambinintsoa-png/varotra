// Catégories et marques — gestion simple avec suppression protégée.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, Field, Modal, TableSkeleton, toastError, toastSuccess } from "@/components/ui";
import { api, type CategoryRow, type BrandRow } from "@/services/api";
import { useSession } from "@/stores/session";

export function CategoriesModule() {
  const { t } = useTranslation();
  const session = useSession();
  const [categories, setCategories] = useState<CategoryRow[] | null>(null);
  const [brands, setBrands] = useState<BrandRow[] | null>(null);
  const [catForm, setCatForm] = useState<{ open: boolean; id: string | null; name: string; parentId: string; code: string | null; sort: number; isActive: boolean }>({ open: false, id: null, name: "", parentId: "", code: null, sort: 0, isActive: true });
  const [brandForm, setBrandForm] = useState<{ open: boolean; id: string | null; name: string; isActive: boolean }>({ open: false, id: null, name: "", isActive: true });
  const [deleteCat, setDeleteCat] = useState<CategoryRow | null>(null);

  const load = useCallback(async () => {
    setCategories(await api.categoriesList());
    setBrands(await api.brandsList());
  }, []);
  useEffect(() => { void load(); }, [load]);

  const saveCategory = async () => {
    if (!session.token || !catForm.name.trim()) return;
    try {
      await api.categorySave(session.token, {
        id: catForm.id, name: catForm.name.trim(), parentId: catForm.parentId || null,
        code: catForm.code, sort: catForm.sort, isActive: catForm.isActive,
      });
      toastSuccess(t("common.savedOk"));
      setCatForm({ open: false, id: null, name: "", parentId: "", code: null, sort: 0, isActive: true });
      await load();
    } catch (e) {
      toastError((e as Error).message);
    }
  };
  const saveBrand = async () => {
    if (!session.token || !brandForm.name.trim()) return;
    try {
      await api.brandSave(session.token, { id: brandForm.id, name: brandForm.name.trim(), isActive: brandForm.isActive });
      toastSuccess(t("common.savedOk"));
      setBrandForm({ open: false, id: null, name: "", isActive: true });
      await load();
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  return (
    <>
      <div className="page-header">
        <div><h1>{t("categories.title")}</h1></div>
        <span className="spacer" />
        {session.can("products.manage") && (
          <>
            <button className="btn accent" onClick={() => setCatForm({ open: true, id: null, name: "", parentId: "", code: null, sort: 0, isActive: true })}>
              <FontAwesomeIcon icon={Icons.add} /> {t("categories.addCategory")}
            </button>
            <button className="btn ghost" onClick={() => setBrandForm({ open: true, id: null, name: "", isActive: true })}>
              <FontAwesomeIcon icon={Icons.add} /> {t("categories.addBrand")}
            </button>
          </>
        )}
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head"><h3>{t("categories.categories")}</h3><span className="spacer" /><Badge tone="gray">{categories?.length ?? 0}</Badge></div>
          {!categories ? <TableSkeleton rows={5} /> : categories.length === 0 ? <EmptyState icon="categories" title={t("common.emptyTitle")} /> : (
            <table className="data">
              <thead><tr><th>{t("common.name")}</th><th className="num">{t("common.actions")}</th></tr></thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td className="row-actions">
                      {session.can("products.manage") && (
                        <>
                          <button className="btn ghost sm icon-only" onClick={() => setCatForm({ open: true, id: c.id, name: c.name, parentId: c.parentId ?? "", code: c.code, sort: c.sort, isActive: c.isActive })}><FontAwesomeIcon icon={Icons.edit} /></button>
                          <button className="btn ghost sm icon-only" onClick={() => setDeleteCat(c)}><FontAwesomeIcon icon={Icons.trash} /></button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="card">
          <div className="card-head"><h3>{t("categories.brands")}</h3><span className="spacer" /><Badge tone="gray">{brands?.length ?? 0}</Badge></div>
          {!brands ? <TableSkeleton rows={5} /> : brands.length === 0 ? <EmptyState icon="tags" title={t("common.emptyTitle")} /> : (
            <table className="data">
              <thead><tr><th>{t("common.name")}</th><th className="num">{t("common.actions")}</th></tr></thead>
              <tbody>
                {brands.map((b) => (
                  <tr key={b.id}>
                    <td>{b.name}</td>
                    <td className="row-actions">
                      {session.can("products.manage") && (
                        <button className="btn ghost sm icon-only" onClick={() => setBrandForm({ open: true, id: b.id, name: b.name, isActive: b.isActive })}><FontAwesomeIcon icon={Icons.edit} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {catForm.open && (
        <Modal
          title={catForm.id ? t("common.edit") : t("categories.addCategory")}
          onClose={() => setCatForm({ open: false, id: null, name: "", parentId: "", code: null, sort: 0, isActive: true })}
          footer={<button className="btn primary" onClick={() => void saveCategory()}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button>}
        >
          <Field label={t("common.name")} required>
            <input className="input" value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} autoFocus />
          </Field>
          <Field label={t("categories.parent")}>
            <select className="select" value={catForm.parentId} onChange={(e) => setCatForm({ ...catForm, parentId: e.target.value })}>
              <option value="">—</option>
              {categories?.filter((c) => c.id !== catForm.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        </Modal>
      )}

      {brandForm.open && (
        <Modal
          title={brandForm.id ? t("common.edit") : t("categories.addBrand")}
          onClose={() => setBrandForm({ open: false, id: null, name: "", isActive: true })}
          footer={<button className="btn primary" onClick={() => void saveBrand()}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button>}
        >
          <Field label={t("common.name")} required>
            <input className="input" value={brandForm.name} onChange={(e) => setBrandForm({ ...brandForm, name: e.target.value })} autoFocus />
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
                  await load();
                } catch (e) {
                  toastError(t("categories.deleteInUse") + " — " + (e as Error).message);
                }
                setDeleteCat(null);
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

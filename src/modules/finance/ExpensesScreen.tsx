// Dépenses — enregistrement avec écriture comptable automatique, justificatif.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ConfirmDialog, EmptyState, Field, Modal, TableSkeleton, pagesCount, toastError, toastSuccess, toastWarning, type PageData } from "@/components/ui";
import { api, type ExpenseRow } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, parseMoney, todayISO } from "@/services/format";
import { usePeriod, PeriodBar } from "@/components/period";

export function ExpensesModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const period = usePeriod("month");
  const [rows, setRows] = useState<PageData<ExpenseRow> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [categories, setCategories] = useState<Array<{ id: string; name: string; code: string }>>([]);
  const [pageNum, setPageNum] = useState(1);
  const [addOpen, setAddOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ExpenseRow | null>(null);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    try {
      const [list, cats] = await Promise.all([
        api.expensesList({ token: session.token, from: period.from, to: period.to, categoryId: categoryId || undefined, page: pageNum, pageSize: 25 }),
        api.expenseCategoriesList(),
      ]);
      setRows(list);
      setCategories(cats.filter((c) => c.isActive));
      setLoadFailed(false);
    } catch (e) {
      setLoadFailed(true);
      toastError((e as Error).message);
    }
  }, [session.token, period.from, period.to, categoryId, pageNum]);

  useEffect(() => { void load(); }, [load]);

  const total = rows?.items.reduce((s, r) => s + r.amount, 0) ?? 0;
  const pages = rows ? pagesCount(rows.total, rows.pageSize) : 1;

  return (
    <>
      <div className="page-header">
        <div><h1>{t("expenses.title")}</h1><div className="subtitle">{t("expenses.totals")} : <strong>{money(total)}</strong></div></div>
        <span className="spacer" />
        {session.can("expenses.manage") && (
          <button className="btn accent" onClick={() => setAddOpen(true)}><FontAwesomeIcon icon={Icons.add} /> {t("expenses.addExpense")}</button>
        )}
      </div>
      <PeriodBar value={period} onChange={() => setPageNum(1)} />
      <div className="row wrap mb-2">
        <select className="select" style={{ width: 200 }} value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPageNum(1); }}>
          <option value="">{t("common.all")}</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>

      <div className="table-wrap">
        {!rows ? loadFailed ? (
          <EmptyState
            icon="expenses"
            title={t("common.error")}
            action={<button className="btn ghost sm" onClick={() => void load()}>{t("common.refresh")}</button>}
          />
        ) : <TableSkeleton /> : rows.items.length === 0 ? <EmptyState icon="expenses" title={t("common.emptyTitle")} text={t("common.emptyText")} /> : (
          <>
            <table className="data">
              <thead><tr><th>{t("common.date")}</th><th>{t("expenses.category")}</th><th>{t("common.description")}</th><th>{t("expenses.method")}</th><th className="num">{t("common.amount")}</th><th className="num">{t("common.actions")}</th></tr></thead>
              <tbody>
                {rows.items.map((r) => (
                  <tr key={r.id}>
                    <td className="tiny nowrap">{formatDate(r.expenseDate)}</td>
                    <td><Badge tone="amber">{r.categoryName ?? "—"}</Badge></td>
                    <td className="ellipsis" style={{ maxWidth: 220 }}>{r.description ?? "—"}</td>
                    <td className="tiny">{r.methodName ?? "—"}</td>
                    <td className="num"><strong>{money(r.amount)}</strong></td>
                    <td className="row-actions">
                      {r.receiptPath && (
                        <button className="btn ghost sm icon-only" title={t("expenses.justification")} onClick={() => void api.openPath(r.receiptPath!)}><FontAwesomeIcon icon={Icons.pdf} /></button>
                      )}
                      {session.can("expenses.manage") && (
                        <button className="btn ghost sm icon-only" title={t("common.delete")} onClick={() => setDeleteTarget(r)}><FontAwesomeIcon icon={Icons.trash} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="table-footer">
              <span>{t("common.page", { page: rows.page, pages })}</span>
              <span className="spacer" />
              <button className="btn ghost sm" disabled={rows.page <= 1} onClick={() => setPageNum((n) => n - 1)}><FontAwesomeIcon icon={Icons.chevronLeft} /></button>
              <button className="btn ghost sm" disabled={rows.page >= pages} onClick={() => setPageNum((n) => n + 1)}><FontAwesomeIcon icon={Icons.chevronRight} /></button>
            </div>
          </>
        )}
      </div>

      {addOpen && (
        <AddExpenseModal categories={categories} onClose={() => setAddOpen(false)} onDone={() => { setAddOpen(false); void load(); }} />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title={t("common.delete")}
          message={`${t("common.confirmDelete", { name: deleteTarget.description ?? deleteTarget.expenseDate })} ${t("expenses.deleteReverses")}`}
          danger
          onConfirm={async () => {
            try {
              await api.expenseDelete(session.token!, deleteTarget.id);
              toastSuccess(t("common.deletedOk"));
              setDeleteTarget(null);
              await load();
            } catch (e) { toastError((e as Error).message); setDeleteTarget(null); }
          }}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </>
  );
}

function AddExpenseModal(props: { categories: Array<{ id: string; name: string; code: string }>; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [date, setDate] = useState(todayISO());
  const [categoryId, setCategoryId] = useState(props.categories[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [methodId, setMethodId] = useState("s_p_cash");
  const [description, setDescription] = useState("");
  const [receiptPath, setReceiptPath] = useState("");
  const [modes, setModes] = useState<Array<{ id: string; name: string; isActive: boolean }>>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => setModes(await api.paymentModesList()))();
  }, []);

  const pickReceipt = async () => {
    const path = await open({ multiple: false, filters: [{ name: "Justificatif", extensions: ["pdf", "png", "jpg", "jpeg"] }] });
    if (!path) return;
    try {
      setReceiptPath(await api.importFile(path as string, "receipt"));
    } catch (e) { toastError((e as Error).message); }
  };

  return (
    <Modal
      title={t("expenses.addExpense")}
      onClose={props.onClose}
      footer={<button className="btn primary" disabled={busy} onClick={async () => {
        if (!session.token) return;
        const amt = parseMoney(amount, app.mainCurrency?.decimals ?? 0);
        if (!amt || amt <= 0 || !description.trim()) { toastWarning(t("common.required")); return; }
        setBusy(true);
        try {
          await api.expenseAdd(session.token, {
            categoryId: categoryId || null, expenseDate: date, amount: amt,
            methodId, description: description.trim(), receiptPath: receiptPath || null,
          });
          toastSuccess(t("common.savedOk"));
          props.onDone();
        } catch (e) { toastError((e as Error).message); } finally { setBusy(false); }
      }}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button>}
    >
      <div className="form-grid">
        <Field label={t("common.date")} required>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label={t("expenses.category")} required>
          <select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            {props.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label={t("common.amount")} required>
          <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" autoFocus />
        </Field>
        <Field label={t("expenses.method")} required>
          <select className="select" value={methodId} onChange={(e) => setMethodId(e.target.value)}>
            {modes.filter((m) => m.isActive).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </Field>
        <Field label={t("common.description")} required className="full">
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label={t("expenses.justification")} className="full">
          <div className="row">
            <button className="btn ghost sm" onClick={() => void pickReceipt()}><FontAwesomeIcon icon={Icons.pdf} /> {t("common.import")}</button>
            {receiptPath && <Badge tone="green">{t("common.ok")}</Badge>}
          </div>
        </Field>
      </div>
    </Modal>
  );
}

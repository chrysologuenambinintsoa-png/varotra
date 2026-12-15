import { Select } from "@/components/Select";
// Dépenses — enregistrement avec écriture comptable automatique, justificatif.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ConfirmDialog, EmptyState, Field, Modal, TableSkeleton, pagesCount, toastError, toastSuccess, toastWarning, type PageData } from "@/components/ui";
import { BarChart, DonutChart, type NamedValue, type Point } from "@/components/charts";
import { api, type ExpenseAnalytics, type ExpenseCategoryOption, type ExpenseRow } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, parseMoney, todayISO, type PeriodPreset } from "@/services/format";
import { usePeriod } from "@/components/period";

const EXPENSE_CHART_COLORS = ["#2f86c6", "#36b89a", "#ef9a3c", "#e5b94a", "#8f6fd6", "#e5604f", "#b5bd44"];

export function ExpensesModule() {
  const { t, i18n } = useTranslation();
  const session = useSession();
  const app = useApp();
  const period = usePeriod("month");
  const [rows, setRows] = useState<PageData<ExpenseRow> | null>(null);
  const [analytics, setAnalytics] = useState<ExpenseAnalytics | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [categories, setCategories] = useState<ExpenseCategoryOption[]>([]);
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
      const [list, cats, summary] = await Promise.all([
        api.expensesList({ token: session.token, from: period.from, to: period.to, categoryId: categoryId || undefined, page: pageNum, pageSize: 25 }),
        api.expenseCategoriesList(),
        api.expenseAnalytics({ token: session.token, from: period.from, to: period.to }),
      ]);
      setRows(list);
      setAnalytics(summary);
      setCategories(cats);
      setLoadFailed(false);
    } catch (e) {
      setLoadFailed(true);
      toastError((e as Error).message);
    }
  }, [session.token, period.from, period.to, categoryId, pageNum]);

  useEffect(() => { void load(); }, [load]);

  const pages = rows ? pagesCount(rows.total, rows.pageSize) : 1;
  const expenseBreakdown: NamedValue[] = (analytics?.categories ?? []).map(({ name, value }, index) => ({
    name,
    value,
    color: EXPENSE_CHART_COLORS[index % EXPENSE_CHART_COLORS.length],
  }));
  const shortDateFormat = useMemo(() => new Intl.DateTimeFormat(i18n.language, { day: "2-digit", month: "2-digit" }), [i18n.language]);
  const periodOptions: Array<{ value: PeriodPreset; label: string }> = [
    { value: "today", label: t("common.today") },
    { value: "yesterday", label: t("common.yesterday") },
    { value: "week", label: t("common.thisWeek") },
    { value: "month", label: t("common.thisMonth") },
    { value: "year", label: t("common.thisYear") },
    { value: "custom", label: t("common.customPeriod") },
  ];
  const monthlyData = useMemo(() => {
    const amounts = new Map((analytics?.monthly ?? []).map(({ month, value }) => [month, value]));
    const points: Point[] = [];
    const cursor = new Date(`${period.to.slice(0, 4)}-01-01T12:00:00`);
    const end = new Date(`${period.to}T12:00:00`);
    cursor.setDate(1);
    end.setDate(1);
    while (cursor <= end && points.length < 36) {
      const month = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
      points.push({
        label: new Intl.DateTimeFormat(i18n.language, { month: "short" }).format(cursor),
        value: amounts.get(month) ?? 0,
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return points;
  }, [analytics?.monthly, period.from, period.to, i18n.language]);
  const metricItems = useMemo<Array<{ label: string; value: string; detail: string; trend?: "neutral" | "increase" | "decrease" }>>(() => {
    const categories = analytics?.categories ?? [];
    const extras = [
      { label: t("expenses.expenseCount"), value: analytics ? String(analytics.count) : "—", detail: "" },
      { label: t("expenses.justification"), value: analytics ? String(analytics.receiptCount) : "—", detail: "" },
      { label: t("expenses.categoryCount"), value: analytics ? String(analytics.categories.length) : "—", detail: "" },
    ];
    const categoryMetrics = categories.slice(0, 3).map((category) => ({
      label: category.name,
      value: money(category.value),
      detail: "",
    }));
    const total = analytics?.total ?? 0;
    const previous = analytics?.previousTotal ?? 0;
    const change = previous > 0 ? ((total - previous) / previous) * 100 : null;
    const comparison = !analytics
      ? ""
      : change === null
      ? t("expenses.noPreviousPeriod")
      : `${change > 0 ? "▲" : change < 0 ? "▼" : "•"} ${new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 }).format(Math.abs(change))} % ${t("expenses.previousPeriod")}`;
    return [
      {
        label: period.preset === "month" ? t("expenses.monthTotal") : t("expenses.totals"),
        value: analytics ? money(total) : "—",
        detail: comparison,
        trend: change === null ? "neutral" : change > 0 ? "increase" : change < 0 ? "decrease" : "neutral",
      },
      ...categoryMetrics,
      ...extras.slice(0, Math.max(0, 3 - categoryMetrics.length)),
    ];
  }, [analytics, i18n.language, money, period.preset, t]);

  return (
    <>
      <div className="expenses-metrics">
        {metricItems.map((item, index) => (
          <section className="expenses-metric card" key={`${item.label}-${index}`}>
            <h3>{item.label}</h3>
            <strong>{item.value}</strong>
            {item.detail && <span className={index === 0 ? `expenses-trend is-${item.trend}` : "expenses-metric-detail"}>{item.detail}</span>}
          </section>
        ))}
      </div>
      <div className="expenses-toolbar">
        <div className="expenses-filters">
          <Select
            className="select"
            style={{ width: 180 }}
            value={period.preset}
            aria-label={t("expenses.period")}
            onChange={(e) => {
              const next = periodOptions.find((option) => option.value === e.target.value);
              if (!next) return;
              if (next.value === "custom") period.apply("custom", period.from, period.to);
              else period.apply(next.value);
              setPageNum(1);
            }}
          >
            {periodOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
          <Select
            className="select"
            style={{ width: 220 }}
            value={categoryId}
            aria-label={t("expenses.category")}
            onChange={(e) => { setCategoryId(e.target.value); setPageNum(1); }}
          >
          <option value="">{t("common.all")}</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          {period.preset === "custom" && (
            <div className="expenses-date-range">
              <input className="input" type="date" aria-label={t("common.from")} value={period.from} onChange={(e) => period.apply("custom", e.target.value, period.to)} />
              <span aria-hidden="true">–</span>
              <input className="input" type="date" aria-label={t("common.to")} value={period.to} onChange={(e) => period.apply("custom", period.from, e.target.value)} />
            </div>
          )}
        </div>
        <span className="spacer" />
        {session.can("expenses.manage") && (
          <button className="btn accent" onClick={() => setAddOpen(true)}><FontAwesomeIcon icon={Icons.add} /> {t("expenses.addExpense")}</button>
        )}
      </div>
      <div className="expenses-dashboard-grid">
        <section className="card">
          <div className="card-head"><h3>{t("expenses.recentExpenses")}</h3></div>
          {analytics ? analytics.recent.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>{t("common.date")}</th><th>{t("expenses.label")}</th><th>{t("expenses.category")}</th><th className="num">{t("common.amount")}</th></tr></thead>
                <tbody>{analytics.recent.map((row) => (
                  <tr key={row.id}>
                    <td className="tiny nowrap">{shortDateFormat.format(new Date(`${row.expenseDate}T12:00:00`))}</td>
                    <td>{row.description ?? "—"}</td>
                    <td>{row.categoryName ?? "—"}</td>
                    <td className="num"><strong>{money(row.amount)}</strong></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <div className="card-body"><EmptyState icon="expenses" title={t("common.emptyTitle")} text={t("common.emptyText")} /></div> : <div className="expenses-recent-loading" aria-hidden="true" />}
        </section>
        <section className="card">
          <div className="card-head"><h3>{t("expenses.category")}</h3></div>
          <div className="card-body"><DonutChart data={expenseBreakdown} formatValue={money} legendMode="percentage" showCenterValue={false} size={180} /></div>
        </section>
        <section className="card expenses-monthly-card">
          <div className="card-head"><h3>{t("expenses.monthlyTrend")}</h3></div>
          <div className="card-body"><BarChart data={monthlyData} height={210} formatValue={money} color="#e5604f" /></div>
        </section>
      </div>

      <section className="card expenses-records-card">
        <div className="card-head">
          <h3>{t("expenses.expenseRecords")}</h3>
          <span className="spacer" />
          <span className="tiny muted">{t("common.page", { page: rows?.page ?? 1, pages })}</span>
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
      </section>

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

function AddExpenseModal(props: { categories: ExpenseCategoryOption[]; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [date, setDate] = useState(todayISO());
  const [categoryId, setCategoryId] = useState(props.categories[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [methodId, setMethodId] = useState("");
  const [description, setDescription] = useState("");
  const [receiptPath, setReceiptPath] = useState("");
  const [modes, setModes] = useState<Array<{ id: string; name: string; isActive: boolean }>>([]);
  const [modesLoading, setModesLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api.paymentModesList()
      .then((rows) => { if (active) setModes(rows.filter((mode) => mode.isActive)); })
      .catch((error) => { if (active) toastError((error as Error).message); })
      .finally(() => { if (active) setModesLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!props.categories.some((category) => category.id === categoryId)) {
      setCategoryId(props.categories[0]?.id ?? "");
    }
  }, [categoryId, props.categories]);

  useEffect(() => {
    if (!modes.some((mode) => mode.id === methodId)) {
      setMethodId(modes.find((mode) => mode.id === "s_p_cash")?.id ?? modes[0]?.id ?? "");
    }
  }, [methodId, modes]);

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
      className="expense-modal"
      overlayClassName="expenses-modal-overlay"
      footer={<button className="btn primary" disabled={busy || !categoryId || !methodId} onClick={async () => {
        if (!session.token) return;
        const amt = parseMoney(amount, app.mainCurrency?.decimals ?? 0);
        if (!amt || amt <= 0 || !description.trim() || !categoryId || !methodId) { toastWarning(t("common.required")); return; }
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
          <Select className="select" menuClassName="expenses-select-menu" value={categoryId} disabled={!props.categories.length} onChange={(e) => setCategoryId(e.target.value)}>
            {props.categories.length
              ? props.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)
              : <option value="" disabled>{t("expenses.noCategories")}</option>}
          </Select>
        </Field>
        <Field label={t("common.amount")} required>
          <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" autoFocus />
        </Field>
        <Field label={t("expenses.method")} required>
          <Select className="select" menuClassName="expenses-select-menu" value={methodId} disabled={modesLoading || !modes.length} onChange={(e) => setMethodId(e.target.value)}>
            {modes.length
              ? modes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)
              : <option value="" disabled>{modesLoading ? t("expenses.loadingMethods") : t("expenses.noPaymentMethods")}</option>}
          </Select>
        </Field>
        <Field label={t("common.description")} required className="full">
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label={t("expenses.justification")} className="full">
          <div className="expenses-receipt-picker">
            <button className="btn ghost sm" onClick={() => void pickReceipt()}><FontAwesomeIcon icon={Icons.pdf} /> {t("common.import")}</button>
            {receiptPath && <Badge tone="green">{receiptPath.split(/[\\/]/).pop() || t("common.ok")}</Badge>}
          </div>
        </Field>
      </div>
    </Modal>
  );
}

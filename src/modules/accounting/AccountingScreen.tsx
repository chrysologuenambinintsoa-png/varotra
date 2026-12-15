import { Select } from "@/components/Select";
// Comptabilité — journaux, écritures (auto + manuelles), balance, grand livre,
// résultat, TVA, clôtures de période. Les écritures auto portent leur origine.
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ConfirmDialog, EmptyState, Field, Modal, OverviewMetrics, Spinner, pagesCount, toastError, toastSuccess, type PageData } from "@/components/ui";
import { DonutChart, GroupedBarChart, type NamedValue, type Point } from "@/components/charts";
import { api, type AccountRow, type JournalRow, type EntryRow } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, formatMonthLabel, parseMoney, todayISO } from "@/services/format";
import { usePeriod, PeriodBar } from "@/components/period";
import { printPdfWindow } from "@/services/printing";

type Tab = "overview" | "entries" | "accounts" | "journals" | "trial" | "ledger" | "income" | "vat" | "periods";
type TrialRow = { accountCode: string; accountName: string; accType: string; debit: number; credit: number; balance: number };
type AccountingOverview = {
  trial: TrialRow[];
  position: TrialRow[];
  entries: EntryRow[];
  income: { revenues: number; expenses: number; result: number };
  vat: { collected: number; recoverable: number; due: number };
  monthly: Array<Point & { secondaryValue: number }>;
  expenseBreakdown: NamedValue[];
};
const ACCOUNTING_PALETTE = ["#2f86c6", "#36b89a", "#ef9a3c", "#e5b94a", "#8f6fd6"];

export function AccountingModule() {
  const { t, i18n } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [tab, setTab] = useState<Tab>("overview");
  const period = usePeriod("year");
  const loadRequest = useRef(0);
  const [overview, setOverview] = useState<AccountingOverview | null>(null);
  const [entries, setEntries] = useState<PageData<EntryRow> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [journalId, setJournalId] = useState("");
  const [journals, setJournals] = useState<JournalRow[]>([]);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [trial, setTrial] = useState<TrialRow[] | null>(null);
  const [ledgerAccount, setLedgerAccount] = useState("571");
  const [ledgerRows, setLedgerRows] = useState<Array<{ date: string; entryNo: string; reference: string | null; label: string | null; debit: number; credit: number; balance: number }> | null>(null);
  const [income, setIncome] = useState<{ revenues: number; expenses: number; result: number } | null>(null);
  const [vat, setVat] = useState<{ collected: number; recoverable: number; due: number } | null>(null);
  const [periods, setPeriods] = useState<Array<{ year: number; startDate: string; endDate: string; status: string; closedAt: string | null }> | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [manualOpen, setManualOpen] = useState(false);
  const [closeYear, setCloseYear] = useState<number | null>(null);
  const [detailEntry, setDetailEntry] = useState<EntryRow | null>(null);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const loadBase = useCallback(async () => {
    if (!session.token) return;
    try {
      const [js, as] = await Promise.all([api.accountingJournals(session.token), api.accountingAccounts(session.token)]);
      setJournals(js);
      setAccounts(as.filter((a) => a.isActive));
    } catch (e) {
      toastError((e as Error).message);
    }
  }, [session.token]);
  useEffect(() => { void loadBase(); }, [loadBase]);

  const loadOverview = useCallback(async (): Promise<AccountingOverview | null> => {
    if (!session.token) return null;
    const rangeStart = new Date(`${period.from}T00:00:00Z`);
    const rangeEnd = new Date(`${period.to}T00:00:00Z`);
    const months: Array<{ from: string; to: string; label: string }> = [];
    for (let cursor = new Date(Date.UTC(rangeStart.getUTCFullYear(), rangeStart.getUTCMonth(), 1));
      cursor <= rangeEnd;
      cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))) {
      const monthStart = cursor.toISOString().slice(0, 10);
      const monthEnd = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
      const from = monthStart < period.from ? period.from : monthStart;
      const to = monthEnd > period.to ? period.to : monthEnd;
      months.push({ from, to, label: formatMonthLabel(monthStart, i18n.language) });
    }
    const [trial, position, income, vat, entryPage, monthlyResults] = await Promise.all([
      api.trialBalance(session.token, period.from, period.to),
      api.accountingPosition(session.token, period.to),
      api.incomeStatement(session.token, period.from, period.to),
      api.vatReport(session.token, period.from, period.to),
      api.entriesList({ token: session.token, from: period.from, to: period.to, page: 1, pageSize: 10 }),
      Promise.all(months.map((month) => api.incomeStatement(session.token!, month.from, month.to))),
    ]);
    const expenseBreakdown = trial
      .filter((row) => row.accType === "expense" && row.debit > row.credit)
      .map((row, index) => ({ name: row.accountName, value: row.debit - row.credit, color: ACCOUNTING_PALETTE[index % ACCOUNTING_PALETTE.length] }))
      .sort((a, b) => b.value - a.value);
    return {
      trial,
      position,
      entries: entryPage.items,
      income,
      vat,
      monthly: months.map((month, index) => ({
        label: month.label,
        value: monthlyResults[index].revenues,
        secondaryValue: monthlyResults[index].expenses,
      })),
      expenseBreakdown,
    };
  }, [session.token, period.from, period.to, i18n.language]);

  const loadTab = useCallback(async () => {
    if (!session.token) return;
    const requestId = ++loadRequest.current;
    try {
      if (tab === "overview") {
        const nextOverview = await loadOverview();
        if (nextOverview && requestId === loadRequest.current) setOverview(nextOverview);
      } else if (tab === "entries") {
        const nextEntries = await api.entriesList({ token: session.token, from: period.from, to: period.to, journalId: journalId || undefined, page: pageNum, pageSize: 25 });
        if (requestId === loadRequest.current) setEntries(nextEntries);
      } else if (tab === "trial") {
        const nextTrial = await api.trialBalance(session.token, period.from, period.to);
        if (requestId === loadRequest.current) setTrial(nextTrial);
      } else if (tab === "ledger") {
        const nextLedger = await api.ledger(session.token, ledgerAccount, period.from, period.to);
        if (requestId === loadRequest.current) setLedgerRows(nextLedger);
      } else if (tab === "income") {
        const nextIncome = await api.incomeStatement(session.token, period.from, period.to);
        if (requestId === loadRequest.current) setIncome(nextIncome);
      } else if (tab === "vat") {
        const nextVat = await api.vatReport(session.token, period.from, period.to);
        if (requestId === loadRequest.current) setVat(nextVat);
      } else if (tab === "periods") {
        const nextPeriods = await api.periodsList(session.token);
        if (requestId === loadRequest.current) setPeriods(nextPeriods);
      }
      if (requestId !== loadRequest.current) return;
      setLoadFailed(false);
    } catch (e) {
      if (requestId !== loadRequest.current) return;
      setLoadFailed(true);
      toastError((e as Error).message);
    }
  }, [session.token, tab, period.from, period.to, journalId, pageNum, ledgerAccount, loadOverview]);

  useEffect(() => { void loadTab(); }, [loadTab]);

  const exportReportPdf = async (title: string, columns: string[], rows: string[][]) => {
    try {
      const b64 = await api.reportPdf(session.token!, title, `${period.from} → ${period.to}`, columns, rows);
      await printPdfWindow(b64, title);
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const pages = entries ? pagesCount(entries.total, entries.pageSize) : 1;
  const treasury = overview?.position
    .filter((row) => row.accountCode.startsWith("52") || row.accountCode.startsWith("57"))
    .reduce((sum, row) => sum + row.balance, 0) ?? 0;
  const receivables = overview?.position
    .filter((row) => row.accountCode.startsWith("411"))
    .reduce((sum, row) => sum + Math.max(0, row.balance), 0) ?? 0;
  const payables = overview?.position
    .filter((row) => row.accountCode.startsWith("401"))
    .reduce((sum, row) => sum + Math.max(0, -row.balance), 0) ?? 0;
  const journalLines = (overview?.entries ?? [])
    .flatMap((entry) => entry.lines.map((line) => ({ entry, line })))
    .slice(0, 6);
  const loadErrorState = (
    <EmptyState
      icon="accounting"
      title={t("common.error")}
      action={<button className="btn ghost sm" onClick={() => void loadTab()}>{t("common.refresh")}</button>}
    />
  );
  const loadingState = (
    <div className="accounting-loading-state" role="status" aria-busy="true">
      <Spinner lg />
    </div>
  );

  return (
    <>
      <div className="accounting-period-toolbar">
        <PeriodBar value={period} onChange={() => setPageNum(1)} />
        {session.can("accounting.manage") && (
          <button className="btn accent accounting-toolbar-action" onClick={() => setManualOpen(true)}><FontAwesomeIcon icon={Icons.add} /> {t("accounting.newEntry")}</button>
        )}
      </div>

      <div className="tabs accounting-subnav">
        {([
          ["overview", "accounting.overview"], ["entries", "accounting.entries"], ["trial", "accounting.trialBalance"], ["ledger", "accounting.ledger"],
          ["income", "accounting.incomeStatement"], ["vat", "accounting.vatReport"], ["accounts", "accounting.accounts"],
          ["journals", "accounting.journals"], ["periods", "accounting.periods"],
        ] as const).map(([key, label]) => (
          <button key={key} className={`tab ${tab === key ? "active" : ""}`} onClick={() => { setTab(key); setPageNum(1); }}>{t(label)}</button>
        ))}
      </div>

      <div className="accounting-tab-content">
      {tab === "entries" && entries && (
        <OverviewMetrics items={[
          { label: t("accounting.entries"), value: String(entries.total), icon: "accounting", tone: "icon-navy" },
          { label: t("common.total"), value: money(entries.items.reduce((sum, entry) => sum + entry.amount, 0)), icon: "moneyBills", tone: "icon-green", detail: t("common.page", { page: entries.page, pages }) },
          { label: t("accounting.validated"), value: String(entries.items.filter((entry) => entry.status === "validated").length), icon: "check", tone: "icon-orange", detail: t("common.page", { page: entries.page, pages }) },
          { label: t("accounting.journals"), value: String(journals.length), icon: "accounting", tone: "icon-navy" },
        ]} />
      )}
      {tab === "trial" && trial && (
        <OverviewMetrics items={[
          { label: t("accounting.accounts"), value: String(trial.length), icon: "accounting", tone: "icon-navy" },
          { label: t("accounting.debit"), value: money(trial.reduce((sum, row) => sum + row.debit, 0)), icon: "moneyBills", tone: "icon-green" },
          { label: t("accounting.credit"), value: money(trial.reduce((sum, row) => sum + row.credit, 0)), icon: "moneyBills", tone: "icon-orange" },
        ]} />
      )}
      {tab === "ledger" && ledgerRows && (
        <OverviewMetrics items={[
          { label: t("accounting.entries"), value: String(ledgerRows.length), icon: "accounting", tone: "icon-navy" },
          { label: t("accounting.debit"), value: money(ledgerRows.reduce((sum, row) => sum + row.debit, 0)), icon: "moneyBills", tone: "icon-green" },
          { label: t("accounting.balance"), value: money(Math.abs(ledgerRows[ledgerRows.length - 1]?.balance ?? 0)), icon: "moneyBills", tone: "icon-orange" },
        ]} />
      )}
      {tab === "income" && income && (
        <OverviewMetrics items={[
          { label: t("reports.revenue"), value: money(income.revenues), icon: "sales", tone: "icon-green" },
          { label: t("expenses.title"), value: money(income.expenses), icon: "expenses", tone: "icon-orange" },
          { label: t("dashboard.grossProfit"), value: money(income.result), icon: "chartPie", tone: income.result >= 0 ? "icon-green" : "icon-red" },
        ]} />
      )}
      {tab === "vat" && vat && (
        <OverviewMetrics items={[
          { label: t("accounting.vatCollected"), value: money(vat.collected), icon: "moneyBills", tone: "icon-green" },
          { label: t("accounting.vatDeductible"), value: money(vat.recoverable), icon: "moneyBills", tone: "icon-orange" },
          { label: t("accounting.vatPayable"), value: money(vat.due), icon: "moneyBills", tone: "icon-navy" },
        ]} />
      )}
      {tab === "accounts" && (
        <OverviewMetrics items={[
          { label: t("accounting.accounts"), value: String(accounts.length), icon: "accounting", tone: "icon-navy" },
        ]} />
      )}
      {tab === "journals" && (
        <OverviewMetrics items={[
          { label: t("accounting.journals"), value: String(journals.length), icon: "accounting", tone: "icon-navy" },
        ]} />
      )}
      {tab === "periods" && periods && (
        <OverviewMetrics items={[
          { label: t("accounting.periods"), value: String(periods.length), icon: "calendar", tone: "icon-navy" },
          { label: t("common.status"), value: String(periods.filter((item) => item.status === "open").length), icon: "unlock", tone: "icon-green" },
          { label: t("accounting.periodStatus.closed"), value: String(periods.filter((item) => item.status !== "open").length), icon: "lock", tone: "icon-orange" },
        ]} />
      )}

      {tab === "overview" && overview && (
        <div className="accounting-overview-metrics">
          <OverviewMetrics items={[
            { label: t("accounting.treasury"), value: money(treasury), icon: "moneyBills", tone: "icon-green", detail: t("accounting.bankAndCash") },
            { label: t("accounting.customerReceivables"), value: money(receivables), icon: "customers", tone: "icon-navy", detail: t("accounting.accountPrefix", { code: "411" }) },
            { label: t("accounting.supplierPayables"), value: money(payables), icon: "suppliers", tone: "icon-red", detail: t("accounting.accountPrefix", { code: "401" }) },
            { label: t("accounting.netIncome"), value: money(overview.income.result), icon: "chartPie", tone: overview.income.result >= 0 ? "icon-green" : "icon-red", detail: period.to.slice(0, 4) },
          ]} />
        </div>
      )}

      {tab === "overview" && (
        !overview ? loadFailed ? loadErrorState : loadingState : (
          <div className="accounting-overview">
            <div className="accounting-overview-primary">
              <section className="card">
                <div className="card-head"><h3>{t("accounting.journalOverview")}</h3></div>
                <div className="card-body">
                  {journalLines.length === 0 ? (
                    <EmptyState icon="accounting" title={t("common.emptyTitle")} />
                  ) : (
                    <div className="table-wrap accounting-overview-table">
                      <table className="data">
                        <thead><tr>
                          <th>{t("common.date")}</th>
                          <th>{t("accounting.reference")}</th>
                          <th>{t("accounting.memo")}</th>
                          <th>{t("accounting.accountCode")}</th>
                          <th className="num">{t("accounting.debit")}</th>
                          <th className="num">{t("accounting.credit")}</th>
                        </tr></thead>
                        <tbody>
                          {journalLines.map(({ entry, line }, index) => (
                            <tr key={`${entry.id}-${line.accountCode}-${index}`} onClick={() => setDetailEntry(entry)} className="accounting-overview-entry">
                              <td className="tiny nowrap">{formatDate(entry.entryDate)}</td>
                              <td className="mono tiny">{entry.reference ?? entry.entryNo}</td>
                              <td className="ellipsis" title={line.label ?? entry.memo ?? ""}>{line.label || entry.memo || "—"}</td>
                              <td>{line.accountCode}{line.accountName ? ` ${line.accountName}` : ""}</td>
                              <td className="num">{line.debit ? money(line.debit) : "—"}</td>
                              <td className="num">{line.credit ? money(line.credit) : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>
              <section className="card">
                <div className="card-head"><h3>{t("accounting.expensesByAccount")}</h3></div>
                <div className="card-body">
                  <DonutChart
                    data={overview.expenseBreakdown}
                    size={150}
                    legendMode="percentage"
                    showCenterValue={false}
                  />
                </div>
              </section>
            </div>

            <div className="accounting-overview-secondary">
              <section className="card">
                <div className="card-head"><h3>{t("accounting.incomeAndExpenses")}</h3></div>
                <div className="card-body">
                  <GroupedBarChart
                    data={overview.monthly}
                    firstLabel={t("accounting.income")}
                    secondLabel={t("accounting.expenses")}
                    formatValue={money}
                    height={190}
                  />
                </div>
              </section>
              <section className="card accounting-vat-card">
                <div className="card-head"><h3>{t("accounting.vatForPeriod")}</h3></div>
                <div className="card-body">
                  <div className="accounting-vat-row"><span>{t("accounting.vatCollected")}</span><strong>{money(overview.vat.collected)}</strong></div>
                  <div className="accounting-vat-row"><span>{t("accounting.vatDeductible")}</span><strong>{money(overview.vat.recoverable)}</strong></div>
                  <div className="accounting-vat-row payable"><span>{t("accounting.vatPayable")}</span><strong>{money(overview.vat.due)}</strong></div>
                  <div className="accounting-vat-period">{period.from} → {period.to}</div>
                </div>
              </section>
            </div>

            <section className="card">
              <div className="card-head"><h3>{t("accounting.trialBalance")}</h3></div>
              <div className="card-body">
                {overview.trial.length === 0 ? (
                  <EmptyState icon="accounting" title={t("common.emptyTitle")} />
                ) : (
                  <div className="table-wrap accounting-overview-table">
                    <table className="data">
                      <thead><tr>
                        <th>{t("accounting.accountCode")}</th>
                        <th>{t("common.name")}</th>
                        <th className="num">{t("accounting.debit")}</th>
                        <th className="num">{t("accounting.credit")}</th>
                        <th className="num">{t("accounting.balance")}</th>
                      </tr></thead>
                      <tbody>
                        {overview.trial.slice(0, 8).map((row) => (
                          <tr key={row.accountCode}>
                            <td className="mono tiny">{row.accountCode}</td>
                            <td>{row.accountName}</td>
                            <td className="num">{row.debit ? money(row.debit) : "—"}</td>
                            <td className="num">{row.credit ? money(row.credit) : "—"}</td>
                            <td className="num">
                              <strong>{money(Math.abs(row.balance))}</strong>{" "}
                              <span className="tiny muted">{row.balance >= 0 ? t("accounting.soldDebit") : t("accounting.soldCredit")}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          </div>
        )
      )}

      {tab === "entries" && (
        <>
          <div className="accounting-filter-row">
            <Select className="select" style={{ width: 220 }} value={journalId} onChange={(e) => { setJournalId(e.target.value); setPageNum(1); }}>
              <option value="">{t("common.all")}</option>
              {journals.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
            </Select>
          </div>
          <div className="table-wrap accounting-entries-table">
            {!entries ? loadFailed ? loadErrorState : loadingState : entries.items.length === 0 ? <EmptyState icon="accounting" title={t("common.emptyTitle")} /> : (
              <>
                <table className="data">
                  <thead><tr><th>{t("accounting.entryNo")}</th><th>{t("common.date")}</th><th>{t("accounting.journal")}</th><th>{t("accounting.memo")}</th><th>{t("accounting.origin")}</th><th className="num">{t("common.amount")}</th><th>{t("common.status")}</th></tr></thead>
                  <tbody>
                    {entries.items.map((e) => (
                      <tr key={e.id} className="accounting-entry-row" onClick={() => setDetailEntry(e)}>
                        <td className="mono tiny">{e.entryNo}</td>
                        <td className="tiny nowrap">{formatDate(e.entryDate)}</td>
                        <td className="tiny">{e.journalCode}</td>
                        <td className="ellipsis" style={{ maxWidth: 220 }}>{e.memo ?? e.reference ?? "—"}</td>
                        <td><Badge tone="gray">{e.originType}</Badge></td>
                        <td className="num">{money(e.amount)}</td>
                        <td><Badge tone={e.status === "validated" ? "green" : e.status === "reversed" ? "amber" : "gray"}>{t(`accounting.${e.status}`)}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="table-footer">
                  <span>{t("common.page", { page: entries.page, pages })}</span>
                  <span className="spacer" />
                  <button className="btn ghost sm" disabled={entries.page <= 1} onClick={() => setPageNum((n) => n - 1)}><FontAwesomeIcon icon={Icons.chevronLeft} /></button>
                  <button className="btn ghost sm" disabled={entries.page >= pages} onClick={() => setPageNum((n) => n + 1)}><FontAwesomeIcon icon={Icons.chevronRight} /></button>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {tab === "trial" && (
        !trial ? loadFailed ? loadErrorState : loadingState : (
          <div className="table-wrap accounting-trial-table">
            <table className="data">
              <thead><tr><th>{t("accounting.accountCode")}</th><th>{t("common.name")}</th><th className="num">{t("accounting.debit")}</th><th className="num">{t("accounting.credit")}</th><th className="num">{t("accounting.balance")}</th></tr></thead>
              <tbody>
                {trial.map((r) => (
                  <tr key={r.accountCode}>
                    <td className="mono tiny">{r.accountCode}</td>
                    <td>{r.accountName}</td>
                    <td className="num">{r.debit ? money(r.debit) : "—"}</td>
                    <td className="num">{r.credit ? money(r.credit) : "—"}</td>
                    <td className="num"><strong>{money(Math.abs(r.balance))}</strong> <span className="tiny muted">{r.balance >= 0 ? t("accounting.soldDebit") : t("accounting.soldCredit")}</span></td>
                  </tr>
                ))}
                <tr className="accounting-table-total">
                  <td colSpan={2}>{t("common.total")}</td>
                  <td className="num">{money(trial.reduce((s, r) => s + r.debit, 0))}</td>
                  <td className="num">{money(trial.reduce((s, r) => s + r.credit, 0))}</td>
                  <td />
                </tr>
              </tbody>
            </table>
            <div className="table-footer">
              <button className="btn ghost sm" onClick={() => void exportReportPdf(t("accounting.trialBalance"), [t("accounting.accountCode"), t("common.name"), t("accounting.debit"), t("accounting.credit")], trial.map((r) => [r.accountCode, r.accountName, String(r.debit), String(r.credit)]))}>
                <FontAwesomeIcon icon={Icons.pdf} /> {t("common.exportPdf")}
              </button>
            </div>
          </div>
        )
      )}

      {tab === "ledger" && (
        <>
          <div className="accounting-filter-row">
            <Select className="select" style={{ width: 260 }} value={ledgerAccount} onChange={(e) => setLedgerAccount(e.target.value)}>
              {accounts.map((a) => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
            </Select>
          </div>
          {!ledgerRows ? loadFailed ? loadErrorState : loadingState : ledgerRows.length === 0 ? <EmptyState icon="accounting" title={t("common.emptyTitle")} /> : (
            <div className="table-wrap accounting-ledger-table">
              <table className="data">
                <thead><tr><th>{t("common.date")}</th><th>{t("accounting.entryNo")}</th><th>{t("accounting.memo")}</th><th className="num">{t("accounting.debit")}</th><th className="num">{t("accounting.credit")}</th><th className="num">{t("accounting.balance")}</th></tr></thead>
                <tbody>
                  {ledgerRows.map((r, i) => (
                    <tr key={i}>
                      <td className="tiny nowrap">{formatDate(r.date)}</td>
                      <td className="mono tiny">{r.entryNo}</td>
                      <td className="ellipsis">{r.label ?? r.reference ?? "—"}</td>
                      <td className="num">{r.debit ? money(r.debit) : "—"}</td>
                      <td className="num">{r.credit ? money(r.credit) : "—"}</td>
                      <td className="num">{money(Math.abs(r.balance))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === "income" && (income ? (
        <div className="card accounting-statement-card">
          <div className="card-head"><h3>{t("accounting.incomeStatement")}</h3></div>
          <div className="card-body">
            <div className="accounting-statement-row"><span>{t("reports.revenue")}</span><strong>{money(income.revenues)}</strong></div>
            <div className="accounting-statement-row"><span>{t("expenses.title")}</span><strong>{money(income.expenses)}</strong></div>
            <div className="accounting-statement-row accounting-statement-total">
              <span>{t("dashboard.grossProfit")}</span>
              <strong className={income.result >= 0 ? "text-green" : "text-red"}>{money(income.result)}</strong>
            </div>
          </div>
        </div>
      ) : loadFailed ? loadErrorState : loadingState)}

      {tab === "vat" && (vat ? (
        <div className="card accounting-statement-card">
          <div className="card-head"><h3>{t("accounting.vatReport")}</h3></div>
          <div className="card-body">
            <div className="accounting-statement-row"><span>{t("accounting.vatCollected")}</span><strong>{money(vat.collected)}</strong></div>
            <div className="accounting-statement-row"><span>{t("accounting.vatDeductible")}</span><strong>{money(vat.recoverable)}</strong></div>
            <div className="accounting-statement-row accounting-statement-total"><span>{t("accounting.vatPayable")}</span><strong>{money(vat.due)}</strong></div>
          </div>
        </div>
      ) : loadFailed ? loadErrorState : loadingState)}

      {tab === "accounts" && (
        <div className="table-wrap accounting-catalog-table">
          <table className="data">
            <thead><tr><th>{t("accounting.accountCode")}</th><th>{t("common.name")}</th><th>{t("common.status")}</th></tr></thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.code}>
                  <td className="mono tiny">{a.code}</td>
                  <td>{a.name}</td>
                  <td><Badge tone="gray">{a.accType}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "journals" && (
        <div className="table-wrap accounting-catalog-table accounting-journals-table">
          <table className="data">
            <thead><tr><th>{t("common.code")}</th><th>{t("common.name")}</th></tr></thead>
            <tbody>
              {journals.map((j) => (
                <tr key={j.id}><td className="mono tiny">{j.code}</td><td>{j.name}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "periods" && (
        !periods ? loadFailed ? loadErrorState : loadingState : (
          <div className="table-wrap accounting-catalog-table accounting-periods-table">
            <table className="data">
              <thead><tr><th>{t("common.thisYear")}</th><th>{t("common.from")}</th><th>{t("common.to")}</th><th>{t("common.status")}</th><th /></tr></thead>
              <tbody>
                {periods.map((p) => (
                  <tr key={p.year}>
                    <td><strong>{p.year}</strong></td>
                    <td className="tiny">{p.startDate}</td>
                    <td className="tiny">{p.endDate}</td>
                    <td><Badge tone={p.status === "open" ? "green" : "gray"}>{t(`accounting.periodStatus.${p.status}`)}</Badge></td>
                    <td className="row-actions">
                      {session.can("accounting.close_period") && p.status === "open" && (
                        <button className="btn danger sm" onClick={() => setCloseYear(p.year)}>
                          <FontAwesomeIcon icon={Icons.lock} /> {t("accounting.closePeriod", { year: p.year })}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
      </div>

      {manualOpen && (
        <ManualEntryModal accounts={accounts} journals={journals} onClose={() => setManualOpen(false)} onDone={() => { setManualOpen(false); void loadTab(); }} />
      )}

      {detailEntry && (
        <EntryDetailModal entry={detailEntry} money={money} onClose={() => setDetailEntry(null)} onDone={() => { setDetailEntry(null); void loadTab(); }} />
      )}

      {closeYear !== null && (
        <ConfirmDialog
          title={t("accounting.closePeriod", { year: closeYear })}
          message={t("accounting.closeWarning")}
          danger
          onConfirm={async () => {
            try {
              await api.periodClose(session.token!, closeYear);
              toastSuccess(t("common.savedOk"));
              setCloseYear(null);
              await loadTab();
            } catch (e) { toastError((e as Error).message); setCloseYear(null); }
          }}
          onCancel={() => setCloseYear(null)}
        />
      )}
    </>
  );
}

function EntryDetailModal(props: { entry: EntryRow; money: (v: number) => string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const e = props.entry;
  return (
    <Modal wide title={`${t("accounting.entryNo")} ${e.entryNo}`} onClose={props.onClose}
      footer={
        <>
          {session.can("accounting.manage") && e.status === "draft" && (
            <button className="btn primary" onClick={async () => {
              try {
                await api.entryValidate(session.token!, e.id);
                toastSuccess(t("common.savedOk"));
                props.onDone();
              } catch (err) { toastError((err as Error).message); }
            }}><FontAwesomeIcon icon={Icons.check} /> {t("accounting.validate")}</button>
          )}
          {session.can("accounting.validate") && e.status === "validated" && (
            <button className="btn danger" onClick={async () => {
              try {
                await api.entryReverse(session.token!, e.id);
                toastSuccess(t("common.savedOk"));
                props.onDone();
              } catch (err) { toastError((err as Error).message); }
            }}><FontAwesomeIcon icon={Icons.restore} /> {t("accounting.reverse")}</button>
          )}
        </>
      }
    >
      <div className="row wrap mb-2">
        <Badge tone="gray">{formatDate(e.entryDate)}</Badge>
        <Badge tone="blue">{e.journalCode}</Badge>
        <Badge tone="gray">{e.originType}{e.originId ? ` · ${e.originId.slice(0, 8)}` : ""}</Badge>
        <Badge tone={e.status === "validated" ? "green" : e.status === "reversed" ? "amber" : "gray"}>{t(`accounting.${e.status}`)}</Badge>
        {e.memo && <span className="tiny muted">{e.memo}</span>}
      </div>
      <table className="data">
        <thead><tr><th>{t("accounting.accountCode")}</th><th>{t("common.name")}</th><th>{t("accounting.memo")}</th><th className="num">{t("accounting.debit")}</th><th className="num">{t("accounting.credit")}</th></tr></thead>
        <tbody>
          {e.lines.map((l, i) => (
            <tr key={i}>
              <td className="mono tiny">{l.accountCode}</td>
              <td>{l.accountName}</td>
              <td className="tiny muted">{l.label ?? "—"}</td>
              <td className="num">{l.debit ? props.money(l.debit) : "—"}</td>
              <td className="num">{l.credit ? props.money(l.credit) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

interface ManualLine { accountCode: string; debit: string; credit: string; label: string }

function ManualEntryModal(props: { accounts: AccountRow[]; journals: JournalRow[]; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [date, setDate] = useState(todayISO());
  const [journalId, setJournalId] = useState(props.journals[0]?.id ?? "");
  const [memo, setMemo] = useState("");
  const [lines, setLines] = useState<ManualLine[]>([
    { accountCode: "", debit: "", credit: "", label: "" },
    { accountCode: "", debit: "", credit: "", label: "" },
  ]);

  const num = (s: string) => parseMoney(s, app.mainCurrency?.decimals ?? 0) ?? 0;
  const totalDebit = lines.reduce((s, l) => s + num(l.debit), 0);
  const totalCredit = lines.reduce((s, l) => s + num(l.credit), 0);
  const balanced = totalDebit === totalCredit && totalDebit > 0;

  return (
    <Modal wide title={t("accounting.newEntry")} onClose={props.onClose}
      footer={
        <>
          <button className="btn ghost" onClick={props.onClose}>{t("common.cancel")}</button>
          <button className="btn primary" disabled={!balanced} onClick={async () => {
            if (!session.token) return;
            try {
              await api.entryManualCreate(session.token, {
                journalId, entryDate: date, reference: null, memo: memo.trim() || null,
                lines: lines
                  .filter((l) => l.accountCode)
                  .map((l) => ({ accountCode: l.accountCode, debit: num(l.debit), credit: num(l.credit), label: l.label.trim() || null })),
              });
              toastSuccess(t("accounting.balancedOk"));
              props.onDone();
            } catch (e) { toastError((e as Error).message); }
          }}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button>
        </>
      }
    >
      <div className="form-grid">
        <Field label={t("common.date")} required>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label={t("accounting.journal")} required>
          <Select className="select" value={journalId} onChange={(e) => setJournalId(e.target.value)}>
            {props.journals.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
          </Select>
        </Field>
        <Field label={t("accounting.memo")} className="full">
          <input className="input" value={memo} onChange={(e) => setMemo(e.target.value)} />
        </Field>
      </div>
      <table className="data mt-2">
        <thead><tr><th>{t("accounting.accountCode")}</th><th>{t("accounting.debit")}</th><th>{t("accounting.credit")}</th><th>{t("accounting.memo")}</th><th /></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>
                <Select className="select" style={{ minWidth: 200 }} value={l.accountCode} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, accountCode: e.target.value } : x))}>
                  <option value="">{t("accounting.selectAccount")}</option>
                  {props.accounts.map((a) => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
                </Select>
              </td>
              <td><input className="input" style={{ width: 120 }} value={l.debit} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, debit: e.target.value, credit: e.target.value ? "" : x.credit } : x))} inputMode="decimal" /></td>
              <td><input className="input" style={{ width: 120 }} value={l.credit} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, credit: e.target.value, debit: e.target.value ? "" : x.debit } : x))} inputMode="decimal" /></td>
              <td><input className="input" value={l.label} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} /></td>
              <td><button className="btn ghost sm icon-only" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><FontAwesomeIcon icon={Icons.trash} /></button></td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr style={{ fontWeight: 700 }}>
            <td>{t("common.total")}</td>
            <td className="num">{totalDebit.toLocaleString("fr-FR")}</td>
            <td className="num">{totalCredit.toLocaleString("fr-FR")}</td>
            <td colSpan={2}>
              {balanced ? <Badge tone="green">{t("accounting.balancedOk")}</Badge> : <Badge tone="red">{t("accounting.mustBalance")}</Badge>}
            </td>
          </tr>
        </tfoot>
      </table>
      <button className="btn ghost sm mt-2" onClick={() => setLines((ls) => [...ls, { accountCode: "", debit: "", credit: "", label: "" }])}>
        <FontAwesomeIcon icon={Icons.add} /> {t("accounting.addLine")}
      </button>
    </Modal>
  );
}

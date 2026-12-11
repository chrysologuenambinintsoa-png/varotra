// Comptabilité — journaux, écritures (auto + manuelles), balance, grand livre,
// résultat, TVA, clôtures de période. Les écritures auto portent leur origine.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ConfirmDialog, EmptyState, Field, Modal, TableSkeleton, pagesCount, toastError, toastSuccess, type PageData } from "@/components/ui";
import { api, type AccountRow, type JournalRow, type EntryRow } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, parseMoney, todayISO } from "@/services/format";
import { usePeriod, PeriodBar } from "@/components/period";
import { printPdfWindow } from "@/services/printing";

type Tab = "entries" | "accounts" | "journals" | "trial" | "ledger" | "income" | "vat" | "periods";

export function AccountingModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [tab, setTab] = useState<Tab>("entries");
  const period = usePeriod("year");
  const [entries, setEntries] = useState<PageData<EntryRow> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [journalId, setJournalId] = useState("");
  const [journals, setJournals] = useState<JournalRow[]>([]);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [trial, setTrial] = useState<Array<{ accountCode: string; accountName: string; accType: string; debit: number; credit: number; balance: number }> | null>(null);
  const [ledgerAccount, setLedgerAccount] = useState("571");
  const [ledgerRows, setLedgerRows] = useState<Array<{ date: string; entryNo: string; memo: string; debit: number; credit: number; balance: number }> | null>(null);
  const [income, setIncome] = useState<{ revenues: number; expenses: number; result: number } | null>(null);
  const [vat, setVat] = useState<{ collected: number; deductible: number; payable: number } | null>(null);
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

  const loadTab = useCallback(async () => {
    if (!session.token) return;
    try {
      if (tab === "entries") setEntries(await api.entriesList({ token: session.token, from: period.from, to: period.to, journalId: journalId || undefined, page: pageNum, pageSize: 25 }));
      else if (tab === "trial") setTrial(await api.trialBalance(session.token, period.from, period.to));
      else if (tab === "ledger") setLedgerRows(await api.ledger(session.token, ledgerAccount, period.from, period.to));
      else if (tab === "income") setIncome(await api.incomeStatement(session.token, period.from, period.to));
      else if (tab === "vat") setVat(await api.vatReport(session.token, period.from, period.to));
      else if (tab === "periods") setPeriods(await api.periodsList(session.token));
      setLoadFailed(false);
    } catch (e) {
      setLoadFailed(true);
      toastError((e as Error).message);
    }
  }, [session.token, tab, period.from, period.to, journalId, pageNum, ledgerAccount]);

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
  const loadErrorState = (
    <EmptyState
      icon="accounting"
      title={t("common.error")}
      action={<button className="btn ghost sm" onClick={() => void loadTab()}>{t("common.refresh")}</button>}
    />
  );

  return (
    <>
      <div className="page-header">
        <div><h1>{t("accounting.title")}</h1><div className="subtitle">{t("accounting.autoEntries")}</div></div>
        <span className="spacer" />
        {session.can("accounting.manage") && (
          <button className="btn accent" onClick={() => setManualOpen(true)}><FontAwesomeIcon icon={Icons.add} /> {t("accounting.newEntry")}</button>
        )}
      </div>
      <PeriodBar value={period} onChange={() => setPageNum(1)} />

      <div className="tabs">
        {([
          ["entries", "accounting.entries"], ["trial", "accounting.trialBalance"], ["ledger", "accounting.ledger"],
          ["income", "accounting.incomeStatement"], ["vat", "accounting.vatReport"], ["accounts", "accounting.accounts"],
          ["journals", "accounting.journals"], ["periods", "accounting.periods"],
        ] as const).map(([key, label]) => (
          <button key={key} className={`tab ${tab === key ? "active" : ""}`} onClick={() => { setTab(key); setPageNum(1); }}>{t(label)}</button>
        ))}
      </div>

      {tab === "entries" && (
        <>
          <div className="row wrap mb-2">
            <select className="select" style={{ width: 220 }} value={journalId} onChange={(e) => { setJournalId(e.target.value); setPageNum(1); }}>
              <option value="">{t("common.all")}</option>
              {journals.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
            </select>
          </div>
          <div className="table-wrap">
            {!entries ? loadFailed ? loadErrorState : <TableSkeleton /> : entries.items.length === 0 ? <EmptyState icon="accounting" title={t("common.emptyTitle")} /> : (
              <>
                <table className="data">
                  <thead><tr><th>{t("accounting.entryNo")}</th><th>{t("common.date")}</th><th>{t("accounting.journal")}</th><th>{t("accounting.memo")}</th><th>{t("accounting.origin")}</th><th className="num">{t("common.amount")}</th><th>{t("common.status")}</th></tr></thead>
                  <tbody>
                    {entries.items.map((e) => (
                      <tr key={e.id} style={{ cursor: "pointer" }} onClick={() => setDetailEntry(e)}>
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
        !trial ? loadFailed ? loadErrorState : <TableSkeleton /> : (
          <div className="table-wrap">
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
                <tr style={{ fontWeight: 700, background: "var(--table-head)" }}>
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
          <div className="row wrap mb-2">
            <select className="select" style={{ width: 260 }} value={ledgerAccount} onChange={(e) => setLedgerAccount(e.target.value)}>
              {accounts.map((a) => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
            </select>
          </div>
          {!ledgerRows ? loadFailed ? loadErrorState : <TableSkeleton /> : ledgerRows.length === 0 ? <EmptyState icon="accounting" title={t("common.emptyTitle")} /> : (
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>{t("common.date")}</th><th>{t("accounting.entryNo")}</th><th>{t("accounting.memo")}</th><th className="num">{t("accounting.debit")}</th><th className="num">{t("accounting.credit")}</th><th className="num">{t("accounting.balance")}</th></tr></thead>
                <tbody>
                  {ledgerRows.map((r, i) => (
                    <tr key={i}>
                      <td className="tiny nowrap">{formatDate(r.date)}</td>
                      <td className="mono tiny">{r.entryNo}</td>
                      <td className="ellipsis">{r.memo}</td>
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
        <div className="card" style={{ maxWidth: 560 }}>
          <div className="card-head"><h3>{t("accounting.incomeStatement")}</h3></div>
          <div className="card-body">
            <div className="tot-row"><span>{t("reports.revenue")}</span><span>{money(income.revenues)}</span></div>
            <div className="tot-row"><span>{t("expenses.title")}</span><span>{money(income.expenses)}</span></div>
            <div className="tot-row grand">
              <span>{t("dashboard.grossProfit")}</span>
              <span className={income.result >= 0 ? "text-green" : "text-red"}>{money(income.result)}</span>
            </div>
          </div>
        </div>
      ) : loadFailed ? loadErrorState : <TableSkeleton />)}

      {tab === "vat" && (vat ? (
        <div className="card" style={{ maxWidth: 560 }}>
          <div className="card-head"><h3>{t("accounting.vatReport")}</h3></div>
          <div className="card-body">
            <div className="tot-row"><span>{t("accounting.vatCollected")}</span><span>{money(vat.collected)}</span></div>
            <div className="tot-row"><span>{t("accounting.vatDeductible")}</span><span>{money(vat.deductible)}</span></div>
            <div className="tot-row grand"><span>{t("accounting.vatPayable")}</span><span>{money(vat.payable)}</span></div>
          </div>
        </div>
      ) : loadFailed ? loadErrorState : <TableSkeleton />)}

      {tab === "accounts" && (
        <div className="table-wrap">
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
        <div className="table-wrap" style={{ maxWidth: 560 }}>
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
        !periods ? loadFailed ? loadErrorState : <TableSkeleton /> : (
          <div className="table-wrap" style={{ maxWidth: 640 }}>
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
          <select className="select" value={journalId} onChange={(e) => setJournalId(e.target.value)}>
            {props.journals.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
          </select>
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
                <select className="select" style={{ minWidth: 200 }} value={l.accountCode} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, accountCode: e.target.value } : x))}>
                  <option value="">{t("accounting.selectAccount")}</option>
                  {props.accounts.map((a) => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
                </select>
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

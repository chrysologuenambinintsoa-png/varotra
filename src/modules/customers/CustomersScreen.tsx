import { Select } from "@/components/Select";
// Clients — fichier clients, crédit, soldes, paiements, relevés.
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, Field, Modal, OverviewMetrics, TableSkeleton, toastError, toastSuccess } from "@/components/ui";
import { DonutChart, HBarChart, paletteColor } from "@/components/charts";
import { api, type CustomerRow } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, parseMoney, todayISO, addDaysISO } from "@/services/format";

const emptyCustomer = () => ({
  id: null as string | null,
  name: "", phone: "", email: "", address: "", city: "", notes: "", creditLimit: "0", creditDays: "30",
});

export function CustomersModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [rows, setRows] = useState<CustomerRow[] | null>(null);
  const [query, setQuery] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [debtsOnly, setDebtsOnly] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const loadRequest = useRef(0);
  const [form, setForm] = useState(emptyCustomer());
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [payTarget, setPayTarget] = useState<CustomerRow | null>(null);
  const [statementTarget, setStatementTarget] = useState<CustomerRow | null>(null);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const pointsFor = useCallback((amount: number) => Math.floor(amount / (1_000 * 10 ** (app.mainCurrency?.decimals ?? 0))), [app.mainCurrency?.decimals]);
  const moneyInput = useCallback((amount: number) => (amount / 10 ** (app.mainCurrency?.decimals ?? 0)).toFixed(app.mainCurrency?.decimals ?? 0), [app.mainCurrency?.decimals]);
  const tierFor = (points: number) => points >= 1_500 ? "gold" : points >= 500 ? "silver" : points >= 100 ? "bronze" : "new";
  const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0).toLocaleUpperCase()).join("");

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchTerm(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    if (!session.token) return;
    const requestId = ++loadRequest.current;
    setRows(null);
    setLoadFailed(false);
    try {
      const result = await api.customersList(session.token);
      if (requestId === loadRequest.current) setRows(result);
    } catch (e) {
      if (requestId === loadRequest.current) {
        setLoadFailed(true);
        toastError((e as Error).message);
      }
    }
  }, [session.token]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  const visibleRows = rows?.filter((customer) => {
    const matchesSearch = !searchTerm || customer.name.toLocaleLowerCase().includes(searchTerm.toLocaleLowerCase()) ||
      (customer.phone ?? "").toLocaleLowerCase().includes(searchTerm.toLocaleLowerCase());
    return matchesSearch && (!debtsOnly || customer.balance > 0);
  });
  const loyalCustomers = rows?.filter((customer) => tierFor(pointsFor(customer.totalPurchases)) !== "new") ?? [];
  const monthPoints = rows?.reduce((sum, customer) => sum + pointsFor(customer.monthPurchases), 0) ?? 0;
  const loyalPurchaseCount = loyalCustomers.reduce((sum, customer) => sum + customer.purchaseCount, 0);
  const loyalSpend = loyalCustomers.reduce((sum, customer) => sum + customer.totalPurchases, 0);
  const averageLoyalBasket = loyalPurchaseCount ? loyalSpend / loyalPurchaseCount : 0;
  const customerSegments = rows ? [
    { name: t("customers.loyal"), value: loyalCustomers.length },
    { name: t("customers.new"), value: Math.max(0, rows.length - loyalCustomers.length) },
  ] : [];
  const topCustomers = (rows ?? [])
    .slice()
    .sort((a, b) => b.totalPurchases - a.totalPurchases)
    .slice(0, 5)
    .map((customer) => ({ name: customer.name, value: customer.totalPurchases }));

  const save = async () => {
    if (!session.token || !form.name.trim()) return;
    const creditLimit = parseMoney(form.creditLimit, app.mainCurrency?.decimals ?? 0);
    if (creditLimit === null || creditLimit < 0) {
      toastError(t("customers.invalidCreditLimit"));
      return;
    }
    const creditDays = form.creditDays.trim() === "" ? Number.NaN : Number(form.creditDays);
    if (!Number.isInteger(creditDays) || creditDays < 0 || creditDays > 3650) {
      toastError(t("customers.invalidCreditDays"));
      return;
    }
    setSaving(true);
    try {
      await api.customerSave(session.token, {
        id: form.id,
        name: form.name.trim(),
        phone: form.phone || null,
        email: form.email || null,
        address: form.address || null,
        city: form.city || null,
        notes: form.notes || null,
        creditLimit,
        creditDays,
      });
      toastSuccess(t("common.savedOk"));
      setFormOpen(false);
      setRefreshKey((key) => key + 1);
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <OverviewMetrics items={[
        { label: t("customers.title"), value: String(rows?.length ?? 0), icon: "customers", tone: "icon-navy" },
        { label: t("customers.loyal"), value: String(loyalCustomers.length), icon: "customers", tone: "icon-green", detail: rows?.length ? `${Math.round(loyalCustomers.length * 100 / rows.length)} %` : "—" },
        { label: t("customers.pointsDistributed"), value: monthPoints.toLocaleString(), icon: "wallet", tone: "icon-orange", detail: t("customers.thisMonth") },
        { label: t("customers.averageLoyalBasket"), value: money(averageLoyalBasket), icon: "moneyBills", tone: "icon-navy", detail: `${loyalPurchaseCount} ${t("sales.ticketCount").toLocaleLowerCase()}` },
      ]} />

      <div className="customer-reference-grid">
        <section className="card customer-list-card">
          <div className="card-head customer-list-head">
            <h3>{t("customers.fileTitle")}</h3>
            {rows && <span className="customer-total">{rows.length.toLocaleString()}</span>}
          </div>
          <div className="customer-list-toolbar">
            <div className="search-box customer-search">
              <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
              <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("common.search")} />
            </div>
            <label className="checkbox-row"><input type="checkbox" checked={debtsOnly} onChange={(e) => setDebtsOnly(e.target.checked)} /> {t("customers.debts")}</label>
            {session.can("customers.manage") && (
              <button className="btn accent sm" onClick={() => { setForm(emptyCustomer()); setFormOpen(true); }}>
                <FontAwesomeIcon icon={Icons.add} /> {t("customers.addCustomer")}
              </button>
            )}
          </div>
          <div className="table-wrap">
            {!visibleRows ? loadFailed ? <div className="customer-list-state"><EmptyState icon="customers" title={t("common.error")} action={<button className="btn ghost sm" onClick={() => setRefreshKey((key) => key + 1)}>{t("common.refresh")}</button>} /></div> : <TableSkeleton /> : visibleRows.length === 0 ? <EmptyState icon="customers" title={searchTerm || debtsOnly ? t("common.noResults") : t("common.emptyTitle")} text={searchTerm || debtsOnly ? undefined : t("common.emptyText")} /> : (
              <table className="data">
                <thead>
                  <tr>
                    <th>{t("common.name")}</th><th>{t("customers.phone")}</th>
                    <th>{t("customers.creditLimit")}</th>
                    <th className="num">{t("customers.purchaseCount")}</th><th className="num">{t("customers.totalPurchases")}</th>
                    <th>{t("customers.loyaltyTier")}</th><th aria-label={t("common.actions")} />
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((c, index) => (
                    <tr key={c.id}>
                      <td><div className="customer-name-cell"><span className="customer-avatar" style={{ background: paletteColor(index) }}>{initials(c.name)}</span><span><strong>{c.name}</strong><small>{c.city ?? "—"}</small></span></div></td>
                      <td className="tiny">{c.phone ?? "—"}</td>
                      <td>
                        <strong>{t("customers.balance")}: {money(c.balance)}</strong>
                        <div className="tiny muted">{t("customers.creditLimit")}: {money(c.creditLimit)}</div>
                        <div className="tiny muted">{t("customers.availableCredit")}: {money(Math.max(0, c.creditLimit - c.balance))}</div>
                        <div className="tiny muted">{t("customers.creditDays", { count: c.creditDays })}</div>
                      </td>
                      <td className="num">{c.purchaseCount.toLocaleString()}</td>
                      <td className="num">{money(c.totalPurchases)}</td>
                      <td><Badge tone={tierFor(pointsFor(c.totalPurchases)) === "gold" ? "amber" : tierFor(pointsFor(c.totalPurchases)) === "silver" ? "blue" : tierFor(pointsFor(c.totalPurchases)) === "bronze" ? "green" : "gray"}>{t(`customers.tier.${tierFor(pointsFor(c.totalPurchases))}`)}</Badge><div className="tiny muted">{pointsFor(c.totalPurchases).toLocaleString()} {t("customers.points")}</div></td>
                      <td className="row-actions customer-actions">
                        {session.can("customers.credit") && c.balance > 0 && (
                          <button className="btn primary sm icon-only" title={t("customers.pay")} aria-label={t("customers.pay")} onClick={() => setPayTarget(c)}><FontAwesomeIcon icon={Icons.wallet} /></button>
                        )}
                        <button className="btn ghost sm icon-only" title={t("customers.statement")} aria-label={t("customers.statement")} onClick={() => setStatementTarget(c)}><FontAwesomeIcon icon={Icons.note} /></button>
                        {session.can("customers.manage") && (
                          <button className="btn ghost sm icon-only" title={t("common.edit")} aria-label={t("common.edit")} onClick={() => {
                            setForm({
                              id: c.id, name: c.name, phone: c.phone ?? "", email: c.email ?? "",
                              address: c.address ?? "", city: c.city ?? "", notes: c.notes ?? "",
                              creditLimit: moneyInput(c.creditLimit), creditDays: String(c.creditDays),
                            });
                            setFormOpen(true);
                          }}><FontAwesomeIcon icon={Icons.edit} /></button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
        <section className="card customer-chart-card">
          <div className="card-head"><h3>{t("customers.loyaltyDistribution")}</h3></div>
          <div className="card-body"><DonutChart data={customerSegments} /></div>
        </section>
      </div>
      <section className="card customer-top-card">
        <div className="card-head"><h3>{t("customers.topCustomers")}</h3></div>
        <div className="card-body"><HBarChart data={topCustomers} formatValue={money} /></div>
      </section>

      {formOpen && (
        <Modal
          title={form.id ? t("common.edit") : t("customers.addCustomer")}
          onClose={() => setFormOpen(false)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setFormOpen(false)}>{t("common.cancel")}</button>
              <button className="btn primary" disabled={saving} onClick={() => void save()}>
                <FontAwesomeIcon icon={Icons.save} /> {t("common.save")}
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label={t("common.name")} required><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus /></Field>
            <Field label={t("customers.phone")}><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label={t("wizard.email")}><input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label={t("wizard.city")}><input className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
            <Field label={t("wizard.address")} className="full"><input className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
            <Field label={t("customers.creditLimit")} hint={t("customers.noCreditLimit")}>
              <input className="input" value={form.creditLimit} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label={t("customers.creditTerm")} hint={t("customers.creditTermHint")}>
              <input className="input" type="number" min="0" max="3650" step="1" value={form.creditDays} onChange={(e) => setForm({ ...form, creditDays: e.target.value })} />
            </Field>
            <Field label={t("common.notes")} className="full"><textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          </div>
        </Modal>
      )}

      {payTarget && (
        <PayCustomerModal customer={payTarget} money={money} onClose={() => setPayTarget(null)} onDone={() => { setPayTarget(null); setRefreshKey((key) => key + 1); }} />
      )}
      {statementTarget && (
        <StatementModal customer={statementTarget} money={money} onClose={() => setStatementTarget(null)} />
      )}
    </>
  );
}

function PayCustomerModal(props: { customer: CustomerRow; money: (v: number) => string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const decimals = app.mainCurrency?.decimals ?? 0;
  const [amount, setAmount] = useState(() => (props.customer.balance / 10 ** decimals).toFixed(decimals));
  const [methodId, setMethodId] = useState("s_p_cash");
  const [reference, setReference] = useState("");
  const [modes, setModes] = useState<Array<{ id: string; name: string; isActive: boolean }>>([]);
  const [saving, setSaving] = useState(false);
  const parsedAmount = parseMoney(amount, app.mainCurrency?.decimals ?? 0);

  useEffect(() => {
    api.paymentModesList().then((result) => {
      setModes(result);
      const activeModes = result.filter((mode) => mode.isActive);
      if (activeModes.length) setMethodId((current) => activeModes.some((mode) => mode.id === current) ? current : activeModes[0].id);
    }).catch((e: unknown) => toastError((e as Error).message));
  }, []);

  return (
    <Modal
      title={`${t("customers.pay")} — ${props.customer.name}`}
      onClose={props.onClose}
      footer={<button className="btn primary" disabled={saving || parsedAmount === null || parsedAmount <= 0 || modes.filter((mode) => mode.isActive).length === 0} onClick={async () => {
        if (!session.token || parsedAmount === null || parsedAmount <= 0) return;
        setSaving(true);
        try {
          await api.customerPay(session.token, {
            customerId: props.customer.id,
            amount: parsedAmount,
            methodId,
            reference: reference || null,
            notes: null,
          });
          toastSuccess(t("customers.paymentOk"));
          props.onDone();
        } catch (e) { toastError((e as Error).message); }
        finally { setSaving(false); }
      }}><FontAwesomeIcon icon={Icons.check} /> {t("common.confirm")}</button>}
    >
      <div className="tot-row mb-1"><span>{t("customers.balance")}</span><span>{props.money(props.customer.balance)}</span></div>
      <Field label={t("common.amount")} required>
        <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus inputMode="decimal" />
      </Field>
      <Field label={t("expenses.method")}>
        <Select className="select" value={methodId} onChange={(e) => setMethodId(e.target.value)}>
          {modes.filter((m) => m.isActive).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </Select>
      </Field>
      <Field label={t("accounting.reference")}>
        <input className="input" value={reference} onChange={(e) => setReference(e.target.value)} />
      </Field>
    </Modal>
  );
}

function StatementModal(props: { customer: CustomerRow; money: (v: number) => string; onClose: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const [from, setFrom] = useState(addDaysISO(todayISO(), -90));
  const [to, setTo] = useState(todayISO());
  const [allHistory, setAllHistory] = useState(true);
  const [rows, setRows] = useState<Array<{ date: string; label: string; debit: number; credit: number; dueDate: string | null; kind: "sale_credit" | "payment" | "refund" }> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    setRows(null);
    setLoadFailed(false);
    if (!session.token) return () => { active = false; };
    api.customerStatement(session.token, props.customer.id, allHistory ? "" : from, to)
      .then((result) => { if (active) setRows(result); })
      .catch((e: unknown) => {
        if (active) {
          setLoadFailed(true);
          toastError((e as Error).message);
        }
      });
    return () => { active = false; };
  }, [session.token, props.customer.id, from, to, allHistory, refreshKey]);

  return (
    <Modal wide title={`${t("customers.statement")} — ${props.customer.name}`} onClose={props.onClose}>
      <div className="row wrap mb-2">
        <label className="checkbox-row">
          <input type="checkbox" checked={allHistory} onChange={(e) => setAllHistory(e.target.checked)} />
          {t("customers.allHistory")}
        </label>
        {!allHistory && <input className="input" type="date" value={from} style={{ width: 150 }} onChange={(e) => setFrom(e.target.value)} />}
        {!allHistory && <span className="muted">→</span>}
        <input className="input" type="date" value={to} style={{ width: 150 }} onChange={(e) => setTo(e.target.value)} />
        <Badge tone={props.customer.balance > 0 ? "red" : "green"}>{t("customers.balance")} : {props.money(props.customer.balance)}</Badge>
        <Badge tone="gray">{t("customers.creditDays", { count: props.customer.creditDays })}</Badge>
      </div>
      {!rows ? loadFailed ? <EmptyState icon="history" title={t("common.error")} action={<button className="btn ghost sm" onClick={() => setRefreshKey((key) => key + 1)}>{t("common.refresh")}</button>} /> : <TableSkeleton /> : rows.length === 0 ? <EmptyState icon="history" title={t("common.emptyTitle")} /> : (
        <table className="data">
          <thead><tr><th>{t("common.date")}</th><th>{t("accounting.memo")}</th><th>{t("customers.dueDate")}</th><th className="num">{t("accounting.debit")}</th><th className="num">{t("accounting.credit")}</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="tiny nowrap">{formatDate(r.date)}</td>
                <td>{r.label}</td>
                <td className="tiny nowrap">{r.dueDate ? formatDate(r.dueDate) : "—"}</td>
                <td className="num">{r.debit ? props.money(r.debit) : "—"}</td>
                <td className="num">{r.credit ? props.money(r.credit) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

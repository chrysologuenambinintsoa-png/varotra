// Clients — fichier clients, crédit, soldes, paiements, relevés.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, Field, Modal, TableSkeleton, toastError, toastSuccess } from "@/components/ui";
import { api, type CustomerRow } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, parseMoney, todayISO, addDaysISO } from "@/services/format";

const emptyCustomer = () => ({
  id: null as string | null,
  name: "", phone: "", email: "", address: "", city: "", notes: "", creditLimit: "0",
});

export function CustomersModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [rows, setRows] = useState<CustomerRow[] | null>(null);
  const [query, setQuery] = useState("");
  const [debtsOnly, setDebtsOnly] = useState(false);
  const [form, setForm] = useState(emptyCustomer());
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [payTarget, setPayTarget] = useState<CustomerRow | null>(null);
  const [statementTarget, setStatementTarget] = useState<CustomerRow | null>(null);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    setRows(await api.customersList(session.token, query, debtsOnly));
  }, [session.token, query, debtsOnly]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!session.token || !form.name.trim()) return;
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
        creditLimit: parseMoney(form.creditLimit, 0) ?? 0,
      });
      toastSuccess(t("common.savedOk"));
      setFormOpen(false);
      await load();
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="page-header">
        <div><h1>{t("customers.title")}</h1><div className="subtitle">{rows ? `${rows.length}` : ""}</div></div>
        <span className="spacer" />
        <label className="checkbox-row"><input type="checkbox" checked={debtsOnly} onChange={(e) => setDebtsOnly(e.target.checked)} /> {t("customers.debts")}</label>
        {session.can("customers.manage") && (
          <button className="btn accent" onClick={() => { setForm(emptyCustomer()); setFormOpen(true); }}>
            <FontAwesomeIcon icon={Icons.add} /> {t("customers.addCustomer")}
          </button>
        )}
      </div>

      <div className="search-box mb-2" style={{ maxWidth: 420 }}>
        <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
        <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("common.search")} />
      </div>

      <div className="table-wrap">
        {!rows ? <TableSkeleton /> : rows.length === 0 ? <EmptyState icon="customers" title={t("common.emptyTitle")} text={t("common.emptyText")} /> : (
          <table className="data">
            <thead>
              <tr>
                <th>{t("common.name")}</th><th>{t("customers.phone")}</th>
                <th className="num">{t("customers.creditLimit")}</th><th className="num">{t("customers.balance")}</th>
                <th className="num">{t("customers.totalPurchases")}</th><th className="num">{t("common.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td><strong>{c.name}</strong><div className="tiny muted">{c.city ?? ""}</div></td>
                  <td className="tiny">{c.phone ?? "—"}</td>
                  <td className="num">{money(c.creditLimit)}</td>
                  <td className="num">{c.balance > 0 ? <Badge tone="red">{money(c.balance)}</Badge> : <Badge tone="green">0</Badge>}</td>
                  <td className="num">{money(c.totalPurchases)}</td>
                  <td className="row-actions">
                    {session.can("customers.credit") && c.balance > 0 && (
                      <button className="btn primary sm" onClick={() => setPayTarget(c)}><FontAwesomeIcon icon={Icons.wallet} /> {t("customers.pay")}</button>
                    )}
                    <button className="btn ghost sm icon-only" title={t("customers.statement")} onClick={() => setStatementTarget(c)}><FontAwesomeIcon icon={Icons.note} /></button>
                    {session.can("customers.manage") && (
                      <button className="btn ghost sm icon-only" title={t("common.edit")} onClick={() => {
                        setForm({
                          id: c.id, name: c.name, phone: c.phone ?? "", email: c.email ?? "",
                          address: c.address ?? "", city: c.city ?? "", notes: c.notes ?? "",
                          creditLimit: String(c.creditLimit),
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
            <Field label={t("customers.creditLimit")} hint="0 = crédit refusé">
              <input className="input" value={form.creditLimit} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label={t("common.notes")} className="full"><textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          </div>
        </Modal>
      )}

      {payTarget && (
        <PayCustomerModal customer={payTarget} money={money} onClose={() => setPayTarget(null)} onDone={() => { setPayTarget(null); void load(); }} />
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
  const [amount, setAmount] = useState(String(props.customer.balance));
  const [methodId, setMethodId] = useState("s_p_cash");
  const [reference, setReference] = useState("");
  const [modes, setModes] = useState<Array<{ id: string; name: string; isActive: boolean }>>([]);

  useEffect(() => {
    (async () => setModes(await api.paymentModesList()))();
  }, []);

  return (
    <Modal
      title={`${t("customers.pay")} — ${props.customer.name}`}
      onClose={props.onClose}
      footer={<button className="btn primary" onClick={async () => {
        if (!session.token) return;
        try {
          await api.customerPay(session.token, {
            customerId: props.customer.id,
            amount: parseMoney(amount, app.mainCurrency?.decimals ?? 0) ?? 0,
            methodId,
            reference: reference || null,
            notes: null,
          });
          toastSuccess(t("customers.paymentOk"));
          props.onDone();
        } catch (e) { toastError((e as Error).message); }
      }}><FontAwesomeIcon icon={Icons.check} /> {t("common.confirm")}</button>}
    >
      <div className="tot-row mb-1"><span>{t("customers.balance")}</span><span>{props.money(props.customer.balance)}</span></div>
      <Field label={t("common.amount")} required>
        <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus inputMode="decimal" />
      </Field>
      <Field label={t("expenses.method")}>
        <select className="select" value={methodId} onChange={(e) => setMethodId(e.target.value)}>
          {modes.filter((m) => m.isActive).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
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
  const [rows, setRows] = useState<Array<{ date: string; label: string; debit: number; credit: number }> | null>(null);

  useEffect(() => {
    (async () => {
      if (!session.token) return;
      setRows(await api.customerStatement(session.token, props.customer.id, from, to));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to]);

  return (
    <Modal wide title={`${t("customers.statement")} — ${props.customer.name}`} onClose={props.onClose}>
      <div className="row wrap mb-2">
        <input className="input" type="date" value={from} style={{ width: 150 }} onChange={(e) => setFrom(e.target.value)} />
        <span className="muted">→</span>
        <input className="input" type="date" value={to} style={{ width: 150 }} onChange={(e) => setTo(e.target.value)} />
        <Badge tone={props.customer.balance > 0 ? "red" : "green"}>{t("customers.balance")} : {props.money(props.customer.balance)}</Badge>
      </div>
      {!rows ? <TableSkeleton /> : rows.length === 0 ? <EmptyState icon="history" title={t("common.emptyTitle")} /> : (
        <table className="data">
          <thead><tr><th>{t("common.date")}</th><th>{t("accounting.memo")}</th><th className="num">{t("accounting.debit")}</th><th className="num">{t("accounting.credit")}</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="tiny nowrap">{formatDate(r.date)}</td>
                <td>{r.label}</td>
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

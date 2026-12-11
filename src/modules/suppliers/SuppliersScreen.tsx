// Fournisseurs — fiche complète, dettes, relevé, paiements, documents importés.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, Field, Modal, TableSkeleton, toastError, toastSuccess } from "@/components/ui";
import { api, type SupplierRow, type SupplierDocRow } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, parseMoney, todayISO, addDaysISO } from "@/services/format";

const emptySupplier = () => ({
  id: null as string | null,
  name: "", contactName: "", phone: "", email: "", address: "", city: "", country: "Madagascar",
  nif: "", stat: "", paymentTerms: "", creditDays: "0", notes: "",
});

export function SuppliersModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [rows, setRows] = useState<SupplierRow[] | null>(null);
  const [query, setQuery] = useState("");
  const [form, setForm] = useState(emptySupplier());
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [payTarget, setPayTarget] = useState<SupplierRow | null>(null);
  const [docTarget, setDocTarget] = useState<SupplierRow | null>(null);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    setRows(await api.suppliersList(session.token, query));
  }, [session.token, query]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!session.token || !form.name.trim()) return;
    setSaving(true);
    try {
      await api.supplierSave(session.token, {
        id: form.id,
        name: form.name.trim(),
        contactName: form.contactName || null,
        phone: form.phone || null,
        email: form.email || null,
        address: form.address || null,
        city: form.city || null,
        country: form.country || null,
        nif: form.nif || null,
        stat: form.stat || null,
        paymentTerms: form.paymentTerms || null,
        creditDays: parseInt(form.creditDays, 10) || 0,
        notes: form.notes || null,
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

  const importDoc = async (supplier: SupplierRow) => {
    const path = await open({
      multiple: false,
      filters: [{ name: "Document", extensions: ["pdf", "csv", "xlsx", "xls", "png", "jpg", "jpeg"] }],
    });
    if (!path || !session.token) return;
    try {
      const stored = await api.importFile(path as string, "supplier-doc");
      const fileName = (path as string).split(/[\\/]/).pop() ?? "document";
      const docType = window.prompt(t("suppliers.docType") + " (invoice/delivery/other)", "invoice") ?? "invoice";
      const amountStr = window.prompt(t("common.amount") + " (" + t("common.optional") + ")", "");
      const amount = amountStr ? parseMoney(amountStr, app.mainCurrency?.decimals ?? 0) : null;
      await api.supplierDocumentImport(session.token, {
        supplierId: supplier.id,
        docType: docType || "other",
        fileName,
        path: stored,
        docDate: todayISO(),
        amount,
        currency: app.mainCurrency?.code ?? "MGA",
        notes: null,
      });
      toastSuccess(t("common.savedOk"));
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  return (
    <>
      <div className="page-header">
        <div><h1>{t("suppliers.title")}</h1><div className="subtitle">{rows ? `${rows.length}` : ""}</div></div>
        <span className="spacer" />
        {session.can("suppliers.manage") && (
          <button className="btn accent" onClick={() => { setForm(emptySupplier()); setFormOpen(true); }}>
            <FontAwesomeIcon icon={Icons.add} /> {t("suppliers.addSupplier")}
          </button>
        )}
      </div>

      <div className="search-box mb-2" style={{ maxWidth: 420 }}>
        <span className="search-icon"><FontAwesomeIcon icon={Icons.search} /></span>
        <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("common.search")} />
      </div>

      <div className="table-wrap">
        {!rows ? <TableSkeleton /> : rows.length === 0 ? <EmptyState icon="suppliers" title={t("common.emptyTitle")} text={t("common.emptyText")} /> : (
          <table className="data">
            <thead>
              <tr>
                <th>{t("common.name")}</th><th>{t("suppliers.contact")}</th><th>{t("wizard.phone")}</th>
                <th className="num">{t("suppliers.creditDays")}</th><th className="num">{t("suppliers.balance")}</th>
                <th className="num">{t("common.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td><strong>{s.name}</strong><div className="tiny muted">{s.city ?? ""}</div></td>
                  <td className="tiny">{s.contactName ?? "—"}</td>
                  <td className="tiny">{s.phone ?? "—"}</td>
                  <td className="num">{s.creditDays} j</td>
                  <td className="num">{s.balance > 0 ? <Badge tone="red">{money(s.balance)}</Badge> : <Badge tone="green">0</Badge>}</td>
                  <td className="row-actions">
                    {session.can("purchases.pay") && s.balance > 0 && (
                      <button className="btn primary sm" onClick={() => setPayTarget(s)}><FontAwesomeIcon icon={Icons.wallet} /> {t("suppliers.pay")}</button>
                    )}
                    {session.can("suppliers.manage") && (
                      <>
                        <button className="btn ghost sm icon-only" title={t("suppliers.documents")} onClick={() => setDocTarget(s)}><FontAwesomeIcon icon={Icons.note} /></button>
                        <button className="btn ghost sm icon-only" title={t("common.edit")} onClick={() => {
                          setForm({
                            id: s.id, name: s.name, contactName: s.contactName ?? "", phone: s.phone ?? "",
                            email: s.email ?? "", address: s.address ?? "", city: s.city ?? "",
                            country: s.country ?? "", nif: s.nif ?? "", stat: s.stat ?? "",
                            paymentTerms: s.paymentTerms ?? "", creditDays: String(s.creditDays), notes: s.notes ?? "",
                          });
                          setFormOpen(true);
                        }}><FontAwesomeIcon icon={Icons.edit} /></button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {formOpen && (
        <Modal wide
          title={form.id ? t("common.edit") : t("suppliers.addSupplier")}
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
            <Field label={t("suppliers.contact")}><input className="input" value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} /></Field>
            <Field label={t("wizard.phone")}><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label={t("wizard.email")}><input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label={t("wizard.address")} className="full"><input className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
            <Field label={t("wizard.city")}><input className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
            <Field label={t("wizard.country")}><input className="input" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} /></Field>
            <Field label={t("wizard.nif")}><input className="input" value={form.nif} onChange={(e) => setForm({ ...form, nif: e.target.value })} /></Field>
            <Field label={t("wizard.stat")}><input className="input" value={form.stat} onChange={(e) => setForm({ ...form, stat: e.target.value })} /></Field>
            <Field label={t("suppliers.paymentTerms")}><input className="input" value={form.paymentTerms} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} /></Field>
            <Field label={t("suppliers.creditDays")}><input className="input" value={form.creditDays} onChange={(e) => setForm({ ...form, creditDays: e.target.value })} inputMode="numeric" /></Field>
            <Field label={t("common.notes")} className="full"><textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          </div>
        </Modal>
      )}

      {payTarget && (
        <PaySupplierModal
          supplier={payTarget}
          money={money}
          onClose={() => setPayTarget(null)}
          onDone={() => { setPayTarget(null); void load(); }}
        />
      )}

      {docTarget && (
        <DocsModal supplier={docTarget} money={money} onImport={() => void importDoc(docTarget)} onClose={() => setDocTarget(null)} />
      )}
    </>
  );
}

function PaySupplierModal(props: { supplier: SupplierRow; money: (v: number) => string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const [amount, setAmount] = useState(String(props.supplier.balance));
  const [methodId, setMethodId] = useState("s_p_cash");
  const [reference, setReference] = useState("");
  const [modes, setModes] = useState<PaymentModes[]>([]);

  useEffect(() => {
    (async () => setModes(await api.paymentModesList()))();
  }, []);

  return (
    <Modal
      title={`${t("suppliers.payment")} — ${props.supplier.name}`}
      onClose={props.onClose}
      footer={<button className="btn primary" onClick={async () => {
        if (!session.token) return;
        try {
          await api.supplierPay(session.token, {
            supplierId: props.supplier.id,
            amount: parseMoney(amount, app.mainCurrency?.decimals ?? 0) ?? 0,
            methodId,
            reference: reference || null,
            notes: null,
            poId: null,
          });
          toastSuccess(t("suppliers.paidOk"));
          props.onDone();
        } catch (e) { toastError((e as Error).message); }
      }}><FontAwesomeIcon icon={Icons.check} /> {t("common.confirm")}</button>}
    >
      <div className="tot-row mb-1"><span>{t("suppliers.balance")}</span><span>{props.money(props.supplier.balance)}</span></div>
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

type PaymentModes = Awaited<ReturnType<typeof api.paymentModesList>>[number];

function DocsModal(props: { supplier: SupplierRow; money: (v: number) => string; onImport: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  const [docs, setDocs] = useState<SupplierDocRow[] | null>(null);
  const from = addDaysISO(todayISO(), -90);
  const to = todayISO();

  const load = useCallback(async () => {
    if (!session.token) return;
    setDocs(await api.supplierDocumentsList(session.token, props.supplier.id));
  }, [session.token, props.supplier.id]);
  useEffect(() => { void load(); }, [load]);

  return (
    <Modal wide title={`${t("suppliers.documents")} — ${props.supplier.name}`} onClose={props.onClose}
      footer={<button className="btn primary" onClick={props.onImport}><FontAwesomeIcon icon={Icons.add} /> {t("suppliers.importDoc")}</button>}
    >
      {!docs ? <TableSkeleton /> : docs.length === 0 ? (
        <EmptyState icon="note" title={t("common.emptyTitle")} text={t("suppliers.docExtract")} />
      ) : (
        <table className="data">
          <thead><tr><th>{t("common.date")}</th><th>{t("suppliers.docType")}</th><th>{t("common.name")}</th><th className="num">{t("common.amount")}</th><th>{t("common.status")}</th></tr></thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id}>
                <td className="tiny nowrap">{formatDate(d.docDate ?? d.createdAt)}</td>
                <td><Badge tone="blue">{t(`suppliers.docTypes.${d.docType}`, { defaultValue: d.docType })}</Badge></td>
                <td className="tiny ellipsis">{d.fileName}</td>
                <td className="num">{d.amount ? props.money(d.amount) : "—"}</td>
                <td className="tiny muted">{d.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="tiny muted mt-2">{from} → {to}</div>
    </Modal>
  );
}

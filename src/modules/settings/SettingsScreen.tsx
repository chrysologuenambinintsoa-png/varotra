import { Select } from "@/components/Select";
// Paramètres — système, magasin, caisse, stock, comptabilité, sécurité,
// maintenance (sauvegardes/restauration/diagnostic), devises.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ConfirmDialog, EmptyState, Field, Modal, TableSkeleton, toastError, toastSuccess, toastWarning } from "@/components/ui";
import { api, type PaymentModeRow, type PermissionView, type RoleDefinition, type UserView } from "@/services/api";
import { useApp, useSession, type StoreInfo } from "@/stores/app";
import { useCart } from "@/stores/cart";
import { LANGUAGES } from "@/i18n";
import { formatDate, formatMoney } from "@/services/format";
import { AUTO_LOCK_TIMEOUT_SECONDS, getAutoLockTimeoutSeconds } from "@/services/auto-lock";
import { DeviceManagement } from "@/modules/settings/DeviceManagement";

type Section = "home" | "system" | "store" | "pos" | "stock" | "currencies" | "security" | "team" | "devices" | "maintenance";

export function SettingsModule(props: { onStoreDeleted: () => Promise<void> }) {
  const { t } = useTranslation();
  const session = useSession();
  const [section, setSection] = useState<Section>("home");
  const [integrity, setIntegrity] = useState<string | null>(null);
  const [appInfo, setAppInfo] = useState<{ version: string; dataDir: string } | null>(null);

  useEffect(() => {
    void api.appInfo().then(setAppInfo).catch(() => undefined);
  }, []);

  const sections: Array<[Exclude<Section, "home">, string, keyof typeof Icons, string]> = [
    ["system", "settings.sections.system", "settings", "settings.sectionDescriptions.system"],
    ["store", "settings.sections.store", "building", "settings.sectionDescriptions.store"],
    ["pos", "settings.sections.pos", "pos", "settings.sectionDescriptions.pos"],
    ["stock", "settings.sections.stock", "inventory", "settings.sectionDescriptions.stock"],
    ["currencies", "settings.sections.currencies", "moneyBills", "settings.sectionDescriptions.currencies"],
    ["security", "settings.sections.security", "security", "settings.sectionDescriptions.security"],
    ...(session.can("employees.manage") ? [["team", "settings.sections.team", "users", "settings.sectionDescriptions.team"] as [Exclude<Section, "home">, string, keyof typeof Icons, string]] : []),
    ...(session.can("employees.manage") ? [["devices", "settings.sections.devices", "server", "settings.sectionDescriptions.devices"] as [Exclude<Section, "home">, string, keyof typeof Icons, string]] : []),
    ["maintenance", "settings.sections.maintenance", "database", "settings.sectionDescriptions.maintenance"],
  ];
  const activeSection = sections.find(([key]) => key === section);

  return (
    <div className="settings-page">
      {!activeSection ? (
        <>
          <header className="settings-options-heading">
            <span className="settings-options-heading-icon"><FontAwesomeIcon icon={Icons.settings} /></span>
            <div>
              <h1>{t("settings.title")}</h1>
              <p>{t("settings.subtitle")}</p>
            </div>
          </header>
          <div className="settings-options-grid" role="group" aria-label={t("settings.title")}>
            {sections.map(([key, label, icon, description]) => (
              <button
                key={key}
                type="button"
                className={`settings-option settings-option-${key}`}
                onClick={() => setSection(key)}
              >
                <span className="settings-option-icon"><FontAwesomeIcon icon={Icons[icon]} /></span>
                <span className="settings-option-copy">
                  <strong>{t(label)}</strong>
                  <small>{t(description)}</small>
                </span>
                <FontAwesomeIcon className="settings-option-chevron" icon={Icons.chevronRight} />
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <header className={`settings-detail-header settings-option-${activeSection[0]}`}>
            <button className="btn ghost sm settings-back" type="button" onClick={() => setSection("home")}>
              <FontAwesomeIcon icon={Icons.chevronLeft} /> {t("common.back")}
            </button>
            <div className="settings-detail-title">
              <span className="settings-detail-icon"><FontAwesomeIcon icon={Icons[activeSection[2]]} /></span>
              <div>
                <h2>{t(activeSection[1])}</h2>
                <p>{t(activeSection[3])}</p>
              </div>
            </div>
          </header>
          <div className={`settings-content settings-detail-content settings-option-${activeSection[0]}`}>
            {section === "system" && <SystemSection />}
            {section === "store" && <StoreSection />}
            {section === "pos" && <PosSection />}
            {section === "stock" && <StockSection />}
            {section === "currencies" && <CurrenciesSection />}
            {section === "security" && <SecuritySection />}
            {section === "team" && <TeamSection />}
            {section === "devices" && <DeviceManagement />}
            {section === "maintenance" && (
              <MaintenanceSection
                integrity={integrity}
                setIntegrity={setIntegrity}
                appInfo={appInfo}
                onStoreDeleted={props.onStoreDeleted}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

function SettingRow(props: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="settings-row">
      <div className="settings-row-label">
        <strong className="tiny">{props.label}</strong>
        {props.hint && <div className="tiny muted">{props.hint}</div>}
      </div>
      <div className="settings-row-control">{props.children}</div>
    </div>
  );
}

function SystemSection() {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const s = app.settings;
  const autoLockSeconds = getAutoLockTimeoutSeconds(s);
  const set = (key: string, value: unknown) => {
    if (session.token) void app.saveSettings(session.token, { [key]: value }).catch((e) => toastError((e as Error).message));
  };
  return (
    <div className="card">
      <div className="card-body">
        <SettingRow label={t("settings.system.language")}>
          <Select className="select" style={{ width: 180 }} value={app.lang} onChange={(e) => app.setLang(e.target.value as never)}>
            {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </Select>
        </SettingRow>
        <SettingRow label={t("settings.system.theme")}>
          <Select className="select" style={{ width: 180 }} value={app.theme} onChange={(e) => app.setTheme(e.target.value as never)}>
            <option value="light">{t("settings.system.themes.light")}</option>
            <option value="dark">{t("settings.system.themes.dark")}</option>
          </Select>
        </SettingRow>
        <SettingRow label={t("settings.system.dateFormat")}>
          <Select className="select" style={{ width: 180 }} value={String(s["app.date_format"] ?? "dd/MM/yyyy")} onChange={(e) => set("app.date_format", e.target.value)}>
            {["dd/MM/yyyy", "MM/dd/yyyy", "yyyy-MM-dd"].map((f) => <option key={f} value={f}>{f}</option>)}
          </Select>
        </SettingRow>
        <SettingRow label={t("settings.system.numberFormat")}>
          <Select className="select" style={{ width: 180 }} value={String(s["app.number_format"] ?? "fr-FR")} onChange={(e) => set("app.number_format", e.target.value)}>
            {["fr-FR", "en-US"].map((f) => <option key={f} value={f}>{f}</option>)}
          </Select>
        </SettingRow>
        <SettingRow label={t("settings.system.startupScreen")}>
          <Select className="select" style={{ width: 220 }} value={String(s["app.startup.view"] ?? "dashboard")} onChange={(e) => set("app.startup.view", e.target.value)}>
            <option value="dashboard">{t("settings.system.startupOptions.dashboard")}</option>
            <option value="pos">{t("settings.system.startupOptions.pos")}</option>
          </Select>
        </SettingRow>
        <SettingRow label={t("settings.system.autoLock")} hint={t("settings.system.autoLockHint")}>
          <Select
            className="select"
            style={{ width: 220 }}
            value={String(autoLockSeconds)}
            onChange={(e) => set("app.security.auto_lock_seconds", Number(e.target.value))}
          >
            {AUTO_LOCK_TIMEOUT_SECONDS.map((seconds) => (
              <option key={seconds} value={seconds}>
                {seconds === 0
                  ? t("settings.system.autoLockOptions.alwaysOn")
                  : seconds < 60
                    ? t("settings.system.autoLockOptions.seconds", { count: seconds })
                    : t(seconds === 60 ? "settings.system.autoLockOptions.minute" : "settings.system.autoLockOptions.minutes", { count: seconds / 60 })}
              </option>
            ))}
            {!AUTO_LOCK_TIMEOUT_SECONDS.some((seconds) => seconds === autoLockSeconds) && (
              <option value={autoLockSeconds}>
                {t("settings.system.autoLockLegacy", {
                  duration: autoLockSeconds % 60 === 0
                    ? `${autoLockSeconds / 60} min`
                    : `${autoLockSeconds} s`,
                })}
              </option>
            )}
          </Select>
        </SettingRow>
      </div>
    </div>
  );
}

function StoreSection() {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [store, setStore] = useState<Partial<StoreInfo>>({});
  const [taxes, setTaxes] = useState<Array<{ id: string; name: string; rateBp: number; isDefault: boolean; isActive: boolean }> | null>(null);
  const [taxOpen, setTaxOpen] = useState(false);
  const [taxName, setTaxName] = useState("");
  const [taxRate, setTaxRate] = useState("");
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);

  useEffect(() => {
    setStore(app.store ?? {});
    void api.taxesList().then(setTaxes).catch(() => undefined);
  }, [app.store]);

  useEffect(() => {
    let active = true;
    if (!store.logoPath) {
      setLogoPreview(null);
      return () => { active = false; };
    }
    const extension = store.logoPath.split(".").pop()?.toLowerCase();
    const mime = extension === "jpg" || extension === "jpeg" ? "image/jpeg" : `image/${extension ?? "png"}`;
    api.readFileB64(store.logoPath)
      .then((base64) => { if (active) setLogoPreview(`data:${mime};base64,${base64}`); })
      .catch((error: unknown) => { if (active) toastError((error as Error).message); });
    return () => { active = false; };
  }, [store.logoPath]);

  const save = async () => {
    if (!session.token) return;
    try {
      await api.updateStore(session.token, store);
      await app.loadStore();
      toastSuccess(t("common.savedOk"));
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const pickLogo = async () => {
    const path = await open({ multiple: false, filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }] });
    if (!path) return;
    setLogoBusy(true);
    try {
      const stored = await api.importFile(path as string, "logo");
      setStore((s) => ({ ...s, logoPath: stored }));
    } catch (e) { toastError((e as Error).message); } finally { setLogoBusy(false); }
  };

  return (
    <>
      <div className="card mb-2">
        <div className="card-head"><h3>{t("settings.store.identity")}</h3><span className="spacer" /><button className="btn primary sm" onClick={() => void save()}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button></div>
        <div className="card-body">
          <div className="form-grid">
            <Field label={t("wizard.storeName")} required><input className="input" value={store.name ?? ""} onChange={(e) => setStore({ ...store, name: e.target.value })} /></Field>
            <Field label={t("settings.store.legalName")}><input className="input" value={store.legalName ?? ""} onChange={(e) => setStore({ ...store, legalName: e.target.value })} /></Field>
            <Field label={t("wizard.phone")}><input className="input" value={store.phone ?? ""} onChange={(e) => setStore({ ...store, phone: e.target.value })} /></Field>
            <Field label={t("wizard.email")}><input className="input" value={store.email ?? ""} onChange={(e) => setStore({ ...store, email: e.target.value })} /></Field>
            <Field label={t("wizard.address")} className="full"><input className="input" value={store.address ?? ""} onChange={(e) => setStore({ ...store, address: e.target.value })} /></Field>
            <Field label={t("wizard.city")}><input className="input" value={store.city ?? ""} onChange={(e) => setStore({ ...store, city: e.target.value })} /></Field>
            <Field label={t("wizard.region")}><input className="input" value={store.region ?? ""} onChange={(e) => setStore({ ...store, region: e.target.value })} /></Field>
            <Field label={t("wizard.country")}><input className="input" value={store.country ?? ""} onChange={(e) => setStore({ ...store, country: e.target.value })} /></Field>
            <Field label={t("wizard.nif")}><input className="input" value={store.nif ?? ""} onChange={(e) => setStore({ ...store, nif: e.target.value })} /></Field>
            <Field label={t("wizard.stat")}><input className="input" value={store.stat ?? ""} onChange={(e) => setStore({ ...store, stat: e.target.value })} /></Field>
            <Field label={t("wizard.rcs")}><input className="input" value={store.rcs ?? ""} onChange={(e) => setStore({ ...store, rcs: e.target.value })} /></Field>
            <Field label={t("settings.store.otherLegal")} className="full"><textarea className="textarea" rows={3} value={store.otherLegal ?? ""} onChange={(e) => setStore({ ...store, otherLegal: e.target.value })} /></Field>
            <Field label={t("settings.store.logo")}>
              <div className="row">
                <button className="btn ghost sm" disabled={logoBusy} onClick={() => void pickLogo()}><FontAwesomeIcon icon={Icons.image} /> {t("settings.store.changeLogo")}</button>
                {store.logoPath && <Badge tone="green">{t("common.ok")}</Badge>}
              </div>
              {logoPreview && <img src={logoPreview} alt={t("settings.store.logo")} style={{ display: "block", maxWidth: 180, maxHeight: 72, objectFit: "contain", marginTop: 10 }} />}
            </Field>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>{t("settings.store.taxes")}</h3><span className="spacer" />
          <button className="btn ghost sm" onClick={() => setTaxOpen(true)}><FontAwesomeIcon icon={Icons.add} /> {t("settings.store.addTax")}</button>
        </div>
        {!taxes ? <TableSkeleton rows={3} /> : (
          <div className="settings-table-wrap">
            <table className="data">
              <thead><tr><th>{t("common.name")}</th><th className="num">{t("settings.store.taxRateBp")}</th><th>{t("common.status")}</th></tr></thead>
              <tbody>
                {taxes.map((x) => (
                  <tr key={x.id}>
                    <td>{x.name}</td>
                    <td className="num">{(x.rateBp / 100).toFixed(2)} %</td>
                    <td>{x.isDefault ? <Badge tone="green">défaut</Badge> : <Badge tone="gray">{x.isActive ? t("common.active") : t("common.inactive")}</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="table-footer"><span className="tiny muted">{t("settings.store.taxNote")}</span></div>
      </div>

      {taxOpen && (
        <Modal title={t("settings.store.addTax")} onClose={() => setTaxOpen(false)}
          footer={<button className="btn primary" onClick={async () => {
            if (!session.token) return;
            const bp = Math.round(parseFloat(taxRate.replace(",", ".")) * 100);
            if (!taxName.trim() || Number.isNaN(bp) || bp < 0) { toastWarning(t("common.required")); return; }
            try {
              await api.taxSave(session.token, { id: null, name: taxName.trim(), rateBp: bp, isDefault: false, isActive: true });
              setTaxes(await api.taxesList());
              setTaxOpen(false);
              setTaxName("");
              setTaxRate("");
              toastSuccess(t("common.savedOk"));
            } catch (e) { toastError((e as Error).message); }
          }}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button>}
        >
          <Field label={t("taxName") || t("settings.store.taxRateBp")} required>
            <input className="input" value={taxName} onChange={(e) => setTaxName(e.target.value)} placeholder="TVA 20 %" autoFocus />
          </Field>
          <Field label={t("taxRate") || t("wizard.taxRate")} required hint={t("settings.store.taxNote")}>
            <input className="input" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} inputMode="decimal" placeholder="20" />
          </Field>
        </Modal>
      )}
    </>
  );
}

function PosSection() {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [modes, setModes] = useState<PaymentModeRow[] | null>(null);
  const [savingModes, setSavingModes] = useState<Set<string>>(() => new Set());
  const [modeOpen, setModeOpen] = useState(false);
  const [modeName, setModeName] = useState("");
  const [modeCash, setModeCash] = useState(true);
  const [modeRef, setModeRef] = useState(false);

  useEffect(() => { void api.paymentModesList().then(setModes).catch(() => undefined); }, []);

  const setModeActive = async (mode: PaymentModeRow, isActive: boolean) => {
    if (!session.token) return;
    setModes((current) => current?.map((row) => row.id === mode.id ? { ...row, isActive } : row) ?? null);
    setSavingModes((current) => new Set(current).add(mode.id));
    try {
      await api.paymentModeSave(session.token, { ...mode, isActive });
    } catch (e) {
      setModes((current) => current?.map((row) => row.id === mode.id ? mode : row) ?? null);
      toastError((e as Error).message);
    } finally {
      setSavingModes((current) => {
        const next = new Set(current);
        next.delete(mode.id);
        return next;
      });
    }
  };

  const set = (key: string, value: unknown) => {
    if (session.token) void app.saveSettings(session.token, { [key]: value }).catch((e) => toastError((e as Error).message));
  };

  return (
    <>
      <div className="card mb-2">
        <div className="card-head"><h3>{t("settings.pos.printer")}</h3></div>
        <div className="card-body">
          <SettingRow label={t("settings.pos.documentType")}>
            <Select
              className="select"
              style={{ width: 220 }}
              value={String(app.settings["app.pos.document_type"] ?? "ticket")}
              onChange={(e) => set("app.pos.document_type", e.target.value)}
            >
              <option value="ticket">{t("settings.pos.documentTypes.ticket")}</option>
              <option value="invoice">{t("settings.pos.documentTypes.invoice")}</option>
            </Select>
          </SettingRow>
          <SettingRow label={t("settings.pos.ticketFormat")}>
            <Select className="select" style={{ width: 220 }} value={String(app.settings["app.ticket.format"] ?? "ticket80")} onChange={(e) => set("app.ticket.format", e.target.value)}>
              {["ticket58", "ticket80", "a5", "compact", "detailed"].map((f) => <option key={f} value={f}>{t(`settings.pos.formats.${f}`)}</option>)}
            </Select>
          </SettingRow>
          <SettingRow label={t("settings.pos.taxInclusive")}>
            <label className="switch">
              <input type="checkbox" checked={app.settings["app.pos.tax_inclusive"] !== false} onChange={(e) => set("app.pos.tax_inclusive", e.target.checked)} />
              <span className="track" />
            </label>
          </SettingRow>
          <SettingRow label={t("settings.pos.openingFloat")}>
            <input
              className="input" style={{ width: 150 }} inputMode="decimal"
              defaultValue={String(app.settings["app.pos.opening_float"] ?? 0)}
              onBlur={(e) => set("app.pos.opening_float", parseFloat(e.target.value.replace(",", ".")) || 0)}
            />
          </SettingRow>
          <SettingRow label={t("settings.pos.scanner")} hint={t("settings.pos.scannerNote")}>
            <Badge tone="green">{t("common.active")}</Badge>
          </SettingRow>
        </div>
      </div>

      <InvoiceSettingsPanel />

      <div className="card">
        <div className="card-head">
          <h3>{t("settings.pos.payments")}</h3>
          <span className="spacer" />
          <button className="btn ghost sm" onClick={() => setModeOpen(true)}><FontAwesomeIcon icon={Icons.add} /> {t("settings.pos.addPayment")}</button>
        </div>
        {!modes ? <TableSkeleton rows={4} /> : (
          <div className="settings-table-wrap">
            <table className="data">
              <thead><tr><th>{t("common.name")}</th><th>{t("settings.pos.isCashLike")}</th><th>{t("settings.pos.requiresRef")}</th><th>{t("common.status")}</th></tr></thead>
              <tbody>
                {modes.map((m) => (
                  <tr key={m.id}>
                    <td>{m.name}</td>
                    <td>{m.isCashLike ? <Badge tone="green">{t("common.yes")}</Badge> : <Badge tone="gray">{t("common.no")}</Badge>}</td>
                    <td>{m.requiresRef ? <Badge tone="blue">{t("common.yes")}</Badge> : "—"}</td>
                    <td><label className={`settings-payment-toggle ${m.isActive ? "active" : ""}`}>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={m.name}
                        checked={m.isActive}
                        disabled={savingModes.has(m.id)}
                        onChange={(e) => void setModeActive(m, e.currentTarget.checked)}
                      />
                      <span className="track" />
                      <span className="settings-payment-state">{m.isActive ? t("common.active") : t("common.inactive")}</span>
                    </label></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modeOpen && (
        <Modal title={t("settings.pos.addPayment")} onClose={() => setModeOpen(false)}
          footer={<button className="btn primary" onClick={async () => {
            if (!session.token) return;
            if (!modeName.trim()) { toastWarning(t("common.required")); return; }
            try {
              await api.paymentModeSave(session.token, { id: null, code: modeName.toLowerCase().replace(/\W+/g, "_"), name: modeName.trim(), requiresRef: modeRef, isCashLike: modeCash, sort: 99, isActive: true });
              setModes(await api.paymentModesList());
              setModeOpen(false);
              setModeName("");
              toastSuccess(t("common.savedOk"));
            } catch (e) { toastError((e as Error).message); }
          }}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button>}
        >
          <Field label={t("common.name")} required><input className="input" value={modeName} onChange={(e) => setModeName(e.target.value)} autoFocus /></Field>
          <label className="checkbox-row"><input type="checkbox" checked={modeCash} onChange={(e) => setModeCash(e.target.checked)} /> {t("settings.pos.isCashLike")}</label>
          <label className="checkbox-row"><input type="checkbox" checked={modeRef} onChange={(e) => setModeRef(e.target.checked)} /> {t("settings.pos.requiresRef")}</label>
        </Modal>
      )}
    </>
  );
}

interface InvoicePreferences {
  title: string;
  format: string;
  color: string;
  footer: string;
  showLogo: boolean;
  showStoreContact: boolean;
  showLegalInfo: boolean;
  showCustomer: boolean;
  showPayment: boolean;
  showTaxColumn: boolean;
  showDiscountColumn: boolean;
}

function invoicePreferences(settings: Record<string, unknown>, storeFooter?: string | null): InvoicePreferences {
  const color = String(settings["app.invoice.color"] ?? "#0a1f5c");
  const format = settings["app.invoice.format"] === "a5" ? "a5" : "a4";
  return {
    title: String(settings["app.invoice.title"] ?? "FACTURE"),
    format,
    color: /^#[\da-f]{6}$/i.test(color) ? color : "#0a1f5c",
    footer: String(settings["app.invoice.footer"] ?? storeFooter ?? "Merci de votre confiance"),
    showLogo: settings["app.invoice.show_logo"] !== false,
    showStoreContact: settings["app.invoice.show_store_contact"] !== false,
    showLegalInfo: settings["app.invoice.show_legal_info"] !== false,
    showCustomer: settings["app.invoice.show_customer"] !== false,
    showPayment: settings["app.invoice.show_payment"] !== false,
    showTaxColumn: settings["app.invoice.show_tax_column"] !== false,
    showDiscountColumn: settings["app.invoice.show_discount_column"] !== false,
  };
}

function InvoiceSettingsPanel() {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [preferences, setPreferences] = useState(() => invoicePreferences(app.settings, app.store?.otherLegal));
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPreferences(invoicePreferences(app.settings, app.store?.otherLegal));
  }, [app.settings, app.store?.otherLegal]);

  useEffect(() => {
    let active = true;
    const path = preferences.showLogo ? app.store?.logoPath : undefined;
    if (!path) {
      setLogoPreview(null);
      return () => { active = false; };
    }
    const extension = path.split(".").pop()?.toLowerCase();
    const mime = extension === "jpg" || extension === "jpeg" ? "image/jpeg" : `image/${extension ?? "png"}`;
    api.readFileB64(path)
      .then((base64) => { if (active) setLogoPreview(`data:${mime};base64,${base64}`); })
      .catch((error: unknown) => { if (active) toastError((error as Error).message); });
    return () => { active = false; };
  }, [app.store?.logoPath, preferences.showLogo]);

  const update = <K extends keyof InvoicePreferences>(key: K, value: InvoicePreferences[K]) => {
    setPreferences((current) => ({ ...current, [key]: value }));
  };
  const save = async () => {
    if (!session.token) return;
    setSaving(true);
    try {
      await app.saveSettings(session.token, {
        "app.invoice.title": preferences.title.trim() || "FACTURE",
        "app.invoice.format": preferences.format,
        "app.invoice.color": preferences.color,
        "app.invoice.footer": preferences.footer,
        "app.invoice.show_logo": preferences.showLogo,
        "app.invoice.show_store_contact": preferences.showStoreContact,
        "app.invoice.show_legal_info": preferences.showLegalInfo,
        "app.invoice.show_customer": preferences.showCustomer,
        "app.invoice.show_payment": preferences.showPayment,
        "app.invoice.show_tax_column": preferences.showTaxColumn,
        "app.invoice.show_discount_column": preferences.showDiscountColumn,
      });
      toastSuccess(t("common.savedOk"));
    } catch (error) {
      toastError((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="invoice-customizer">
      <header className="invoice-customizer-header">
        <span className="invoice-customizer-icon"><FontAwesomeIcon icon={Icons.invoice} /></span>
        <div className="invoice-customizer-heading">
          <span className="invoice-customizer-eyebrow">{t("settings.pos.invoice")}</span>
          <h3>{t("settings.pos.invoiceEditorTitle")}</h3>
          <p>{t("settings.pos.invoiceEditorDescription")}</p>
        </div>
        <button className="btn primary invoice-customizer-save" type="button" disabled={saving} onClick={() => void save()}>
          <FontAwesomeIcon icon={Icons.save} /> {saving ? t("common.saving") : t("common.save")}
        </button>
      </header>

      <div className="invoice-customizer-layout">
        <div className="invoice-customizer-controls">
          <section className="invoice-editor-group">
            <header className="invoice-editor-group-heading">
              <span><FontAwesomeIcon icon={Icons.magic} /></span>
              <div><h4>{t("settings.pos.invoiceAppearance")}</h4><p>{t("settings.pos.invoiceAppearanceHint")}</p></div>
            </header>
            <div className="invoice-editor-fields">
              <label className="invoice-editor-field invoice-editor-field-wide">
                <span>{t("settings.pos.invoiceTitle")}</span>
                <input maxLength={40} className="input" value={preferences.title} onChange={(event) => update("title", event.target.value)} />
              </label>
              <label className="invoice-editor-field">
                <span>{t("settings.pos.invoiceFormat")}</span>
                <Select className="select" value={preferences.format} onChange={(event) => update("format", event.target.value)}>
                  <option value="a4">A4</option>
                  <option value="a5">A5</option>
                </Select>
              </label>
              <div className="invoice-editor-field invoice-color-field">
                <span>{t("settings.pos.invoiceColor")}</span>
                <div className="invoice-color-control">
                  <input type="color" aria-label={t("settings.pos.invoiceColor")} value={preferences.color} onChange={(event) => update("color", event.target.value)} />
                  <code>{preferences.color.toUpperCase()}</code>
                </div>
                <div className="invoice-color-presets" aria-label={t("settings.pos.invoiceColor")}>
                  {["#0A1F5C", "#0D8174", "#6846C7", "#344054"].map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={`invoice-color-preset${preferences.color.toLowerCase() === color.toLowerCase() ? " active" : ""}`}
                      style={{ backgroundColor: color }}
                      aria-label={color}
                      aria-pressed={preferences.color.toLowerCase() === color.toLowerCase()}
                      onClick={() => update("color", color.toLowerCase())}
                    />
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="invoice-editor-group">
            <header className="invoice-editor-group-heading">
              <span><FontAwesomeIcon icon={Icons.eye} /></span>
              <div><h4>{t("settings.pos.invoiceContent")}</h4><p>{t("settings.pos.invoiceContentHint")}</p></div>
            </header>
            <div className="invoice-editor-toggles">
              {([
                ["showLogo", "invoiceShowLogo"],
                ["showStoreContact", "invoiceShowStoreContact"],
                ["showLegalInfo", "invoiceShowLegalInfo"],
                ["showCustomer", "invoiceShowCustomer"],
                ["showPayment", "invoiceShowPayment"],
                ["showTaxColumn", "invoiceShowTaxColumn"],
                ["showDiscountColumn", "invoiceShowDiscountColumn"],
              ] as const).map(([key, label]) => (
                <label key={key} className="invoice-editor-toggle">
                  <span className="invoice-editor-toggle-copy">{t(`settings.pos.${label}`)}</span>
                  <span className="switch">
                    <input type="checkbox" checked={preferences[key]} onChange={(event) => update(key, event.target.checked)} />
                    <span className="track" />
                  </span>
                </label>
              ))}
            </div>
          </section>

          <section className="invoice-editor-group">
            <header className="invoice-editor-group-heading">
              <span><FontAwesomeIcon icon={Icons.note} /></span>
              <div><h4>{t("settings.pos.invoiceFooter")}</h4><p>{t("settings.pos.invoiceFooterHint")}</p></div>
            </header>
            <textarea
              className="textarea invoice-editor-footer"
              rows={3}
              value={preferences.footer}
              onChange={(event) => update("footer", event.target.value)}
              placeholder={t("settings.pos.invoiceFooterPlaceholder")}
            />
          </section>
        </div>

        <InvoicePreview preferences={preferences} store={app.store} logo={logoPreview} />
      </div>
    </section>
  );
}

function InvoicePreview(props: { preferences: InvoicePreferences; store: StoreInfo | null; logo: string | null }) {
  const { t } = useTranslation();
  const app = useApp();
  const { preferences, store, logo } = props;
  const money = (amount: number) => formatMoney(amount, {
    symbol: app.mainCurrency?.symbol ?? "Ar",
    decimals: app.mainCurrency?.decimals ?? 0,
  });
  const accent = preferences.color;
  const accentText = invoicePreviewContrast(accent);
  const contactLines = [store?.address, store?.city, store?.phone, store?.email].filter(Boolean);
  const legalLines = [
    store?.nif ? `NIF : ${store.nif}` : null,
    store?.stat ? `STAT : ${store.stat}` : null,
    store?.rcs ? `RCS : ${store.rcs}` : null,
  ].filter((line): line is string => Boolean(line));
  const columns = [
    { key: "name", label: t("settings.pos.invoicePreview.item"), visible: true },
    { key: "qty", label: t("settings.pos.invoicePreview.quantity"), visible: true },
    { key: "price", label: t("settings.pos.invoicePreview.unitPrice"), visible: true },
    { key: "discount", label: t("settings.pos.invoicePreview.discount"), visible: preferences.showDiscountColumn },
    { key: "tax", label: t("settings.pos.invoicePreview.tax"), visible: preferences.showTaxColumn },
    { key: "total", label: t("common.total"), visible: true },
  ].filter((column) => column.visible);

  return (
    <aside className="invoice-preview-panel">
      <header className="invoice-preview-heading">
        <div>
          <span className="invoice-customizer-eyebrow">{t("settings.pos.invoicePreview.eyebrow")}</span>
          <h4>{t("settings.pos.invoicePreview.title")}</h4>
        </div>
        <span className="invoice-preview-format">{preferences.format.toUpperCase()}</span>
      </header>
      <p className="invoice-preview-caption">{t("settings.pos.invoicePreview.caption")}</p>
      <div className="invoice-preview-scroll">
        <article className="invoice-preview-page" style={{ "--invoice-accent": accent } as React.CSSProperties}>
          <div className="invoice-preview-topbar" />
          <div className="invoice-preview-page-body">
            <div className="invoice-preview-top">
              <div className="invoice-preview-store">
                {preferences.showLogo && (
                  logo
                    ? <img className="invoice-preview-logo" src={logo} alt="" />
                    : <span className="invoice-preview-logo-placeholder">{(store?.name || "V").slice(0, 1).toUpperCase()}</span>
                )}
                <div>
                  <strong>{store?.name || t("settings.pos.invoicePreview.storeFallback")}</strong>
                  {preferences.showLegalInfo && store?.legalName && <small>{store.legalName}</small>}
                  {preferences.showStoreContact && contactLines.length > 0 && <small>{contactLines.slice(0, 2).join(" · ")}</small>}
                  {preferences.showLegalInfo && legalLines.length > 0 && <small>{legalLines.join(" · ")}</small>}
                </div>
              </div>
              <div className="invoice-preview-document-title">
                <h2 style={{ color: accentText }}>{preferences.title || "FACTURE"}</h2>
                <strong>{t("settings.pos.invoicePreview.number")}</strong>
                <small>{t("settings.pos.invoicePreview.date")}</small>
              </div>
            </div>

            {preferences.showCustomer && (
              <div className="invoice-preview-customer">
                <span className="invoice-preview-customer-rule" />
                <div>
                  <small>{t("settings.pos.invoicePreview.billedTo")}</small>
                  <strong>{t("settings.pos.invoicePreview.customer")}</strong>
                </div>
              </div>
            )}

            <table className="invoice-preview-table">
              <thead>
                <tr style={{ backgroundColor: accent, color: accentText }}>
                  {columns.map((column) => <th key={column.key}>{column.label}</th>)}
                </tr>
              </thead>
              <tbody>
                <tr>
                  {columns.map((column) => (
                    <td key={column.key}>
                      {column.key === "name" ? t("settings.pos.invoicePreview.itemSample")
                        : column.key === "qty" ? "2"
                          : column.key === "price" ? money(26000)
                            : column.key === "discount" ? money(0)
                              : column.key === "tax" ? money(0)
                                : money(52000)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>

            <div className="invoice-preview-summary">
              <div><span>{t("settings.pos.invoicePreview.subtotal")}</span><strong>{money(52000)}</strong></div>
              <div className="invoice-preview-grand-total" style={{ backgroundColor: accent, color: accentText }}>
                <span>{t("settings.pos.invoicePreview.totalDue")}</span><strong>{money(52000)}</strong>
              </div>
            </div>

            {preferences.showPayment && (
              <div className="invoice-preview-payment">
                <small>{t("settings.pos.invoicePreview.payment")}</small>
                <span>{t("settings.pos.invoicePreview.paymentMethod")}</span>
              </div>
            )}
            {preferences.footer.trim() && <footer className="invoice-preview-footer">{preferences.footer}</footer>}
          </div>
        </article>
      </div>
    </aside>
  );
}

function invoicePreviewContrast(color: string): string {
  const hex = color.slice(1);
  const channels = [0, 2, 4].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2] > 0.5 ? "#15212b" : "#ffffff";
}

function StockSection() {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [units, setUnits] = useState<Array<{ id: string; code: string; name: string; kind: string; isActive: boolean }> | null>(null);
  const [unitOpen, setUnitOpen] = useState(false);
  const [unitCode, setUnitCode] = useState("");
  const [unitName, setUnitName] = useState("");
  const [unitKind, setUnitKind] = useState("piece");

  useEffect(() => { void api.unitsList().then(setUnits).catch(() => undefined); }, []);

  const set = (key: string, value: unknown) => {
    if (session.token) void app.saveSettings(session.token, { [key]: value }).catch((e) => toastError((e as Error).message));
  };

  return (
    <>
      <div className="card mb-2">
        <div className="card-head"><h3>{t("settings.stock.alerts")}</h3></div>
        <div className="card-body">
          <SettingRow label={t("settings.stock.expiryAlertDays")}>
            <input
              className="input" style={{ width: 120 }} inputMode="numeric"
              value={String(app.settings["app.inventory.expiry_alert_days"] ?? 30)}
              onChange={(e) => set("app.inventory.expiry_alert_days", parseInt(e.target.value, 10) || 30)}
            />
          </SettingRow>
          <SettingRow label={t("settings.stock.valuation")} hint={t("settings.stock.thresholdNote")}>
            <Select className="select" style={{ width: 180 }} value={String(app.settings["app.inventory.valuation"] ?? "cump")} onChange={(e) => set("app.inventory.valuation", e.target.value)}>
              <option value="fifo">FIFO</option>
              <option value="cump">CUMP</option>
            </Select>
          </SettingRow>
        </div>
      </div>
      <div className="card">
        <div className="card-head">
          <h3>{t("settings.stock.units")}</h3>
          <span className="spacer" />
          <button className="btn ghost sm" onClick={() => setUnitOpen(true)}><FontAwesomeIcon icon={Icons.add} /> {t("settings.stock.addUnit")}</button>
        </div>
        {!units ? <TableSkeleton rows={4} /> : (
          <div className="settings-table-wrap">
            <table className="data">
              <thead><tr><th>{t("settings.stock.unitCode")}</th><th>{t("common.name")}</th><th>{t("common.status")}</th></tr></thead>
              <tbody>
                {units.map((u) => (
                  <tr key={u.id}>
                    <td className="mono tiny">{u.code}</td>
                    <td>{u.name}</td>
                    <td><Badge tone={u.isActive ? "green" : "gray"}>{u.isActive ? t("common.active") : t("common.inactive")}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {unitOpen && (
        <Modal title={t("settings.stock.addUnit")} onClose={() => setUnitOpen(false)}
          footer={<button className="btn primary" onClick={async () => {
            if (!session.token) return;
            if (!unitCode.trim() || !unitName.trim()) { toastWarning(t("common.required")); return; }
            try {
              await api.unitSave(session.token, { id: null, code: unitCode.trim().toUpperCase(), name: unitName.trim(), kind: unitKind, decimals: 0 });
              setUnits(await api.unitsList());
              setUnitOpen(false);
              setUnitCode("");
              setUnitName("");
              toastSuccess(t("common.savedOk"));
            } catch (e) { toastError((e as Error).message); }
          }}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button>}
        >
          <Field label={t("settings.stock.unitCode")} required><input className="input" value={unitCode} onChange={(e) => setUnitCode(e.target.value)} autoFocus /></Field>
          <Field label={t("common.name")} required><input className="input" value={unitName} onChange={(e) => setUnitName(e.target.value)} /></Field>
          <Field label="Kind">
            <Select className="select" value={unitKind} onChange={(e) => setUnitKind(e.target.value)}>
              {["piece", "weight", "volume", "length"].map((k) => <option key={k} value={k}>{k}</option>)}
            </Select>
          </Field>
        </Modal>
      )}
    </>
  );
}

function CurrenciesSection() {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [decimals, setDecimals] = useState("0");
  const [rate, setRate] = useState("1000000");
  const [ratesHistory, setRatesHistory] = useState<Array<{ code: string; rate: number; date: string }>>([]);

  const money = (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 });

  const showHistory = async (cur: string) => {
    try {
      setRatesHistory(await api.exchangeRates(cur));
    } catch { setRatesHistory([]); }
  };

  return (
    <>
      <div className="card mb-2">
        <div className="card-head">
          <h3>{t("settings.currencies.list")}</h3>
          <span className="spacer" />
          <button className="btn ghost sm" onClick={() => setOpen(true)}><FontAwesomeIcon icon={Icons.add} /> {t("settings.currencies.add")}</button>
        </div>
        {!app.currencies ? <TableSkeleton rows={3} /> : (
          <div className="settings-table-wrap">
            <table className="data">
              <thead><tr><th>{t("settings.currencies.code")}</th><th>{t("common.name")}</th><th>{t("settings.currencies.symbol")}</th><th className="num">{t("settings.currencies.decimals")}</th><th className="num">{t("settings.currencies.rate")}</th><th /></tr></thead>
              <tbody>
                {app.currencies.map((c) => (
                  <tr key={c.id}>
                    <td><strong>{c.code}</strong>{c.isMain && <Badge tone="green"> {t("settings.currencies.main")}</Badge>}</td>
                    <td>{c.name}</td>
                    <td>{c.symbol}</td>
                    <td className="num">{c.decimals}</td>
                    <td className="num">{(c.rateToMainScaled / 1_000_000).toFixed(4)}</td>
                    <td className="row-actions">
                      <button className="btn ghost sm" onClick={() => void showHistory(c.code)}>{t("settings.currencies.history")}</button>
                      {session.can("settings.manage") && !c.isMain && (
                        <button className="btn ghost sm" onClick={async () => {
                          if (!session.token) return;
                          try {
                            await api.currencySetMain(session.token, c.code);
                            await app.loadCurrencies();
                            toastSuccess(t("common.savedOk"));
                          } catch (e) { toastError((e as Error).message); }
                        }}>{t("settings.currencies.setMain")}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="table-footer"><span className="tiny muted">{t("settings.currencies.rateNote")}</span></div>
      </div>

      {ratesHistory.length > 0 && (
        <div className="card">
          <div className="card-head"><h3>{t("settings.currencies.history")}</h3></div>
          <div className="settings-table-wrap">
            <table className="data">
              <thead><tr><th>{t("common.date")}</th><th>{t("settings.currencies.code")}</th><th className="num">{t("settings.currencies.rate")}</th></tr></thead>
              <tbody>
                {ratesHistory.slice(0, 30).map((r, i) => (
                  <tr key={i}><td className="tiny">{formatDate(r.date)}</td><td>{r.code}</td><td className="num">{(r.rate / 1_000_000).toFixed(4)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {open && (
        <Modal title={t("settings.currencies.add")} onClose={() => setOpen(false)}
          footer={<button className="btn primary" onClick={async () => {
            if (!session.token) return;
            if (!code.trim() || !name.trim()) { toastWarning(t("common.required")); return; }
            try {
              await api.currencySave(session.token, {
                id: null, code: code.trim().toUpperCase(), name: name.trim(),
                symbol: symbol.trim() || code.trim().toUpperCase(),
                decimals: parseInt(decimals, 10) || 0,
                rateToMainScaled: parseInt(rate, 10) || 1_000_000,
                isMain: false, isActive: true,
              });
              await app.loadCurrencies();
              setOpen(false);
              toastSuccess(t("common.savedOk"));
            } catch (e) { toastError((e as Error).message); }
          }}><FontAwesomeIcon icon={Icons.save} /> {t("common.save")}</button>}
        >
          <div className="form-grid">
            <Field label={t("settings.currencies.code")} required><input className="input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="MGA" autoFocus /></Field>
            <Field label={t("common.name")} required><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ariary" /></Field>
            <Field label={t("settings.currencies.symbol")}><input className="input" value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="Ar" /></Field>
            <Field label={t("settings.currencies.decimals")}><input className="input" value={decimals} onChange={(e) => setDecimals(e.target.value)} inputMode="numeric" /></Field>
            <Field label={t("settings.currencies.rate")} className="full" hint={t("settings.currencies.rateNote")}>
              <input className="input" value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" />
            </Field>
          </div>
          <div className="tiny muted mt-1">{t("settings.currencies.rate")} : 1 = {money(parseInt(rate, 10) || 0)}</div>
        </Modal>
      )}
    </>
  );
}

function SecuritySection() {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const set = (key: string, value: unknown) => {
    if (session.token) void app.saveSettings(session.token, { [key]: value }).catch((e) => toastError((e as Error).message));
  };
  const [pin, setPin] = useState("");
  const [current, setCurrent] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [recovery, setRecovery] = useState<string | null>(null);

  return (
    <>
      <div className="card mb-2">
        <div className="card-head"><h3>{t("settings.security.protectFinanceAccess")}</h3></div>
        <div className="card-body">
          <SettingRow label={t("settings.security.requireVerification")} hint={t("settings.security.requireVerificationHint")}>
            <input
              type="checkbox"
              aria-label={t("settings.security.requireVerification")}
              checked={app.settings["app.security.protect_pos_accounting"] === true}
              onChange={(event) => set("app.security.protect_pos_accounting", event.target.checked)}
            />
          </SettingRow>
        </div>
      </div>

      <div className="card mb-2">
        <div className="card-head"><h3>{t("settings.security.myPin")}</h3></div>
        <div className="card-body">
          <div className="row wrap">
            <input className="input" style={{ width: 160 }} inputMode="numeric" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} placeholder={t("settings.security.pin")} />
            <button className="btn primary sm" disabled={pin.length < 4} onClick={async () => {
              if (!session.token) return;
              try {
                await api.setPin(session.token, null, pin);
                toastSuccess(t("common.savedOk"));
                setPin("");
              } catch (e) { toastError((e as Error).message); }
            }}><FontAwesomeIcon icon={Icons.save} /> {t("settings.security.changePin")}</button>
          </div>
        </div>
      </div>

      <div className="card mb-2">
        <div className="card-head"><h3>{t("settings.security.myPassword")}</h3></div>
        <div className="card-body">
          <div className="form-grid">
            <Field label={t("settings.security.currentPassword")}><input className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
            <Field label={t("settings.security.newPassword")}><input className="input" type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} /></Field>
            <Field label={t("settings.security.confirmPassword")}><input className="input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
          </div>
          <button className="btn primary sm" disabled={!current || !newPw || newPw !== confirm} onClick={async () => {
            if (!session.token) return;
            try {
              await api.changePassword(session.token, null, newPw);
              toastSuccess(t("settings.security.passwordChanged"));
              setCurrent("");
              setNewPw("");
              setConfirm("");
            } catch (e) { toastError((e as Error).message); }
          }}><FontAwesomeIcon icon={Icons.save} /> {t("settings.security.changePassword")}</button>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>{t("settings.security.recoveryCode")}</h3></div>
        <div className="card-body">
          <button className="btn ghost sm" onClick={async () => {
            if (!session.token) return;
            try {
              const code = await api.generateRecoveryCode(session.token, null);
              setRecovery(code);
            } catch (e) { toastError((e as Error).message); }
          }}><FontAwesomeIcon icon={Icons.magic} /> {t("settings.security.generateRecovery")}</button>
          {recovery && (
            <div className="mt-2">
              <div className="mono" style={{ fontSize: 22, fontWeight: 700, color: "var(--accent)" }}>{recovery}</div>
              <div className="tiny muted">{t("settings.security.recoveryShown")}</div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function TeamSection() {
  const { t } = useTranslation();
  const session = useSession();
  const token = session.token;
  const [users, setUsers] = useState<UserView[] | null>(null);
  const [roles, setRoles] = useState<RoleDefinition[] | null>(null);
  const [permissions, setPermissions] = useState<PermissionView[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [userEditor, setUserEditor] = useState<{
    user?: UserView;
    username: string;
    fullName: string;
    password: string;
    pin: string;
    roleIds: string[];
  } | null>(null);
  const [roleEditor, setRoleEditor] = useState<{
    role?: RoleDefinition;
    name: string;
    permissions: string[];
  } | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<UserView | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const [nextUsers, nextRoles, nextPermissions] = await Promise.all([
        api.usersList(token),
        api.rolesList(token),
        api.permissionsList(token),
      ]);
      setUsers(nextUsers);
      setRoles(nextRoles);
      setPermissions(nextPermissions);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  const assignableRoles = (roles ?? []).filter((role) => role.code !== "owner" && role.code !== "custom");
  const permissionGroups = (permissions ?? []).reduce<Record<string, PermissionView[]>>((groups, permission) => {
    (groups[permission.module] ??= []).push(permission);
    return groups;
  }, {});

  const openNewUser = () => setUserEditor({
    username: "",
    fullName: "",
    password: "",
    pin: "",
    roleIds: [],
  });

  const openUserRoles = (user: UserView) => setUserEditor({
    user,
    username: user.username,
    fullName: user.fullName,
    password: "",
    pin: "",
    roleIds: user.roles.filter((role) => role.code !== "owner").map((role) => role.id),
  });

  const saveUser = async () => {
    if (!token || !userEditor || userEditor.roleIds.length === 0) return;
    setBusy(true);
    try {
      if (userEditor.user) {
        await api.userRolesSet(token, userEditor.user.id, userEditor.roleIds);
      } else {
        await api.userCreate(token, {
          username: userEditor.username.trim(),
          fullName: userEditor.fullName.trim(),
          password: userEditor.password,
          pin: userEditor.pin || null,
          roleIds: userEditor.roleIds,
        });
      }
      setUserEditor(null);
      toastSuccess(t("common.savedOk"));
      await load();
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const setUserActive = async (user: UserView, active: boolean) => {
    if (!token) return;
    setBusy(true);
    try {
      await api.userActiveSet(token, user.id, active);
      toastSuccess(t(active ? "settings.security.userActivated" : "settings.security.userDeactivated"));
      setDeactivateTarget(null);
      await load();
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveRole = async () => {
    if (!token || !roleEditor) return;
    const slug = roleEditor.name.trim().toLowerCase().normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!roleEditor.role && !slug) {
      toastWarning(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      const role: RoleDefinition = {
        id: roleEditor.role?.id ?? null,
        code: roleEditor.role?.code ?? `custom_${slug}`,
        name: roleEditor.name.trim(),
        permissions: roleEditor.permissions,
        isSystem: false,
      };
      await api.roleSave(token, role);
      setRoleEditor(null);
      toastSuccess(t("common.savedOk"));
      await load();
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!session.can("employees.manage")) return null;

  return (
    <>
      <div className="card mb-2">
        <div className="card-head">
          <h3>{t("settings.security.teamTitle")}</h3>
          <span className="spacer" />
          <button className="btn ghost sm" disabled={loading} onClick={() => void load()}>
            <FontAwesomeIcon icon={Icons.restore} /> {t("common.refresh")}
          </button>
          <button className="btn primary sm" onClick={openNewUser}>
            <FontAwesomeIcon icon={Icons.add} /> {t("settings.security.addUser")}
          </button>
        </div>
        <div className="card-body tiny muted">{t("settings.security.teamHint")}</div>
        {error && <div className="card-body"><div className="license-error" role="alert">{error}</div></div>}
        {loading || !users || !roles ? <TableSkeleton rows={4} /> : users.length === 0 ? (
          <div className="card-body"><EmptyState icon="users" title={t("common.emptyTitle")} /></div>
        ) : (
          <div className="settings-table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>{t("employees.fullName")}</th>
                  <th>{t("settings.security.username")}</th>
                  <th>{t("settings.security.roles")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("settings.security.lastLogin")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => {
                  const isOwner = user.roles.some((role) => role.code === "owner");
                  const isSelf = user.id === session.ctx?.userId;
                  return (
                    <tr key={user.id}>
                      <td><strong>{user.fullName}</strong></td>
                      <td>{user.username}</td>
                      <td>{user.roles.map((role) => (
                        <Badge key={role.id} tone={role.code === "admin" || role.code === "owner" ? "blue" : "gray"}>
                          {t(`settings.security.roleNames.${role.code}`, { defaultValue: role.name })}
                        </Badge>
                      ))}</td>
                      <td><Badge tone={user.isActive ? "green" : "red"}>{t(user.isActive ? "common.active" : "common.inactive")}</Badge></td>
                      <td className="tiny">{user.lastLoginAt ? formatDate(user.lastLoginAt) : "—"}</td>
                      <td className="row-actions">
                        {!isOwner && !isSelf && (
                          <>
                            <button className="btn ghost sm" disabled={busy} onClick={() => openUserRoles(user)}>
                              {t("settings.security.editRoles")}
                            </button>
                            <button
                              className={`btn ${user.isActive ? "danger" : "ghost"} sm`}
                              disabled={busy}
                              onClick={() => user.isActive ? setDeactivateTarget(user) : void setUserActive(user, true)}
                            >
                              {t(user.isActive ? "settings.security.deactivateUser" : "settings.security.activateUser")}
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h3>{t("settings.security.roleCatalog")}</h3>
          <span className="spacer" />
          <button className="btn primary sm" disabled={!permissions} onClick={() => setRoleEditor({ name: "", permissions: [] })}>
            <FontAwesomeIcon icon={Icons.add} /> {t("settings.security.addRole")}
          </button>
        </div>
        {!roles ? <TableSkeleton rows={3} /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>{t("settings.security.role")}</th><th>{t("settings.security.roleType")}</th><th className="num">{t("settings.security.permissionCount")}</th><th>{t("common.actions")}</th></tr></thead>
              <tbody>
                {roles.filter((role) => role.code !== "custom").map((role) => (
                  <tr key={role.id ?? role.code}>
                    <td><strong>{t(`settings.security.roleNames.${role.code}`, { defaultValue: role.name })}</strong></td>
                    <td><Badge tone={role.isSystem ? "gray" : "blue"}>{t(role.isSystem ? "settings.security.builtInRole" : "settings.security.customRole")}</Badge></td>
                    <td className="num">{role.permissions.length}</td>
                    <td className="row-actions">
                      {!role.isSystem && (
                        <button className="btn ghost sm" onClick={() => setRoleEditor({ role, name: role.name, permissions: [...role.permissions] })}>
                          {t("common.edit")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {userEditor && (
        <Modal
          title={t(userEditor.user ? "settings.security.editUserRoles" : "settings.security.addUser")}
          onClose={() => setUserEditor(null)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setUserEditor(null)}>{t("common.cancel")}</button>
              <button className="btn primary" disabled={busy || userEditor.roleIds.length === 0 ||
                (!userEditor.user && (!userEditor.username.trim() || !userEditor.fullName.trim() ||
                  userEditor.password.length < 8 || !/[A-Za-z]/.test(userEditor.password) || !/[0-9]/.test(userEditor.password) ||
                  (userEditor.pin.length > 0 && userEditor.pin.length < 4)))}
                onClick={() => void saveUser()}>
                <FontAwesomeIcon icon={Icons.save} /> {t("common.save")}
              </button>
            </>
          }
        >
          {!userEditor.user && (
            <div className="form-grid">
              <Field label={t("employees.fullName")} required>
                <input className="input" value={userEditor.fullName} onChange={(e) => setUserEditor({ ...userEditor, fullName: e.target.value })} />
              </Field>
              <Field label={t("settings.security.username")} required>
                <input className="input" value={userEditor.username} onChange={(e) => setUserEditor({ ...userEditor, username: e.target.value })} autoComplete="username" />
              </Field>
              <Field label={t("settings.security.newPassword")} required hint={t("settings.security.passwordRule")}>
                <input className="input" type="password" value={userEditor.password} onChange={(e) => setUserEditor({ ...userEditor, password: e.target.value })} autoComplete="new-password" />
              </Field>
              <Field label={t("settings.security.pin")} hint={t("settings.security.optionalPin")}>
                <input className="input" inputMode="numeric" maxLength={8} value={userEditor.pin} onChange={(e) => setUserEditor({ ...userEditor, pin: e.target.value.replace(/\D/g, "") })} />
              </Field>
            </div>
          )}
          <h4 className="mt-2">{t("settings.security.assignRoles")}</h4>
          <div className="form-grid">
            {assignableRoles.map((role) => (
              <label key={role.id ?? role.code} className="row">
                <input
                  type="checkbox"
                  checked={role.id ? userEditor.roleIds.includes(role.id) : false}
                  onChange={(e) => {
                    if (!role.id) return;
                    const roleIds = e.target.checked
                      ? [...userEditor.roleIds, role.id]
                      : userEditor.roleIds.filter((id) => id !== role.id);
                    setUserEditor({ ...userEditor, roleIds });
                  }}
                />
                <span>{t(`settings.security.roleNames.${role.code}`, { defaultValue: role.name })}</span>
              </label>
            ))}
          </div>
        </Modal>
      )}

      {roleEditor && (
        <Modal
          title={t(roleEditor.role ? "settings.security.editRole" : "settings.security.addRole")}
          wide
          onClose={() => setRoleEditor(null)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setRoleEditor(null)}>{t("common.cancel")}</button>
              <button className="btn primary" disabled={busy || !roleEditor.name.trim() || roleEditor.permissions.length === 0} onClick={() => void saveRole()}>
                <FontAwesomeIcon icon={Icons.save} /> {t("common.save")}
              </button>
            </>
          }
        >
          <Field label={t("settings.security.roleName")} required>
            <input className="input" value={roleEditor.name} onChange={(e) => setRoleEditor({ ...roleEditor, name: e.target.value })} />
          </Field>
          <div className="mt-2">
            <strong>{t("settings.security.permissions")}</strong>
            {Object.entries(permissionGroups).map(([module, rows]) => (
              <div className="card mt-1" key={module}>
                <div className="card-head"><h4>{t(`settings.security.permissionModules.${module}`, { defaultValue: module })}</h4></div>
                <div className="card-body form-grid">
                  {rows.map((permission) => (
                    <label className="row" key={permission.code} title={permission.code}>
                      <input
                        type="checkbox"
                        checked={roleEditor.permissions.includes(permission.code)}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...roleEditor.permissions, permission.code]
                            : roleEditor.permissions.filter((code) => code !== permission.code);
                          setRoleEditor({ ...roleEditor, permissions: next });
                        }}
                      />
                      <span>{permission.description || permission.code}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {deactivateTarget && (
        <ConfirmDialog
          title={t("settings.security.deactivateUser")}
          message={t("settings.security.deactivateConfirm", { user: deactivateTarget.fullName })}
          danger
          onConfirm={() => void setUserActive(deactivateTarget, false)}
          onCancel={() => setDeactivateTarget(null)}
        />
      )}
    </>
  );
}

function MaintenanceSection(props: {
  integrity: string | null;
  setIntegrity: (v: string) => void;
  appInfo: { version: string; dataDir: string } | null;
  onStoreDeleted: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [backups, setBackups] = useState<Array<{ path: string; sizeBytes: number; sha256: string; createdAt: string; kind: string; appVersion: string }> | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetTarget, setResetTarget] = useState<"business" | "store" | null>(null);
  const [resetConfirmation, setResetConfirmation] = useState("");

  const load = useCallback(async () => {
    if (!session.token) return;
    try {
      setBackups(await api.backupsList(session.token));
    } catch { setBackups([]); }
  }, [session.token]);
  useEffect(() => { void load(); }, [load]);

  const backupNow = async () => {
    if (!session.token) return;
    setBusy(true);
    try {
      const dir = await open({ directory: true, multiple: false, title: t("settings.maintenance.backupDest") });
      if (!dir) return;
      await api.backupCreate(session.token, dir as string, "manual");
      toastSuccess(t("common.savedOk"));
      await load();
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const runDiagnostic = async () => {
    if (!session.token) return;
    try {
      const res = await api.dbIntegrity();
      props.setIntegrity(res.result);
      toastSuccess(t("settings.maintenance.dbIntegrity") + " : " + res.result);
    } catch (e) { toastError((e as Error).message); }
  };

  return (
    <>
      <div className="card mb-2">
        <div className="card-head"><h3>{t("settings.maintenance.backups")}</h3><span className="spacer" />
          <button className="btn accent sm" disabled={busy} onClick={() => void backupNow()}><FontAwesomeIcon icon={Icons.database} /> {t("settings.maintenance.backupNow")}</button>
        </div>
        {!backups ? <TableSkeleton rows={3} /> : backups.length === 0 ? <EmptyState icon="database" title={t("common.emptyTitle")} text={t("settings.maintenance.autoBackupNote")} /> : (
          <div className="settings-table-wrap">
            <table className="data">
              <thead><tr><th>{t("common.date")}</th><th>{t("settings.maintenance.backupKind.manual")}</th><th className="num">Taille</th><th>{t("layout.version")}</th><th className="num">{t("common.actions")}</th></tr></thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.path}>
                    <td className="tiny nowrap">{formatDate(b.createdAt)} {b.createdAt.slice(11, 16)}</td>
                    <td><Badge tone="blue">{t(`settings.maintenance.backupKind.${b.kind}`, { defaultValue: b.kind })}</Badge></td>
                    <td className="num">{(b.sizeBytes / 1024).toFixed(0)} Ko</td>
                    <td className="tiny">{b.appVersion}</td>
                    <td className="row-actions">
                      <button className="btn ghost sm icon-only" title={t("settings.maintenance.verify")} onClick={async () => {
                        try {
                          const res = await api.backupVerify(session.token!, b.path);
                          toastSuccess(t("settings.maintenance.integrity") + " : " + res.integrity);
                        } catch (e) { toastError((e as Error).message); }
                      }}><FontAwesomeIcon icon={Icons.check} /></button>
                      <button className="btn danger sm" onClick={() => setRestoreTarget(b.path)}>
                        <FontAwesomeIcon icon={Icons.restore} /> {t("settings.maintenance.restore")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="table-footer"><span className="tiny muted">{t("settings.maintenance.autoBackupNote")}</span></div>
      </div>

      <div className="card mb-2">
        <div className="card-head"><h3>{t("settings.maintenance.diagnostic")}</h3></div>
        <div className="card-body row wrap">
          <button className="btn ghost sm" onClick={() => void runDiagnostic()}><FontAwesomeIcon icon={Icons.server} /> {t("settings.maintenance.runDiagnostic")}</button>
          {props.integrity && <Badge tone={props.integrity === "ok" ? "green" : "red"}>{t("settings.maintenance.dbIntegrity")} : {props.integrity}</Badge>}
        </div>
      </div>

      {session.isAdmin() && (
        <div className="card mb-2">
          <div className="card-head"><h3>{t("settings.maintenance.resetTitle")}</h3></div>
          <div className="card-body">
            <p className="tiny muted">{t("settings.maintenance.resetDescription")}</p>
            <div className="row wrap">
              <button className="btn danger sm" disabled={busy} onClick={() => { setResetConfirmation(""); setResetTarget("business"); }}>
                <FontAwesomeIcon icon={Icons.trash} /> {t("settings.maintenance.resetBusiness")}
              </button>
              <button className="btn danger sm" disabled={busy} onClick={() => { setResetConfirmation(""); setResetTarget("store"); }}>
                <FontAwesomeIcon icon={Icons.close} /> {t("settings.maintenance.deleteStore")}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-head"><h3>{t("settings.maintenance.appVersion")}</h3></div>
        <div className="card-body">
          <div className="row wrap">
            <Badge tone="blue">VAROTRA {props.appInfo?.version ?? "1.0.0"}</Badge>
            <span className="tiny muted ellipsis">{props.appInfo?.dataDir}</span>
            <button className="btn ghost sm" onClick={() => props.appInfo && void api.openPath(props.appInfo.dataDir)}>
              <FontAwesomeIcon icon={Icons.chevronRight} /> {t("settings.maintenance.openFolder")}
            </button>
          </div>
        </div>
      </div>

      {restoreTarget && (
        <ConfirmDialog
          title={t("settings.maintenance.restore")}
          message={t("settings.maintenance.restoreConfirm")}
          danger
          onConfirm={async () => {
            if (!session.token) return;
            try {
              const res = await api.backupRestore(session.token, restoreTarget);
              toastSuccess(t("settings.maintenance.restored", { integrity: res.integrity }));
              setRestoreTarget(null);
              await app.loadStore();
              await app.loadBoot();
              await load();
            } catch (e) { toastError((e as Error).message); setRestoreTarget(null); }
          }}
          onCancel={() => setRestoreTarget(null)}
        />
      )}

      {resetTarget && (
        <Modal
          title={resetTarget === "business" ? t("settings.maintenance.resetBusiness") : t("settings.maintenance.deleteStore")}
          onClose={() => { if (!busy) { setResetTarget(null); setResetConfirmation(""); } }}
          footer={
            <>
              <button className="btn ghost" disabled={busy} onClick={() => { setResetTarget(null); setResetConfirmation(""); }}>
                {t("common.cancel")}
              </button>
              <button
                className="btn danger"
                disabled={busy || resetConfirmation.trim() !== (resetTarget === "business" ? t("settings.maintenance.resetBusinessPhrase") : t("settings.maintenance.deleteStorePhrase"))}
                onClick={async () => {
                  if (!session.token) return;
                  setBusy(true);
                  try {
                    if (resetTarget === "business") {
                      await api.resetBusinessData(session.token);
                      useCart.getState().clear();
                      await Promise.all([app.loadStore(), app.loadBoot()]);
                      toastSuccess(t("settings.maintenance.resetDone"));
                      setResetTarget(null);
                    } else {
                      await api.deleteStoreAccount(session.token);
                      toastSuccess(t("settings.maintenance.storeDeleted"));
                      await props.onStoreDeleted();
                    }
                  } catch (e) {
                    toastError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? t("common.loading") : t("settings.maintenance.confirmDestructive")}
              </button>
            </>
          }
        >
          <p>{t(resetTarget === "business" ? "settings.maintenance.resetBusinessConfirm" : "settings.maintenance.deleteStoreConfirm")}</p>
          <p className="tiny muted">{t("settings.maintenance.backupBeforeReset")}</p>
          <Field label={t("settings.maintenance.typeToConfirm", {
            phrase: t(resetTarget === "business" ? "settings.maintenance.resetBusinessPhrase" : "settings.maintenance.deleteStorePhrase"),
          })}>
            <input
              className="input"
              autoFocus
              value={resetConfirmation}
              onChange={(e) => setResetConfirmation(e.target.value)}
              disabled={busy}
            />
          </Field>
        </Modal>
      )}
    </>
  );
}

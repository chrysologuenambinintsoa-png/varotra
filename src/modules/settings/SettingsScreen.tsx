// Paramètres — système, magasin, caisse, stock, comptabilité, sécurité,
// maintenance (sauvegardes/restauration/diagnostic), devises.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ConfirmDialog, EmptyState, Field, Modal, TableSkeleton, toastError, toastSuccess, toastWarning } from "@/components/ui";
import { api } from "@/services/api";
import { useApp, useSession, type StoreInfo } from "@/stores/app";
import { useCart } from "@/stores/cart";
import { LANGUAGES } from "@/i18n";
import { formatDate, formatMoney } from "@/services/format";

type Section = "system" | "store" | "pos" | "stock" | "currencies" | "security" | "maintenance";

export function SettingsModule() {
  const { t } = useTranslation();
  const [section, setSection] = useState<Section>("system");
  const [integrity, setIntegrity] = useState<string | null>(null);
  const [appInfo, setAppInfo] = useState<{ version: string; dataDir: string } | null>(null);

  useEffect(() => {
    void api.appInfo().then(setAppInfo).catch(() => undefined);
  }, []);

  const sections: Array<[Section, string, keyof typeof Icons]> = [
    ["system", "settings.sections.system", "settings"],
    ["store", "settings.sections.store", "building"],
    ["pos", "settings.sections.pos", "pos"],
    ["stock", "settings.sections.stock", "inventory"],
    ["currencies", "settings.sections.currencies", "moneyBills"],
    ["security", "settings.sections.security", "security"],
    ["maintenance", "settings.sections.maintenance", "database"],
  ];
  const activeSection = sections.find(([key]) => key === section)!;

  return (
    <div className="settings-page">
      <header className="settings-header">
        <span className="settings-header-icon"><FontAwesomeIcon icon={Icons.settings} /></span>
        <div className="settings-header-copy">
          <h1>{t("settings.title")}</h1>
          <p>{t("settings.subtitle")}</p>
        </div>
      </header>
      <nav className="settings-nav" aria-label={t("settings.title")}>
        {sections.map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            className={`settings-nav-item ${section === key ? "active" : ""}`}
            onClick={() => setSection(key)}
            aria-pressed={section === key}
          >
            <span className="settings-nav-icon"><FontAwesomeIcon icon={Icons[icon]} /></span>
            <span>{t(label)}</span>
          </button>
        ))}
      </nav>
      <div className="settings-section-heading">
        <span>{t("settings.sectionLabel")}</span>
        <h2>{t(activeSection[1])}</h2>
      </div>

      <div className="settings-content">
        {section === "system" && <SystemSection />}
        {section === "store" && <StoreSection />}
        {section === "pos" && <PosSection />}
        {section === "stock" && <StockSection />}
        {section === "currencies" && <CurrenciesSection />}
        {section === "security" && <SecuritySection />}
        {section === "maintenance" && (
          <MaintenanceSection
            integrity={integrity}
            setIntegrity={setIntegrity}
            appInfo={appInfo}
          />
        )}
      </div>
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
  const set = (key: string, value: unknown) => {
    if (session.token) void app.saveSettings(session.token, { [key]: value });
  };
  return (
    <div className="card">
      <div className="card-body">
        <SettingRow label={t("settings.system.language")}>
          <select className="select" style={{ width: 180 }} value={app.lang} onChange={(e) => app.setLang(e.target.value as never)}>
            {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </SettingRow>
        <SettingRow label={t("settings.system.theme")}>
          <select className="select" style={{ width: 180 }} value={app.theme} onChange={(e) => app.setTheme(e.target.value as never)}>
            <option value="light">{t("settings.system.themes.light")}</option>
            <option value="dark">{t("settings.system.themes.dark")}</option>
          </select>
        </SettingRow>
        <SettingRow label={t("settings.system.dateFormat")}>
          <select className="select" style={{ width: 180 }} value={String(s["app.date_format"] ?? "dd/MM/yyyy")} onChange={(e) => set("app.date_format", e.target.value)}>
            {["dd/MM/yyyy", "MM/dd/yyyy", "yyyy-MM-dd"].map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </SettingRow>
        <SettingRow label={t("settings.system.numberFormat")}>
          <select className="select" style={{ width: 180 }} value={String(s["app.number_format"] ?? "fr-FR")} onChange={(e) => set("app.number_format", e.target.value)}>
            {["fr-FR", "en-US"].map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </SettingRow>
        <SettingRow label={t("settings.system.startupScreen")}>
          <select className="select" style={{ width: 220 }} value={String(s["app.startup.view"] ?? "dashboard")} onChange={(e) => set("app.startup.view", e.target.value)}>
            <option value="dashboard">{t("settings.system.startupOptions.dashboard")}</option>
            <option value="pos">{t("settings.system.startupOptions.pos")}</option>
          </select>
        </SettingRow>
        <SettingRow label={t("settings.system.autoLock")} hint={t("settings.system.autoLockOff")}>
          <input
            className="input" style={{ width: 120 }} inputMode="numeric"
            value={String(s["app.security.auto_lock_minutes"] ?? 0)}
            onChange={(e) => set("app.security.auto_lock_minutes", parseInt(e.target.value, 10) || 0)}
          />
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

  useEffect(() => {
    setStore(app.store ?? {});
    void api.taxesList().then(setTaxes).catch(() => undefined);
  }, [app.store]);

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
            <Field label={t("wizard.phone")}><input className="input" value={store.phone ?? ""} onChange={(e) => setStore({ ...store, phone: e.target.value })} /></Field>
            <Field label={t("wizard.email")}><input className="input" value={store.email ?? ""} onChange={(e) => setStore({ ...store, email: e.target.value })} /></Field>
            <Field label={t("wizard.address")} className="full"><input className="input" value={store.address ?? ""} onChange={(e) => setStore({ ...store, address: e.target.value })} /></Field>
            <Field label={t("wizard.city")}><input className="input" value={store.city ?? ""} onChange={(e) => setStore({ ...store, city: e.target.value })} /></Field>
            <Field label={t("wizard.region")}><input className="input" value={store.region ?? ""} onChange={(e) => setStore({ ...store, region: e.target.value })} /></Field>
            <Field label={t("wizard.country")}><input className="input" value={store.country ?? ""} onChange={(e) => setStore({ ...store, country: e.target.value })} /></Field>
            <Field label={t("wizard.nif")}><input className="input" value={store.nif ?? ""} onChange={(e) => setStore({ ...store, nif: e.target.value })} /></Field>
            <Field label={t("wizard.stat")}><input className="input" value={store.stat ?? ""} onChange={(e) => setStore({ ...store, stat: e.target.value })} /></Field>
            <Field label={t("wizard.rcs")}><input className="input" value={store.rcs ?? ""} onChange={(e) => setStore({ ...store, rcs: e.target.value })} /></Field>
            <Field label={t("settings.store.logo")}>
              <div className="row">
                <button className="btn ghost sm" disabled={logoBusy} onClick={() => void pickLogo()}><FontAwesomeIcon icon={Icons.image} /> {t("settings.store.changeLogo")}</button>
                {store.logoPath && <Badge tone="green">{t("common.ok")}</Badge>}
              </div>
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
  const [modes, setModes] = useState<Array<{ id: string; name: string; requiresRef: boolean; isCashLike: boolean; sort: number; isActive: boolean }> | null>(null);
  const [modeOpen, setModeOpen] = useState(false);
  const [modeName, setModeName] = useState("");
  const [modeCash, setModeCash] = useState(true);
  const [modeRef, setModeRef] = useState(false);

  useEffect(() => { void api.paymentModesList().then(setModes).catch(() => undefined); }, []);

  const set = (key: string, value: unknown) => {
    if (session.token) void app.saveSettings(session.token, { [key]: value });
  };

  return (
    <>
      <div className="card mb-2">
        <div className="card-head"><h3>{t("settings.pos.printer")}</h3></div>
        <div className="card-body">
          <SettingRow label={t("settings.pos.documentType")}>
            <select
              className="select"
              style={{ width: 220 }}
              value={String(app.settings["app.pos.document_type"] ?? "ticket")}
              onChange={(e) => set("app.pos.document_type", e.target.value)}
            >
              <option value="ticket">{t("settings.pos.documentTypes.ticket")}</option>
              <option value="invoice">{t("settings.pos.documentTypes.invoice")}</option>
            </select>
          </SettingRow>
          <SettingRow label={t("settings.pos.ticketFormat")}>
            <select className="select" style={{ width: 220 }} value={String(app.settings["app.ticket.format"] ?? "ticket80")} onChange={(e) => set("app.ticket.format", e.target.value)}>
              {["ticket58", "ticket80", "a5", "compact", "detailed"].map((f) => <option key={f} value={f}>{t(`settings.pos.formats.${f}`)}</option>)}
            </select>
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
                    <td><label className="switch">
                      <input type="checkbox" checked={m.isActive} onChange={async (e) => {
                        if (!session.token) return;
                        try {
                          await api.paymentModeSave(session.token, { ...m, isActive: e.target.checked });
                          setModes(await api.paymentModesList());
                        } catch (err) { toastError((err as Error).message); }
                      }} />
                      <span className="track" />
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
    if (session.token) void app.saveSettings(session.token, { [key]: value });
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
            <select className="select" style={{ width: 180 }} value={String(app.settings["app.inventory.valuation"] ?? "cump")} onChange={(e) => set("app.inventory.valuation", e.target.value)}>
              <option value="fifo">FIFO</option>
              <option value="cump">CUMP</option>
            </select>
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
            <select className="select" value={unitKind} onChange={(e) => setUnitKind(e.target.value)}>
              {["piece", "weight", "volume", "length"].map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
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
  const session = useSession();
  const [pin, setPin] = useState("");
  const [current, setCurrent] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [helloState, setHelloState] = useState<{ registered: boolean; available: boolean } | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);

  useEffect(() => {
    if (session.token && session.ctx) {
      void api.helloStatus(session.token, session.ctx.username).then(setHelloState).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.token]);

  const rpId = window.location.hostname || "tauri.localhost";

  const registerHello = async () => {
    if (!session.token || !session.ctx) return;
    try {
      const start = await api.helloRegisterStart(session.token, session.ctx.username, rpId);
      const challenge = Uint8Array.from(atob(start.challenge.replace(/-/g, "+").replace(/_/g, "/") + "=="), (c) => c.charCodeAt(0));
      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: "VAROTRA", id: rpId },
          user: {
            id: Uint8Array.from(session.ctx.userId, (c: string) => c.charCodeAt(0)),
            name: session.ctx.username,
            displayName: session.ctx.fullName,
          },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: { userVerification: "required", authenticatorAttachment: "platform" },
          timeout: 60_000,
        },
      })) as PublicKeyCredential | null;
      if (!cred) throw new Error(t("auth.helloUnavailable"));
      const response = cred.response as AuthenticatorAttestationResponse;
      const toB64url = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      await api.helloRegisterFinish(session.token, session.ctx.username, {
        id: cred.id,
        response: {
          clientDataJson: toB64url(response.clientDataJSON),
          attestationObject: toB64url(response.attestationObject),
        },
      });
      setHelloState(await api.helloStatus(session.token, session.ctx.username));
      toastSuccess(t("settings.security.helloRegistered"));
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  return (
    <>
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

      <div className="card mb-2">
        <div className="card-head"><h3>{t("settings.security.helloSetup")}</h3></div>
        <div className="card-body row wrap">
          {helloState ? (
            helloState.registered ? <Badge tone="green">{t("settings.security.helloRegistered")}</Badge> : (
              <button className="btn ghost sm" onClick={() => void registerHello()}>
                <FontAwesomeIcon icon={Icons.security} /> {t("settings.security.helloRegister")}
              </button>
            )
          ) : <span className="tiny muted">{t("auth.helloUnavailable")}</span>}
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

function MaintenanceSection(props: {
  integrity: string | null;
  setIntegrity: (v: string) => void;
  appInfo: { version: string; dataDir: string } | null;
}) {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [backups, setBackups] = useState<Array<{ path: string; sizeBytes: number; sha256: string; createdAt: string; kind: string; appVersion: string }> | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);
  const [demoOpen, setDemoOpen] = useState(false);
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

      <div className="card mb-2">
        <div className="card-head"><h3>{t("wizard.loadDemo")}</h3></div>
        <div className="card-body">
          <div className="row wrap">
            <button className="btn ghost sm" onClick={() => setDemoOpen(true)}>
              <FontAwesomeIcon icon={Icons.magic} /> {t("wizard.loadDemo")}
            </button>
            <span className="tiny muted">{t("wizard.demoNote")}</span>
          </div>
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

      {demoOpen && (
        <ConfirmDialog
          title={t("wizard.loadDemo")}
          message={t("wizard.demoNote")}
          onConfirm={async () => {
            if (!session.token) return;
            try {
              const res = await api.loadDemoData(session.token) as { products?: number };
              toastSuccess(t("wizard.storeCreated") + ` (${res.products ?? 0})`);
              await load();
            } catch (e) { toastError((e as Error).message); }
            setDemoOpen(false);
          }}
          onCancel={() => setDemoOpen(false)}
        />
      )}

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
                      await session.logout();
                      window.location.reload();
                    }
                  } catch (e) {
                    toastError((e as Error).message);
                    if (resetTarget === "store") window.setTimeout(() => window.location.reload(), 1500);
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

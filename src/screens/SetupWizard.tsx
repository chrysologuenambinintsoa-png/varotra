import { Select } from "@/components/Select";
// Assistant de première configuration — 5 étapes, écrit dans SQLite à la fin.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Field, toastSuccess, toastError, Badge } from "@/components/ui";
import { api } from "@/services/api";
import { useApp } from "@/stores/app";
import { LANGUAGES } from "@/i18n";
import { WindowTitleBar } from "@/components/WindowTitleBar";
import { LegalFooter } from "@/components/LegalFooter";

const CURRENCY_PRESETS = [
  { code: "MGA", name: "Ariary malagasy", symbol: "Ar", decimals: 0, rate: 1_000_000 },
  { code: "EUR", name: "Euro", symbol: "€", decimals: 2, rate: 4_900_000 },
  { code: "USD", name: "Dollar américain", symbol: "$", decimals: 2, rate: 4_500_000 },
  { code: "CNY", name: "Yuan renminbi", symbol: "¥", decimals: 2, rate: 620_000 },
];

const SHOP_TYPES = ["epicerie", "superette", "supermarket", "bar", "multi", "detail"] as const;
const STEP_KEYS = ["owner", "shop", "config", "security", "commerce"] as const;
const TIME_ZONES = [
  { value: "Indian/Antananarivo", label: "antananarivo" },
  { value: "Europe/Paris", label: "paris" },
  { value: "UTC", label: "utc" },
  { value: "Africa/Nairobi", label: "nairobi" },
  { value: "Europe/London", label: "london" },
  { value: "America/New_York", label: "newYork" },
] as const;
const DATE_FORMATS = [
  { value: "dd/MM/yyyy", label: "dayFirst" },
  { value: "MM/dd/yyyy", label: "monthFirst" },
  { value: "yyyy-MM-dd", label: "yearFirst" },
] as const;
const NUMBER_FORMATS = [
  { value: "fr-FR", label: "french" },
  { value: "en-US", label: "us" },
] as const;

function validPassword(pw: string): boolean {
  return pw.length >= 12 && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw) && /[^A-Za-z0-9]/.test(pw);
}

export function SetupWizard(props: { done: (recoveryCode: string | null) => void; previewOnly?: boolean }) {
  const { t } = useTranslation();
  const app = useApp();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [finishError, setFinishError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);

  const [owner, setOwner] = useState({ fullName: "", phone: "", address: "", email: "", identifier: "" });
  const [shop, setShop] = useState({
    name: "", logoPath: "", shopType: "epicerie", address: "", city: "", region: "",
    country: "Madagascar", phone: "", email: "", nif: "", stat: "", rcs: "", otherLegal: "",
  });
  const [config, setConfig] = useState({
    mainCurrency: "MGA", secondary: [] as string[], language: "fr", timezone: "Indian/Antananarivo",
    dateFormat: "dd/MM/yyyy", numberFormat: "fr-FR",
    vat20: true, vat14: false, vat0: true,
  });
  const [admin, setAdmin] = useState({ username: "", fullName: "", password: "", confirm: "", pin: "" });
  const [commerce, setCommerce] = useState({
    manageWeight: true, manageVolume: false, manageLots: false, manageExpiry: true,
    manageDrinks: false, manageVariants: false, ticketFormat: "ticket80", loadDemo: false,
  });

  const validateStep = (): boolean => {
    const e: Record<string, string> = {};
    if (step === 0) {
      if (!owner.fullName.trim()) e.fullName = t("common.required");
      if (!owner.phone.trim()) e.phone = t("common.required");
    }
    if (step === 1 && !shop.name.trim()) e.name = t("common.required");
    if (step === 3) {
      if (!admin.username.trim()) e.username = t("common.required");
      if (!validPassword(admin.password)) e.password = t("wizard.passwordRules");
      if (admin.password !== admin.confirm) e.confirm = t("wizard.passwordMismatch");
      if (!/^\d{4,8}$/.test(admin.pin)) e.pin = t("wizard.pinInvalid");
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const finish = async () => {
    setBusy(true);
    setFinishError(null);
    try {
      const secondary = CURRENCY_PRESETS.filter((c) => config.secondary.includes(c.code) && c.code !== config.mainCurrency).map((c) => ({
        code: c.code, name: c.name, symbol: c.symbol, decimals: c.decimals, rateToMainScaled: c.rate,
      }));
      const mainPreset = CURRENCY_PRESETS.find((c) => c.code === config.mainCurrency)!;
      const taxes = [
        ...(config.vat20 ? [{ name: "TVA 20 %", rateBp: 2000 }] : []),
        ...(config.vat14 ? [{ name: "TVA 14 %", rateBp: 1400 }] : []),
        ...(config.vat0 ? [{ name: "TVA 0 %", rateBp: 0 }] : []),
      ].map((tax, index) => ({ ...tax, isDefault: index === 0 }));
      const payload = {
        owner: {
          fullName: owner.fullName, phone: owner.phone || null, address: owner.address || null,
          email: owner.email || null, identifier: owner.identifier || null,
        },
        shop: {
          name: shop.name, logoPath: shop.logoPath || null, shopType: shop.shopType,
          address: shop.address || null, city: shop.city || null, region: shop.region || null,
          country: shop.country || null, phone: shop.phone || null, email: shop.email || null,
          nif: shop.nif || null, stat: shop.stat || null, rcs: shop.rcs || null, otherLegal: shop.otherLegal || null,
        },
        config: {
          mainCurrency: config.mainCurrency,
          secondaryCurrencies: secondary,
          language: config.language, timezone: config.timezone,
          dateFormat: config.dateFormat, numberFormat: config.numberFormat,
          taxRates: taxes,
        },
        admin: {
          username: admin.username.trim(), fullName: admin.fullName || admin.username.trim(),
          password: admin.password, pin: admin.pin,
        },
        commerce: {
          manageWeight: commerce.manageWeight, manageVolume: commerce.manageVolume,
          manageLots: commerce.manageLots, manageExpiry: commerce.manageExpiry,
          manageDrinks: commerce.manageDrinks, manageVariants: commerce.manageVariants,
          ticketFormat: commerce.ticketFormat,
        },
        loadDemo: commerce.loadDemo,
      };
      const result = await api.completeSetup(payload);
      void mainPreset;
      app.setLang(config.language as never);
      setRecovery(result.recoveryCode ?? null);
      toastSuccess(t("wizard.storeCreated"));
      await app.loadStore();
      await app.loadBoot();
    } catch (e) {
      setFinishError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pickLogo = async () => {
    if (props.previewOnly) return;
    const path = await open({
      multiple: false,
      filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
    });
    if (!path) return;
    try {
      const stored = await api.importFile(path as string, "logo");
      setShop((s) => ({ ...s, logoPath: stored }));
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const stepper = (
    <aside className="wizard-rail">
      <div className="wizard-brand" role="img" aria-label="Varotra">
        <span className="wizard-brand-icon">
          <img src="/brand/Varotra_icone.svg" alt="" draggable={false} />
        </span>
        <span className="wizard-brand-wordmark">
          <img src="/brand/Varotra_wordmark.svg" alt="" draggable={false} />
        </span>
      </div>
      <div className="wizard-rail-copy">
        <h1>{t("wizard.title")}</h1>
        <p>{t("wizard.subtitle", { steps: STEP_KEYS.length })}</p>
      </div>
      <nav className="wizard-steps" aria-label={t("wizard.title")}>
        {STEP_KEYS.map((k, i) => (
          <div
            key={k}
            className={`wizard-step ${i < step ? "done" : i === step ? "current" : ""}`}
            aria-current={i === step ? "step" : undefined}
          >
            <span className="num">{i < step ? <FontAwesomeIcon icon={Icons.check} /> : i + 1}</span>
            <span className="wizard-step-label">{t(`wizard.steps.${k}`)}</span>
          </div>
        ))}
      </nav>
    </aside>
  );

  if (recovery !== null) {
    return (
      <div className="wizard-shell">
        <WindowTitleBar />
        <div className="wizard-layout">
          {stepper}
          <main className="wizard-workspace">
            <div className="wizard-body">
              <div className="wizard-panel">
                <h2>{t("wizard.storeCreated")}</h2>
                <p className="wizard-lead">{t("wizard.recoveryNote")}</p>
                <div className="card">
                  <div className="card-body" style={{ textAlign: "center" }}>
                    <div className="muted tiny mb-1">{t("wizard.recoveryCode")}</div>
                    <div className="mono" style={{ fontSize: 26, fontWeight: 700, letterSpacing: 3, color: "var(--accent)" }}>{recovery}</div>
                    <button
                      className="btn ghost sm mt-2"
                      onClick={() => {
                        void navigator.clipboard.writeText(recovery);
                        toastSuccess(t("wizard.copyDone"));
                      }}
                    >
                      <FontAwesomeIcon icon={Icons.save} /> {t("wizard.copyDone")}
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <div className="wizard-foot wizard-foot-end">
              <button className="btn accent lg" onClick={() => props.done(recovery)}>
                {t("common.finish")} <FontAwesomeIcon icon={Icons.chevronRight} />
              </button>
            </div>
            <LegalFooter className="wizard-legal-footer" />
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="wizard-shell">
      <WindowTitleBar />
      <div className="wizard-layout">
        {stepper}
        <main className="wizard-workspace">
          <div className="wizard-body">
            <div className="wizard-panel">
              <div className="wizard-step-count">{step + 1} / {STEP_KEYS.length}</div>
              {props.previewOnly && (
                <p className="wizard-preview-notice" role="status">{t("wizard.previewNotice")}</p>
              )}
          {step === 0 && (
            <>
              <h2>{t("wizard.step1Title")}</h2>
              <div className="form-grid">
                <Field label={t("wizard.fullName")} required error={errors.fullName}>
                  <input className="input" value={owner.fullName} onChange={(e) => setOwner({ ...owner, fullName: e.target.value })} />
                </Field>
                <Field label={t("wizard.phone")} required error={errors.phone}>
                  <input className="input" value={owner.phone} onChange={(e) => setOwner({ ...owner, phone: e.target.value })} placeholder="+261 …" />
                </Field>
                <Field label={t("wizard.address")}>
                  <input className="input" value={owner.address} onChange={(e) => setOwner({ ...owner, address: e.target.value })} />
                </Field>
                <Field label={`${t("wizard.email")} (${t("common.optional")})`}>
                  <input className="input" type="email" value={owner.email} onChange={(e) => setOwner({ ...owner, email: e.target.value })} />
                </Field>
                <Field label={`${t("wizard.identifier")} (${t("common.optional")})`}>
                  <input className="input" value={owner.identifier} onChange={(e) => setOwner({ ...owner, identifier: e.target.value })} />
                </Field>
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <h2>{t("wizard.step2Title")}</h2>
              <div className="form-grid">
                <Field label={t("wizard.storeName")} required error={errors.name}>
                  <input className="input" value={shop.name} onChange={(e) => setShop({ ...shop, name: e.target.value })} />
                </Field>
                <Field label={t("wizard.shopType")}>
                  <Select className="select" value={shop.shopType} onChange={(e) => setShop({ ...shop, shopType: e.target.value })}>
                    {SHOP_TYPES.map((s) => <option key={s} value={s}>{t(`wizard.shopTypes.${s}`)}</option>)}
                  </Select>
                </Field>
                <Field label={t("wizard.address")}>
                  <input className="input" value={shop.address} onChange={(e) => setShop({ ...shop, address: e.target.value })} />
                </Field>
                <Field label={t("wizard.city")}><input className="input" value={shop.city} onChange={(e) => setShop({ ...shop, city: e.target.value })} /></Field>
                <Field label={t("wizard.region")}><input className="input" value={shop.region} onChange={(e) => setShop({ ...shop, region: e.target.value })} /></Field>
                <Field label={t("wizard.country")}><input className="input" value={shop.country} onChange={(e) => setShop({ ...shop, country: e.target.value })} /></Field>
                <Field label={t("wizard.phone")}><input className="input" value={shop.phone} onChange={(e) => setShop({ ...shop, phone: e.target.value })} /></Field>
                <Field label={`${t("wizard.email")} (${t("common.optional")})`}>
                  <input className="input" type="email" value={shop.email} onChange={(e) => setShop({ ...shop, email: e.target.value })} />
                </Field>
                <Field label={t("wizard.nif")}><input className="input" value={shop.nif} onChange={(e) => setShop({ ...shop, nif: e.target.value })} /></Field>
                <Field label={t("wizard.stat")}><input className="input" value={shop.stat} onChange={(e) => setShop({ ...shop, stat: e.target.value })} /></Field>
                <Field label={`${t("wizard.rcs")} (${t("common.optional")})`}>
                  <input className="input" value={shop.rcs} onChange={(e) => setShop({ ...shop, rcs: e.target.value })} />
                </Field>
                <Field label={t("wizard.otherLegal")}>
                  <input className="input" value={shop.otherLegal} onChange={(e) => setShop({ ...shop, otherLegal: e.target.value })} />
                </Field>
                <Field label={t("wizard.storeLogo")}>
                  <div className="row">
                    <button className="btn ghost sm" disabled={props.previewOnly} onClick={() => void pickLogo()}>
                      <FontAwesomeIcon icon={Icons.image} /> {t("settings.store.changeLogo")}
                    </button>
                    {shop.logoPath && <Badge tone="green">{t("common.ok")}</Badge>}
                  </div>
                </Field>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h2>{t("wizard.step3Title")}</h2>
              <p className="wizard-lead">{t("wizard.mainCurrencyNote")}</p>
              <div className="form-grid">
                <Field label={t("wizard.mainCurrency")} required>
                  <Select className="select" value={config.mainCurrency} onChange={(e) => setConfig({ ...config, mainCurrency: e.target.value })}>
                    {CURRENCY_PRESETS.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
                  </Select>
                </Field>
                <Field label={t("wizard.secondaryCurrencies")}>
                  <div className="row wrap">
                    {CURRENCY_PRESETS.filter((c) => c.code !== config.mainCurrency).map((c) => (
                      <label key={c.code} className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={config.secondary.includes(c.code)}
                          onChange={(e) =>
                            setConfig({
                              ...config,
                              secondary: e.target.checked ? [...config.secondary, c.code] : config.secondary.filter((x) => x !== c.code),
                            })
                          }
                        />
                        {c.code}
                      </label>
                    ))}
                  </div>
                </Field>
                <Field label={t("wizard.language")}>
                  <Select className="select" value={config.language} onChange={(e) => { setConfig({ ...config, language: e.target.value }); app.setLang(e.target.value as never); }}>
                    {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                  </Select>
                </Field>
                <Field label={t("wizard.timezone")}>
                  <Select className="select" value={config.timezone} onChange={(e) => setConfig({ ...config, timezone: e.target.value })}>
                    {TIME_ZONES.map((tz) => (
                      <option key={tz.value} value={tz.value}>{t(`wizard.timezones.${tz.label}`)}</option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("wizard.dateFormat")}>
                  <Select className="select" value={config.dateFormat} onChange={(e) => setConfig({ ...config, dateFormat: e.target.value })}>
                    {DATE_FORMATS.map((f) => <option key={f.value} value={f.value}>{t(`wizard.dateFormats.${f.label}`)}</option>)}
                  </Select>
                </Field>
                <Field label={t("wizard.numberFormat")}>
                  <Select className="select" value={config.numberFormat} onChange={(e) => setConfig({ ...config, numberFormat: e.target.value })}>
                    {NUMBER_FORMATS.map((f) => <option key={f.value} value={f.value}>{t(`wizard.numberFormats.${f.label}`)}</option>)}
                  </Select>
                </Field>
                <Field label={t("wizard.vatRates")} className="full">
                  <div className="row wrap">
                    {[["vat20", "20 %"], ["vat14", "14 %"], ["vat0", "0 %"]].map(([key, label]) => (
                      <label key={key} className="checkbox-row">
                        <input type="checkbox" checked={config[key as keyof typeof config] as boolean} onChange={(e) => setConfig({ ...config, [key]: e.target.checked })} />
                        TVA {label}
                      </label>
                    ))}
                  </div>
                </Field>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <h2>{t("wizard.step4Title")}</h2>
              <p className="wizard-lead">{t("wizard.passwordRules")}</p>
              <div className="form-grid">
                <Field label={t("wizard.adminUsername")} required error={errors.username}>
                  <input className="input" value={admin.username} onChange={(e) => setAdmin({ ...admin, username: e.target.value })} autoComplete="off" />
                </Field>
                <Field label={t("wizard.fullName")}>
                  <input className="input" value={admin.fullName} onChange={(e) => setAdmin({ ...admin, fullName: e.target.value })} />
                </Field>
                <Field label={t("wizard.adminPassword")} required error={errors.password} hint={t("wizard.passwordRules")}>
                  <input className="input" type="password" value={admin.password} onChange={(e) => setAdmin({ ...admin, password: e.target.value })} />
                </Field>
                <Field label={t("wizard.adminPasswordConfirm")} required error={errors.confirm}>
                  <input className="input" type="password" value={admin.confirm} onChange={(e) => setAdmin({ ...admin, confirm: e.target.value })} />
                </Field>
                <Field label={t("wizard.adminPin")} required error={errors.pin} hint={t("wizard.pinNote")}>
                  <input className="input" inputMode="numeric" maxLength={8} value={admin.pin} onChange={(e) => setAdmin({ ...admin, pin: e.target.value.replace(/\D/g, "") })} />
                </Field>
              </div>
              <div className="row mt-2 muted tiny">
                <FontAwesomeIcon icon={Icons.security} /> {t("wizard.accountNote")}
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <h2>{t("wizard.step5Title")}</h2>
              <div className="form-grid">
                {[
                  ["manageWeight", "manageWeight"], ["manageVolume", "manageVolume"], ["manageLots", "manageLots"],
                  ["manageExpiry", "manageExpiry"], ["manageDrinks", "manageDrinks"], ["manageVariants", "manageVariants"],
                ].map(([key, label]) => (
                  <label key={key} className="checkbox-row">
                    <input type="checkbox" checked={commerce[key as keyof typeof commerce] as boolean} onChange={(e) => setCommerce({ ...commerce, [key]: e.target.checked })} />
                    {t(`wizard.${label}`)}
                  </label>
                ))}
                <Field label={t("wizard.ticketFormat")}>
                  <Select className="select" value={commerce.ticketFormat} onChange={(e) => setCommerce({ ...commerce, ticketFormat: e.target.value })}>
                    {["ticket58", "ticket80", "a5"].map((f) => <option key={f} value={f}>{t(`settings.pos.formats.${f}`)}</option>)}
                  </Select>
                </Field>
              </div>
              <label className="checkbox-row mt-2">
                <input type="checkbox" checked={commerce.loadDemo} onChange={(e) => setCommerce({ ...commerce, loadDemo: e.target.checked })} />
                {t("wizard.loadDemo")}
              </label>
              <div className="hint muted tiny mt-1">{t("wizard.demoNote")}</div>
            </>
          )}
            </div>
          </div>
          <div className="wizard-foot">
            {finishError && <div className="auth-error" role="alert">{finishError}</div>}
            <button className="btn ghost" disabled={step === 0 || busy} onClick={() => setStep((s) => s - 1)}>
              <FontAwesomeIcon icon={Icons.chevronLeft} /> {t("common.previous")}
            </button>
            <div className="right">
              {step < 4 ? (
                <button className="btn primary" onClick={() => validateStep() && setStep((s) => s + 1)}>
                  {t("common.next")} <FontAwesomeIcon icon={Icons.chevronRight} />
                </button>
              ) : props.previewOnly ? (
                <button className="btn accent lg" disabled>
                  {t("wizard.previewFinish")}
                </button>
              ) : (
                <button className="btn accent lg" disabled={busy} onClick={() => validateStep() && void finish()}>
                  <FontAwesomeIcon icon={Icons.check} /> {busy ? t("common.saving") : t("common.finish")}
                </button>
              )}
            </div>
          </div>
          <LegalFooter className="wizard-legal-footer" />
        </main>
        </div>
    </div>
  );
}

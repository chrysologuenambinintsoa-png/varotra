import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ConfirmDialog, Field, Modal, toastError, toastSuccess } from "@/components/ui";
import { api, type LicenseStatus } from "@/services/api";
import { useApp, useSession } from "@/stores/app";
import { formatDate } from "@/services/format";
import {
  formatLicenseCode,
  isCompleteLicenseCode,
  LicenseCodeError,
  licenseCodeErrorTranslationKey,
  redeemLicenseCode,
} from "@/services/license-code";

type LicenseEvent = { id: string; event: string; detail: string | null; occurredAt: string };

export function LicenseModule() {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [history, setHistory] = useState<LicenseEvent[]>([]);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [renewalOpen, setRenewalOpen] = useState(false);
  const [renewalRequestOpened, setRenewalRequestOpened] = useState(false);
  const [renewalRequestSent, setRenewalRequestSent] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [renewalName, setRenewalName] = useState("");
  const [renewalEmail, setRenewalEmail] = useState("");

  const refresh = async () => {
    setChecking(true);
    try {
      const nextStatus = await api.licenseStatus();
      setStatus(nextStatus);
      setHistory(await api.licenseHistory());
      await app.loadBoot();
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void refresh().catch((error: unknown) => toastError(errorMessage(error)));
  }, []);

  const activate = async (payload: string, isActivationCode = false) => {
    if (!payload.trim()) return;
    setBusy(true);
    try {
      const tokenPayload = isActivationCode ? await redeemLicenseCode(payload.trim()) : payload.trim();
      await api.licenseActivate(tokenPayload);
      setKey("");
      setRenewalOpen(false);
      toastSuccess(t("license.activated"));
      await refresh();
    } catch (error) {
      toastError(error instanceof LicenseCodeError
        ? t(licenseCodeErrorTranslationKey[error.reason])
        : errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const loadFile = async () => {
    const path = await open({ multiple: false, filters: [{ name: t("license.fileName"), extensions: ["lic", "txt", "json"] }] });
    if (!path) return;
    try {
      const content = await api.readFileB64(path as string);
      await activate(atob(content));
    } catch (error) {
      toastError(errorMessage(error));
    }
  };

  const daysRemaining = status?.expiresAt ? getDaysRemaining(status.expiresAt) : null;
  const edition = status?.edition || "—";
  const licenseType = status?.licenseType
    ? t(`license.types.${status.licenseType}`, { defaultValue: status.licenseType })
    : "—";
  const expiryLabel = status?.expiresAt
    ? formatDate(status.expiresAt)
    : status?.licenseType === "perpetual"
      ? t("license.types.perpetual")
      : "—";
  const expiryHint = daysRemaining === null
    ? ""
    : daysRemaining >= 0
      ? t("license.expiresIn", { count: daysRemaining })
      : t("license.states.expired");
  const storeReference = app.store?.name
    ? `${app.store.name} (${app.store.id})`
    : status?.licensee || status?.installId || "—";
  const planType = [
    status?.cloudPlan || status?.edition,
    status?.licenseType
      ? t(`license.types.${status.licenseType}`, { defaultValue: status.licenseType })
      : null,
  ].filter(Boolean).join(" — ") || "—";
  const renewalMailto = `mailto:contact@varotra.site?subject=${encodeURIComponent(
    t("license.renewalEmailSubject", { store: storeReference }),
  )}&body=${encodeURIComponent(t("license.renewalEmailBody", {
    name: renewalName.trim(),
    email: renewalEmail.trim(),
    store: storeReference,
    plan: planType,
    device: status?.installId ?? "—",
    expiry: expiryLabel,
  }))}`;

  const openRenewal = () => {
    setRenewalName(session.ctx?.fullName ?? "");
    setRenewalEmail(app.store?.email || session.ctx?.username || "");
    setKey("");
    setRenewalRequestOpened(false);
    setRenewalRequestSent(false);
    setRenewalOpen(true);
  };

  return (
    <>
      <section className="license-reference-metrics" aria-label={t("nav.license")}>
        <article className="card license-reference-card">
          <h2>{t("license.type")}</h2>
          <strong>{edition}</strong>
          <span>{licenseType}</span>
        </article>
        <article className="card license-reference-card">
          <h2>{t("license.station")}</h2>
          <strong>{status?.state === "valid" ? "1" : "—"}</strong>
          <span>{status?.state === "valid" ? t("license.currentStation") : t("license.noLicense")}</span>
        </article>
        <article className="card license-reference-card">
          <h2>{t("license.expiresAt")}</h2>
          <strong>{expiryLabel}</strong>
          <span>{expiryHint}</span>
        </article>
        <article className="card license-reference-card">
          <h2>{t("common.status")}</h2>
          <strong>{status ? t(`license.states.${status.state}`) : "—"}</strong>
          <span className={`license-reference-state${status ? ` is-${status.state}` : ""}`}>
            {status?.state === "valid" ? `${t("license.enabledFeatures")} : ${status.features.length}` : ""}
          </span>
        </article>
      </section>

      <section className="license-reference-panels">
        <article className="card license-reference-panel">
          <h2>{t("license.detailsTitle")}</h2>
          {status ? (
            <>
              <dl className="license-reference-details">
                <div><dt>{t("license.licensee")}</dt><dd>{status.licensee || "—"}</dd></div>
                <div><dt>{t("license.edition")}</dt><dd>{edition}</dd></div>
                <div><dt>{t("license.expiresAt")}</dt><dd>{expiryLabel}</dd></div>
                {status.activatedAt && <div><dt>{t("license.activatedAt")}</dt><dd>{formatDate(status.activatedAt)}</dd></div>}
                <div><dt>{t("license.deviceId")}</dt><dd className="license-reference-id">{status.installId}</dd></div>
              </dl>
              <div className="license-reference-actions">
                {session.can("settings.manage") ? (
                  <button className="btn accent" onClick={openRenewal}>
                    <FontAwesomeIcon icon={Icons.check} />
                    {t("license.renew")}
                  </button>
                ) : (
                  <button className="btn accent" disabled={checking} onClick={() => void refresh().catch((error: unknown) => toastError(errorMessage(error)))}>
                    <FontAwesomeIcon icon={Icons.check} />
                    {checking ? t("common.loading") : t("license.verify")}
                  </button>
                )}
                {session.can("settings.manage") && status.state === "valid" && (
                  <button className="btn danger sm" onClick={() => setDeactivateOpen(true)}>{t("license.deactivate")}</button>
                )}
              </div>
            </>
          ) : (
            <p className="license-reference-empty">{t("common.loading")}</p>
          )}
        </article>

        <article className="card license-reference-panel">
          <h2>{t("license.enabledFeatures")}</h2>
          {status?.features.length ? (
            <ul className="license-feature-list">
              {status.features.map((feature) => (
                <li key={feature}><Badge tone="green">{feature}</Badge></li>
              ))}
            </ul>
          ) : (
            <p className="license-reference-empty">{status ? t("common.none") : t("common.loading")}</p>
          )}
        </article>
      </section>

      <details className="license-reference-disclosure">
        <summary>{t("license.history")}</summary>
        <div className="license-reference-history">
          <table className="data">
            <thead><tr><th>{t("common.date")}</th><th>{t("common.status")}</th><th>{t("accounting.memo")}</th></tr></thead>
            <tbody>
              {history.map((event) => (
                <tr key={event.id}>
                  <td className="tiny nowrap">{formatDate(event.occurredAt)}</td>
                  <td><Badge tone={event.event === "activated" ? "green" : event.event === "rejected" ? "red" : "gray"}>
                    {t(`license.events.${event.event}`, { defaultValue: event.event })}
                  </Badge></td>
                  <td className="tiny muted">{event.detail ?? "—"}</td>
                </tr>
              ))}
              {history.length === 0 && <tr><td colSpan={3} className="muted">{t("common.none")}</td></tr>}
            </tbody>
          </table>
        </div>
      </details>

      {renewalOpen && session.can("settings.manage") && (
        <Modal
          wide
          title={t("license.renewalRequestTitle")}
          onClose={() => setRenewalOpen(false)}
          footer={
            <>
              <button type="button" className="btn ghost" onClick={() => setRenewalOpen(false)}>
                {t("common.cancel")}
              </button>
              {!renewalRequestOpened && (
                <button type="submit" form="license-renewal-request-form" className="btn accent">
                  <FontAwesomeIcon icon={Icons.note} /> {t("license.sendRenewalRequest")}
                </button>
              )}
            </>
          }
        >
          {!renewalRequestOpened ? (
            <>
              <p className="license-renewal-intro">{t("license.renewalRequestIntro")}</p>
              <form
                id="license-renewal-request-form"
                action="mailto:contact@varotra.site"
                onSubmit={(event) => {
                  event.preventDefault();
                  window.location.href = renewalMailto;
                  setRenewalRequestOpened(true);
                }}
              >
                <div className="form-grid">
                  <Field label={t("license.renewalFullName")} required>
                    <input
                      className="input"
                      autoComplete="name"
                      required
                      value={renewalName}
                      onChange={(event) => setRenewalName(event.target.value)}
                    />
                  </Field>
                  <Field label={t("license.renewalEmail")} required>
                    <input
                      className="input"
                      type="email"
                      autoComplete="email"
                      required
                      value={renewalEmail}
                      onChange={(event) => setRenewalEmail(event.target.value)}
                    />
                  </Field>
                  <Field label={t("license.renewalStoreReference")}>
                    <input className="input" value={storeReference} readOnly />
                  </Field>
                  <Field label={t("license.renewalPlanType")}>
                    <input className="input" value={planType} readOnly />
                  </Field>
                </div>
              </form>
            </>
          ) : !renewalRequestSent ? (
            <div className="license-renewal-intro" aria-live="polite">
              <p>{t("license.renewalEmailOpened")}</p>
              <button type="button" className="btn accent" onClick={() => setRenewalRequestSent(true)}>
                {t("license.confirmRenewalRequestSent")}
              </button>
            </div>
          ) : (
            <div className="license-renewal-activation">
              <h4>{t("license.renewalTokenTitle")}</h4>
              <p>{t("license.renewalTokenHint")}</p>
              <Field label={t("license.keyLabel")}>
                <textarea
                  id="license-module-key"
                  className="textarea mono license-module-key"
                  rows={1}
                  value={key}
                  maxLength={19}
                  onChange={(event) => setKey(formatLicenseCode(event.target.value))}
                  placeholder={t("license.keyPlaceholder")}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                />
              </Field>
              <div className="license-reference-actions">
                <button className="btn accent" disabled={busy || !isCompleteLicenseCode(key)} onClick={() => void activate(key, true)}>
                  <FontAwesomeIcon icon={Icons.check} /> {t("license.activate")}
                </button>
                <button className="btn ghost" disabled={busy} onClick={() => void loadFile()}>
                  <FontAwesomeIcon icon={Icons.note} /> {t("license.loadFile")}
                </button>
              </div>
              <p className="license-file-formats">{t("license.fileFormats")}</p>
            </div>
          )}
        </Modal>
      )}

      {deactivateOpen && (
        <ConfirmDialog
          title={t("license.deactivate")}
          message={t("license.deactivateConfirm")}
          danger
          onConfirm={async () => {
            if (!session.token) return;
            try {
              await api.licenseDeactivate(session.token);
              toastSuccess(t("common.savedOk"));
              await refresh();
            } catch (error) {
              toastError(errorMessage(error));
            }
            setDeactivateOpen(false);
          }}
          onCancel={() => setDeactivateOpen(false)}
        />
      )}
    </>
  );
}

function getDaysRemaining(expiresAt: string): number | null {
  const expiry = Date.parse(`${expiresAt.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(expiry)) return null;
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.ceil((expiry - today) / 86_400_000);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

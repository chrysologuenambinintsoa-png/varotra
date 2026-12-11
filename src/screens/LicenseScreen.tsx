// Écran d'activation de licence — validation cryptographique locale (Ed25519).
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ToastStack, toastSuccess, toastError } from "@/components/ui";
import { api, type LicenseStatus } from "@/services/api";
import { useApp } from "@/stores/app";
import { formatDate } from "@/services/format";
import { WindowTitleBar } from "@/components/WindowTitleBar";

export function LicenseScreen(props: { activated: () => void; allowSkip?: boolean }) {
  const { t } = useTranslation();
  const app = useApp();
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const refresh = async () => {
    setLoadingStatus(true);
    setStatusError(null);
    try {
      setStatus(await api.licenseStatus());
    } catch (e) {
      setStatusError(t("license.statusUnavailable"));
    } finally {
      setLoadingStatus(false);
    }
  };
  useEffect(() => {
    void refresh();
  }, []);

  const activate = async (payload: string) => {
    if (!payload.trim()) return;
    setBusy(true);
    try {
      const st = await api.licenseActivate(payload.trim());
      setStatus(st);
      setKey("");
      toastSuccess(t("license.activated"));
      await app.loadBoot();
      props.activated();
    } catch (e) {
      toastError(t("license.rejected"));
    } finally {
      setBusy(false);
    }
  };

  const loadFile = async () => {
    const path = await open({ multiple: false, filters: [{ name: t("license.fileName"), extensions: ["lic", "txt", "json"] }] });
    if (!path) return;
    try {
      const contentB64 = await api.readFileB64(path as string);
      const json = atob(contentB64);
      await activate(json);
    } catch (e) {
      toastError(t("license.fileUnreadable"));
    }
  };

  return (
    <div className="auth-wrap license-screen">
      <WindowTitleBar />
      <aside className="auth-side license-side">
        <div className="license-brand">
          <img src="/brand/Varotra_logo_statique.svg" alt="VAROTRA" />
        </div>
        <div className="auth-brand-copy">
          <div className="license-side-eyebrow">{t("license.solution")}</div>
          <h2>{t("license.title")}</h2>
          <p>{t("license.subtitle")}</p>
        </div>
      </aside>
      <main className="auth-form-card license-form-card">
        <div className="card-inner">
          <div className="license-heading">
            <div className="license-heading-copy">
              <h1>{t("license.activationTitle")}</h1>
              <p>{t("license.activationDescription")}</p>
            </div>
          </div>

          {statusError && (
            <div className="auth-error" role="alert">
              <FontAwesomeIcon icon={Icons.ban} />
              <span>{statusError}</span>
            </div>
          )}

          {loadingStatus ? (
            <div className="license-status-loading" role="status">
              <span className="license-status-spinner" />
              {t("common.loading")}
            </div>
          ) : status && (
            <section className="license-status" data-state={status.state} aria-label={t("license.state")}>
              <div className="license-status-header">
                <span className="license-status-title">{t("license.state")}</span>
                <Badge tone={status.state === "valid" ? "green" : status.state === "expired" ? "red" : "amber"}>
                  {t(`license.states.${status.state}`)}
                </Badge>
              </div>
              {status.licensee ? (
                <div className="license-details">
                  <div><span>{t("license.licensee")}</span><strong>{status.licensee}</strong></div>
                  {status.licenseType && <div><span>{t("license.type")}</span><strong>{t(`license.types.${status.licenseType}`, { defaultValue: status.licenseType })}</strong></div>}
                  {status.edition && <div><span>{t("license.edition")}</span><strong>{status.edition}</strong></div>}
                  {status.expiresAt && <div><span>{t("license.expiresAt")}</span><strong>{formatDate(status.expiresAt)}</strong></div>}
                </div>
              ) : null}
              <div className="license-install-id">
                <FontAwesomeIcon className="license-install-icon" icon={Icons.barcode} aria-hidden="true" />
                <div className="license-install-content">
                  <span>{t("license.installId")}</span>
                  <code>{status.installId}</code>
                </div>
              </div>
            </section>
          )}

          <section className="license-entry">
            <div className="field">
              <label htmlFor="license-key">{t("license.keyLabel")}</label>
              <textarea
                id="license-key"
                className="textarea mono license-key-input"
                rows={3}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={t("license.keyPlaceholder")}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
              />
            </div>
            <div className="license-actions">
              <button className="btn accent" disabled={busy || !key.trim()} onClick={() => void activate(key)}>
                <FontAwesomeIcon icon={Icons.check} /> {t("license.activate")}
              </button>
              <button className="btn ghost" disabled={busy} onClick={() => void loadFile()}>
                <FontAwesomeIcon icon={Icons.note} /> {t("license.loadFile")}
              </button>
            </div>
          </section>
        </div>
      </main>
      <ToastStack />
    </div>
  );
}

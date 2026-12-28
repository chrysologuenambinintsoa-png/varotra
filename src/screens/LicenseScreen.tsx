// Écran d'activation de licence — validation cryptographique locale (Ed25519).
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { AuthBrandPanel } from "@/components/AuthBrandPanel";
import { LegalFooter } from "@/components/LegalFooter";
import { ToastStack, toastSuccess, toastError } from "@/components/ui";
import { api, type LicenseStatus } from "@/services/api";
import { isTauri } from "@/services/ipc";
import {
  formatLicenseCode,
  isCompleteLicenseCode,
  LicenseCodeError,
  licenseCodeErrorTranslationKey,
  redeemLicenseCode,
} from "@/services/license-code";
import { useApp } from "@/stores/app";
import { WindowTitleBar } from "@/components/WindowTitleBar";

export function LicenseScreen(props: { activated: () => void; allowSkip?: boolean }) {
  const { t } = useTranslation();
  const app = useApp();
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [key, setKey] = useState("");
  const [selectedFile, setSelectedFile] = useState<{ name: string; payload: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const activate = async (payload: string, isActivationCode = false) => {
    if (!payload.trim()) return;
    setBusy(true);
    try {
      const tokenPayload = isActivationCode ? await redeemLicenseCode(payload.trim()) : payload.trim();
      const st = await api.licenseActivate(tokenPayload);
      setStatus(st);
      setKey("");
      setSelectedFile(null);
      toastSuccess(t("license.activated"));
      await app.loadBoot();
      props.activated();
    } catch (error) {
      toastError(error instanceof LicenseCodeError
        ? t(licenseCodeErrorTranslationKey[error.reason])
        : t("license.rejected"));
    } finally {
      setBusy(false);
    }
  };

  const loadFile = async () => {
    if (!isTauri()) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const path = await open({ multiple: false, filters: [{ name: t("license.fileName"), extensions: ["lic", "txt", "json"] }] });
      if (!path) return;
      const contentB64 = await api.readFileB64(path as string);
      const json = atob(contentB64);
      await activate(json);
    } catch (error) {
      console.error("Impossible d'importer le fichier de licence :", error);
      toastError(t("license.fileUnreadable"));
    }
  };

  const readSelectedFile = async (file: File) => {
    if (!/\.(lic|txt|json)$/i.test(file.name)) {
      toastError(t("license.fileUnreadable"));
      return;
    }
    try {
      const content = await file.text();
      if (!content.trim()) {
        toastError(t("license.fileUnreadable"));
        return;
      }
      if (isTauri()) await activate(content);
      else {
        setKey("");
        setSelectedFile({ name: file.name, payload: content });
      }
    } catch (error) {
      console.error("Impossible de lire le fichier de licence :", error);
      toastError(t("license.fileUnreadable"));
    }
  };

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) void readSelectedFile(file);
  };

  const dropFile = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const file = event.dataTransfer.files[0];
    if (!file) return;
    await readSelectedFile(file);
  };

  const copyInstallId = async () => {
    if (!status?.installId) return;
    try {
      await navigator.clipboard.writeText(status.installId);
      toastSuccess(t("license.installIdCopied"));
    } catch (error) {
      console.error("Impossible de copier l'identifiant d'installation :", error);
      toastError(t("license.installIdCopyFailed"));
    }
  };

  const openLicensePortal = async () => {
    try {
      if (isTauri()) await openUrl("https://varotra.site/?portal=license");
      else window.open("https://varotra.site/?portal=license", "_blank", "noopener,noreferrer");
    } catch (error) {
      console.error("Impossible d'ouvrir le portail de licences :", error);
      toastError(t("license.portalOpenFailed"));
    }
  };

  return (
    <div className="auth-wrap auth-screen auth-login-screen license-screen">
      <WindowTitleBar />
      <AuthBrandPanel softwareBrand slogan={t("auth.slogan")} />
      <main className="license-main">
        <div className="license-panel">
          <section className="license-activation-card">
            {statusError && (
              <div className="license-error" role="alert">
                <FontAwesomeIcon icon={Icons.ban} aria-hidden="true" />
                <span>{statusError}</span>
                <button type="button" className="license-retry" onClick={() => void refresh()}>
                  {t("license.retryStatus")}
                </button>
              </div>
            )}
            {loadingStatus && (
              <div className="license-device-loading" role="status">
                <span className="license-status-spinner" />
                {t("common.loading")}
              </div>
            )}
            <h1>{status?.state === "expired" ? t("license.renewalScreenTitle") : t("license.activationCardTitle")}</h1>
            <p className="license-card-description">{t("license.activationDescription")}</p>
            <button
              type="button"
              className="btn accent license-submit-button"
              onClick={() => void openLicensePortal()}
            >
              <FontAwesomeIcon icon={Icons.license} aria-hidden="true" />
              {t("license.obtain")}
            </button>
            <div className="license-card-divider"><span>{t("common.or")}</span></div>
            <div className="field license-key-field">
              <label htmlFor="license-key">{t("license.keyLabel")}</label>
              <div className="license-key-input-wrap">
                <FontAwesomeIcon icon={Icons.license} aria-hidden="true" />
                <textarea
                  id="license-key"
                  className="textarea mono license-key-input"
                  rows={1}
                  value={key}
                  disabled={busy}
                  maxLength={8192}
                  onChange={(e) => {
                    setSelectedFile(null);
                    const value = e.target.value;
                    setKey(value.includes(".") || value.startsWith("{") || value.length > 20
                      ? value
                      : formatLicenseCode(value));
                  }}
                  placeholder={t("license.keyPlaceholder")}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                />
              </div>
            </div>
            <div className="license-card-divider"><span>{t("common.or")}</span></div>
            <div
              className="license-upload-zone"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => void dropFile(event)}
            >
              <FontAwesomeIcon icon={Icons.upload} aria-hidden="true" />
              <div>
                <strong>{selectedFile?.name ?? t("license.uploadTitle")}</strong>
                <span>{t("license.fileFormats")}</span>
              </div>
              <button type="button" className="btn license-browse-button" disabled={busy} onClick={() => void loadFile()}>
                {t("license.browse")}
              </button>
            </div>
            <input
              ref={fileInputRef}
              className="license-file-input"
              type="file"
              accept=".lic,.txt,.json"
              tabIndex={-1}
              aria-hidden="true"
              onChange={handleFileInput}
            />
            <button
              className="btn accent license-submit-button"
              disabled={busy || !(selectedFile
                ? selectedFile.payload.trim().length > 0
                : isCompleteLicenseCode(key) || key.trim().startsWith("{") || key.includes("."))}
              onClick={() => void activate(selectedFile?.payload ?? key, !selectedFile && isCompleteLicenseCode(key))}
            >
              {busy ? <span className="license-button-spinner" aria-hidden="true" /> : <FontAwesomeIcon icon={Icons.security} aria-hidden="true" />}
              {busy ? t("common.loading") : t(status?.state === "expired" ? "license.renew" : "license.activate")}
            </button>
          </section>
          {status && (
            <div className="license-device-row">
              <div className="license-device-info">
                <span>{t("license.installId")}</span>
                <code>{status.installId}</code>
              </div>
              <button type="button" className="license-copy-button" onClick={() => void copyInstallId()}>
                <FontAwesomeIcon icon={Icons.clone} aria-hidden="true" />
                {t("license.copyId")}
              </button>
            </div>
          )}
        </div>
        <LegalFooter className="license-legal-footer auth-legal-footer" />
      </main>
      <ToastStack />
    </div>
  );
}

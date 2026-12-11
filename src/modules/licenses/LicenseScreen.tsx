// Module licence (navigation interne) — état, activation, historique, désactivation.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ConfirmDialog, toastError, toastSuccess } from "@/components/ui";
import { api, type LicenseStatus } from "@/services/api";
import { useApp, useSession } from "@/stores/app";
import { formatDate } from "@/services/format";

export function LicenseModule() {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [history, setHistory] = useState<Array<{ id: string; event: string; detail: string | null; occurredAt: string }>>([]);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);

  const refresh = async () => {
    setStatus(await api.licenseStatus());
    setHistory(await api.licenseHistory());
    await app.loadBoot();
  };
  useEffect(() => { void refresh(); }, []);

  const activate = async (payload: string) => {
    if (!payload.trim()) return;
    setBusy(true);
    try {
      await api.licenseActivate(payload.trim());
      setKey("");
      toastSuccess(t("license.activated"));
      await refresh();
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
      const content = await api.readFileB64(path as string);
      await activate(atob(content));
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t("nav.license")}</h1>
          <div className="subtitle">{t("license.moduleSubtitle")}</div>
        </div>
        <span className="spacer" />
        {status && (
          <Badge tone={status.state === "valid" ? "green" : status.state === "expired" ? "red" : "amber"}>
            {t(`license.states.${status.state}`)}
          </Badge>
        )}
        {session.can("settings.manage") && status?.state === "valid" && (
          <button className="btn danger sm" onClick={() => setDeactivateOpen(true)}>{t("license.deactivate")}</button>
        )}
      </div>

      <div className="grid-2 license-module-grid">
        <div className="card license-module-card">
          <div className="card-head">
            <h3><FontAwesomeIcon icon={Icons.security} /> {t("license.state")}</h3>
            {status && (
              <span className="license-state-dot" data-state={status.state} />
            )}
          </div>
          {status && (
            <div className="card-body license-module-details">
              {status.licensee ? (
                <>
                  <div className="license-detail-row"><span>{t("license.licensee")}</span><strong>{status.licensee}</strong></div>
                  <div className="license-detail-row"><span>{t("license.type")}</span><strong>{t(`license.types.${status.licenseType ?? "term"}`)}</strong></div>
                  <div className="license-detail-row"><span>{t("license.edition")}</span><strong>{status.edition || "—"}</strong></div>
                  {status.activatedAt && <div className="license-detail-row"><span>{t("license.activatedAt")}</span><strong>{formatDate(status.activatedAt)}</strong></div>}
                  {status.expiresAt && <div className="license-detail-row"><span>{t("license.expiresAt")}</span><strong>{formatDate(status.expiresAt)}</strong></div>}
                  <div className="license-detail-row"><span>{t("license.enabledFeatures")}</span><strong>{status.features.join(", ") || "—"}</strong></div>
                </>
              ) : (
                <div className="muted">{t("license.noLicense")}</div>
              )}
              <div className="license-install-id license-module-install">
                <div><span>{t("license.installId")}</span><code>{status.installId}</code></div>
              </div>
            </div>
          )}
        </div>

        {session.can("settings.manage") && (
          <div className="card license-module-card license-activation-card">
            <header className="license-activation-header">
              <h2>{t("license.entryTitle")}</h2>
              <p>{t("license.activationDescription")}</p>
            </header>
            <div className="license-activation-body">
              <div className="field">
                <label htmlFor="license-module-key">{t("license.keyLabel")}</label>
                <textarea
                  id="license-module-key"
                  className="textarea mono license-module-key"
                  rows={4}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder={t("license.keyPlaceholder")}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                />
              </div>
              <button className="btn accent license-activate-button" disabled={busy || !key.trim()} onClick={() => void activate(key)}>
                <FontAwesomeIcon icon={Icons.check} /> {t("license.activate")}
              </button>
              <div className="license-activation-or"><span>{t("common.or")}</span></div>
              <button className="btn ghost license-import-button" onClick={() => void loadFile()}>
                <FontAwesomeIcon icon={Icons.note} /> {t("license.loadFile")}
              </button>
              <p className="license-file-formats">{t("license.fileFormats")}</p>
            </div>
          </div>
        )}
      </div>

      <div className="card mt-2 license-history-card">
        <div className="card-head"><h3><FontAwesomeIcon icon={Icons.history} /> {t("license.history")}</h3></div>
        <table className="data">
          <thead><tr><th>{t("common.date")}</th><th>{t("common.status")}</th><th>{t("accounting.memo")}</th></tr></thead>
          <tbody>
            {history.slice(0, 30).map((h) => (
              <tr key={h.id}>
                <td className="tiny nowrap">{formatDate(h.occurredAt)}</td>
                <td><Badge tone={h.event === "activated" ? "green" : h.event === "rejected" ? "red" : "gray"}>
                  {t(`license.events.${h.event}`, { defaultValue: h.event })}
                </Badge></td>
                <td className="tiny muted">{h.detail ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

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
            } catch (e) { toastError((e as Error).message); }
            setDeactivateOpen(false);
          }}
          onCancel={() => setDeactivateOpen(false)}
        />
      )}
    </>
  );
}

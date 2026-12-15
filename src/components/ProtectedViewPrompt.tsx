import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Field, Modal } from "@/components/ui";
import { api } from "@/services/api";
import { useSession } from "@/stores/session";

export function ProtectedViewPrompt(props: {
  username: string;
  userId: string;
  module: "pos" | "accounting";
  onCancel: () => void;
  onVerified: () => void;
}) {
  const { t } = useTranslation();
  const session = useSession();
  const [method, setMethod] = useState<"pin" | "password">("pin");
  const [pin, setPin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const verify = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const verified = method === "pin"
        ? await api.unlockPin(props.username, pin)
        : await api.login(props.username, password);
      if (verified.context.userId !== props.userId) {
        await api.logout(verified.token);
        throw new Error(t("auth.accessIdentityMismatch"));
      }
      await session.logout();
      session.setSession(verified.token, verified.context);
      props.onVerified();
    } catch (verificationError) {
      setError(verificationError instanceof Error ? verificationError.message : String(verificationError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal className="protected-view-modal" title={t("auth.confirmAccess")} onClose={props.onCancel} footer={
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button className="btn ghost" type="button" disabled={busy} onClick={props.onCancel}>
          {t("common.cancel")}
        </button>
        <button
          className="btn primary"
          type="button"
          disabled={busy || (method === "pin" ? pin.length < 4 : !password)}
          onClick={() => void verify()}
        >
          <FontAwesomeIcon icon={Icons.security} /> {busy ? t("common.loading") : t("auth.verifyAccess")}
        </button>
      </div>
    }>
      <div className="protected-view-intro">
        <span className="protected-view-icon" aria-hidden="true"><FontAwesomeIcon icon={Icons.security} /></span>
        <p>{t("auth.accessPrompt", { module: t(`nav.${props.module}`) })}</p>
      </div>
      <div className="protected-view-methods" role="group" aria-label={t("auth.confirmAccess")}>
        <button
          type="button"
          className={method === "pin" ? "active" : ""}
          aria-pressed={method === "pin"}
          disabled={busy}
          onClick={() => { setMethod("pin"); setError(null); }}
        >
          <FontAwesomeIcon icon={Icons.license} />
          {t("auth.usePin")}
        </button>
        <button
          type="button"
          className={method === "password" ? "active" : ""}
          aria-pressed={method === "password"}
          disabled={busy}
          onClick={() => { setMethod("password"); setError(null); }}
        >
          <FontAwesomeIcon icon={Icons.lock} />
          {t("auth.usePassword")}
        </button>
      </div>
      {method === "pin" ? (
        <Field label={t("auth.pin")} required>
          <input
            className="input"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={8}
            autoFocus
            disabled={busy}
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 8))}
            onKeyDown={(event) => event.key === "Enter" && pin.length >= 4 && void verify()}
          />
        </Field>
      ) : (
        <Field label={t("auth.password")} required>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            autoFocus
            disabled={busy}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && password && void verify()}
          />
        </Field>
      )}
      {error && <div className="auth-error" role="alert">{error}</div>}
    </Modal>
  );
}

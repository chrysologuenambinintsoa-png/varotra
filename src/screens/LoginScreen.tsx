// Connexion : mot de passe, PIN rapide, Windows Hello (WebAuthn réel), récupération admin.
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Field, toastSuccess } from "@/components/ui";
import { api } from "@/services/api";
import { useApp } from "@/stores/app";
import { useSession } from "@/stores/session";
import { WindowTitleBar } from "@/components/WindowTitleBar";

const RP_ID = window.location.hostname || "tauri.localhost";

function AuthBrandPanel(props: { storeName?: string; logoPath?: string | null; slogan: string; children?: ReactNode }) {
  const { t } = useTranslation();
  const [logoSrc, setLogoSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLogoSrc(null);
    if (!props.logoPath) return () => { cancelled = true; };

    const extension = props.logoPath.split(".").pop()?.toLowerCase();
    const mimeTypes: Record<string, string> = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
    };
    const mimeType = extension ? mimeTypes[extension] : undefined;
    if (!mimeType) {
      console.error("Format de logo du magasin non pris en charge", props.logoPath);
      return () => { cancelled = true; };
    }

    void api.readFileB64(props.logoPath)
      .then((content) => {
        if (!cancelled) setLogoSrc(`data:${mimeType};base64,${content}`);
      })
      .catch((error: unknown) => {
        if (!cancelled) console.error("Impossible de charger le logo du magasin", error);
      });
    return () => { cancelled = true; };
  }, [props.logoPath]);

  const storeName = props.storeName?.trim() || t("auth.storeFallback");

  return (
    <aside className="auth-side">
      <div className="auth-brand-lockup">
        <span className="auth-store-logo" role="img" aria-label={`Logo ${storeName}`}>
          {logoSrc ? <img src={logoSrc} alt="" /> : <FontAwesomeIcon icon={Icons.store} />}
        </span>
      </div>
      <div className="auth-brand-copy">
        <div className="auth-brand-kicker">{t("auth.storeLabel")}</div>
        <h2 className="auth-store-name">{storeName}</h2>
        <span className="auth-brand-accent" aria-hidden="true" />
        <p>{props.slogan}</p>
      </div>
      {props.children}
    </aside>
  );
}

/** Écran de verrouillage rapide : PIN en priorité (session existante), sinon mot de passe. */
export function LoginLocked(props: { loggedIn: () => void }) {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const remembered = session.ctx?.username ?? "";
  const [pin, setPin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const finish = async (token: string, ctx: import("@/stores/app").AuthContext) => {
    session.setSession(token, ctx);
    await app.refreshNotifications(token);
    app.setLocked(false);
    props.loggedIn();
  };

  const unlock = async () => {
    setBusy(true);
    setError(null);
    try {
      if (pin.length >= 4) {
        const res = await api.unlockPin(remembered, pin);
        await finish(res.token, res.context);
        return;
      }
      const res = await api.login(remembered, password);
      await finish(res.token, res.context);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <WindowTitleBar />
      <AuthBrandPanel storeName={app.store?.name} logoPath={app.store?.logoPath} slogan={t("auth.slogan")} />
      <div className="auth-form-card">
        <div className="card-inner">
          <div className="auth-eyebrow">{t("auth.secureAccess")}</div>
          <h1>{t("auth.pinTitle")}</h1>
          <p className="lead">{remembered || t("auth.pinHint")}</p>
          {error && (
            <div className="auth-error" role="alert">
              <FontAwesomeIcon icon={Icons.ban} /> <span>{error}</span>
            </div>
          )}
          <Field label={t("auth.pin")}>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              value={pin}
              maxLength={8}
              autoFocus
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              onKeyDown={(e) => e.key === "Enter" && void unlock()}
              autoComplete="off"
            />
          </Field>
          <div className="auth-alternative"><span>{t("common.or")}</span></div>
          <Field label={t("auth.password")}>
            <input
              className="input"
              type="password"
              placeholder={t("auth.password")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void unlock()}
            />
          </Field>
          <button className="btn primary lg mt-2" style={{ width: "100%" }} disabled={busy} onClick={() => void unlock()}>
            <FontAwesomeIcon icon={Icons.unlock} /> {t("auth.unlock")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function LoginScreen(props: { loggedIn: () => void }) {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [mode, setMode] = useState<"password" | "pin" | "recover">("password");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [helloAvailable] = useState<boolean>(
    typeof window !== "undefined" && !!window.PublicKeyCredential,
  );

  const login = async (user?: string, pass?: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.login(user ?? username, pass ?? password);
      session.setSession(res.token, res.context);
      await app.loadSettings(res.token);
      await app.refreshNotifications(res.token);
      props.loggedIn();
    } catch (e) {
      const err = e as Error & { code?: string };
      setError(err.code === "LOCKED" ? t("auth.lockedOut") : err.message || t("errors.BAD_CREDENTIALS"));
    } finally {
      setBusy(false);
    }
  };

  const unlock = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.unlockPin(username, pin);
      session.setSession(res.token, res.context);
      await app.loadSettings(res.token);
      props.loggedIn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const recover = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.recoverAdmin(username, recoveryCode, newPassword);
      toastSuccess(t("auth.recovered"));
      setMode("password");
      setPassword("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const helloLogin = async () => {
    setError(null);
    if (!helloAvailable || !username.trim()) {
      setError(t("auth.helloUnavailable"));
      return;
    }
    setBusy(true);
    try {
      const start = await api.helloAssertStart(username.trim());
      const challengeBytes = Uint8Array.from(atob(start.challenge.replace(/-/g, "+").replace(/_/g, "/") + "=="), (c) => c.charCodeAt(0));
      const credIdBytes = Uint8Array.from(atob(start.credentialId.replace(/-/g, "+").replace(/_/g, "/") + "=="), (c) => c.charCodeAt(0));
      const assertion = (await navigator.credentials.get({
        publicKey: {
          challenge: challengeBytes,
          rpId: RP_ID,
          allowCredentials: [{ type: "public-key", id: credIdBytes }],
          userVerification: "required",
        },
      })) as PublicKeyCredential | null;
      if (!assertion) throw new Error(t("auth.helloUnavailable"));
      const response = assertion.response as AuthenticatorAssertionResponse;
      const toB64url = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const attestation = {
        id: assertion.id,
        response: {
          clientDataJson: toB64url(response.clientDataJSON),
          authenticatorData: toB64url(response.authenticatorData),
          signature: toB64url(response.signature),
        },
      };
      const res = await api.helloAssertFinish(username.trim(), RP_ID, attestation);
      session.setSession(res.token, res.context);
      await app.loadSettings(res.token);
      props.loggedIn();
    } catch (e) {
      const err = e as Error & { code?: string };
      setError(err.code === "WEBAUTHN" || !err.code ? err.message || t("auth.helloUnavailable") : err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <WindowTitleBar />
      <AuthBrandPanel storeName={app.store?.name} logoPath={app.store?.logoPath} slogan={t("auth.slogan")}>
        <div className="auth-trust">
          <span><FontAwesomeIcon icon={Icons.lock} /> {t("auth.secureAccess")}</span>
          <span><FontAwesomeIcon icon={Icons.database} /> {t("auth.localData")}</span>
        </div>
      </AuthBrandPanel>
      <div className="auth-form-card">
        <div className="card-inner">
          <div className="auth-eyebrow">{mode === "recover" ? t("auth.secureAccess") : t("auth.welcome")}</div>
          <h1>{mode === "recover" ? t("auth.recoverTitle") : mode === "pin" ? t("auth.pinTitle") : t("auth.title")}</h1>
          <p className="lead">
            {mode === "recover" ? t("auth.recoveryHint") : mode === "pin" ? t("auth.pinHint") : t("auth.loginHint")}
          </p>
          {error && (
            <div className="auth-error" role="alert">
              <FontAwesomeIcon icon={Icons.ban} /> <span>{error}</span>
            </div>
          )}

          {mode !== "recover" && (
            <Field label={t("auth.username")} required>
              <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" />
            </Field>
          )}

          {mode === "password" && (
            <>
              <Field label={t("auth.password")} required>
                <input
                  className="input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void login()}
                  autoComplete="current-password"
                />
              </Field>
              <button className="btn primary lg" style={{ width: "100%" }} disabled={busy} onClick={() => void login()}>
                <FontAwesomeIcon icon={Icons.unlock} /> {t("auth.login")}
              </button>
              <div className="row mt-2 wrap auth-actions">
                <button className="btn ghost sm" onClick={() => setMode("pin")}>{t("auth.pinTitle")}</button>
                {helloAvailable && (
                  <button className="btn ghost sm" onClick={() => void helloLogin()}>
                    <FontAwesomeIcon icon={Icons.security} /> {t("auth.hello")}
                  </button>
                )}
                <span className="spacer" />
                <button className="btn subtle sm" onClick={() => setMode("recover")}>{t("auth.forgot")}</button>
              </div>
            </>
          )}

          {mode === "pin" && (
            <>
              <Field label={t("auth.pin")}>
                <input
                  className="input"
                  type="password"
                  inputMode="numeric"
                  value={pin}
                  maxLength={8}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                  onKeyDown={(e) => e.key === "Enter" && void unlock()}
                  autoComplete="off"
                />
              </Field>
              <button className="btn primary lg" style={{ width: "100%" }} disabled={busy || pin.length < 4} onClick={() => void unlock()}>
                <FontAwesomeIcon icon={Icons.unlock} /> {t("auth.unlock")}
              </button>
              <div className="row mt-2">
                <button className="btn ghost sm" onClick={() => setMode("password")}>{t("common.back")}</button>
              </div>
            </>
          )}

          {mode === "recover" && (
            <>
              <Field label={t("auth.username")} required>
                <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} />
              </Field>
              <Field label={t("auth.recoveryCode")} required>
                <input className="input mono" value={recoveryCode} onChange={(e) => setRecoveryCode(e.target.value)} />
              </Field>
              <Field label={t("auth.newPassword")} required>
                <input className="input" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              </Field>
              <button className="btn primary lg" style={{ width: "100%" }} disabled={busy} onClick={() => void recover()}>
                <FontAwesomeIcon icon={Icons.restore} /> {t("auth.recover")}
              </button>
              <div className="row mt-2">
                <button className="btn ghost sm" onClick={() => setMode("password")}>{t("common.back")}</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

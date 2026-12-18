// Connexion : mot de passe, PIN rapide et récupération administrateur.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { AuthBrandPanel } from "@/components/AuthBrandPanel";
import { LegalFooter } from "@/components/LegalFooter";
import { Field, toastSuccess } from "@/components/ui";
import { api } from "@/services/api";
import { useApp } from "@/stores/app";
import { useSession } from "@/stores/session";
import { WindowTitleBar } from "@/components/WindowTitleBar";

const PIN_FAILURE_LIMIT = 5;

function getErrorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return undefined;
}

function AuthNumericKeypad(props: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  disabled?: boolean;
  label: string;
  submitLabel: string;
  deleteLabel: string;
  canSubmit: boolean;
  maxLength?: number;
}) {
  const addDigit = (digit: string) => {
    if (props.maxLength === undefined || props.value.length < props.maxLength) {
      props.onChange(`${props.value}${digit}`);
    }
  };
  const removeDigit = () => props.onChange(Array.from(props.value).slice(0, -1).join(""));

  return (
    <div className="auth-keypad" role="group" aria-label={props.label}>
      {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
        <button type="button" className="auth-key" key={digit} disabled={props.disabled} onClick={() => addDigit(digit)}>
          {digit}
        </button>
      ))}
      <button type="button" className="auth-key auth-key-action" disabled={props.disabled || !props.value} aria-label={props.deleteLabel} onClick={removeDigit}>
        <FontAwesomeIcon icon={Icons.backspace} />
      </button>
      <button type="button" className="auth-key" disabled={props.disabled} onClick={() => addDigit("0")}>0</button>
      <button type="button" className="auth-key auth-key-submit" disabled={props.disabled || !props.canSubmit} aria-label={props.submitLabel} onClick={props.onSubmit}>
        <FontAwesomeIcon icon={Icons.check} />
      </button>
    </div>
  );
}

function AuthPinPad(props: {
  value: string;
  onChange: (pin: string) => void;
  onSubmit: () => void;
  disabled?: boolean;
  label: string;
  submitLabel: string;
  deleteLabel: string;
}) {
  const controlRef = useRef<HTMLDivElement>(null);
  const addDigit = (digit: string) => {
    if (props.value.length < 8) props.onChange(`${props.value}${digit}`);
  };
  const removeDigit = () => props.onChange(props.value.slice(0, -1));

  useEffect(() => {
    controlRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (props.disabled || event.altKey || event.ctrlKey || event.metaKey) return;

      const target = event.target;
      const targetElement = target instanceof HTMLElement ? target : null;
      const insidePinControl = Boolean(targetElement && controlRef.current?.contains(targetElement));
      const isTextEntry = target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || Boolean(targetElement?.isContentEditable);
      if ((isTextEntry && !insidePinControl)
        || (!insidePinControl && (target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement))) return;

      const digit = /^\d$/.test(event.key)
        ? event.key
        : /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];
      if (digit !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        addDigit(digit);
      } else if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        event.stopPropagation();
        removeDigit();
      } else if (event.key === "Enter" && !(target instanceof HTMLButtonElement)) {
        event.preventDefault();
        event.stopPropagation();
        props.onSubmit();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [props.disabled, props.onChange, props.onSubmit, props.value]);

  return (
    <div
      ref={controlRef}
      className="auth-pin-control"
      role="group"
      aria-label={props.label}
      tabIndex={0}
    >
      <div className="auth-pin-entry">
        {props.value.length > 0 && (
          <div className="auth-pin-dots" aria-hidden="true">
            {Array.from({ length: props.value.length }, (_, index) => (
              <span className="filled" key={index} />
            ))}
          </div>
        )}
        <input
          className="auth-pin-capture"
          type="password"
          inputMode="numeric"
          enterKeyHint="done"
          value={props.value}
          maxLength={8}
          aria-label={props.label}
          tabIndex={-1}
          autoComplete="off"
          onChange={(event) => props.onChange(event.target.value.replace(/\D/g, "").slice(0, 8))}
        />
      </div>
      <AuthNumericKeypad
        value={props.value}
        onChange={props.onChange}
        onSubmit={props.onSubmit}
        disabled={props.disabled}
        label={props.label}
        submitLabel={props.submitLabel}
        deleteLabel={props.deleteLabel}
        canSubmit={props.value.length >= 4}
        maxLength={8}
      />
    </div>
  );
}

/** Écran de verrouillage rapide : PIN en priorité (session existante), sinon mot de passe. */
export function LoginLocked(props: { loggedIn: () => void; changeUser: () => void }) {
  const { t, i18n } = useTranslation();
  const app = useApp();
  const session = useSession();
  const remembered = session.ctx?.username ?? "";
  const [pin, setPin] = useState("");
  const [password, setPassword] = useState("");
  const [method, setMethod] = useState<"pin" | "password">("pin");
  const [showCredentials, setShowCredentials] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pinFailures, setPinFailures] = useState(0);
  const [pinError, setPinError] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(timer);
  }, []);

  const finish = async (token: string, ctx: import("@/stores/app").AuthContext) => {
    session.setSession(token, ctx);
    await app.refreshNotifications(token);
    app.setLocked(false);
    props.loggedIn();
  };

  const unlock = async () => {
    setPinError(false);
    setError(null);
    if (!remembered) {
      setError(t("auth.credentialsRequired"));
      return;
    }
    if (method === "pin" && pin.length < 4) {
      setError(t("auth.pinLengthHint"));
      return;
    }
    if (method === "password" && !password) {
      setError(t("auth.credentialsRequired"));
      return;
    }
    setBusy(true);
    try {
      if (method === "pin") {
        const res = await api.unlockPin(remembered, pin);
        await finish(res.token, res.context);
        return;
      }
      const res = await api.login(remembered, password);
      await finish(res.token, res.context);
    } catch (e) {
      const code = getErrorCode(e);
      if (method === "pin") setPin("");
      if (method === "pin" && code === "LOCKED") {
        setPinFailures(PIN_FAILURE_LIMIT);
        setPinError(true);
        setMethod("password");
        setPassword("");
        setError(t("auth.pinLocked"));
      } else if (method === "pin" && code === "BAD_CREDENTIALS") {
        const failures = pinFailures + 1;
        setPinFailures(failures);
        setPinError(true);
        if (failures >= PIN_FAILURE_LIMIT) {
          setMethod("password");
          setPassword("");
          setError(t("auth.pinAttemptsExceeded", { max: PIN_FAILURE_LIMIT }));
        } else {
          setError(t("auth.pinIncorrect", { attempt: failures, max: PIN_FAILURE_LIMIT }));
        }
      } else {
        setPinError(false);
        setError(code === "LOCKED" ? t("auth.lockedOut") : e instanceof Error ? e.message : String(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const locale = i18n.language.startsWith("mg") ? "mg-MG" : i18n.language.startsWith("en") ? "en-US" : "fr-FR";
  const roleLabels = (session.ctx?.roles ?? [])
    .map((role) => t(`settings.security.roleNames.${role}`, { defaultValue: role }))
    .join(", ");

  return (
    <div
      className="auth-wrap auth-screen auth-lock-screen"
      onClick={(event) => {
        if (showCredentials) return;
        const target = event.target;
        if (target instanceof Element && target.closest("button, a, input, textarea, select, [role='button']")) return;
        setShowCredentials(true);
      }}
    >
      <WindowTitleBar />
      <main className="auth-lock-layout">
        <div className="auth-lock-clock">
          <time dateTime={now.toISOString()}>{now.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</time>
          <span>{now.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })}</span>
        </div>
        <AuthBrandPanel
          className="auth-lock-brand"
          storeName={app.store?.name}
          logoPath={app.store?.logoPath}
          slogan=""
          showFeatures={false}
        />
        <section className="auth-lock-card" aria-label={t("auth.lockedSession")}>
          <p className="auth-lock-role">
            {roleLabels ? `${roleLabels} · ${t("auth.lockedSession")}` : t("auth.lockedSession")}
          </p>
          {showCredentials ? (
            <>
              {method === "pin" && <p className="auth-lock-hint">{t("auth.pinHint")}</p>}
              {error && (
                <div key={pinFailures} className={`auth-error ${pinError ? "auth-error-pin" : ""}`} role="alert">
                  <FontAwesomeIcon icon={Icons.ban} /> <span>{error}</span>
                </div>
              )}
              {method === "pin" ? (
                <AuthPinPad
                  value={pin}
                  onChange={setPin}
                  onSubmit={() => void unlock()}
                  disabled={busy}
                  label={t("auth.pin")}
                  submitLabel={t("auth.submitPin")}
                  deleteLabel={t("auth.deleteDigit")}
                />
              ) : (
                <>
                  <Field label={t("auth.password")} required>
                    <div className="auth-input-wrap">
                      <input
                        className="input"
                        type={showPassword ? "text" : "password"}
                        inputMode="text"
                        enterKeyHint="go"
                        value={password}
                        autoFocus
                        autoComplete="current-password"
                        onChange={(event) => setPassword(event.target.value)}
                        onKeyDown={(event) => event.key === "Enter" && void unlock()}
                      />
                      <button className="auth-password-toggle" type="button" aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")} onClick={() => setShowPassword((value) => !value)}>
                        <FontAwesomeIcon icon={showPassword ? Icons.eyeOff : Icons.eye} />
                      </button>
                    </div>
                  </Field>
                  <AuthNumericKeypad
                    value={password}
                    onChange={setPassword}
                    onSubmit={() => void unlock()}
                    disabled={busy}
                    label={t("auth.password")}
                    submitLabel={t("auth.unlock")}
                    deleteLabel={t("auth.deleteCharacter")}
                    canSubmit={Boolean(password)}
                  />
                  <button className="btn primary lg auth-lock-submit" disabled={busy || !password} onClick={() => void unlock()}>
                    <FontAwesomeIcon icon={Icons.unlock} /> {t("auth.unlock")}
                  </button>
                </>
              )}
              <button className="auth-mode-link" type="button" onClick={() => { setMethod(method === "pin" ? "password" : "pin"); setPin(""); setPinError(false); setError(null); }}>
                {method === "pin" ? t("auth.usePassword") : t("auth.usePin")}
              </button>
            </>
          ) : (
            <button className="btn primary lg auth-lock-submit" onClick={() => setShowCredentials(true)}>
              <FontAwesomeIcon icon={Icons.unlock} /> {t("auth.unlock")}
            </button>
          )}
          <button className="auth-mode-link" type="button" onClick={props.changeUser}>{t("auth.changeUser")}</button>
        </section>
        <p className="auth-lock-preserved">{t("auth.lockPreserved")}</p>
        <LegalFooter className="auth-legal-footer" />
      </main>
    </div>
  );
}

export function LoginScreen(props: { loggedIn: () => void }) {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [mode, setMode] = useState<"password" | "pin" | "recover">("pin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pin, setPin] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pinFailures, setPinFailures] = useState(0);
  const [pinError, setPinError] = useState(false);

  const login = async (user?: string, pass?: string) => {
    if (!(user ?? username).trim() || !(pass ?? password)) {
      setError(t("auth.credentialsRequired"));
      return;
    }
    setBusy(true);
    setPinError(false);
    setError(null);
    try {
      const res = await api.login(user ?? username, pass ?? password);
      session.setSession(res.token, res.context);
      await app.loadSettings(res.token);
      await app.refreshNotifications(res.token);
      props.loggedIn();
    } catch (e) {
      const err = e as Error & { code?: string };
      setPinError(false);
      setError(err.code === "LOCKED" ? t("auth.lockedOut") : err.message || t("errors.BAD_CREDENTIALS"));
    } finally {
      setBusy(false);
    }
  };

  const unlock = async () => {
    setPinError(false);
    setError(null);
    if (!username.trim()) {
      setError(t("auth.credentialsRequired"));
      return;
    }
    if (pin.length < 4) {
      setError(t("auth.pinLengthHint"));
      return;
    }
    setBusy(true);
    try {
      const res = await api.unlockPin(username, pin);
      session.setSession(res.token, res.context);
      await app.loadSettings(res.token);
      props.loggedIn();
    } catch (e) {
      setPin("");
      const code = getErrorCode(e);
      if (code === "BAD_CREDENTIALS") {
        const failures = pinFailures + 1;
        setPinFailures(failures);
        setPinError(true);
        if (failures >= PIN_FAILURE_LIMIT) {
          setMode("password");
          setPassword("");
          setError(t("auth.pinAttemptsExceeded", { max: PIN_FAILURE_LIMIT }));
        } else {
          setError(t("auth.pinIncorrect", { attempt: failures, max: PIN_FAILURE_LIMIT }));
        }
      } else if (code === "LOCKED") {
        setPinFailures(PIN_FAILURE_LIMIT);
        setPinError(true);
        setMode("password");
        setPassword("");
        setError(t("auth.pinLocked"));
      } else {
        setPinError(false);
        setError(code === "LOCKED" ? t("auth.lockedOut") : e instanceof Error ? e.message : String(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const recover = async () => {
    setBusy(true);
    setPinError(false);
    setError(null);
    try {
      await api.recoverAdmin(username, recoveryCode, newPassword);
      toastSuccess(t("auth.recovered"));
      setMode("password");
      setPassword("");
    } catch (e) {
      setPinError(false);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap auth-screen auth-login-screen">
      <WindowTitleBar />
      <AuthBrandPanel storeName={app.store?.name} logoPath={app.store?.logoPath} slogan={t("auth.slogan")} />
      <div className="auth-form-card">
        <div className="card-inner">
          {mode === "recover" ? (
            <>
              <div className="auth-eyebrow">{t("auth.secureAccess")}</div>
              <h1>{t("auth.recoverTitle")}</h1>
              <p className="lead">{t("auth.recoveryHint")}</p>
            </>
          ) : (
            <>
              <h1>{t("auth.title")}</h1>
              <p className="lead">{t("auth.loginHint")}</p>
            </>
          )}
          {error && (
            <div key={pinFailures} className={`auth-error ${pinError ? "auth-error-pin" : ""}`} role="alert">
              <FontAwesomeIcon icon={Icons.ban} /> <span>{error}</span>
            </div>
          )}

          {mode !== "recover" && (
            <Field label={t("auth.username")} required>
              <div className="auth-input-wrap">
                <FontAwesomeIcon className="auth-input-icon" icon={Icons.user} aria-hidden="true" />
                <input
                  className="input"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoFocus={mode === "password"}
                  autoComplete="username"
                  inputMode="text"
                  enterKeyHint="next"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </div>
            </Field>
          )}

          {mode !== "recover" && (
            <div className="auth-method-tabs" role="group" aria-label={t("auth.title")}>
              <button type="button" aria-pressed={mode === "pin"} className={mode === "pin" ? "active" : ""} onClick={() => { setMode("pin"); setPin(""); setPinError(false); setError(null); }}>{t("auth.pinTitle")}</button>
              <button type="button" aria-pressed={mode === "password"} className={mode === "password" ? "active" : ""} onClick={() => { setMode("password"); setPin(""); setPinError(false); setError(null); }}>{t("auth.password")}</button>
            </div>
          )}

          {mode === "password" && (
            <>
              <Field label={t("auth.password")} required>
                <div className="auth-input-wrap">
                  <FontAwesomeIcon className="auth-input-icon" icon={Icons.lock} aria-hidden="true" />
                  <input
                    className="input"
                    type={showPassword ? "text" : "password"}
                    inputMode="text"
                    enterKeyHint="go"
                    value={password}
                    autoFocus
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && void login()}
                    autoComplete="current-password"
                  />
                  <button className="auth-password-toggle" type="button" aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")} onClick={() => setShowPassword((value) => !value)}>
                    <FontAwesomeIcon icon={showPassword ? Icons.eyeOff : Icons.eye} />
                  </button>
                </div>
              </Field>
              <AuthNumericKeypad
                value={password}
                onChange={setPassword}
                onSubmit={() => void login()}
                disabled={busy}
                label={t("auth.password")}
                submitLabel={t("auth.login")}
                deleteLabel={t("auth.deleteCharacter")}
                canSubmit={Boolean(username.trim() && password)}
              />
              <button className="btn primary lg" style={{ width: "100%" }} disabled={busy || !username.trim() || !password} onClick={() => void login()}>
                <FontAwesomeIcon icon={Icons.unlock} /> {t("auth.login")}
              </button>
            </>
          )}

          {mode === "pin" && (
            <>
              <p className="auth-pin-hint">{t("auth.pinHint")}</p>
              <AuthPinPad
                value={pin}
                onChange={setPin}
                onSubmit={() => void unlock()}
                disabled={busy}
                label={t("auth.pin")}
                submitLabel={t("auth.submitPin")}
                deleteLabel={t("auth.deleteDigit")}
              />
            </>
          )}

          {mode === "recover" && (
            <>
              <Field label={t("auth.username")} required>
                <div className="auth-input-wrap">
                  <FontAwesomeIcon className="auth-input-icon" icon={Icons.user} aria-hidden="true" />
                  <input
                    className="input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete="username"
                    inputMode="text"
                    enterKeyHint="next"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </div>
              </Field>
              <Field label={t("auth.recoveryCode")} required>
                <input
                  className="input mono"
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value)}
                  inputMode="text"
                  enterKeyHint="next"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </Field>
              <Field label={t("auth.newPassword")} required>
                <input
                  className="input"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  inputMode="text"
                  enterKeyHint="done"
                />
              </Field>
              <button className="btn primary lg" style={{ width: "100%" }} disabled={busy} onClick={() => void recover()}>
                <FontAwesomeIcon icon={Icons.restore} /> {t("auth.recover")}
              </button>
            </>
          )}
          {mode === "recover" ? (
            <button className="auth-mode-link auth-form-link" onClick={() => setMode("password")}>{t("common.back")}</button>
          ) : (
            <button className="auth-mode-link auth-form-link" onClick={() => setMode("recover")}>{t("auth.forgot")}</button>
          )}
        </div>
        <LegalFooter className="auth-legal-footer" />
      </div>
    </div>
  );
}

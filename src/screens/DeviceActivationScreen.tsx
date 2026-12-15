import { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Field, toastError } from "@/components/ui";
import { CloudClient, CLOUD_BASE_URL_KEY, CLOUD_DEFAULT_BASE_URL } from "@/services/cloud";
import type { PairDeviceDto } from "@/services/cloud-types";
import { useApp } from "@/stores/app";
import { useTranslation } from "react-i18next";

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function formatCode(value: string): string {
  const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, "")
    .split("")
    .filter((character) => CODE_ALPHABET.includes(character))
    .slice(0, 9)
    .join("");
  return clean.match(/.{1,3}/g)?.join("-") ?? "";
}

function platform(): "windows" | "android" | "web" {
  const agent = navigator.userAgent.toLowerCase();
  if (agent.includes("android")) return "android";
  if (agent.includes("windows")) return "windows";
  return "web";
}

function validServerUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  } catch {
    return false;
  }
}

function extractCode(raw: string): string | null {
  try {
    const payload = JSON.parse(raw) as { action?: unknown; code?: unknown };
    if (payload.action !== "PAIR_DEVICE" || typeof payload.code !== "string") return null;
    const formatted = formatCode(payload.code);
    return formatted.replace(/-/g, "").length === 9 ? formatted : null;
  } catch {
    return null;
  }
}

export function DeviceActivationScreen(props: {
  onActivated: (profile: PairDeviceDto, baseUrl: string) => Promise<void>;
  onAdminLogin: () => void;
}) {
  const { t } = useTranslation();
  const app = useApp();
  const videoRef = useRef<HTMLVideoElement>(null);
  const busyRef = useRef(false);
  const [baseUrl, setBaseUrl] = useState(() => localStorage.getItem(CLOUD_BASE_URL_KEY) ?? CLOUD_DEFAULT_BASE_URL);
  const [code, setCode] = useState("");
  const [tab, setTab] = useState<"manual" | "scan">("manual");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scannerError, setScannerError] = useState<string | null>(null);

  const pair = async (inputCode: string) => {
    if (busyRef.current) return;
    if (!validServerUrl(baseUrl.trim())) {
      setError(t("settings.deviceActivation.httpsRequired"));
      return;
    }
    localStorage.setItem(CLOUD_BASE_URL_KEY, baseUrl.trim());
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const client = new CloudClient(baseUrl.trim());
      const profile = await client.api.pairDevice({
        code: formatCode(inputCode).replace(/-/g, ""),
        platform: platform(),
      });
      await props.onActivated(profile, baseUrl.trim());
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      toastError(message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    if (tab !== "scan") return;
    const video = videoRef.current;
    if (!video) return;
    let disposed = false;
    let handled = false;
    let controls: Awaited<ReturnType<BrowserMultiFormatReader["decodeFromVideoDevice"]>> | undefined;
    const reader = new BrowserMultiFormatReader();
    setScannerError(null);
    void reader.decodeFromVideoDevice(undefined, video, (result, scanError) => {
      if (disposed || handled) return;
      if (result) {
        const scanned = extractCode(result.getText());
        if (!scanned) {
          setScannerError(t("settings.deviceActivation.invalidQr"));
          return;
        }
        handled = true;
        setCode(scanned);
        controls?.stop();
        void pair(scanned);
      } else if (scanError && scanError.name !== "NotFoundException") {
        setScannerError(scanError.message);
      }
    }).then((activeControls) => {
      if (disposed) activeControls.stop();
      else controls = activeControls;
    }).catch((scanError: unknown) => {
      if (!disposed) setScannerError(scanError instanceof Error ? scanError.message : String(scanError));
    });
    return () => {
      disposed = true;
      controls?.stop();
    };
  }, [tab, baseUrl]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (code.replace(/-/g, "").length !== 9) {
      setError(t("settings.deviceActivation.invalidCode"));
      return;
    }
    void pair(code);
  };

  return (
    <div className="device-activation-screen">
      <main className="device-activation-card">
        <div className="device-activation-brand">
          <span className="device-activation-icon"><FontAwesomeIcon icon={Icons.server} /></span>
          <h1>{t("settings.deviceActivation.title")}</h1>
          <p>{t("settings.deviceActivation.subtitle", {
            store: app.store?.name || t("settings.deviceActivation.defaultStore"),
          })}</p>
        </div>
        <form onSubmit={submit}>
          <Field label={t("settings.deviceActivation.serverUrl")} required>
            <input
              className="input"
              type="url"
              autoComplete="url"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder="https://serveur.exemple.mg"
              required
            />
          </Field>
          <div className="device-activation-tabs" role="tablist" aria-label={t("settings.deviceActivation.codeLabel")}>
            <button
              type="button"
              role="tab"
              id="device-activation-manual-tab"
              aria-controls="device-activation-manual-panel"
              aria-selected={tab === "manual"}
              className={tab === "manual" ? "active" : ""}
              onClick={() => setTab("manual")}
            >
              {t("settings.deviceActivation.manualTab")}
            </button>
            <button
              type="button"
              role="tab"
              id="device-activation-scan-tab"
              aria-controls="device-activation-scan-panel"
              aria-selected={tab === "scan"}
              className={tab === "scan" ? "active" : ""}
              onClick={() => setTab("scan")}
            >
              {t("settings.deviceActivation.scanTab")}
            </button>
          </div>
          {tab === "manual" ? (
            <div
              id="device-activation-manual-panel"
              role="tabpanel"
              aria-labelledby="device-activation-manual-tab"
            >
              <Field label={t("settings.deviceActivation.codeLabel")} required hint={t("settings.deviceActivation.codeHint")}>
                <input
                  className="input device-activation-code-input"
                  autoComplete="one-time-code"
                  spellCheck={false}
                  value={code}
                  maxLength={11}
                  onChange={(event) => setCode(formatCode(event.target.value))}
                  placeholder="XXX-XXX-XXX"
                  aria-label={t("settings.deviceActivation.codeLabel")}
                />
              </Field>
            </div>
          ) : (
            <div
              className="device-activation-scanner"
              id="device-activation-scan-panel"
              role="tabpanel"
              aria-labelledby="device-activation-scan-tab"
            >
              <video ref={videoRef} autoPlay muted playsInline />
              {scannerError && <p className="field-error" role="alert">{scannerError}</p>}
              <p className="muted">{t("settings.deviceActivation.scanHint")}</p>
            </div>
          )}
          {error && <div className="license-error mt-2" role="alert">{error}</div>}
          {tab === "manual" && (
            <button className="btn primary device-activation-submit" type="submit" disabled={busy || !baseUrl.trim() || code.replace(/-/g, "").length !== 9}>
              <FontAwesomeIcon icon={Icons.connectedDevice} /> {busy ? t("common.loading") : t("settings.deviceActivation.activate")}
            </button>
          )}
        </form>
        <button className="btn ghost sm device-activation-admin" type="button" onClick={props.onAdminLogin}>
          {t("settings.deviceActivation.adminLogin")}
        </button>
      </main>
    </div>
  );
}

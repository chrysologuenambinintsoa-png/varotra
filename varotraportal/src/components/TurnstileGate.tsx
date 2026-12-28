import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, LoaderCircle, LockKeyhole, ShieldCheck } from 'lucide-react';
import { VarotraLogo } from './VarotraLogo';
import { API_BASE } from '../lib/apiBase';

const SITE_KEY = import.meta.env.VITE_CLOUDFLARE_TURNSTILE_SITE_KEY?.trim() || '';
const STORAGE_KEY = 'varotra.portal.turnstile';
const SCRIPT_ID = 'cloudflare-turnstile-api';

interface GateSession {
  token: string;
  expiresAt: number;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: {
    sitekey: string;
    action: string;
    callback: (token: string) => void;
    'expired-callback': () => void;
    'error-callback': (errorCode: number) => boolean;
  }) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

function getTurnstileErrorMessage(errorCode: number): string {
  if ([110100, 110110, 400020, 400070].includes(errorCode)) {
    return 'La vérification de sécurité est momentanément indisponible. Veuillez réessayer plus tard ou contacter l’assistance Varotra.';
  }
  if (errorCode === 110200) {
    return 'La vérification de sécurité est momentanément indisponible. Veuillez réessayer plus tard ou contacter l’assistance Varotra.';
  }
  if (errorCode === 200500) {
    return 'Impossible de charger la vérification de sécurité. Vérifiez votre connexion Internet, puis réessayez.';
  }
  if ((errorCode >= 300000 && errorCode < 400000) || (errorCode >= 600000 && errorCode < 700000)) {
    return 'La vérification de sécurité n’a pas abouti. Veuillez réessayer. Si le problème persiste, contactez l’assistance Varotra.';
  }
  return 'La vérification de sécurité n’a pas abouti. Veuillez réessayer. Si le problème persiste, contactez l’assistance Varotra.';
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

function readGateSession(): GateSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as GateSession;
    return session.token && session.expiresAt > Date.now() ? session : null;
  } catch {
    return null;
  }
}

export function readPortalGateToken(): string | null {
  return readGateSession()?.token || null;
}

export function TurnstileGate({ children }: { children: ReactNode }) {
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const mountRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    const saved = readGateSession();
    if (saved) {
      setVerified(true);
      const timer = window.setTimeout(() => {
        sessionStorage.removeItem(STORAGE_KEY);
        setVerified(false);
      }, saved.expiresAt - Date.now());
      return () => window.clearTimeout(timer);
    }
    sessionStorage.removeItem(STORAGE_KEY);
    if (!SITE_KEY) {
      setError('La protection anti-robot n’est pas configurée. Veuillez réessayer plus tard.');
      return;
    }

    let active = true;
    let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    const renderWidget = () => {
      if (!active || !mountRef.current || !window.turnstile || widgetIdRef.current) return;
      widgetIdRef.current = window.turnstile.render(mountRef.current, {
        sitekey: SITE_KEY,
        action: 'portal_access',
        callback: (challengeToken) => {
          setChecking(true);
          setError('');
          void fetch(`${API_BASE}/v1/portal/turnstile/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: challengeToken }),
          }).then(async (response) => {
            const raw = await response.text();
            let data: { gateToken?: string; expiresInSeconds?: number; error?: string };
            try {
              data = raw ? JSON.parse(raw) : {};
            } catch {
              throw new Error(response.ok
                ? 'La réponse de sécurité est temporairement indisponible.'
                : 'Le service de sécurité n’a pas pu être joint.');
            }
            if (!response.ok || !data.gateToken) {
              throw new Error(data.error || 'La vérification anti-robot a échoué.');
            }
            const session = {
              token: data.gateToken,
              expiresAt: Date.now() + (data.expiresInSeconds || 1800) * 1000,
            };
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
            if (active) {
              setVerified(true);
              window.setTimeout(() => {
                sessionStorage.removeItem(STORAGE_KEY);
                setVerified(false);
              }, session.expiresAt - Date.now());
            }
          }).catch((cause) => {
            if (active) {
              const message = cause instanceof Error ? cause.message : 'La vérification anti-robot a échoué.';
              setError(message === 'Unexpected end of JSON input'
                ? 'La réponse du service de sécurité est temporairement indisponible. Veuillez réessayer.'
                : message);
            }
            if (active && widgetIdRef.current && window.turnstile) window.turnstile.reset(widgetIdRef.current);
          }).finally(() => {
            if (active) setChecking(false);
          });
        },
        'expired-callback': () => {
          sessionStorage.removeItem(STORAGE_KEY);
          if (active) setVerified(false);
        },
        'error-callback': (errorCode) => {
          if (import.meta.env.DEV) {
            console.warn(`[Turnstile] La vérification a échoué (code ${errorCode}).`);
          }
          if (active) setError(getTurnstileErrorMessage(errorCode));
          return true;
        },
      });
    };

    if (!script) {
      script = document.createElement('script');
      script.id = SCRIPT_ID;
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener('load', renderWidget);
    if (window.turnstile) renderWidget();
    script.addEventListener('error', () => {
      if (active) setError('Impossible de charger la protection Cloudflare. Vérifiez votre connexion.');
    });

    return () => {
      active = false;
      script?.removeEventListener('load', renderWidget);
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, []);

  if (verified) return <>{children}</>;

  return (
    <main
      className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-white px-5 py-10 text-[#0B1F3A] dark:bg-[#07111F] dark:text-slate-100 sm:px-6"
      aria-busy={checking}
    >
      <section className="relative w-full max-w-[560px] text-center">
        <header className="mb-8 flex justify-center" aria-label="Varotra">
          <VarotraLogo className="max-h-8" />
        </header>

        <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center text-[#EA580C]" aria-hidden="true">
          <ShieldCheck className="h-11 w-11" strokeWidth={1.7} />
        </div>

        <h1 className="text-2xl font-semibold tracking-tight text-[#0B1F3A] dark:text-white sm:text-[28px]">
          Vérification de sécurité en cours
        </h1>

        <p className="mx-auto mt-4 max-w-[520px] text-[15px] leading-7 text-slate-600 dark:text-slate-300">
          Ce site utilise un service de sécurité pour se protéger contre les robots malveillants.
          Cette page s’affiche pendant que le site vérifie que vous n’êtes pas un robot.
        </p>

        <div className="mt-7 flex min-h-[72px] items-center justify-center" ref={mountRef} />

        {checking && (
          <div className="mt-5 flex items-center justify-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin text-[#EA580C]" aria-hidden="true" />
            Vérification en cours…
          </div>
        )}

        {error && (
          <div className="mx-auto mt-5 flex max-w-md items-start gap-2.5 text-left text-sm text-rose-700 dark:text-rose-300" role="alert">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <p className="mt-8 flex items-center justify-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Connexion sécurisée par Cloudflare Turnstile</span>
        </p>
      </section>
    </main>
  );
}

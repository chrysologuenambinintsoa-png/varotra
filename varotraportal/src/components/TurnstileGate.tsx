import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, LoaderCircle } from 'lucide-react';
import { API_BASE } from '../lib/apiBase';
import { VarotraLogo } from './VarotraLogo';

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
  const challengeTimeoutRef = useRef<number | null>(null);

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
    const clearChallengeTimeout = () => {
      if (challengeTimeoutRef.current !== null) {
        window.clearTimeout(challengeTimeoutRef.current);
        challengeTimeoutRef.current = null;
      }
    };
    const startChallengeTimeout = () => {
      clearChallengeTimeout();
      challengeTimeoutRef.current = window.setTimeout(() => {
        if (active) {
          setError('La vérification prend plus de temps que prévu. Rechargez la page pour réessayer.');
        }
      }, 30000);
    };
    let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    const renderWidget = () => {
      if (!active || !mountRef.current || !window.turnstile || widgetIdRef.current) return;
      widgetIdRef.current = window.turnstile.render(mountRef.current, {
        sitekey: SITE_KEY,
        action: 'portal_access',
        callback: (challengeToken) => {
          clearChallengeTimeout();
          setChecking(true);
          setError('');
          void fetch(`${API_BASE}/v1/portal/turnstile/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: challengeToken }),
          }).then(async (response) => {
            const raw = await response.text();
            let data: { gateToken?: string; expiresInSeconds?: number };
            try {
              data = raw ? JSON.parse(raw) : {};
            } catch {
              throw new Error(response.ok
                ? 'La réponse de sécurité est temporairement indisponible.'
                : 'Le service de sécurité n’a pas pu être joint.');
            }
            if (!response.ok || !data.gateToken) {
              const message = response.status >= 500
                ? 'Le service de vérification est temporairement indisponible. Veuillez réessayer dans quelques instants.'
                : 'La vérification de sécurité n’a pas pu être confirmée. Veuillez réessayer.';
              throw new Error(message);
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
              const isNetworkError = cause instanceof TypeError
                || (cause instanceof Error && cause.name === 'AbortError');
              const message = isNetworkError
                ? 'Le service de vérification est temporairement indisponible. Veuillez réessayer dans quelques instants.'
                : cause instanceof Error ? cause.message : 'La vérification de sécurité n’a pas pu être confirmée.';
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
          if (active) {
            setVerified(false);
            startChallengeTimeout();
          }
        },
        'error-callback': (errorCode) => {
          if (import.meta.env.DEV) {
            console.warn(`[Turnstile] La vérification a échoué (code ${errorCode}).`);
          }
          return false;
        },
      });
      startChallengeTimeout();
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
      clearChallengeTimeout();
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
      className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-white px-5 py-10 text-[#0B1F3A] dark:bg-[#07111F] dark:text-slate-100 sm:px-6"
      aria-busy={checking}
    >
      <section className="relative w-full max-w-[620px]">
        <header className="mb-8 flex items-center" aria-label="Varotra">
          <VarotraLogo className="!max-h-12" />
        </header>

        <h1 className="text-2xl font-semibold tracking-tight text-[#0B1F3A] dark:text-white sm:text-[28px]">
          Vérification de sécurité en cours
        </h1>
        <p className="mt-4 max-w-[560px] text-[15px] leading-7 text-slate-600 dark:text-slate-300">
          Ce site utilise un service de sécurité pour se protéger contre les bots malveillants.
          Cette page s’affiche pendant que le site vérifie que vous n’êtes pas un bot.
        </p>

        <div className="mt-7 flex min-h-[72px] items-center" ref={mountRef} />

        {checking && (
          <div className="mt-5 flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300" role="status">
            <LoaderCircle className="h-4 w-4 animate-spin text-[#EA580C]" aria-hidden="true" />
            Vérification en cours…
          </div>
        )}

        {error && (
          <div className="mx-auto mt-5 flex max-w-md items-start gap-2.5 text-left text-sm text-rose-700 dark:text-rose-300" role="alert">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p>{error}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="mt-2 font-semibold underline underline-offset-2"
              >
                Recharger la vérification
              </button>
            </div>
          </div>
        )}
      </section>

      <footer className="absolute bottom-5 left-0 right-0 px-5 text-center text-xs text-slate-500 dark:text-slate-400">
        <span>Performances et sécurité par </span>
        <a
          href="https://www.cloudflare.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-slate-700 underline-offset-2 hover:underline dark:text-slate-300"
        >
          Cloudflare
        </a>
        <span className="mx-1">·</span>
        <a
          href="https://www.cloudflare.com/privacypolicy/"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:underline"
        >
          Confidentialité
        </a>
      </footer>
    </main>
  );
}

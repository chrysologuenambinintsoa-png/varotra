// Écran de démarrage : vérification base, licence, services — puis routage.
import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@/services/ipc";
import { useApp } from "@/stores/app";
import { api } from "@/services/api";
import { LegalFooter } from "@/components/LegalFooter";

const MIN_SPLASH_DURATION_MS = 5_000;

export function SplashScreen(props: { onDone: () => void }) {
  const app = useApp();

  useEffect(() => {
    let cancelled = false;
    let splashTimer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    if (isTauri()) {
      void getCurrentWindow().show().catch((error: unknown) => {
        console.error("Impossible d'afficher la fenêtre VAROTRA :", error);
      });
    }
    (async () => {
      const steps = [
        async () => { await app.loadBoot(); await app.loadStore(); },
        async () => { await api.appInfo(); },
      ];
      for (const run of steps) {
        if (cancelled) return;
        try {
          await run();
        } catch {
          /* le démarrage ne bloque jamais sur un service optionnel */
        }
      }
      if (cancelled) return;
      const remaining = Math.max(0, MIN_SPLASH_DURATION_MS - (Date.now() - startedAt));
      if (remaining > 0) {
        await new Promise<void>((resolve) => {
          splashTimer = setTimeout(resolve, remaining);
        });
      }
      if (!cancelled) props.onDone();
    })();
    return () => {
      cancelled = true;
      if (splashTimer !== undefined) clearTimeout(splashTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="splash">
      <div className="splash-scene" aria-hidden="true">
        <div className="splash-aura" />
        <div className="splash-orbit splash-orbit--one"><span /></div>
        <div className="splash-orbit splash-orbit--two"><span /></div>
        <div className="splash-orbit splash-orbit--three"><span /></div>
        <div className="splash-cube splash-cube--one"><i /><i /><i /></div>
        <div className="splash-cube splash-cube--two"><i /><i /><i /></div>
        <div className="splash-cube splash-cube--three"><i /><i /><i /></div>
        <div className="splash-cube splash-cube--four"><i /><i /><i /></div>
        <div className="splash-particles">
          {Array.from({ length: 18 }, (_, index) => <i key={index} />)}
        </div>
      </div>
      <div className="splash-logo-panel">
        <img
          src="/brand/Varotra_logo_anime.svg"
          alt="VAROTRA"
        />
      </div>
      <LegalFooter className="splash-legal-footer" />
    </div>
  );
}

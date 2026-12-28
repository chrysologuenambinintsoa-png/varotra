import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

const SPLASH_DURATION_MS = 8_000;

export function PortalSplash({ onDone }: { onDone: () => void }) {
  const reduceMotion = useReducedMotion();
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setVisible(false);
      window.setTimeout(onDone, reduceMotion ? 0 : 320);
    }, SPLASH_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [onDone, reduceMotion]);

  return (
    <motion.div
      initial={{ opacity: 1 }}
      animate={{ opacity: visible ? 1 : 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.32 }}
      className="fixed inset-0 z-[9999] flex min-h-dvh items-center justify-center bg-white"
      role="status"
      aria-label="Chargement du portail Varotra"
    >
      <div className="absolute bottom-5 left-0 right-0 px-4">
        <footer className="flex flex-wrap items-center justify-center gap-2 text-center text-[10px] leading-relaxed text-slate-600 sm:gap-5">
          <div className="flex items-center gap-4">
            <a href="/terms" className="hover:text-[#EA580C] hover:underline">Conditions d’utilisation</a>
            <a href="mailto:contact@varotra.site" className="hover:text-[#EA580C] hover:underline">Contact</a>
          </div>
          <span className="w-full sm:w-auto">© {new Date().getFullYear()} VAROTRA</span>
        </footer>
      </div>
      <motion.div
        initial={reduceMotion ? false : { opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: reduceMotion ? 0 : 0.7, ease: [0.16, 1, 0.3, 1] }}
        className="grid aspect-square w-[clamp(300px,42vw,560px)] place-items-center p-[clamp(28px,4vw,56px)]"
      >
        <img
          src="/brand/Varotra_logo_anime.svg"
          alt="VAROTRA"
          className="h-full w-full object-contain [filter:drop-shadow(0_24px_45px_rgba(0,0,0,0.38))]"
        />
      </motion.div>
    </motion.div>
  );
}

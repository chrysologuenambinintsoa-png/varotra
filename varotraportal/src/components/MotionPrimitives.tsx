import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUp } from 'lucide-react';
import { motion, useInView, useReducedMotion, useScroll, useSpring } from 'framer-motion';

export const VAROTRA_EASE = [0.16, 1, 0.3, 1] as const;

export function ScrollProgressBar() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 260,
    damping: 34,
    restDelta: 0.001,
  });

  return (
    <motion.div
      aria-hidden="true"
      className="fixed top-0 left-0 right-0 h-[3px] bg-gradient-to-r from-[#EA580C] via-[#F97316] to-[#FDBA74] shadow-[0_0_14px_rgba(234,88,12,0.65)] origin-left z-50 pointer-events-none"
      style={{ scaleX }}
    />
  );
}

export function BackToTopButton() {
  const [visible, setVisible] = useState(false);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const updateVisibility = () => setVisible(window.scrollY >= window.innerHeight * 0.65);
    updateVisibility();
    window.addEventListener('scroll', updateVisibility, { passive: true });
    return () => window.removeEventListener('scroll', updateVisibility);
  }, []);

  return (
    <motion.button
      type="button"
      aria-label="Retour en haut de page"
      title="Retour en haut"
      onClick={() => window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' })}
      initial={false}
      animate={{
        opacity: visible ? 1 : 0,
        y: visible ? 0 : 18,
        scale: visible ? 1 : 0.88,
        pointerEvents: visible ? 'auto' : 'none',
      }}
      transition={{ duration: reduceMotion ? 0 : 0.25, ease: VAROTRA_EASE }}
      className="fixed bottom-5 right-5 z-50 grid h-12 w-12 place-items-center rounded-full bg-[#EA580C] text-white shadow-[0_10px_30px_rgba(234,88,12,0.38)] ring-2 ring-white/70 transition-colors hover:bg-[#C2410C] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-orange-600/35 dark:ring-slate-900/70 sm:bottom-7 sm:right-7"
    >
      <ArrowUp className="h-5 w-5" aria-hidden="true" />
    </motion.button>
  );
}

export function PageTransition({
  routeKey,
  children,
  animateOnMount = true,
}: {
  routeKey: string;
  children: ReactNode;
  animateOnMount?: boolean;
}) {
  return (
    <motion.div
      key={routeKey}
      initial={animateOnMount ? { opacity: 0, y: 10 } : false}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.28, ease: VAROTRA_EASE }}
    >
      {children}
    </motion.div>
  );
}

export function Reveal({
  children,
  delay = 0,
  y = 18,
  className = '',
}: {
  children: ReactNode;
  delay?: number;
  y?: number;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  const isInView = useInView(ref, {
    once: true,
    amount: 0.08,
    margin: '0px 0px -8% 0px',
  });

  return (
    <motion.div
      ref={ref}
      initial="hidden"
      animate={reduceMotion || isInView ? 'visible' : 'hidden'}
      variants={{
        hidden: reduceMotion ? { opacity: 1 } : { opacity: 0, y, scale: 0.96 },
        visible: {
          opacity: 1,
          ...(reduceMotion ? {} : { y: 0, scale: 1 }),
          transition: { duration: reduceMotion ? 0 : 0.78, delay: reduceMotion ? 0 : delay, ease: VAROTRA_EASE },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerGrid({
  children,
  className = '',
  stagger = 0.06,
}: {
  children: ReactNode;
  className?: string;
  stagger?: number;
}) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  const isInView = useInView(ref, {
    once: true,
    amount: 0.04,
    margin: '0px 0px -5% 0px',
  });

  return (
    <motion.div
      ref={ref}
      initial={reduceMotion ? 'visible' : 'hidden'}
      animate={reduceMotion || isInView ? 'visible' : 'hidden'}
      variants={{
        hidden: {},
        visible: {
          transition: { staggerChildren: reduceMotion ? 0 : stagger, delayChildren: reduceMotion ? 0 : 0.04 },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      variants={{
        hidden: reduceMotion
          ? { opacity: 1 }
          : { opacity: 0, y: 22, scale: 0.985 },
        visible: {
          opacity: 1,
          ...(reduceMotion ? {} : { y: 0, scale: 1 }),
          transition: { duration: reduceMotion ? 0 : 0.62, ease: VAROTRA_EASE },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function AnimatedNumber({
  target,
  suffix = '',
  durationMs = 1100,
}: {
  target: number;
  suffix?: string;
  durationMs?: number;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const inView = useInView(ref, { once: true, amount: 0.4 });
  const [val, setVal] = useState(0);

  useEffect(() => {
    if (!inView) return;
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setVal(Math.round(target * eased));
      if (progress < 1) {
        raf = requestAnimationFrame(step);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [inView, target, durationMs]);

  return (
    <span ref={ref} className="tabular-nums">
      {new Intl.NumberFormat('fr-FR').format(val)}
      {suffix}
    </span>
  );
}

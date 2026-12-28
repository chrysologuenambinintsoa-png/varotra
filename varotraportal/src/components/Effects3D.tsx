import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'framer-motion';
import { Cloud, Monitor, Smartphone, ShieldCheck } from 'lucide-react';
import { VAROTRA_EASE } from './MotionPrimitives';
import { useApp } from '../contexts/AppContext';

/**
 * Interactive 3D Tilt Card with spring physics and cursor-tracking specular sheen.
 * GPU-composited transform & radial mask only; degrades cleanly on touch devices.
 */
export function TiltCard3D({
  children,
  className = '',
  maxTilt = 6,
  glare = true,
}: {
  children: ReactNode;
  className?: string;
  maxTilt?: number;
  glare?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const mx = useMotionValue(0.5);
  const my = useMotionValue(0.5);
  const [hovered, setHovered] = useState(false);

  const rotateX = useSpring(useTransform(my, [0, 1], [maxTilt, -maxTilt]), {
    stiffness: 260,
    damping: 26,
  });
  const rotateY = useSpring(useTransform(mx, [0, 1], [-maxTilt, maxTilt]), {
    stiffness: 260,
    damping: 26,
  });

  const glareX = useTransform(mx, (v) => `${v * 100}%`);
  const glareY = useTransform(my, (v) => `${v * 100}%`);
  const glareBg = useMotionTemplate`radial-gradient(360px circle at ${glareX} ${glareY}, rgba(234, 88, 12, 0.11), transparent 65%)`;

  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    mx.set((e.clientX - rect.left) / rect.width);
    my.set((e.clientY - rect.top) / rect.height);
  };

  const handleLeave = () => {
    setHovered(false);
    mx.set(0.5);
    my.set(0.5);
  };

  return (
    <div className="perspective-1200 h-full">
      <motion.div
        ref={ref}
        onMouseEnter={() => setHovered(true)}
        onMouseMove={handleMove}
        onMouseLeave={handleLeave}
        style={{
          rotateX,
          rotateY,
          transformStyle: 'preserve-3d',
        }}
        className={`relative h-full will-change-transform rounded-2xl ${className}`}
      >
        {glare && (
          <motion.div
            aria-hidden="true"
            style={{ background: glareBg }}
            animate={{ opacity: hovered ? 1 : 0 }}
            transition={{ duration: 0.25 }}
            className="pointer-events-none absolute inset-0 rounded-[inherit] z-10"
          />
        )}
        <div className="relative z-20 h-full">{children}</div>
      </motion.div>
    </div>
  );
}

/**
 * Scroll-linked 3D reveal: the software preview lifts gently into a flat,
 * fully readable plane as it enters view.
 */
export function PerspectiveScrollPanel({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start end', 'center center'],
  });

  const rawRotateY = useTransform(scrollYProgress, [0, 1], [reduceMotion ? 0 : -2, 0]);
  const rawRotateX = useTransform(scrollYProgress, [0, 1], [reduceMotion ? 0 : 5, 0]);
  const rawScale = useTransform(scrollYProgress, [0, 1], [reduceMotion ? 1 : 0.975, 1]);
  const rawY = useTransform(scrollYProgress, [0, 1], [reduceMotion ? 0 : 24, 0]);
  const rawOpacity = useTransform(scrollYProgress, [0, 1], [reduceMotion ? 1 : 0.78, 1]);

  const rotateY = useSpring(rawRotateY, { stiffness: 150, damping: 30 });
  const rotateX = useSpring(rawRotateX, { stiffness: 150, damping: 30 });
  const scale = useSpring(rawScale, { stiffness: 150, damping: 30 });
  const y = useSpring(rawY, { stiffness: 150, damping: 30 });
  const opacity = useSpring(rawOpacity, { stiffness: 150, damping: 30 });

  return (
    <div ref={ref} className={`perspective-1600 ${className}`}>
      <motion.div
        style={{
          rotateY,
          rotateX,
          scale,
          y,
          opacity,
          transformOrigin: 'center center',
        }}
        className="will-change-transform"
      >
        {children}
      </motion.div>
    </div>
  );
}

/**
 * Executive Hero 3D Stage: layers the authentic Varotra POS counter photograph
 * with floating translateZ satellite panels reflecting Windows, Android & Cloud Sync.
 */
export function ShowcaseStage3D({
  images,
}: {
  images: { src: string; alt: string }[];
}) {
  const { t } = useApp();
  const reduceMotion = useReducedMotion();
  const [activeImage, setActiveImage] = useState(0);
  const ref = useRef<HTMLDivElement | null>(null);
  const mx = useMotionValue(0.5);
  const my = useMotionValue(0.5);

  const rotateX = useSpring(useTransform(my, [0, 1], [5, -5]), {
    stiffness: 200,
    damping: 26,
  });
  const rotateY = useSpring(useTransform(mx, [0, 1], [-6, 6]), {
    stiffness: 200,
    damping: 26,
  });

  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    mx.set((e.clientX - rect.left) / rect.width);
    my.set((e.clientY - rect.top) / rect.height);
  };

  const handleLeave = () => {
    mx.set(0.5);
    my.set(0.5);
  };

  useEffect(() => {
    if (reduceMotion || images.length < 2) return;
    const timer = window.setInterval(() => {
      setActiveImage((current) => (current + 1) % images.length);
    }, 5_500);
    return () => window.clearInterval(timer);
  }, [images.length, reduceMotion]);

  return (
    <div className="perspective-1200 relative w-full h-full flex items-center">
      <motion.div
        ref={ref}
        onMouseMove={handleMove}
        onMouseLeave={handleLeave}
        initial={{ opacity: 0, scale: 0.96, rotateY: -6, rotateX: 4 }}
        animate={{ opacity: 1, scale: 1, rotateY: 0, rotateX: 0 }}
        transition={{ duration: 0.75, delay: 0.1, ease: VAROTRA_EASE }}
        style={{
          rotateX,
          rotateY,
          transformStyle: 'preserve-3d',
        }}
        className="relative mx-auto w-[92%] max-w-xl aspect-[16/9] sm:w-full sm:max-w-none sm:aspect-[16/10] lg:aspect-auto lg:h-[440px] rounded-2xl will-change-transform"
      >
        {/* Main recessed photographic plane */}
        <div
          style={{ transform: 'translateZ(0px)' }}
          className="absolute inset-0 rounded-2xl overflow-hidden border border-slate-200/90 dark:border-slate-700/80 shadow-stage bg-slate-900"
        >
          <AnimatePresence initial={false} mode="sync" custom={1}>
            <motion.img
              key={images[activeImage].src}
              src={images[activeImage].src}
              alt={images[activeImage].alt}
              referrerPolicy="no-referrer"
              initial={reduceMotion ? false : { opacity: 0, x: '18%', scale: 1.02 }}
              animate={{ opacity: 1, x: '0%', scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: '-18%', scale: 1.01 }}
              transition={{ duration: reduceMotion ? 0 : 0.85, ease: VAROTRA_EASE }}
              className="absolute inset-0 w-full h-full object-cover"
            />
          </AnimatePresence>
          <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#071426]/92 via-[#071426]/40 to-transparent" />
          <div className="absolute bottom-4 left-5 right-5 flex items-end justify-between text-white">
            <div>
              <p className="text-[11px] font-medium text-slate-300">{t('hero.desktopMobile')}</p>
              <p className="text-sm font-semibold">{t('hero.cloudSync')}</p>
            </div>
            <span className="font-mono text-xs font-semibold text-orange-300 tabular-nums">
              v1.0.0
            </span>
          </div>
        </div>

        {/* Floating 3D Layer 1 — Top Right: Cloud Sync & License Verification */}
        <div className="hidden sm:block absolute -top-5 -right-4 z-20 animate-float-layer">
          <div className="px-4 py-3 rounded-xl surface-glass border border-white/60 dark:border-slate-700/80 shadow-xl flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#0B1F3A] text-white">
              <Cloud className="w-4 h-4" />
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{t('hero.serverControl')}</p>
              <p className="text-xs font-bold text-[#0B1F3A] dark:text-white flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>{t('hero.licenseVerified')}</span>
              </p>
            </div>
          </div>
        </div>

        {/* Floating 3D Layer 2 — Bottom Left: Cross-Platform Devices */}
        <div className="hidden sm:block absolute -bottom-5 -left-4 z-20 animate-float-layer-delayed">
          <div className="px-4 py-3 rounded-xl bg-[#0B1F3A] text-white border border-slate-700/80 shadow-xl flex items-center gap-4">
            <div className="flex items-center gap-2 text-xs">
              <Monitor className="w-4 h-4 text-orange-400" />
              <span className="font-medium">.exe</span>
            </div>
            <span className="h-4 w-px bg-slate-700" aria-hidden="true" />
            <div className="flex items-center gap-2 text-xs">
              <Smartphone className="w-4 h-4 text-orange-400" />
              <span className="font-medium">.apk</span>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

/**
 * Clean intuitive breadcrumb header bar for subpages and portals.
 */
export function Breadcrumb({
  items,
}: {
  items: { label: string; onClick?: () => void }[];
}) {
  return (
    <nav aria-label="Fil d'Ariane" className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-4 flex-wrap">
      {items.map((item, idx) => (
        <span key={item.label} className="inline-flex items-center gap-2">
          {idx > 0 && <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">/</span>}
          {item.onClick ? (
            <button
              type="button"
              onClick={item.onClick}
              className="hover:text-[#0B1F3A] dark:hover:text-white transition-colors cursor-pointer"
            >
              {item.label}
            </button>
          ) : (
            <span className="font-medium text-[#0B1F3A] dark:text-slate-200">{item.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

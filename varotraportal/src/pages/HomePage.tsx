import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Download,
  ShoppingCart,
  Package,
  Truck,
  Calculator,
  Cloud,
  ShieldCheck,
  KeyRound,
  FileCheck2,
  UserPlus,
  Layers,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { formatAriary, MEDIA_ASSETS } from '../lib/constants';
import { SoftwarePreview } from '../components/SoftwarePreview';
import {
  AnimatedNumber,
  Reveal,
  StaggerGrid,
  StaggerItem,
  VAROTRA_EASE,
} from '../components/MotionPrimitives';
import {
  PerspectiveScrollPanel,
  ShowcaseStage3D,
  TiltCard3D,
} from '../components/Effects3D';
import type { PlanCode } from '../types/varotra';

export function HomePage() {
  const { navigate, plans, faqs, lang, t, user } = useApp();
  const [openFaq, setOpenFaq] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState<number>(0);

  const choosePlan = (code: PlanCode) => {
    if (user) {
      navigate('client', { plan: code, clientTab: 'request' });
    } else {
      navigate('auth', { plan: code });
    }
  };

  const openRegistration = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('portal');
    url.searchParams.set('portal', 'register');
    window.history.pushState({}, '', url);
    navigate('portal');
  };

  const modules = [
    {
      num: '01',
      title: t('home.module1Title'),
      desc: t('home.module1Desc'),
      icon: ShoppingCart,
      featured: true,
    },
    {
      num: '02',
      title: t('home.module2Title'),
      desc: t('home.module2Desc'),
      icon: Package,
    },
    {
      num: '03',
      title: t('home.module3Title'),
      desc: t('home.module3Desc'),
      icon: Truck,
    },
    {
      num: '04',
      title: t('home.module4Title'),
      desc: t('home.module4Desc'),
      icon: Calculator,
    },
    {
      num: '05',
      title: t('home.module5Title'),
      desc: t('home.module5Desc'),
      icon: Cloud,
    },
    {
      num: '06',
      title: t('home.module6Title'),
      desc: t('home.module6Desc'),
      icon: ShieldCheck,
    },
  ];

  const steps = [
    {
      n: '01',
      icon: UserPlus,
      title: t('home.step1Title'),
      desc: t('home.step1Desc'),
      detail: t('home.step1Detail'),
    },
    {
      n: '02',
      icon: Layers,
      title: t('home.step2Title'),
      desc: t('home.step2Desc'),
      detail: t('home.step2Detail'),
    },
    {
      n: '03',
      icon: FileCheck2,
      title: t('home.step3Title'),
      desc: t('home.step3Desc'),
      detail: t('home.step3Detail'),
    },
    {
      n: '04',
      icon: KeyRound,
      title: t('home.step4Title'),
      desc: t('home.step4Desc'),
      detail: t('home.step4Detail'),
    },
  ];

  return (
    <div className="space-y-24 sm:space-y-28 pb-10">
      {/* Executive Hero Section with Interactive 3D Stage */}
      <section className="relative overflow-x-clip -mt-4 pt-12 sm:pt-16 pb-12 hero-mesh">
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-varotra-grid mask-[linear-gradient(to_bottom,white,transparent_88%)] pointer-events-none"
        />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-center">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <motion.p
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, ease: VAROTRA_EASE }}
                className="text-xs sm:text-sm font-semibold text-[#EA580C] mb-4"
              >
                {t('hero.kicker')}
              </motion.p>
              <motion.h1
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.06, ease: VAROTRA_EASE }}
                className="text-balance font-extrabold tracking-tight text-[#0B1F3A] dark:text-white leading-[1.07]"
                style={{ fontSize: 'clamp(2.25rem, 4.1vw, 3.7rem)' }}
              >
                {t('hero.title')}
              </motion.h1>
              <motion.p
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.14, ease: VAROTRA_EASE }}
                className="mt-5 text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl"
              >
                {t('hero.subtitle')}
              </motion.p>

              {/* Primary & secondary actions */}
              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.22, ease: VAROTRA_EASE }}
                className="mt-8 flex flex-wrap items-center gap-3.5"
              >
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.02, y: -1 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => navigate('downloads')}
                  className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-semibold rounded-xl bg-[#EA580C] text-white hover:bg-[#C2410C] shadow-lg shadow-orange-600/25 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>{t('hero.ctaDownload')}</span>
                </motion.button>
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.02, y: -1 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => navigate('pricing')}
                  className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white/85 dark:bg-[#0D1A2E]/85 text-[#0B1F3A] dark:text-white hover:bg-white dark:hover:bg-slate-800/80 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>{t('nav.pricing')}</span>
                  <ArrowRight className="w-4 h-4" />
                </motion.button>
              </motion.div>

              {/* Intuitive quick orientation links */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.5, delay: 0.34 }}
                className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500 dark:text-slate-400"
              >
                <button
                  type="button"
                  onClick={() => navigate('discover')}
                  className="hover:text-[#0B1F3A] dark:hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  {t('hero.ctaFeatures')}
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => user ? navigate('client') : openRegistration()}
                  className="hover:text-[#0B1F3A] dark:hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  {user ? t('nav.client') : 'Activer une licence'}
                </button>
              </motion.div>
            </div>

            <div className="lg:col-span-6 lg:pl-4">
              <ShowcaseStage3D
                images={[
                  { src: MEDIA_ASSETS.heroPos, alt: t('home.imageAlt') },
                  { src: MEDIA_ASSETS.mobileAndroid, alt: t('home.mobileImageAlt') },
                  { src: MEDIA_ASSETS.multistoreOps, alt: t('home.multistoreImageAlt') },
                ]}
              />
            </div>
          </div>

          {/* Full-width 4-column animated executive strip */}
          <Reveal delay={0.18} className="mt-14">
            <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200/90 dark:border-slate-800 rounded-2xl bg-white/95 dark:bg-[#0D1A2E]/95 shadow-sm divide-y lg:divide-y-0 divide-x divide-slate-200/80 dark:divide-slate-800 overflow-hidden">
              <div className="p-5 sm:p-6">
                <p className="text-lg sm:text-2xl font-bold text-[#0B1F3A] dark:text-white font-mono">
                  <AnimatedNumber target={150000} suffix=" Ar" />
                </p>
                <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                  {t('hero.stat1Label')}
                </p>
              </div>
              <div className="p-5 sm:p-6">
                <p className="text-lg sm:text-2xl font-bold text-[#0B1F3A] dark:text-white font-mono tabular-nums">
                  1 à <AnimatedNumber target={6} />
                </p>
                <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                  {t('hero.stat2Label')}
                </p>
              </div>
              <div className="p-5 sm:p-6">
                <p className="text-lg sm:text-2xl font-bold text-[#0B1F3A] dark:text-white font-mono">
                  Windows · Android
                </p>
                <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                  {t('hero.stat3Label')}
                </p>
              </div>
              <div className="p-5 sm:p-6">
                <p className="text-lg sm:text-2xl font-bold text-[#EA580C] font-mono">
                  <AnimatedNumber target={100} suffix="%" /> serveur
                </p>
                <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                  {t('hero.stat4Label')}
                </p>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* Scroll-Linked 3D Perspective Software Preview */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <Reveal>
          <div className="max-w-2xl mb-8">
            <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#0B1F3A] dark:text-white text-balance">
              {t('home.previewTitle')}
            </h2>
            <p className="mt-3 text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('home.previewSub')}
            </p>
          </div>
        </Reveal>
        <PerspectiveScrollPanel>
          <SoftwarePreview />
        </PerspectiveScrollPanel>
      </section>

      {/* Interactive 3D Tilt Bento Modules */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <Reveal>
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
            <div className="max-w-2xl">
              <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#0B1F3A] dark:text-white text-balance">
                {t('home.advantagesTitle')}
              </h2>
              <p className="mt-3 text-slate-600 dark:text-slate-300">{t('home.advantagesSub')}</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('discover')}
              className="group inline-flex items-center gap-1.5 text-sm font-semibold text-[#EA580C] hover:text-[#C2410C] cursor-pointer whitespace-nowrap"
            >
              <span>{t('home.viewAllModules')}</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </button>
          </div>
        </Reveal>

        <StaggerGrid className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {modules.map((m) => {
            const Icon = m.icon;
            if (m.featured) {
              return (
                <StaggerItem key={m.num} className="md:col-span-2 lg:col-span-2">
                  <TiltCard3D maxTilt={4}>
                    <div className="h-full p-7 sm:p-9 rounded-2xl bg-linear-to-br from-[#08172B] via-[#0B1F3A] to-[#13335C] text-white border border-slate-800 shadow-stage relative overflow-hidden">
                      <div aria-hidden="true" className="absolute inset-0 bg-varotra-grid-dark opacity-60 pointer-events-none" />
                      <div className="relative flex flex-col h-full justify-between gap-8">
                        <div className="flex items-start justify-between gap-4">
                          <div className="p-3.5 rounded-xl bg-[#EA580C] text-white shadow-lg shadow-orange-600/30">
                            <Icon className="w-5 h-5" />
                          </div>
                          <span className="font-mono text-xs font-semibold text-orange-300">{m.num}.</span>
                        </div>
                        <div>
                          <h3 className="text-xl sm:text-2xl font-bold tracking-tight">{m.title}</h3>
                          <p className="mt-2.5 text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                            {m.desc}
                          </p>
                        </div>
                      </div>
                    </div>
                  </TiltCard3D>
                </StaggerItem>
              );
            }

            return (
              <StaggerItem key={m.num}>
                <TiltCard3D maxTilt={6}>
                  <div className="h-full p-6 rounded-2xl bg-white dark:bg-[#0D1A2E] border border-slate-200 dark:border-slate-800 hover:border-[#EA580C]/45 transition-colors shadow-sm flex flex-col justify-between gap-6">
                    <div className="flex items-start justify-between gap-3">
                      <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 text-[#0B1F3A] dark:text-orange-400">
                        <Icon className="w-5 h-5" />
                      </div>
                      <span className="font-mono text-xs font-semibold text-[#EA580C]">{m.num}.</span>
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">{m.title}</h3>
                      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {m.desc}
                      </p>
                    </div>
                  </div>
                </TiltCard3D>
              </StaggerItem>
            );
          })}
        </StaggerGrid>
      </section>

      {/* Interactive Guided Workflow Journey */}
      <section className="relative overflow-hidden bg-linear-to-b from-[#08172B] to-[#0B1F3A] text-white py-20 sm:py-24">
        <div aria-hidden="true" className="absolute inset-0 bg-varotra-grid-dark pointer-events-none" />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6">
          <Reveal>
            <div className="max-w-2xl mb-12">
              <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-balance">
                {t('home.howTitle')}
              </h2>
              <p className="mt-3 text-slate-300">{t('home.howSub')}</p>
            </div>
          </Reveal>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <StaggerGrid
              className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4"
              stagger={0.09}
            >
              {steps.map((s, idx) => {
                const Icon = s.icon;
                const active = activeStep === idx;
                return (
                  <StaggerItem key={s.n}>
                    <button
                      type="button"
                      onClick={() => setActiveStep(idx)}
                      className={`text-left p-5 rounded-2xl border transition-all duration-300 cursor-pointer ${
                        active
                          ? 'bg-white/10 border-orange-400/70 shadow-lg'
                          : 'bg-white/3 border-white/10 hover:bg-white/6'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-3">
                        <span className="font-mono text-xs text-orange-400 font-semibold">{s.n}</span>
                        <Icon className={`w-4 h-4 ${active ? 'text-orange-400' : 'text-slate-400'}`} />
                      </div>
                      <h3 className="text-sm sm:text-base font-bold text-white">{s.title}</h3>
                      <p className="mt-1.5 text-xs sm:text-sm text-slate-300 leading-relaxed">{s.desc}</p>
                    </button>
                  </StaggerItem>
                );
              })}
            </StaggerGrid>

            <div className="lg:col-span-5">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeStep}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.25, ease: VAROTRA_EASE }}
                  className="p-7 rounded-2xl bg-white/6 border border-white/15 backdrop-blur-sm space-y-5"
                >
                  <p className="font-mono text-xs text-orange-400 font-semibold">
                    {t('home.stepLabel')} {steps[activeStep].n} / {t('home.stepCount')}
                  </p>
                  <h3 className="text-xl font-bold text-white">{steps[activeStep].title}</h3>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    {steps[activeStep].detail}
                  </p>
                  <button
                    type="button"
                    onClick={() => user ? navigate('client') : openRegistration()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-xl bg-[#EA580C] text-white hover:bg-[#C2410C] transition-colors cursor-pointer"
                  >
                    <span>{user ? t('nav.client') : t('home.finalCtaBtn')}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </section>

      {/* Pricing section based on the standalone pricing reference */}
      <section className="relative mx-auto w-full max-w-295 px-4 py-16 sm:px-6">
        <Reveal>
          <div className="max-w-180">
            <p className="mb-2.5 font-mono text-xs font-bold tracking-wider text-[#EA580C]">{t('pricing.annualCurrency')}</p>
            <h2 className="font-display text-[clamp(30px,5vw,48px)] font-extrabold leading-[1.08] tracking-tight text-slate-900 dark:text-white text-balance">
              {t('pricing.pageTitle')}
            </h2>
            <p className="mt-3.5 max-w-155 text-base leading-relaxed text-slate-600 dark:text-slate-300">{t('pricing.pageSubtitle')}</p>
          </div>
        </Reveal>

        <StaggerGrid className="perspective-1200 mt-10 grid grid-cols-[repeat(auto-fit,minmax(290px,1fr))] gap-6">
          {plans.filter((p) => p.active).map((plan) => {
            const descKey = plan.code === 'SOLO'
              ? 'pricing.soloDescription'
              : plan.code === 'COMMERCE'
                ? 'pricing.commerceDescription'
                : 'pricing.proDescription';
            const desc = t(descKey);
            const deviceFeature = plan.maxDevices === null
              ? '—'
              : plan.maxDevices === 1
                ? `1 ${t('pricing.deviceSingular')}`
                : `${t('plan.upTo')} ${plan.maxDevices} ${t('pricing.devicePlural')}`;
            const storeFeature = plan.maxStores === 1
              ? `1 ${t('pricing.storeSingular')}`
              : `${t('plan.upTo')} ${plan.maxStores} ${t('pricing.storePlural')}`;
            const syncFeature = plan.code === 'SOLO'
              ? t('pricing.secureCloud')
              : plan.code === 'COMMERCE'
                ? t('pricing.realtimeCloud')
                : t('pricing.serverControl');
            return (
              <StaggerItem key={plan.id}>
                <TiltCard3D maxTilt={5} glare={false}>
                  <div
                    className={`flex h-full flex-col rounded-[20px] border bg-white p-8 transition-[transform,box-shadow] duration-300 dark:bg-[#0D1A2E] ${
                      plan.isPopular
                        ? 'border-[#EA580C] shadow-[0_24px_56px_-26px_rgba(234,88,12,0.32)]'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="font-display text-xl font-extrabold text-slate-900 dark:text-white">{plan.name}</h3>
                      {plan.isPopular && (
                        <span className="text-xs font-bold text-[#EA580C]">{t('plan.popular')}</span>
                      )}
                    </div>
                    <p className="mt-2 min-h-10.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{desc}</p>
                    <div className="mt-6 border-b border-slate-200 pb-6 dark:border-slate-800">
                      <span className="font-mono text-[30px] font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatAriary(plan.priceAr)}
                      </span>
                      <span className="ml-1.5 text-sm text-slate-500 dark:text-slate-400">{t('plan.perYear')}</span>
                    </div>
                    <ul className="mt-6 grid flex-1 gap-3 text-sm text-slate-700 dark:text-slate-200">
                      <li className="flex items-center gap-2.5">
                        <Check className="w-4 h-4 text-[#EA580C] shrink-0" />
                        <span className="font-medium tabular-nums">{deviceFeature}</span>
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="w-4 h-4 text-[#EA580C] shrink-0" />
                        <span className="font-medium tabular-nums">{storeFeature}</span>
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="w-4 h-4 text-[#EA580C] shrink-0" />
                        <span>{syncFeature}</span>
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="w-4 h-4 text-[#EA580C] shrink-0" />
                        <span>{t('pricing.certificate')}</span>
                      </li>
                    </ul>
                    <motion.button
                      type="button"
                      whileHover={{ scale: 1.015 }}
                      whileTap={{ scale: 0.985 }}
                      onClick={() => choosePlan(plan.code)}
                      className={`mt-7 w-full rounded-xl px-4 py-3 text-sm font-semibold text-white transition-colors ${
                        plan.isPopular
                          ? 'bg-[#EA580C] hover:bg-[#C2410C]'
                          : 'bg-[#0B1F3A] hover:bg-[#122E55] dark:bg-slate-800 dark:hover:bg-slate-700'
                      }`}
                    >
                      {t('plan.choose')}
                    </motion.button>
                  </div>
                </TiltCard3D>
              </StaggerItem>
            );
          })}
        </StaggerGrid>

        <Reveal>
          <section aria-label={t('pricing.comparisonTitle')} className="mt-12 overflow-hidden rounded-[20px] border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1A2E]">
            <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h3 className="text-base font-semibold text-[#0B1F3A] dark:text-white">{t('pricing.comparisonTitle')}</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="text-xs text-slate-500 dark:text-slate-400">
                    <th className="px-6 py-3.5 font-semibold">{t('pricing.feature')}</th>
                    {plans.filter((plan) => plan.active).map((plan) => (
                      <th key={plan.id} className="px-6 py-3.5 text-right font-semibold text-slate-900 dark:text-white">{plan.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-6 py-3.5 text-slate-600 dark:text-slate-300">{t('pricing.annualPrice')}</td>
                    {plans.filter((plan) => plan.active).map((plan) => (
                      <td key={plan.id} className="px-6 py-3.5 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white">{formatAriary(plan.priceAr)}</td>
                    ))}
                  </tr>
                  <tr className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-6 py-3.5 text-slate-600 dark:text-slate-300">{t('pricing.devices')}</td>
                    {plans.filter((plan) => plan.active).map((plan) => (
                      <td key={plan.id} className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">{plan.maxDevices ?? '—'}</td>
                    ))}
                  </tr>
                  <tr className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-6 py-3.5 text-slate-600 dark:text-slate-300">{t('pricing.stores')}</td>
                    {plans.filter((plan) => plan.active).map((plan) => (
                      <td key={plan.id} className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">{plan.maxStores}</td>
                    ))}
                  </tr>
                  <tr className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-6 py-3.5 text-slate-600 dark:text-slate-300">{t('pricing.certificate')}</td>
                    {plans.filter((plan) => plan.active).map((plan) => (
                      <td key={plan.id} className="px-6 py-3.5 text-right font-medium text-slate-800 dark:text-slate-200">{t('pricing.included')}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </Reveal>
      </section>

      {/* Smooth Animated FAQ Section */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6">
        <Reveal>
          <div className="mb-8 flex items-end justify-between gap-4">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A] dark:text-white">
              {t('home.faqTitle')}
            </h2>
            <button
              type="button"
              onClick={() => navigate('faq')}
              className="text-xs font-semibold text-[#EA580C] hover:underline cursor-pointer whitespace-nowrap"
            >
              {t('home.viewAllFaqs')}
            </button>
          </div>
        </Reveal>
        <StaggerGrid
          className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-b border-slate-200 dark:border-slate-800"
          stagger={0.075}
        >
          {faqs.filter((f) => f.active).slice(0, 5).map((item) => {
            const q = lang === 'en' ? item.questionEn || item.questionFr : lang === 'mg' ? item.questionMg || item.questionFr : item.questionFr;
            const a = lang === 'en' ? item.answerEn || item.answerFr : lang === 'mg' ? item.answerMg || item.answerFr : item.answerFr;
            const isOpen = openFaq === item.id;
            return (
              <StaggerItem key={item.id}>
                <div>
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? null : item.id)}
                    className="w-full py-5 flex items-center justify-between gap-4 text-left cursor-pointer group"
                  >
                    <span className="text-sm sm:text-base font-semibold text-[#0B1F3A] dark:text-white group-hover:text-[#EA580C] transition-colors">
                      {q}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-500 shrink-0 transition-transform duration-300 ${
                        isOpen ? 'rotate-180 text-[#EA580C]' : ''
                      }`}
                    />
                  </button>
                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.28, ease: VAROTRA_EASE }}
                        className="overflow-hidden"
                      >
                        <div className="pb-5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
                          {a}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </StaggerItem>
            );
          })}
        </StaggerGrid>
      </section>

      {/* Architectural Final CTA */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <Reveal>
          <TiltCard3D maxTilt={2.5}>
            <div className="relative overflow-hidden rounded-2xl bg-linear-to-br from-[#071426] via-[#0B1F3A] to-[#13325A] text-white px-6 py-12 sm:px-12 sm:py-16 shadow-stage">
              <div aria-hidden="true" className="absolute inset-0 bg-varotra-grid-dark pointer-events-none" />
              <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-8">
                <div className="max-w-2xl">
                  <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-balance">
                    {t('home.finalCtaTitle')}
                  </h2>
                  <p className="mt-3 text-slate-300 text-base">{t('home.finalCtaSub')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.97 }}
                    onClick={() => navigate(user ? 'client' : 'auth')}
                    className="px-6 py-3.5 text-sm font-semibold rounded-xl bg-[#EA580C] text-white hover:bg-[#C2410C] shadow-lg shadow-orange-600/25 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {user ? t('nav.client') : t('home.finalCtaBtn')}
                  </motion.button>
                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.97 }}
                    onClick={() => navigate('downloads')}
                    className="px-6 py-3.5 text-sm font-semibold rounded-xl border border-slate-500/70 text-white hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {t('hero.ctaDownload')}
                  </motion.button>
                </div>
              </div>
            </div>
          </TiltCard3D>
        </Reveal>
      </section>
    </div>
  );
}

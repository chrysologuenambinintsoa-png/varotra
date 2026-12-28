import { motion } from 'framer-motion';
import { MEDIA_ASSETS } from '../lib/constants';
import { SoftwarePreview } from '../components/SoftwarePreview';
import { Reveal, StaggerGrid, StaggerItem } from '../components/MotionPrimitives';
import { Breadcrumb, PerspectiveScrollPanel, TiltCard3D } from '../components/Effects3D';
import { useApp } from '../contexts/AppContext';

export function DiscoverFeaturesPage({ mode }: { mode: 'discover' | 'features' }) {
  const { navigate, t } = useApp();

  const allModules = Array.from({ length: 10 }, (_, index) => ({
    num: String(index + 1).padStart(2, '0'),
    title: t(`features.module${index + 1}Title`),
    benefit: t(`features.module${index + 1}Benefit`),
  }));

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-20">
      <Reveal>
        <Breadcrumb
          items={[
            { label: t('common.home'), onClick: () => navigate('home') },
            { label: mode === 'discover' ? t('nav.discover') : t('nav.features') },
          ]}
        />
        <div className="max-w-3xl">
          <p className="text-xs font-semibold text-[#EA580C] mb-3">
            {mode === 'discover' ? t('features.discoverKicker') : t('features.modulesKicker')}
          </p>
          <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-[#0B1F3A] dark:text-white text-balance leading-[1.1]">
            {mode === 'discover' ? t('features.discoverTitle') : t('features.modulesTitle')}
          </h1>
          <p className="mt-4 text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
            {t('features.subtitle')}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-2 text-xs">
            {[
              { id: 'apercu-logiciel', label: t('features.interactivePreview') },
              { id: 'multi-magasins', label: t('features.multistore') },
              { id: 'mobilite-android', label: t('features.mobility') },
              { id: 'catalogue-modules', label: t('features.moduleCount') },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollTo(item.id)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1A2E] text-slate-700 dark:text-slate-300 hover:border-[#EA580C]/60 hover:text-[#0B1F3A] dark:hover:text-white transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </Reveal>

      <div id="apercu-logiciel" className="scroll-mt-24">
        <PerspectiveScrollPanel>
          <SoftwarePreview />
        </PerspectiveScrollPanel>
      </div>

      <Reveal>
        <div id="multi-magasins" className="scroll-mt-24 grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-14 items-stretch">
          <TiltCard3D maxTilt={4}>
            <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-stage h-full group bg-slate-900">
              <img
                src={MEDIA_ASSETS.multistoreOps}
                alt={t('features.imageAltStores')}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover min-h-70 transition-transform duration-700 group-hover:scale-[1.03]"
              />
            </div>
          </TiltCard3D>
          <div className="flex flex-col justify-center space-y-4">
            <p className="text-xs font-semibold text-[#EA580C]">{t('features.multistoreKicker')}</p>
            <h2 className="text-2xl sm:text-3xl font-bold text-[#0B1F3A] dark:text-white tracking-tight">
              {t('features.multistoreTitle')}
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('features.multistoreDesc')}
            </p>
          </div>
        </div>
      </Reveal>

      <Reveal>
        <div id="mobilite-android" className="scroll-mt-24 grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-14 items-stretch">
          <div className="flex flex-col justify-center space-y-4 order-2 lg:order-1">
            <p className="text-xs font-semibold text-[#EA580C]">{t('features.mobility')}</p>
            <h2 className="text-2xl sm:text-3xl font-bold text-[#0B1F3A] dark:text-white tracking-tight">
              {t('features.mobilityTitle')}
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('features.mobilityDesc')}
            </p>
            <motion.button
              type="button"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => navigate('downloads')}
              className="self-start px-5 py-3 text-sm font-semibold rounded-xl bg-[#EA580C] text-white hover:bg-[#C2410C] shadow-md shadow-orange-600/20 transition-colors cursor-pointer"
            >
              {t('features.downloadLink')}
            </motion.button>
          </div>
          <div className="order-1 lg:order-2">
            <TiltCard3D maxTilt={4}>
              <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-stage h-full group bg-slate-900">
                <img
                  src={MEDIA_ASSETS.mobileAndroid}
                  alt={t('features.imageAltMobile')}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover min-h-70 transition-transform duration-700 group-hover:scale-[1.03]"
                />
              </div>
            </TiltCard3D>
          </div>
        </div>
      </Reveal>

      <div id="catalogue-modules" className="scroll-mt-24">
        <Reveal>
          <h2 className="text-2xl sm:text-3xl font-bold text-[#0B1F3A] dark:text-white mb-8">
            {t('features.catalogueTitle')}
          </h2>
        </Reveal>
        <StaggerGrid className="grid grid-cols-1 md:grid-cols-2 gap-5" stagger={0.04}>
          {allModules.map((mod) => (
            <StaggerItem key={mod.num}>
              <TiltCard3D maxTilt={4}>
                <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1A2E] card-elevated space-y-2 h-full">
                  <div className="flex items-baseline gap-2.5">
                    <span className="font-mono text-xs font-semibold text-[#EA580C]">{mod.num}.</span>
                    <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">{mod.title}</h3>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed pl-6">
                    {mod.benefit}
                  </p>
                </div>
              </TiltCard3D>
            </StaggerItem>
          ))}
        </StaggerGrid>
      </div>
    </div>
  );
}

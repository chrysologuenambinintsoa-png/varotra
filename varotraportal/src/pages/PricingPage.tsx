import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { Reveal, StaggerGrid, StaggerItem } from '../components/MotionPrimitives';
import { TiltCard3D } from '../components/Effects3D';
import type { PlanCode } from '../types/varotra';

export function PricingPage() {
  const { plans, t, navigate } = useApp();

  const handleSelect = (code: PlanCode) => {
    navigate('portal', { plan: code });
  };

  const displayPlans = plans
    .filter((plan) => plan.active)
    .map((plan) => ({ ...plan, currency: 'Ar' }));

  return (
    <div className="reference-page-bg relative flex min-h-dvh flex-col overflow-hidden text-slate-900 dark:text-slate-100">
      <div aria-hidden="true" className="bg-varotra-grid pointer-events-none absolute inset-0 opacity-80 [mask-image:radial-gradient(ellipse_at_top,black_25%,transparent_78%)]" />
      <div className="relative z-10 mx-auto w-full max-w-[1180px] flex-1 px-6 pb-16 pt-6">
        <Reveal>
          <div className="max-w-[720px]">
            <p className="mb-2.5 font-mono text-xs font-bold tracking-[0.05em] text-[#EA580C]">{t('pricing.annualCurrency')}</p>
            <h1 className="font-display text-[clamp(30px,5vw,48px)] font-extrabold leading-[1.08] tracking-tight text-slate-900 dark:text-white">
              {t('pricing.pageTitle')}
            </h1>
            <p className="mt-3.5 max-w-[620px] text-base leading-relaxed text-slate-600 dark:text-slate-300">
              {t('pricing.pageSubtitle')}
            </p>
          </div>
        </Reveal>

        {!displayPlans.length && <p role="status" className="mt-8 text-sm text-slate-500">Aucune offre n’est disponible pour le moment.</p>}
        <StaggerGrid className="perspective-1200 mt-10 grid grid-cols-[repeat(auto-fit,minmax(290px,1fr))] gap-6">
          {displayPlans.map((plan) => {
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
                  <article
                    className={`flex h-full flex-col rounded-[20px] border bg-white p-8 transition-[transform,box-shadow] duration-300 dark:bg-[#0D1A2E] ${
                      plan.isPopular
                        ? 'border-[#EA580C] shadow-[0_24px_56px_-26px_rgba(234,88,12,0.32)]'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="font-display text-xl font-extrabold text-slate-900 dark:text-white">{plan.name}</h2>
                      {plan.isPopular && <span className="text-xs font-bold text-[#EA580C]">{t('plan.popular')}</span>}
                    </div>
                    <p className="mt-2 min-h-[42px] text-sm leading-relaxed text-slate-600 dark:text-slate-300">{desc}</p>
                    <div className="mt-6 border-b border-slate-200 pb-6 dark:border-slate-800">
                      <span className="font-mono text-[30px] font-bold tabular-nums text-slate-900 dark:text-white">
                        {new Intl.NumberFormat('fr-FR').format(plan.priceAr)} {plan.currency}
                      </span>
                      <span className="ml-1.5 text-sm text-slate-500 dark:text-slate-400">{t('plan.perYear')}</span>
                    </div>
                    <ul className="mt-6 grid flex-1 gap-3 text-sm text-slate-700 dark:text-slate-200">
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 shrink-0 text-[#EA580C]" />
                        <span className="font-medium tabular-nums">{deviceFeature}</span>
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 shrink-0 text-[#EA580C]" />
                        <span className="font-medium tabular-nums">{storeFeature}</span>
                      </li>
                      <li className="flex items-center gap-2.5"><Check className="h-4 w-4 shrink-0 text-[#EA580C]" /><span>{syncFeature}</span></li>
                      <li className="flex items-center gap-2.5"><Check className="h-4 w-4 shrink-0 text-[#EA580C]" /><span>{t('pricing.certificate')}</span></li>
                    </ul>
                    <motion.button
                      type="button"
                      whileHover={{ scale: 1.015 }}
                      whileTap={{ scale: 0.985 }}
                      onClick={() => handleSelect(plan.code)}
                      className={`mt-7 w-full rounded-xl px-4 py-3 text-sm font-semibold text-white transition-colors ${
                        plan.isPopular
                          ? 'bg-[#EA580C] hover:bg-[#C2410C]'
                          : 'bg-[#0B1F3A] hover:bg-[#122E55] dark:bg-slate-800 dark:hover:bg-slate-700'
                      }`}
                    >
                      {t('plan.choose')}
                    </motion.button>
                  </article>
                </TiltCard3D>
              </StaggerItem>
            );
          })}
        </StaggerGrid>

        <Reveal>
          <section aria-label={t('pricing.comparisonTitle')} className="mt-12 overflow-hidden rounded-[20px] border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1A2E]">
            <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">{t('pricing.comparisonTitle')}</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="text-xs text-slate-500 dark:text-slate-400">
                    <th className="px-6 py-3.5 font-semibold">{t('pricing.feature')}</th>
                    {displayPlans.map((plan) => <th key={plan.id} className="px-6 py-3.5 text-right font-semibold text-slate-900 dark:text-white">{plan.name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-6 py-3.5 text-slate-600 dark:text-slate-300">{t('pricing.annualPrice')}</td>
                    {displayPlans.map((plan) => <td key={plan.id} className="px-6 py-3.5 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white">{new Intl.NumberFormat('fr-FR').format(plan.priceAr)} {plan.currency}</td>)}
                  </tr>
                  <tr className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-6 py-3.5 text-slate-600 dark:text-slate-300">{t('pricing.devices')}</td>
                    {displayPlans.map((plan) => <td key={plan.id} className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">{plan.maxDevices ?? '—'}</td>)}
                  </tr>
                  <tr className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-6 py-3.5 text-slate-600 dark:text-slate-300">{t('pricing.stores')}</td>
                    {displayPlans.map((plan) => <td key={plan.id} className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">{plan.maxStores}</td>)}
                  </tr>
                  <tr className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-6 py-3.5 text-slate-600 dark:text-slate-300">{t('pricing.certificate')}</td>
                    {displayPlans.map((plan) => <td key={plan.id} className="px-6 py-3.5 text-right font-medium text-slate-800 dark:text-slate-200">{t('pricing.included')}</td>)}
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </Reveal>
      </div>
    </div>
  );
}

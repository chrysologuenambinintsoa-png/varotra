import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  BarChart3,
  ShoppingCart,
  Package,
  Store,
  RefreshCw,
} from 'lucide-react';
import { formatAriary } from '../lib/constants';
import { useApp } from '../contexts/AppContext';
import { VAROTRA_EASE } from './MotionPrimitives';

type PreviewTab = 'dashboard' | 'pos' | 'stock' | 'stores';

export function SoftwarePreview() {
  const { t } = useApp();
  const [tab, setTab] = useState<PreviewTab>('dashboard');

  const tabs: { id: PreviewTab; label: string; icon: typeof BarChart3 }[] = [
    {
      id: 'dashboard',
      label: t('preview.tabDashboard'),
      icon: BarChart3,
    },
    {
      id: 'pos',
      label: t('preview.tabSales'),
      icon: ShoppingCart,
    },
    {
      id: 'stock',
      label: t('preview.tabStock'),
      icon: Package,
    },
    {
      id: 'stores',
      label: t('preview.tabStores'),
      icon: Store,
    },
  ];

  const barData = [
    { day: t('preview.dayMon'), pct: 48, amount: '1.4M' },
    { day: t('preview.dayTue'), pct: 66, amount: '1.9M' },
    { day: t('preview.dayWed'), pct: 54, amount: '1.6M' },
    { day: t('preview.dayThu'), pct: 78, amount: '2.3M' },
    { day: t('preview.dayFri'), pct: 85, amount: '2.5M' },
    { day: t('preview.daySat'), pct: 95, amount: '2.8M' },
    { day: t('preview.daySun'), pct: 72, amount: '2.1M' },
  ];

  return (
    <div className="bg-white dark:bg-[#0D1A2E] border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_24px_60px_-28px_rgba(11,31,58,0.25)] dark:shadow-[0_28px_64px_-24px_rgba(0,0,0,0.75)]">
      {/* Window chrome */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-5 py-3.5 bg-gradient-to-r from-[#08172B] via-[#0B1F3A] to-[#112B4E] text-white border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center gap-1.5" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-600/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-slate-600/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-slate-600/80" />
          </div>
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <span className="font-semibold text-white">Varotra Desktop</span>
            <span aria-hidden="true">·</span>
            <span>v1.0.0</span>
            <span aria-hidden="true">·</span>
            <span className="hidden md:inline">{t('preview.illustrative')}</span>
          </div>
        </div>
        <div className="flex items-center gap-1 overflow-x-auto bg-white/5 p-1 rounded-xl">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active ? 'text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="preview-active-tab"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 bg-[#EA580C] rounded-lg shadow-sm"
                  />
                )}
                <Icon className="w-3.5 h-3.5 relative z-10" />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Interactive animated screen body */}
      <div className="p-5 sm:p-7 min-h-[340px]">
        <AnimatePresence mode="wait">
          {tab === 'dashboard' && (
            <motion.div
              key="dashboard"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: VAROTRA_EASE }}
              className="space-y-6"
            >
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { label: t('preview.revenue'), value: formatAriary(2845000), sub: `+12.4% ${t('preview.vsYesterday')}` },
                  { label: t('preview.margin'), value: formatAriary(682000), sub: `24.0% ${t('preview.averageRate')}` },
                  { label: t('preview.validTickets'), value: '94', sub: `3 ${t('preview.activeRegisters')}` },
                  { label: t('preview.stockAlerts'), value: '6', sub: t('preview.reorder') },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="p-4 rounded-xl bg-slate-50/90 dark:bg-[#081322] border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    <p className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</p>
                    <p className="mt-1.5 text-lg font-bold text-[#0B1F3A] dark:text-white tabular-nums font-mono">
                      {kpi.value}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">{kpi.sub}</p>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 p-5 rounded-xl border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between mb-4">
                    <p className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                      {t('preview.salesTrend')}
                    </p>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{t('preview.sampleData')}</span>
                  </div>
                  <div className="flex items-end gap-3 h-40 pt-6">
                    {barData.map((bar, idx) => (
                      <div key={bar.day} className="group flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                        <span className="text-[10px] font-mono text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity tabular-nums">
                          {bar.amount}
                        </span>
                        <motion.div
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          transition={{
                            duration: 0.55,
                            delay: idx * 0.045,
                            ease: VAROTRA_EASE,
                          }}
                          style={{ height: `${bar.pct}%`, transformOrigin: 'bottom' }}
                          className={`w-full rounded-t-lg transition-colors ${
                            idx === 5
                              ? 'bg-gradient-to-t from-[#EA580C] to-[#FB923C]'
                              : 'bg-gradient-to-t from-[#0B1F3A] to-[#1D406D] dark:from-sky-800 dark:to-sky-500 group-hover:from-[#EA580C] group-hover:to-[#FB923C]'
                          }`}
                        />
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {bar.day}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                  <p className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                    {t('preview.cashSummary')}
                  </p>
                  {[
                    { name: t('preview.cash'), val: formatAriary(1420000) },
                    { name: 'Mobile Money', val: formatAriary(1125000) },
                    { name: t('preview.transferCard'), val: formatAriary(300000) },
                    { name: t('preview.reportedLosses'), val: formatAriary(34000) },
                  ].map((r) => (
                    <div
                      key={r.name}
                      className="flex items-center justify-between text-sm py-2 border-b border-slate-100 dark:border-slate-800 last:border-0"
                    >
                      <span className="text-slate-600 dark:text-slate-300">{r.name}</span>
                      <span className="font-mono tabular-nums font-semibold text-[#0B1F3A] dark:text-white">
                        {r.val}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          )}

          {tab === 'pos' && (
            <motion.div
              key="pos"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: VAROTRA_EASE }}
              className="grid grid-cols-1 lg:grid-cols-3 gap-6"
            >
              <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                {[
                  { name: 'Riz Makalioka 25kg', price: 82500, stock: 42 },
                  { name: 'Huile végétale 5L', price: 46000, stock: 18 },
                  { name: 'Sucre blanc 1kg', price: 4800, stock: 112 },
                  { name: 'Savon ménage (lot 6)', price: 11400, stock: 29 },
                  { name: 'Farine blé 1kg', price: 5200, stock: 64 },
                  { name: 'Lait concentré 397g', price: 7900, stock: 35 },
                ].map((prod) => (
                  <motion.div
                    key={prod.name}
                    whileHover={{ y: -2 }}
                    transition={{ duration: 0.16 }}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#081322] hover:border-[#EA580C]/50 transition-colors"
                  >
                    <p className="text-sm font-semibold text-[#0B1F3A] dark:text-white">{prod.name}</p>
                    <p className="mt-1.5 font-mono tabular-nums text-sm font-bold text-[#EA580C]">
                      {formatAriary(prod.price)}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{prod.stock} {t('preview.inStock')}</p>
                  </motion.div>
                ))}
              </div>
              <div className="p-5 rounded-xl bg-gradient-to-b from-[#0B1F3A] to-[#08172B] text-white flex flex-col justify-between shadow-lg">
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-300 border-b border-slate-700/80 pb-2.5">
                    <span className="font-mono">{t('preview.ticket')} #0418</span>
                    <span>{t('preview.register')} 01</span>
                  </div>
                  <div className="space-y-2.5 text-sm">
                    <div className="flex justify-between">
                      <span>1 × Riz Makalioka 25kg</span>
                      <span className="font-mono tabular-nums">82 500 Ar</span>
                    </div>
                    <div className="flex justify-between">
                      <span>2 × Huile végétale 5L</span>
                      <span className="font-mono tabular-nums">92 000 Ar</span>
                    </div>
                    <div className="flex justify-between">
                      <span>3 × Sucre blanc 1kg</span>
                      <span className="font-mono tabular-nums">14 400 Ar</span>
                    </div>
                  </div>
                </div>
                <div className="pt-4 mt-5 border-t border-slate-700/80">
                  <div className="flex items-baseline justify-between mb-3.5">
                    <span className="text-sm text-slate-300">{t('preview.totalInclTax')}</span>
                    <span className="text-2xl font-bold font-mono tabular-nums">188 900 Ar</span>
                  </div>
                  <div className="py-2.5 text-center rounded-xl bg-[#EA580C] text-xs font-semibold shadow-sm">
                    {t('preview.cashPayment')}
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {tab === 'stock' && (
            <motion.div
              key="stock"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: VAROTRA_EASE }}
              className="overflow-x-auto"
            >
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <th className="py-3 pr-4 font-medium">{t('preview.reference')}</th>
                    <th className="py-3 pr-4 font-medium">{t('preview.product')}</th>
                    <th className="py-3 pr-4 font-medium">{t('preview.supplier')}</th>
                    <th className="py-3 pr-4 font-medium text-right">{t('preview.stock')}</th>
                    <th className="py-3 font-medium text-right">{t('preview.unitValue')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {[
                    { ref: 'PRD-014', name: 'Huile végétale 5L', sup: 'Distrima SA', qty: 18, price: 41000 },
                    { ref: 'PRD-029', name: 'Farine de blé 1kg', sup: 'Minoterie Centrale', qty: 64, price: 4400 },
                    { ref: 'PRD-041', name: 'Riz Makalioka 25kg', sup: 'Coopérative Alaotra', qty: 42, price: 76000 },
                    { ref: 'PRD-058', name: 'Café torréfié 500g', sup: 'Domaines Est', qty: 4, price: 18500 },
                  ].map((row) => (
                    <tr key={row.ref} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-3.5 pr-4 font-mono text-xs text-slate-500 dark:text-slate-400">{row.ref}</td>
                      <td className="py-3.5 pr-4 font-semibold text-[#0B1F3A] dark:text-white">{row.name}</td>
                      <td className="py-3.5 pr-4 text-slate-600 dark:text-slate-300">{row.sup}</td>
                      <td className={`py-3.5 pr-4 text-right font-mono tabular-nums font-semibold ${row.qty <= 5 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-200'}`}>
                        {row.qty}
                      </td>
                      <td className="py-3.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {formatAriary(row.price)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </motion.div>
          )}

          {tab === 'stores' && (
            <motion.div
              key="stores"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: VAROTRA_EASE }}
              className="grid grid-cols-1 md:grid-cols-3 gap-4"
            >
              {[
                { name: t('preview.mainStore'), devices: `2 / 3 ${t('preview.devices')}`, sync: `${t('preview.minutesAgo')} 2 min`, ca: formatAriary(1620000) },
                { name: t('preview.branchStore'), devices: `1 / 3 ${t('preview.devices')}`, sync: `${t('preview.minutesAgo')} 6 min`, ca: formatAriary(840000) },
                { name: t('preview.relayStore'), devices: `1 / 3 ${t('preview.devices')}`, sync: t('preview.synced'), ca: formatAriary(385000) },
              ].map((st) => (
                <div
                  key={st.name}
                  className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#081322] card-elevated"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-[#0B1F3A] dark:text-white">{st.name}</p>
                    <RefreshCw className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  </div>
                  <p className="mt-3 font-mono tabular-nums text-xl font-bold text-[#0B1F3A] dark:text-white">
                    {st.ca}
                  </p>
                  <div className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                    <span>{st.devices}</span>
                    <span aria-hidden="true">·</span>
                    <span>{st.sync}</span>
                  </div>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { Reveal } from '../components/MotionPrimitives';
import { Breadcrumb } from '../components/Effects3D';

export function FaqPage() {
  const { faqs, lang, t, navigate } = useApp();
  const [open, setOpen] = useState<string | null>(null);
  const [cat, setCat] = useState<string>('all');

  const categories = ['all', ...Array.from(new Set(faqs.map((f) => f.category || 'Général')))];
  const categoryTranslations: Record<string, string> = {
    Licences: t('faq.category.licenses'),
    Technique: t('faq.category.technical'),
    Appareils: t('faq.category.devices'),
    Facturation: t('faq.category.billing'),
    Logiciel: t('faq.category.software'),
    Établissements: t('faq.category.stores'),
    Support: t('faq.category.support'),
  };
  const filtered = faqs.filter(
    (f) => f.active && (cat === 'all' || (f.category || 'Général') === cat),
  );

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-10 sm:px-6">
      <Reveal>
        <Breadcrumb
          items={[
            { label: t('common.home'), onClick: () => navigate('home') },
            { label: 'FAQ' },
          ]}
        />
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0B1F3A] dark:text-white">{t('home.faqTitle')}</h1>
        <div className="mt-5 flex flex-wrap gap-2">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCat(c)}
              className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                cat === c
                  ? 'bg-[#0B1F3A] text-white shadow-sm dark:bg-[#EA580C]'
                  : 'border border-slate-200 text-slate-600 hover:border-slate-400 hover:text-[#0B1F3A] dark:border-slate-800 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              {c === 'all' ? t('common.all') : categoryTranslations[c] || c}
            </button>
          ))}
        </div>
      </Reveal>

      <div className="divide-y divide-slate-200 border-y border-slate-200 dark:divide-slate-800 dark:border-slate-800">
        {filtered.length === 0 ? (
          <p className="py-8 text-sm text-slate-500 dark:text-slate-400">{t('faq.empty')}</p>
        ) : filtered.map((item, index) => {
          const q = lang === 'en' ? item.questionEn || item.questionFr : lang === 'mg' ? item.questionMg || item.questionFr : item.questionFr;
          const a = lang === 'en' ? item.answerEn || item.answerFr : lang === 'mg' ? item.answerMg || item.answerFr : item.answerFr;
          const isOpen = open === item.id;
          return (
            <section key={item.id} className="group py-1">
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : item.id)}
                aria-expanded={isOpen}
                aria-controls={`faq-answer-${item.id}`}
                className="flex w-full items-center justify-between gap-5 py-5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]/60"
              >
                <span className="flex min-w-0 items-start gap-4">
                  <span className="mt-0.5 hidden w-7 shrink-0 font-mono text-xs text-slate-400 sm:inline">{String(index + 1).padStart(2, '0')}</span>
                  <span className="text-sm font-semibold text-[#0B1F3A] group-hover:text-[#EA580C] dark:text-white sm:text-base">{q}</span>
                </span>
                <ChevronDown className={`h-5 w-5 shrink-0 text-slate-400 transition-transform duration-200 ${isOpen ? 'rotate-180 text-[#EA580C]' : ''}`} />
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.22 }}
                    id={`faq-answer-${item.id}`}
                    className="overflow-hidden"
                  >
                    <p className="max-w-3xl pb-6 pl-0 text-sm leading-7 text-slate-600 dark:text-slate-300 sm:pl-11">{a}</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          );
        })}
      </div>
    </div>
  );
}
function LegalSection({ id, title, text }: { id: string; title: string; text: string }) {
  return (
    <section id={id} className="scroll-mt-28 border-b border-slate-200 py-7 first:pt-2 dark:border-slate-800">
      <h2 className="mb-2 text-base font-bold text-[#0B1F3A] dark:text-white">{title}</h2>
      <p>{text}</p>
    </section>
  );
}
export function LegalPage({ type }: { type: 'terms' | 'privacy' | 'cookies' | 'legal' }) {
  const { siteSettings, cookieChoice, setCookieChoice, toast, navigate, t } = useApp();
  const [activeSection, setActiveSection] = useState('');

  const titles = {
    terms: t('legal.termsTitle'),
    privacy: t('legal.privacyTitle'),
    cookies: t('legal.cookiesTitle'),
    legal: t('legal.noticeTitle'),
  };

  const sections = type === 'terms'
    ? [1, 2, 3, 4, 5, 6, 7, 8].map((number) => ({
        id: `section-${number}`,
        title: t(`legal.termsSection${number}Title`),
        text: t(`legal.terms${number === 1 ? '1' : number === 2 ? '2' : number === 3 ? '3' : number === 4 ? '4' : number === 5 ? '5' : number === 6 ? '6' : number === 7 ? '7' : '8'}`),
      }))
    : type === 'privacy'
      ? [1, 2, 3, 4, 5, 6, 7].map((number) => ({
          id: `section-${number}`,
          title: t(`legal.privacySection${number}Title`),
          text: t(`legal.privacy${number}`),
        }))
      : type === 'cookies'
        ? [1, 2, 3, 4, 5, 6].map((number) => ({
            id: `section-${number}`,
            title: t(`legal.cookiesSection${number}Title`),
            text: number === 1 ? t('legal.cookiesDesc') : number === 2 ? t('legal.cookiesEssential') : number === 3 ? t('legal.cookiesChoice') : number === 4 ? t('legal.cookiesRetention') : number === 5 ? t('legal.cookiesThirdParty') : t('legal.cookiesManage'),
          }))
        : [1, 2, 3, 4, 5, 6].map((number) => ({
            id: `section-${number}`,
            title: t(`legal.legalSection${number}Title`),
            text: t(`legal.legalSection${number}Text`),
          }));

  useEffect(() => {
    if (sections.length === 0) return;
    setActiveSection(sections[0].id);

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveSection(visible[0].target.id);
      },
      { rootMargin: '-18% 0px -68% 0px', threshold: 0 },
    );

    sections.forEach((section) => {
      const element = document.getElementById(section.id);
      if (element) observer.observe(element);
    });

    return () => observer.disconnect();
  }, [type, t]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <Reveal>
        <Breadcrumb
          items={[
            { label: t('common.home'), onClick: () => navigate('home') },
            { label: titles[type] },
          ]}
        />
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0B1F3A] dark:text-white">{titles[type]}</h1>
      </Reveal>
      {type === 'legal' ? (
        <div className="mt-8 grid items-start gap-8 lg:grid-cols-[220px_minmax(0,760px)] lg:gap-12">
          <aside className="lg:sticky lg:top-28">
            <p className="mb-3 hidden text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400 lg:block">
              {t('common.sections')}
            </p>
            <nav aria-label={titles[type]} className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
              {sections.map((section) => (
                <a
                  key={section.id}
                  href={`#${section.id}`}
                  onClick={() => setActiveSection(section.id)}
                  className={`shrink-0 border-b-2 px-1 py-2 text-xs font-semibold transition-colors lg:border-b-0 lg:border-l-2 lg:px-3 lg:py-2 ${
                    activeSection === section.id
                      ? 'border-[#EA580C] text-[#EA580C]'
                      : 'border-slate-200 text-slate-500 hover:text-[#0B1F3A] dark:border-slate-800 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {section.title}
                </a>
              ))}
            </nav>
          </aside>
          <article className="min-w-0 text-[15px] leading-7 text-slate-700 dark:text-slate-300">
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{t('legal.lastUpdate')}</p>
            {sections.map((section) => (
              <LegalSection key={section.id} id={section.id} title={section.title} text={section.text} />
            ))}
          </article>
        </div>
      ) : (
        <div className="mt-8 grid items-start gap-8 lg:grid-cols-[220px_minmax(0,760px)] lg:gap-12">
          <aside className="lg:sticky lg:top-28">
            <p className="mb-3 hidden text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400 lg:block">
              {t('common.sections')}
            </p>
            <nav aria-label={titles[type]} className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
              {sections.map((section) => (
                <a
                  key={section.id}
                  href={`#${section.id}`}
                  onClick={() => setActiveSection(section.id)}
                  className={`shrink-0 border-b-2 px-1 py-2 text-xs font-semibold transition-colors lg:border-b-0 lg:border-l-2 lg:px-3 lg:py-2 ${
                    activeSection === section.id
                      ? 'border-[#EA580C] text-[#EA580C]'
                      : 'border-slate-200 text-slate-500 hover:text-[#0B1F3A] dark:border-slate-800 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {section.title}
                </a>
              ))}
            </nav>
          </aside>

          <article className="min-w-0 text-[15px] leading-7 text-slate-700 dark:text-slate-300">
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{t('legal.lastUpdate')}</p>
            {sections.map((section) => (
              <LegalSection key={section.id} id={section.id} title={section.title} text={section.text} />
            ))}
            {type === 'privacy' && (
              <p className="pt-7">{t('legal.privacyContact')} <strong>{siteSettings.supportEmail}</strong>.</p>
            )}
            {type === 'cookies' && (
              <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-6 dark:border-slate-800">
                <span className="mr-auto text-xs font-medium text-slate-500">
                  {t('legal.currentPreference')} {cookieChoice === 'accepted' ? t('legal.accepted') : cookieChoice === 'essential' ? t('legal.essentialOnly') : t('legal.notSet')}
                </span>
                <button
                  type="button"
                  onClick={() => { setCookieChoice('accepted'); toast('success', t('legal.preferencesSaved')); }}
                  className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white cursor-pointer dark:bg-[#EA580C]"
                >
                  {t('legal.accept')}
                </button>
                <button
                  type="button"
                  onClick={() => { setCookieChoice('essential'); toast('info', t('legal.essentialEnabled')); }}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold cursor-pointer dark:border-slate-700"
                >
                  {t('legal.essentialOnly')}
                </button>
              </div>
            )}
          </article>
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Menu, X, Sun, Moon, Globe, ChevronDown, Check } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { VarotraLogo } from './VarotraLogo';
import { VAROTRA_EASE } from './MotionPrimitives';
import type { AppRoute, Language } from '../types/varotra';

export function Navbar() {
  const { route, navigate, user, isAdmin, lang, setLang, theme, toggleTheme, t } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [languageOpen, setLanguageOpen] = useState(false);
  const languageMenuRef = useRef<HTMLDivElement>(null);

  const languages: { code: Language; label: string }[] = [
    { code: 'fr', label: 'Français' },
    { code: 'mg', label: 'Malagasy' },
    { code: 'en', label: 'English' },
  ];

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 18);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!languageOpen) return;

    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !languageMenuRef.current?.contains(event.target)) {
        setLanguageOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLanguageOpen(false);
    };

    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [languageOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [mobileOpen]);

  const links: { id: AppRoute; label: string }[] = [
    { id: 'discover', label: t('nav.discover') },
    { id: 'features', label: t('nav.features') },
    { id: 'pricing', label: t('nav.pricing') },
    { id: 'downloads', label: t('nav.downloads') },
    { id: 'contact', label: t('nav.contact') },
  ];

  const handleNav = (id: AppRoute) => {
    navigate(id);
    setMobileOpen(false);
  };

  const primaryTarget: AppRoute = 'portal';
  const primaryLabel = user ? (isAdmin ? t('nav.admin') : t('nav.client')) : t('nav.login');

  return (
    <>
    <header className="relative z-50 px-4 sm:px-6 pt-3 pb-2 pointer-events-none">
      <div
        className={`relative z-50 max-w-7xl mx-auto pointer-events-auto surface-glass border rounded-full transition-all duration-300 ${
          scrolled
            ? 'border-slate-300/80 dark:border-slate-700/80 shadow-[0_10px_30px_-14px_rgba(11,31,58,0.2)] dark:shadow-[0_12px_32px_-14px_rgba(0,0,0,0.65)]'
            : 'border-slate-200/80 dark:border-slate-800/80 shadow-sm'
        }`}
      >
        <div
          className={`relative z-[60] flex items-center justify-between gap-2 sm:gap-6 px-3 sm:px-5 transition-all duration-300 ${
            scrolled ? 'h-13' : 'h-15'
          }`}
        >
          {/* Zone 1: Single-line brand mark */}
          <button
            type="button"
            onClick={() => handleNav('home')}
            className="max-w-[88px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 rounded-md whitespace-nowrap shrink-0 transition-transform active:scale-95 sm:max-w-none"
            aria-label="Varotra"
          >
            <VarotraLogo className="max-h-5 max-w-full sm:max-h-7" />
          </button>

          {/* Zone 2: 5 concise single-line nav links with animated active underline */}
          <nav className="hidden lg:flex items-center gap-6" aria-label="Navigation principale">
            {links.map((item) => {
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  className={`relative text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer py-1.5 ${
                    active
                      ? 'text-[#0B1F3A] dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#0B1F3A] dark:hover:text-white'
                  }`}
                >
                  {item.label}
                  {active && (
                    <motion.span
                      layoutId="nav-active-underline"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#EA580C] rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Primary action + compact toggles */}
          <div className="flex items-center gap-1 shrink-0 sm:gap-2">
            <div className="relative" ref={languageMenuRef}>
              <button
                type="button"
                onClick={() => setLanguageOpen((open) => !open)}
                aria-label={`Langue : ${lang.toUpperCase()}`}
                aria-expanded={languageOpen}
                className="inline-flex items-center gap-1 rounded-full border border-slate-200/90 dark:border-slate-700/80 bg-white/70 dark:bg-slate-900/40 px-2 py-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-white dark:hover:bg-slate-800/80 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 sm:gap-2 sm:px-3 sm:text-xs"
              >
                <Globe className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 sm:h-4 sm:w-4" aria-hidden="true" />
                <span>{lang.toUpperCase()}</span>
                <ChevronDown
                  className={`hidden w-3.5 h-3.5 text-slate-400 transition-transform sm:block ${languageOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              <AnimatePresence>
                {languageOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -4, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.98 }}
                    transition={{ duration: 0.16 }}
                    className="absolute right-0 top-full z-50 mt-2 w-48 origin-top-right rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-[#0D1A2E] p-1.5 shadow-xl shadow-slate-900/10 dark:shadow-black/40"
                  >
                    {languages.map((language) => (
                      <button
                        key={language.code}
                        type="button"
                        onClick={() => {
                          setLang(language.code);
                          setLanguageOpen(false);
                        }}
                        aria-pressed={lang === language.code}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm transition-colors cursor-pointer ${
                          lang === language.code
                            ? 'bg-slate-100 text-[#0B1F3A] dark:bg-slate-800 dark:text-white font-semibold'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <span>{language.label}</span>
                        {lang === language.code && <Check className="w-4 h-4 text-[#EA580C]" aria-hidden="true" />}
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Mode sombre' : 'Mode clair'}
              className="hidden sm:inline-flex p-2 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-[#0B1F3A] dark:hover:text-white transition-all cursor-pointer shrink-0 active:scale-95"
            >
              <motion.span
                key={theme}
                initial={{ rotate: -25, opacity: 0 }}
                animate={{ rotate: 0, opacity: 1 }}
                transition={{ duration: 0.2 }}
                className="flex"
              >
                {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
              </motion.span>
            </button>
            <motion.button
              type="button"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => handleNav(primaryTarget)}
              className="px-2.5 py-2 text-[11px] sm:px-4 sm:text-sm font-semibold rounded-full bg-[#EA580C] text-white hover:bg-[#C2410C] shadow-sm shadow-orange-600/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {primaryLabel}
            </motion.button>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Menu"
              className="lg:hidden p-1.5 sm:p-2 rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

      </div>
    </header>
    {typeof document !== 'undefined' && createPortal(
      <AnimatePresence initial={false}>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: VAROTRA_EASE }}
            className="fixed inset-0 z-[45] lg:hidden overflow-y-auto bg-white px-5 pb-8 pt-28 dark:bg-[#07111F]"
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Fermer le menu"
              className="fixed right-5 top-5 grid h-11 w-11 place-items-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm dark:border-slate-700 dark:bg-[#0D1A2E] dark:text-white"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            <nav aria-label="Navigation mobile" className="mx-auto flex w-full max-w-md flex-col gap-1">
              {links.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  className={`block w-full border-b border-slate-200 py-4 text-left text-2xl font-bold cursor-pointer transition-colors dark:border-slate-800 ${
                    route === item.id ? 'text-[#EA580C]' : 'text-[#0B1F3A] dark:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
              {user && (
                <button
                  type="button"
                  onClick={() => handleNav('client')}
                  className="block w-full border-b border-slate-200 py-4 text-left text-2xl font-bold text-[#0B1F3A] cursor-pointer dark:border-slate-800 dark:text-white"
                >
                  {t('nav.client')}
                </button>
              )}
              <div className="flex items-center justify-start pt-6">
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
                  <span>{theme === 'light' ? t('nav.themeDark') : t('nav.themeLight')}</span>
                </button>
              </div>
            </nav>
          </motion.div>
        )}
      </AnimatePresence>,
      document.body,
    )}
    </>
  );
}

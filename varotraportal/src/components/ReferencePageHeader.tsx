import { useApp } from '../contexts/AppContext';
import { VarotraLogo } from './VarotraLogo';

interface ReferencePageHeaderProps {
  current: 'auth' | 'pricing';
}

export function ReferencePageHeader({ current }: ReferencePageHeaderProps) {
  const { navigate, theme, toggleTheme } = useApp();

  return (
    <header className="relative z-10 mx-auto flex w-full max-w-[1180px] items-center justify-between gap-4 px-6 py-5">
      <button type="button" onClick={() => navigate('home')} aria-label="Varotra, accueil" className="shrink-0">
        <VarotraLogo className="max-h-7 max-w-32" />
      </button>
      <nav className="flex items-center gap-2" aria-label="Navigation">
        {current === 'auth' ? (
          <>
            <button type="button" onClick={() => navigate('home')} className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-slate-400 hover:text-slate-900 dark:border-slate-800 dark:bg-[#0D1A2E] dark:text-slate-300 dark:hover:text-white">Accueil</button>
            <button type="button" onClick={() => navigate('pricing')} className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-slate-400 hover:text-slate-900 dark:border-slate-800 dark:bg-[#0D1A2E] dark:text-slate-300 dark:hover:text-white">Tarifs</button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => navigate('home')} className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-slate-400 hover:text-slate-900 dark:border-slate-800 dark:bg-[#0D1A2E] dark:text-slate-300 dark:hover:text-white">Accueil</button>
            <button type="button" onClick={() => navigate('portal')} className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-slate-400 hover:text-slate-900 dark:border-slate-800 dark:bg-[#0D1A2E] dark:text-slate-300 dark:hover:text-white">Authentification</button>
          </>
        )}
        <button type="button" onClick={toggleTheme} className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-slate-400 hover:text-slate-900 dark:border-slate-800 dark:bg-[#0D1A2E] dark:text-slate-300 dark:hover:text-white">
          {theme === 'dark' ? 'Clair' : 'Sombre'}
        </button>
      </nav>
    </header>
  );
}

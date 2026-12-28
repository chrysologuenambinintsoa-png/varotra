import { motion } from 'framer-motion';
import { Download, Copy } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { formatDateShort } from '../lib/constants';
import { Reveal, StaggerGrid, StaggerItem } from '../components/MotionPrimitives';
import { Breadcrumb, TiltCard3D } from '../components/Effects3D';
import type { SoftwareRelease } from '../types/varotra';

function WindowsLogo({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
      <path fill="#F25022" d="M2 2h9.2v9.2H2z" />
      <path fill="#7FBA00" d="M12.8 2H22v9.2h-9.2z" />
      <path fill="#00A4EF" d="M2 12.8h9.2V22H2z" />
      <path fill="#FFB900" d="M12.8 12.8H22V22h-9.2z" />
    </svg>
  );
}

function AndroidLogo({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M7.1 5.2 5.7 3.8a.55.55 0 0 1 .78-.78l1.54 1.54A8.7 8.7 0 0 1 12 3.3c1.49 0 2.9.38 4.12 1.05l1.4-1.4a.55.55 0 1 1 .78.78l-1.36 1.36A8.1 8.1 0 0 1 20.1 10H3.9a8.1 8.1 0 0 1 3.2-4.8ZM3.9 11h16.2v7.1a2.9 2.9 0 0 1-2.9 2.9H6.8a2.9 2.9 0 0 1-2.9-2.9V11Zm3.1 2.2a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3Zm10 0a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3ZM1.8 11.2a1.4 1.4 0 0 1 1.4 1.4v5.2a1.4 1.4 0 1 1-2.8 0v-5.2a1.4 1.4 0 0 1 1.4-1.4Zm20.4 0a1.4 1.4 0 0 1 1.4 1.4v5.2a1.4 1.4 0 1 1-2.8 0v-5.2a1.4 1.4 0 0 1 1.4-1.4Z" />
    </svg>
  );
}

export function DownloadsPage() {
  const { releases, lang, t, toast, navigate } = useApp();

  const windowsReleases = releases.filter((r) => r.platform === 'windows' && r.active !== false);
  const androidReleases = releases.filter((r) => r.platform === 'android' && r.active !== false);

  const handleCopySha = async (sha?: string) => {
    if (!sha) return;
    await navigator.clipboard.writeText(sha);
    toast('info', t('dl.checksumCopied'));
  };

  const renderCard = (release: SoftwareRelease) => {
    const notes =
      lang === 'en'
        ? release.notesEn || release.notesFr
        : lang === 'mg'
        ? release.notesMg || release.notesFr
        : release.notesFr;
    const isWin = release.platform === 'windows';
    const safeUrl = /^https?:\/\//i.test(release.downloadUrl) ? release.downloadUrl : '#';

    return (
      <StaggerItem key={release.id}>
        <TiltCard3D maxTilt={4.5}>
          <div className="h-full p-7 sm:p-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1A2E] card-elevated flex flex-col">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className={`grid h-12 w-12 place-items-center rounded-xl shadow-sm ${isWin ? 'bg-white text-white ring-1 ring-slate-200 dark:bg-slate-100' : 'bg-[#3DDC84] text-[#073B1E]'}`}>
                  {isWin ? <WindowsLogo className="h-6 w-6" /> : <AndroidLogo className="h-6 w-6" />}
                </div>
                <div>
                  <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">
                    {isWin ? t('dl.windowsTitle') : t('dl.androidTitle')}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {release.fileName}
                  </p>
                </div>
              </div>
              {release.isLatest && (
                <span className="text-xs font-semibold text-[#EA580C]">{t('dl.latest')}</span>
              )}
            </div>

            <div className="mt-6 grid grid-cols-3 gap-4 py-4 border-y border-slate-200 dark:border-slate-800 text-xs">
              <div>
                <p className="text-slate-500 dark:text-slate-400">{t('dl.version')}</p>
                <p className="mt-1 font-mono font-bold text-sm text-[#0B1F3A] dark:text-white">
                  {release.version}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">{t('dl.date')}</p>
                <p className="mt-1 font-medium text-sm text-[#0B1F3A] dark:text-white tabular-nums">
                  {formatDateShort(release.releaseDate)}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">{t('dl.size')}</p>
                <p className="mt-1 font-mono font-bold text-sm text-[#0B1F3A] dark:text-white tabular-nums">
                  {release.fileSize}
                </p>
              </div>
            </div>

            <div className="mt-5 flex-1">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                {t('dl.notes')}
              </p>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{notes}</p>
            </div>

            {release.sha256 && (
              <div className="mt-5 p-3 rounded-xl bg-slate-50 dark:bg-[#081322] border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{t('dl.checksum')}</p>
                  <p className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                    {release.sha256}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopySha(release.sha256)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer shrink-0 transition-colors"
                  aria-label={t('dl.copyChecksum')}
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <motion.a
              whileHover={{ scale: 1.015 }}
              whileTap={{ scale: 0.985 }}
              href={safeUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() => toast('info', `${t('dl.downloadStarted')} ${release.fileName}`)}
              className="mt-6 w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold rounded-xl bg-[#EA580C] text-white hover:bg-[#C2410C] shadow-md shadow-orange-600/20 transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>
                {t('dl.downloadBtn')} {isWin ? '.exe' : '.apk'}
              </span>
            </motion.a>
          </div>
        </TiltCard3D>
      </StaggerItem>
    );
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-12">
      <Reveal>
        <Breadcrumb
          items={[
            { label: t('common.home'), onClick: () => navigate('home') },
            { label: t('nav.downloads') },
          ]}
        />
        <div className="max-w-2xl">
          <p className="text-xs font-semibold text-[#EA580C] mb-3">{t('dl.breadcrumb')}</p>
          <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-[#0B1F3A] dark:text-white leading-[1.1]">
            {t('dl.title')}
          </h1>
          <p className="mt-4 text-base text-slate-600 dark:text-slate-300">{t('dl.subtitle')}</p>
        </div>
      </Reveal>

      <StaggerGrid className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {windowsReleases.map(renderCard)}
        {androidReleases.map(renderCard)}
      </StaggerGrid>

      <Reveal>
        <div className="p-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1A2E] grid grid-cols-1 md:grid-cols-2 gap-8 text-sm">
          <div>
            <h3 className="font-bold text-[#0B1F3A] dark:text-white mb-2">{t('dl.windowsConfig')}</h3>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('dl.windowsRequirements')}
            </p>
          </div>
          <div>
            <h3 className="font-bold text-[#0B1F3A] dark:text-white mb-2">{t('dl.androidConfig')}</h3>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('dl.androidRequirements')}
            </p>
          </div>
        </div>
      </Reveal>
    </div>
  );
}

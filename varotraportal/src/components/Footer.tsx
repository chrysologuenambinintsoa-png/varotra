import { Mail } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { VarotraLogo } from './VarotraLogo';

function WhatsAppLogo({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" className={`${className} shrink-0 text-[#25D366]`} fill="currentColor">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 1 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
    </svg>
  );
}

function FacebookLogo({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" className={`${className} shrink-0 text-[#1877F2]`} fill="currentColor">
      <path d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z" />
    </svg>
  );
}

export function Footer() {
  const { navigate, siteSettings, t, user, isAdmin } = useApp();
  const year = new Date().getFullYear();

  return (
    <footer className="relative mt-24 overflow-hidden bg-gradient-to-b from-[#0B1F3A] to-[#071426] text-slate-300 border-t border-slate-800">
      <div aria-hidden="true" className="absolute inset-0 bg-varotra-grid-dark opacity-40 pointer-events-none" />
      <div className="relative max-w-7xl mx-auto px-6 py-14">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10">
          <div className="flex h-full flex-col">
            <VarotraLogo invert />
            <p className="mt-4 text-sm text-slate-400 leading-relaxed max-w-xs">
              {t('footer.description')}
            </p>
          </div>

          <div>
            <h4 className="text-sm font-semibold text-white mb-4">{t('footer.product')}</h4>
            <ul className="space-y-2.5 text-sm">
              <li>
                <button type="button" onClick={() => navigate('discover')} className="hover:text-white cursor-pointer">
                  {t('nav.discover')}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('features')} className="hover:text-white cursor-pointer">
                  {t('nav.features')}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('pricing')} className="hover:text-white cursor-pointer">
                  {t('nav.pricing')}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('downloads')} className="hover:text-white cursor-pointer">
                  {t('nav.downloads')}
                </button>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="text-sm font-semibold text-white mb-4">{t('footer.support')}</h4>
            <ul className="space-y-2.5 text-sm">
              <li>
                <button type="button" onClick={() => navigate('faq')} className="hover:text-white cursor-pointer">
                  {t('footer.faq')}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('contact')} className="hover:text-white cursor-pointer">
                  {t('nav.contact')}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigate(user ? 'client' : 'auth')}
                  className="hover:text-white cursor-pointer"
                >
                  {t('nav.client')}
                </button>
              </li>
              {isAdmin && (
                <li>
                  <button type="button" onClick={() => navigate('admin')} className="text-orange-400 hover:text-orange-300 cursor-pointer">
                    {t('nav.admin')}
                  </button>
                </li>
              )}
            </ul>
          </div>

          <div>
            <h4 className="text-sm font-semibold text-white mb-4">{t('footer.legal')}</h4>
            <ul className="space-y-2.5 text-sm">
              <li>
                <button type="button" onClick={() => navigate('terms')} className="hover:text-white cursor-pointer">
                  {t('footer.terms')}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('privacy')} className="hover:text-white cursor-pointer">
                  {t('footer.privacy')}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('cookies')} className="hover:text-white cursor-pointer">
                  {t('footer.cookies')}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('legal')} className="hover:text-white cursor-pointer">
                  {t('footer.legalNotice')}
                </button>
              </li>
            </ul>
          </div>

        <div className="mt-10 md:col-span-2 lg:col-span-4">
          <div className="mx-auto flex w-full max-w-3xl items-center justify-center gap-2 text-[10px] sm:justify-between sm:gap-12 sm:text-sm">
          <a
            href={`mailto:${siteSettings.supportEmail}`}
            className="inline-flex min-w-0 items-center justify-center gap-1 text-slate-200 hover:text-orange-400 transition-colors sm:gap-2"
          >
            <Mail className="h-3 w-3 shrink-0 text-orange-400 sm:h-4 sm:w-4" />
            <span className="truncate">{siteSettings.supportEmail}</span>
          </a>
          <a
              href="https://wa.me/261334016136"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center justify-center gap-1 text-slate-300 hover:text-white transition-colors sm:gap-2"
            >
              <WhatsAppLogo className="h-3 w-3 sm:h-4 sm:w-4" />
              <span>WhatsApp</span>
          </a>
          {siteSettings.facebookUrl && (
            <a
              href={siteSettings.facebookUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center justify-center gap-1 text-slate-300 hover:text-white transition-colors sm:gap-2"
            >
              <FacebookLogo className="h-3 w-3 sm:h-4 sm:w-4" />
              <span>Facebook</span>
            </a>
          )}
          </div>
        </div>
        </div>

        <div className="mt-12 pt-6 border-t border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <p>© {year} Varotra. {t('footer.rights')}</p>
          <p>{siteSettings.address || 'Antananarivo, Madagascar'}</p>
        </div>
      </div>
    </footer>
  );
}

import { Component, type ReactNode } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { VAROTRA_EASE } from './MotionPrimitives';
import type { Language } from '../types/varotra';

export class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Erreur inattendue.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#07111F] p-6">
          <div className="max-w-md w-full bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center shadow-lg">
            <AlertCircle className="w-8 h-8 text-orange-600 mx-auto mb-3" />
            <h2 className="text-lg font-semibold text-[#0B1F3A] dark:text-white mb-2">
              Une erreur est survenue
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 mb-6 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium rounded-xl bg-[#EA580C] text-white hover:bg-[#C2410C] transition-colors cursor-pointer"
            >
              Recharger la page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function ToastContainer() {
  const { toasts, dismissToast } = useApp();

  return (
    <div
      className="fixed bottom-4 left-4 right-4 z-50 flex w-auto max-w-sm flex-col gap-2.5 pointer-events-none sm:bottom-5 sm:left-auto sm:right-5 sm:w-full"
      aria-live="polite"
    >
      <AnimatePresence>
        {toasts.map((item) => {
          const Icon =
            item.type === 'success'
              ? CheckCircle2
              : item.type === 'error'
              ? AlertCircle
              : item.type === 'warning'
              ? AlertTriangle
              : Info;
          const tone =
            item.type === 'success'
              ? 'text-emerald-700 dark:text-emerald-400'
              : item.type === 'error'
              ? 'text-rose-700 dark:text-rose-400'
              : item.type === 'warning'
              ? 'text-amber-700 dark:text-amber-400'
              : 'text-[#0B1F3A] dark:text-slate-200';
          return (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={{ duration: 0.24, ease: VAROTRA_EASE }}
              className="pointer-events-auto flex items-start gap-3 px-4 py-3.5 rounded-xl surface-glass border border-slate-200 dark:border-slate-700 shadow-xl text-sm"
            >
              <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${tone}`} />
              <p className="flex-1 text-slate-800 dark:text-slate-100 leading-snug">{item.message}</p>
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                aria-label="Fermer"
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'sm:max-w-lg',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
}) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-stretch justify-stretch bg-slate-950/60 backdrop-blur-[3px] p-0 sm:items-center sm:justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.24, ease: VAROTRA_EASE }}
            className={`flex h-[100dvh] max-h-[100dvh] w-full flex-col overflow-hidden bg-white dark:bg-[#0D1A2E] shadow-2xl sm:h-auto sm:max-h-[90vh] sm:rounded-2xl sm:border sm:border-slate-200 sm:dark:border-slate-800 ${maxWidth}`}
          >
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-4 pb-4 pt-[calc(1rem+env(safe-area-inset-top))] dark:border-slate-800 sm:px-6 sm:py-4">
              <h3 className="min-w-0 break-words text-base font-semibold text-[#0B1F3A] dark:text-white">{title}</h3>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer"
                className="shrink-0 rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:p-6">
              {children}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 py-2" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-11 rounded-lg bg-slate-100 dark:bg-slate-800/70 animate-pulse"
        />
      ))}
    </div>
  );
}

// Clean unboxed semantic status text (zero-pill discipline)
export function StatusLabel({ status }: { status: string }) {
  const { lang } = useApp();
  const map: Record<string, { label: string; color: string }> = {
    active: { label: 'Actif', color: 'text-emerald-700 dark:text-emerald-400' },
    online: { label: 'Connecté', color: 'text-emerald-700 dark:text-emerald-400' },
    approved: { label: 'Approuvée', color: 'text-emerald-700 dark:text-emerald-400' },
    key_generated: { label: 'Clé générée', color: 'text-emerald-700 dark:text-emerald-400' },
    verified: { label: 'Vérifié', color: 'text-emerald-700 dark:text-emerald-400' },
    sent: { label: 'Envoyé', color: 'text-emerald-700 dark:text-emerald-400' },
    resolved: { label: 'Résolu', color: 'text-emerald-700 dark:text-emerald-400' },
    replied: { label: 'Répondu', color: 'text-emerald-700 dark:text-emerald-400' },

    pending: { label: 'En attente', color: 'text-amber-700 dark:text-amber-400' },
    in_review: { label: 'En traitement', color: 'text-amber-700 dark:text-amber-400' },
    pending_verification: { label: 'À vérifier', color: 'text-amber-700 dark:text-amber-400' },
    stale: { label: 'Sync ancienne', color: 'text-amber-700 dark:text-amber-400' },
    investigating: { label: 'En examen', color: 'text-amber-700 dark:text-amber-400' },
    queued: { label: 'En file', color: 'text-amber-700 dark:text-amber-400' },
    warning: { label: 'Avertissement', color: 'text-amber-700 dark:text-amber-400' },
    new: { label: 'Nouveau', color: 'text-orange-700 dark:text-orange-400' },
    in_progress: { label: 'En cours', color: 'text-amber-700 dark:text-amber-400' },

    rejected: { label: 'Refusée', color: 'text-rose-700 dark:text-rose-400' },
    revoked: { label: 'Révoquée', color: 'text-rose-700 dark:text-rose-400' },
    suspended: { label: 'Suspendue', color: 'text-rose-700 dark:text-rose-400' },
    expired: { label: 'Expirée', color: 'text-rose-700 dark:text-rose-400' },
    blocked: { label: 'Bloqué', color: 'text-rose-700 dark:text-rose-400' },
    failed: { label: 'Échec', color: 'text-rose-700 dark:text-rose-400' },
    open: { label: 'Ouvert', color: 'text-rose-700 dark:text-rose-400' },
    high: { label: 'Élevé', color: 'text-rose-700 dark:text-rose-400' },
    critical: { label: 'Critique', color: 'text-rose-700 dark:text-rose-400' },

    unpaid: { label: 'Non payé', color: 'text-slate-600 dark:text-slate-400' },
    deactivated: { label: 'Désactivé', color: 'text-slate-600 dark:text-slate-400' },
    offline: { label: 'Hors ligne', color: 'text-slate-600 dark:text-slate-400' },
    unlinked: { label: 'Non lié', color: 'text-slate-600 dark:text-slate-400' },
    dismissed: { label: 'Ignoré', color: 'text-slate-600 dark:text-slate-400' },
    closed: { label: 'Clôturé', color: 'text-slate-600 dark:text-slate-400' },
  };
  const info = map[status] || { label: status, color: 'text-slate-600 dark:text-slate-400' };
  const labels: Record<Language, Record<string, string>> = {
    fr: {},
    mg: {
      active: 'Mandeha', online: 'Mifandray', approved: 'Nankatoavina', key_generated: 'Navoaka ny lakile',
      verified: 'Voamarina', sent: 'Nalefa', resolved: 'Voavaha', replied: 'Voavaly', pending: 'Miandry',
      in_review: 'Eo am-pandinihana', pending_verification: 'Miandry fanamarinana', stale: 'Ela ny sync',
      investigating: 'Eo am-pikarohana', queued: 'Milahatra', warning: 'Fampitandremana', new: 'Vaovao',
      in_progress: 'Eo am-panaovana', rejected: 'Nolavina', revoked: 'Nofoanana', suspended: 'Naato',
      expired: 'Lany daty', blocked: 'Voasakana', failed: 'Tsy nahomby', open: 'Misokatra', high: 'Avo',
      critical: 'Tena lehibe', unpaid: 'Tsy voaloa', deactivated: 'Najanona', offline: 'Tsy mifandray',
      unlinked: 'Tsy mifandray', dismissed: 'Nesorina', closed: 'Nakatona',
    },
    en: {
      active: 'Active', online: 'Online', approved: 'Approved', key_generated: 'Key generated',
      verified: 'Verified', sent: 'Sent', resolved: 'Resolved', replied: 'Replied', pending: 'Pending',
      in_review: 'In review', pending_verification: 'Needs verification', stale: 'Stale sync',
      investigating: 'Investigating', queued: 'Queued', warning: 'Warning', new: 'New',
      in_progress: 'In progress', rejected: 'Rejected', revoked: 'Revoked', suspended: 'Suspended',
      expired: 'Expired', blocked: 'Blocked', failed: 'Failed', open: 'Open', high: 'High',
      critical: 'Critical', unpaid: 'Unpaid', deactivated: 'Deactivated', offline: 'Offline',
      unlinked: 'Unlinked', dismissed: 'Dismissed', closed: 'Closed',
    },
  };
  return <span className={`font-medium text-xs whitespace-nowrap ${info.color}`}>{labels[lang][status] || info.label}</span>;
}

export function CookieConsentBanner() {
  const { cookieChoice, setCookieChoice, t, navigate } = useApp();
  if (cookieChoice !== null) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 md:left-6 md:right-auto md:max-w-md z-40 bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-4">
      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed mb-3">
        {t('cookie.message')}{' '}
        <button
          type="button"
          onClick={() => navigate('cookies')}
          className="underline text-[#0B1F3A] dark:text-orange-400 font-medium cursor-pointer"
        >
          {t('footer.cookies')}
        </button>
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setCookieChoice('accepted')}
          className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0B1F3A] dark:bg-[#EA580C] text-white hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
        >
          {t('cookie.accept')}
        </button>
        <button
          type="button"
          onClick={() => setCookieChoice('essential')}
          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
        >
          {t('cookie.decline')}
        </button>
      </div>
    </div>
  );
}

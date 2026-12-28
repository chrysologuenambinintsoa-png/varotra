import { useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck, Mail, ArrowLeft } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import {
  auth,
  googleProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
} from '../lib/firebase';
import { isAdminEmail, upsertUserProfile, sendTransactionalEmail } from '../lib/db';
import { VarotraLogo } from '../components/VarotraLogo';

type AuthMode = 'login' | 'register' | 'reset' | '2fa';

export function AuthPage() {
  const { navigate, selectedPlan, lang, t, toast, refreshProfile, user, isAdmin } = useApp();
  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  // 2FA state
  const [otpCode, setOtpCode] = useState('');
  const [pendingAction, setPendingAction] = useState<'login' | 'register' | null>(null);
  const [expirySec, setExpirySec] = useState(300);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [previewHint, setPreviewHint] = useState<string | null>(null);
  const [deliveryMode, setDeliveryMode] = useState<'brevo' | 'queued_local' | null>(null);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (user && mode !== '2fa') {
      if (selectedPlan) {
        navigate('client', { plan: selectedPlan, clientTab: 'request' });
      } else {
        navigate(isAdmin ? 'admin' : 'client');
      }
    }
  }, [user, isAdmin, mode, navigate, selectedPlan]);

  useEffect(() => {
    if (mode !== '2fa') return;
    const timer = window.setInterval(() => {
      setExpirySec((s) => (s > 0 ? s - 1 : 0));
      setCooldownSec((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [mode]);

  const request2fa = async (targetEmail: string, purpose: 'login' | 'register') => {
    const res = await fetch('/api/auth/2fa/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: targetEmail, purpose, lang }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || t('auth.sendCodeError'));
    }
    setExpirySec(data.expiresInSeconds || 300);
    setCooldownSec(data.cooldownSeconds || 45);
    setDeliveryMode(data.deliveryMode || null);
    setPreviewHint(data.previewCode || null);
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await upsertUserProfile({
        uid: cred.user.uid,
        fullName: cred.user.displayName || cred.user.email?.split('@')[0] || 'Client Varotra',
        email: cred.user.email || '',
        phone: cred.user.phoneNumber || '',
        role: isAdminEmail(cred.user.email, cred.user.emailVerified) ? 'admin' : 'client',
        status: 'active',
        emailVerified: cred.user.emailVerified,
        language: lang,
      });
      await refreshProfile();
      toast('success', t('auth.signInSuccess'));
      if (selectedPlan) {
        navigate('client', { plan: selectedPlan, clientTab: 'request' });
      } else {
        navigate(isAdminEmail(cred.user.email, cred.user.emailVerified) ? 'admin' : 'client');
      }
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        setErrorMsg(t('auth.popupClosed'));
      } else {
        setErrorMsg(t('auth.googleFailed'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleEmailAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (mode === 'register') {
      if (!fullName.trim()) {
        setErrorMsg(t('auth.enterName'));
        return;
      }
      if (password.length < 8) {
        setErrorMsg(t('auth.passwordMin'));
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg(t('auth.passwordMismatch'));
        return;
      }
      if (!acceptedTerms) {
        setErrorMsg(t('auth.acceptTermsError'));
        return;
      }
    }

    setBusy(true);
    try {
      await request2fa(email.trim(), mode === 'register' ? 'register' : 'login');
      setPendingAction(mode === 'register' ? 'register' : 'login');
      setOtpCode('');
      setMode('2fa');
      toast('info', t('auth.codeGenerated'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('auth.request2faError'));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/2fa/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), code: otpCode.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || t('auth.invalidCode'));
      }

      if (pendingAction === 'register') {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(cred.user, { displayName: fullName.trim() });
        try {
          await sendEmailVerification(cred.user);
        } catch {
          // ignore if blocked
        }
        await upsertUserProfile({
          uid: cred.user.uid,
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          role: 'client',
          status: 'active',
          emailVerified: cred.user.emailVerified,
          twoFactorEnabled: true,
          language: lang,
        });
        await sendTransactionalEmail({
          to: email.trim(),
          template: 'register_confirm',
          subject: t('auth.registrationSubject'),
          title: t('auth.registrationTitle'),
          bodyLines: [
            `${t('contact.emailGreeting')} ${fullName.trim()},`,
            t('auth.registrationBody1'),
            t('auth.registrationBody2'),
          ],
        });
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }

      await refreshProfile();
      toast('success', t('auth.verified'));
      if (selectedPlan) {
        navigate('client', { plan: selectedPlan, clientTab: 'request' });
      } else {
        navigate('client');
      }
    } catch (err) {
      const fbCode = (err as { code?: string })?.code;
      if (fbCode === 'auth/operation-not-allowed') {
        setErrorMsg(
          t('auth.emailPasswordSetup'),
        );
      } else if (fbCode === 'auth/invalid-credential' || fbCode === 'auth/wrong-password') {
        setErrorMsg(t('auth.invalidCredentials'));
      } else if (fbCode === 'auth/email-already-in-use') {
        setErrorMsg(t('auth.emailAlreadyExists'));
      } else {
        setErrorMsg(err instanceof Error ? err.message : t('auth.verifyError'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      toast('success', t('auth.resetSent'));
      setMode('login');
    } catch {
      setErrorMsg(t('auth.resetError'));
    } finally {
      setBusy(false);
    }
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const formatOtpInput = (value: string) => {
    const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 9);
    const parts = [clean.slice(0, 3), clean.slice(3, 6), clean.slice(6, 9)].filter(Boolean);
    return parts.join('-');
  };

  return (
    <div className="relative min-h-[calc(100svh-3.5rem)] flex items-stretch justify-center px-0 py-0 hero-mesh overflow-x-clip sm:min-h-[calc(100vh-3.5rem)] sm:items-center sm:px-4 sm:py-12">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-varotra-grid [mask-image:radial-gradient(ellipse_at_center,white,transparent_75%)] pointer-events-none"
      />
      <div className="relative my-auto flex w-full max-w-md flex-col justify-center bg-transparent px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))] sm:my-0 sm:bg-white/95 sm:dark:bg-[#0D1A2E]/95 sm:backdrop-blur-md sm:border sm:border-slate-200/90 sm:dark:border-slate-800 sm:rounded-2xl sm:p-8 sm:shadow-stage">
        <button
          type="button"
          onClick={() => navigate('home')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#0B1F3A] dark:hover:text-white transition-colors mb-5 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{t('auth.backHome')}</span>
        </button>
        <div className="mb-6">
          <VarotraLogo />
          <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-[#0B1F3A] dark:text-white">
            {mode === 'login'
              ? t('auth.titleLogin')
              : mode === 'register'
              ? t('auth.titleRegister')
              : mode === 'reset'
              ? t('auth.titleReset')
              : t('auth.twoFactorTitle')}
          </h1>
          {selectedPlan && (
            <p className="mt-1.5 text-xs font-medium text-[#EA580C]">
              {t('auth.selectedPlan')} {selectedPlan}
            </p>
          )}
        </div>

        {errorMsg && (
          <div className="mb-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-300 leading-relaxed">
            {errorMsg}
          </div>
        )}

        {mode === '2fa' ? (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
              <ShieldCheck className="w-4 h-4 text-[#EA580C] shrink-0 mt-0.5" />
              <p>{t('auth.twoFactorDesc')}</p>
            </div>

            {deliveryMode === 'queued_local' && previewHint && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200">
                <p className="font-medium mb-1">{t('auth.previewMode')}</p>
                <p>
                  {t('auth.previewCode')}{' '}
                  <span className="font-mono font-bold tracking-wider">{previewHint}</span>
                </p>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('auth.verificationCode')}
              </label>
              <input
                type="text"
                required
                value={otpCode}
                onChange={(e) => setOtpCode(formatOtpInput(e.target.value))}
                placeholder="A7K-9P2-X4M"
                className="w-full px-4 py-3 text-center font-mono text-lg font-bold tracking-[0.2em] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-[#0B1F3A] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#EA580C]/40"
              />
              <div className="mt-2 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span className="tabular-nums">{t('auth.expiry')} {formatTimer(expirySec)}</span>
                <button
                  type="button"
                  disabled={cooldownSec > 0 || busy}
                  onClick={async () => {
                    try {
                      await request2fa(email.trim(), pendingAction || 'login');
                      toast('info', t('auth.newCodeSent'));
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : 'Erreur');
                    }
                  }}
                  className="font-medium text-[#EA580C] disabled:text-slate-400 cursor-pointer"
                >
                  {cooldownSec > 0 ? t('auth.resendIn').replace('{seconds}', String(cooldownSec)) : t('auth.resendCode')}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy || otpCode.replace(/-/g, '').length !== 9}
              className="w-full py-2.5 text-sm font-semibold rounded-lg bg-[#EA580C] text-white hover:bg-[#C2410C] disabled:opacity-60 cursor-pointer"
            >
              {busy ? t('common.loading') : t('auth.verifyBtn')}
            </button>

            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-[#0B1F3A] dark:hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t('auth.back')}</span>
            </button>
          </form>
        ) : (
          <>
            {/* Google Sign-In primary button */}
            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleSignIn}
              className="w-full py-2.5 px-4 flex items-center justify-center gap-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-sm font-semibold text-[#0B1F3A] dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
            >
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.9z" />
                <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
                <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
                <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z" />
              </svg>
              <span>{t('auth.googleBtn')}</span>
            </button>

            <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
              <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
              <span>{t('auth.orDivider')}</span>
              <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
            </div>

            {mode === 'reset' ? (
              <form onSubmit={handleResetPassword} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('auth.email')}
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#EA580C]/40"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 text-sm font-semibold rounded-lg bg-[#0B1F3A] dark:bg-[#EA580C] text-white cursor-pointer"
                >
                  {busy ? t('common.loading') : t('auth.submitReset')}
                </button>
                <button
                  type="button"
                  onClick={() => setMode('login')}
                  className="w-full text-xs text-slate-500 hover:text-[#0B1F3A] dark:hover:text-white cursor-pointer"
                >
                  {t('auth.switchToLogin')}
                </button>
              </form>
            ) : (
              <form onSubmit={handleEmailAuthSubmit} className="space-y-3.5">
                {mode === 'register' && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('auth.fullName')} *
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#EA580C]/40"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('auth.phone')}
                      </label>
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+261 34 ..."
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#EA580C]/40"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('auth.email')} *
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#EA580C]/40"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('auth.password')} *
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#EA580C]/40"
                  />
                </div>

                {mode === 'register' && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('auth.confirmPassword')} *
                      </label>
                      <input
                        type="password"
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#EA580C]/40"
                      />
                    </div>
                    <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={acceptedTerms}
                        onChange={(e) => setAcceptedTerms(e.target.checked)}
                        className="mt-0.5 accent-[#EA580C]"
                      />
                      <span>{t('auth.acceptTerms')}</span>
                    </label>
                  </>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-semibold rounded-lg bg-[#EA580C] text-white hover:bg-[#C2410C] disabled:opacity-60 cursor-pointer mt-2"
                >
                  <Mail className="w-4 h-4" />
                  <span>
                    {busy
                      ? t('common.loading')
                      : mode === 'register'
                      ? t('auth.submitRegister')
                      : t('auth.submitLogin')}
                  </span>
                </button>

                <div className="pt-2 flex flex-col gap-2 text-center text-xs">
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => setMode('reset')}
                      className="text-slate-500 hover:text-[#0B1F3A] dark:hover:text-white cursor-pointer"
                    >
                      {t('auth.forgotPassword')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMode(mode === 'login' ? 'register' : 'login');
                      setErrorMsg(null);
                    }}
                    className="font-medium text-[#0B1F3A] dark:text-orange-400 hover:underline cursor-pointer"
                  >
                    {mode === 'login' ? t('auth.switchToRegister') : t('auth.switchToLogin')}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}

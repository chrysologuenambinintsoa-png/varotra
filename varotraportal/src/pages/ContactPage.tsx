import { useState, type FormEvent } from 'react';
import { Mail, MapPin, Paperclip, Send } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { sendTransactionalEmail, submitContactMessage } from '../lib/db';
import { Reveal } from '../components/MotionPrimitives';
import { Breadcrumb } from '../components/Effects3D';
import { PortalDropdown } from '../components/PortalDropdown';
import type { ContactMessage } from '../types/varotra';

function WhatsAppLogo({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" className={className} fill="currentColor">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 1 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893A11.821 11.821 0 0 0 20.464 3.488Z" />
    </svg>
  );
}

export function ContactPage() {
  const { siteSettings, t, toast, user, navigate } = useApp();
  const whatsappUrl = 'https://wa.me/261334016136';
  const whatsappNumber = '+261 33 40 161 36';
  const [fullName, setFullName] = useState(user?.displayName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [subject, setSubject] = useState('');
  const [requestType, setRequestType] = useState<ContactMessage['requestType']>('commercial');
  const [message, setMessage] = useState('');
  const [attachmentName, setAttachmentName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !email.trim() || !subject.trim() || message.trim().length < 5) {
      toast('error', t('contact.requiredFields'));
      return;
    }
    setSubmitting(true);
    try {
      await submitContactMessage({
        fullName: fullName.trim().slice(0, 120),
        email: email.trim().slice(0, 160),
        subject: subject.trim().slice(0, 200),
        requestType,
        message: message.trim().slice(0, 3000),
        attachmentName: attachmentName.trim().slice(0, 160),
      });

      await sendTransactionalEmail({
        to: email.trim(),
        template: 'contact_ack',
        subject: `${t('contact.emailSubject')} ${subject.trim()}`,
        title: t('contact.emailTitle'),
        bodyLines: [
          `${t('contact.emailGreeting')} ${fullName.trim()},`,
          t('contact.emailThanks'),
          `${t('contact.emailResponse')} ${subject.trim()}. ${t('contact.emailResponseTime')} ${email.trim()}.`,
        ],
      });

      setSent(true);
      setSubject('');
      setMessage('');
      setAttachmentName('');
      toast('success', t('contact.sentSuccess'));
    } catch {
      toast('error', t('contact.saveError'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
      <Reveal>
        <Breadcrumb
          items={[
            { label: t('common.home'), onClick: () => navigate('home') },
            { label: t('contact.breadcrumb') },
          ]}
        />
      </Reveal>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
        <Reveal className="lg:col-span-5 space-y-6">
          <div>
            <p className="text-xs font-semibold text-[#EA580C] mb-3">{t('contact.kicker')}</p>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0B1F3A] dark:text-white leading-[1.12]">
              {t('contact.title')}
            </h1>
            <p className="mt-3 text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('contact.subtitle')}
            </p>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white text-sm shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]">
            <div className="grid sm:grid-cols-1">
            <div className="flex items-start gap-4 border-b border-slate-200 p-5 dark:border-slate-800">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#0B1F3A] text-white">
                <Mail className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="mb-1 text-xs font-bold uppercase tracking-wider text-slate-400">{t('contact.officialAddress')}</p>
                <a href={`mailto:${siteSettings.supportEmail}`} className="break-all font-semibold text-[#0B1F3A] hover:text-[#EA580C] dark:text-white dark:hover:text-orange-400">
                  {siteSettings.supportEmail}
                </a>
              </div>
            </div>
            <div className="flex items-start gap-4 border-b border-slate-200 p-5 dark:border-slate-800">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#25D366] text-white">
                  <WhatsAppLogo className="h-5 w-5" />
                </div>
                <div>
                  <p className="mb-1 text-xs font-bold uppercase tracking-wider text-slate-400">{t('contact.whatsapp')}</p>
                  <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#0B1F3A] hover:text-[#25D366] dark:text-white">
                    {whatsappNumber}
                  </a>
                  <p className="mt-1 text-xs text-slate-500">{t('contact.writeWhatsapp')}</p>
                </div>
              </div>
            <div className="flex items-start gap-4 p-5">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-[#0B1F3A] dark:bg-slate-800 dark:text-slate-200">
                <MapPin className="h-4 w-4" />
              </div>
              <div>
                <p className="mb-1 text-xs font-bold uppercase tracking-wider text-slate-400">{t('contact.location')}</p>
                <p className="font-semibold text-[#0B1F3A] dark:text-white">
                  {siteSettings.address || 'Antananarivo, Madagascar'}
                </p>
              </div>
            </div>
            </div>
          </div>
        </Reveal>

        <Reveal delay={0.08} className="lg:col-span-7">
          <form
            onSubmit={handleSubmit}
            className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8 dark:border-slate-800 dark:bg-[#0D1A2E]"
          >
            <div className="border-b border-slate-200 pb-5 dark:border-slate-800">
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#EA580C]">{t('contact.kicker')}</p>
              <h2 className="mt-2 text-xl font-bold text-[#0B1F3A] dark:text-white">{t('contact.title')}</h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{t('contact.subtitle')}</p>
            </div>
            {sent && (
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-800 dark:text-emerald-300">
                {t('contact.sentSuccess')}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('contact.fullName')} *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#EA580C]/40"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('contact.email')} *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#EA580C]/40"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('contact.subject')} *
                </label>
                <input
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#EA580C]/40"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('contact.type')}
                </label>
                <PortalDropdown
                  value={requestType}
                  onChange={(value) => setRequestType(value as ContactMessage['requestType'])}
                  className="w-full"
                  options={[
                    { value: 'commercial', label: t('contact.typeCommercial') },
                    { value: 'technical', label: t('contact.typeTechnical') },
                    { value: 'license', label: t('contact.typeLicense') },
                    { value: 'partnership', label: t('contact.typePartnership') },
                    { value: 'other', label: t('contact.typeOther') },
                  ]}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('contact.message')} *
              </label>
              <textarea
                required
                minLength={5}
                rows={5}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#EA580C]/40"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('contact.attachment')}
              </label>
              <div className="flex min-h-12 flex-wrap items-center gap-3 rounded-xl border border-slate-300 bg-white p-2 dark:border-slate-700 dark:bg-[#091526]">
                <label className="relative inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-2 rounded-lg bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#17365f] focus-within:ring-4 focus-within:ring-[#EA580C]/30 dark:bg-slate-700 dark:hover:bg-slate-600">
                  <Paperclip className="h-4 w-4" />
                  <span>{t('contact.chooseFile')}</span>
                  <input
                    type="file"
                    aria-label={t('contact.chooseFile')}
                    onChange={(e) => setAttachmentName(e.target.files?.[0]?.name || '')}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </label>
                <span className="min-w-0 flex-1 truncate px-1 text-sm text-slate-500 dark:text-slate-400">
                  {attachmentName || t('contact.noFileSelected')}
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-[#C2410C] bg-[#EA580C] px-6 py-3 text-base font-bold text-white shadow-lg shadow-orange-600/30 transition-all hover:-translate-y-0.5 hover:bg-[#C2410C] hover:shadow-xl hover:shadow-orange-600/35 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#EA580C]/30 disabled:translate-y-0 disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto"
            >
              <Send className="h-5 w-5" />
              <span>{submitting ? t('common.loading') : t('contact.send')}</span>
            </button>
          </form>
        </Reveal>
      </div>
    </div>
  );
}

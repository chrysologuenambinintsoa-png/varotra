import { useEffect, useState, type FormEvent } from 'react';
import {
  LayoutDashboard,
  FilePlus2,
  KeyRound,
  Store,
  UserCircle,
  Copy,
  Download,
  Plus,
  Trash2,
  LogOut,
  Shield,
  Check,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import {
  createLicenseRequest,
  listUserDevices,
  listUserEstablishments,
  listUserLicenseRequests,
  listUserLicenses,
  sendTransactionalEmail,
  upsertUserProfile,
} from '../lib/db';
import { ADMIN_BOOTSTRAP_EMAIL, formatAriary, formatDateShort } from '../lib/constants';
import { downloadLicensePdf } from '../lib/pdf';
import { SkeletonRows, StatusLabel } from '../components/UI';
import { Breadcrumb } from '../components/Effects3D';
import type {
  DeviceRecord,
  EstablishmentRecord,
  Language,
  LicenseRecord,
  LicenseRequest,
  PlanCode,
  StoreEntry,
} from '../types/varotra';

type ClientTab = 'overview' | 'request' | 'licenses' | 'stores' | 'profile';

export function ClientPortalPage() {
  const {
    user,
    profile,
    isAdmin,
    plans,
    selectedPlan,
    requestedClientTab,
    clearRequestedClientTab,
    navigate,
    t,
    toast,
    logout,
    lang,
    setLang,
    refreshProfile,
  } = useApp();

  const [tab, setTab] = useState<ClientTab>('overview');
  const [loading, setLoading] = useState(true);
  const [requests, setRequests] = useState<LicenseRequest[]>([]);
  const [licenses, setLicenses] = useState<LicenseRecord[]>([]);
  const [establishments, setEstablishments] = useState<EstablishmentRecord[]>([]);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);

  // License Request Form state
  const [planCode, setPlanCode] = useState<PlanCode>(selectedPlan || 'COMMERCE');
  const [ownerName, setOwnerName] = useState(profile?.fullName || '');
  const [ownerPhone, setOwnerPhone] = useState(profile?.phone || '');
  const [businessName, setBusinessName] = useState('');
  const [activityType, setActivityType] = useState(() => t('client.defaultBusinessActivity'));
  const [address, setAddress] = useState('');
  const [nif, setNif] = useState('');
  const [stat, setStat] = useState('');
  const [requestedDevices, setRequestedDevices] = useState(1);
  const [deviceInfo, setDeviceInfo] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [stores, setStores] = useState<StoreEntry[]>([{ name: '', address: '', phone: '' }]);
  const [reviewStep, setReviewStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Profile edit state
  const [pName, setPName] = useState(profile?.fullName || '');
  const [pPhone, setPPhone] = useState(profile?.phone || '');
  const [pCompany, setPCompany] = useState(profile?.company || '');
  const [pTwoFa, setPTwoFa] = useState(Boolean(profile?.twoFactorEnabled));

  useEffect(() => {
    if (!user) {
      navigate('auth');
      return;
    }
    if (requestedClientTab) {
      setTab(requestedClientTab as ClientTab);
      clearRequestedClientTab();
    }
    if (selectedPlan) {
      setPlanCode(selectedPlan);
    }
  }, [user, navigate, requestedClientTab, clearRequestedClientTab, selectedPlan]);

  useEffect(() => {
    if (profile) {
      setOwnerName((v) => v || profile.fullName);
      setOwnerPhone((v) => v || profile.phone || '');
      setPName(profile.fullName);
      setPPhone(profile.phone || '');
      setPCompany(profile.company || '');
      setPTwoFa(Boolean(profile.twoFactorEnabled));
    }
  }, [profile]);

  const loadData = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [reqs, lics, ests, devs] = await Promise.all([
        listUserLicenseRequests(user.uid),
        listUserLicenses(user.uid),
        listUserEstablishments(user.uid),
        listUserDevices(user.uid),
      ]);
      setRequests(reqs);
      setLicenses(lics);
      setEstablishments(ests);
      setDevices(devs);
    } catch {
      toast('error', t('client.loadError'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  const activePlan = plans.find((p) => p.code === planCode) || plans[0];
  const maxDevices = activePlan?.maxDevices || (planCode === 'PRO' ? 6 : planCode === 'COMMERCE' ? 3 : 1);
  const maxStores = activePlan?.maxStores || (planCode === 'PRO' ? 6 : planCode === 'COMMERCE' ? 3 : 1);

  useEffect(() => {
    setRequestedDevices((prev) => Math.min(Math.max(1, prev), maxDevices));
    setStores((prev) => prev.slice(0, maxStores));
  }, [maxDevices, maxStores]);

  const handleSubmitRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!reviewStep) {
      if (!ownerName.trim() || !businessName.trim() || !address.trim()) {
        toast('error', t('client.requiredEstablishment'));
        return;
      }
      if (!acceptedTerms) {
        toast('error', t('client.acceptTermsError'));
        return;
      }
      setReviewStep(true);
      return;
    }

    setSubmitting(true);
    const trackingNumber = `VRT-${Date.now().toString(36).toUpperCase().slice(-5)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    try {
      await createLicenseRequest({
        trackingNumber,
        ownerUid: user.uid,
        ownerEmail: user.email || '',
        ownerName: ownerName.trim().slice(0, 120),
        ownerPhone: ownerPhone.trim().slice(0, 40),
        planCode,
        priceAr: activePlan?.priceAr || 0,
        businessName: businessName.trim().slice(0, 160),
        activityType: activityType.trim().slice(0, 120),
        address: address.trim().slice(0, 300),
        nif: nif.trim().slice(0, 64),
        stat: stat.trim().slice(0, 64),
        requestedDevices,
        deviceInfo: deviceInfo.trim().slice(0, 300),
        stores: stores.filter((s) => s.name.trim()).slice(0, maxStores),
        paymentStatus: paymentReference.trim() ? 'pending_verification' : 'unpaid',
        paymentReference: paymentReference.trim().slice(0, 120),
        status: 'pending',
        acceptedTerms: true,
        history: [
          {
            status: 'pending',
            note: t('client.requestHistoryNote'),
            actor: user.email || 'client',
            at: new Date().toISOString(),
          },
        ],
      });

      await Promise.all([
        sendTransactionalEmail({
          to: user.email || '',
          template: 'license_request_client',
          subject: `${t('client.requestEmailSubject')} (${trackingNumber})`,
          title: t('client.requestEmailTitle'),
          bodyLines: [
            `${t('contact.emailGreeting')} ${ownerName.trim()},`,
            t('client.requestEmailLine')
              .replace('{plan}', planCode)
              .replace('{business}', businessName.trim()),
            t('client.requestEmailHelp'),
          ],
          highlightCode: trackingNumber,
        }),
        sendTransactionalEmail({
          to: ADMIN_BOOTSTRAP_EMAIL,
          template: 'license_request_admin',
          subject: `Nouvelle demande de licence ${planCode} — ${trackingNumber}`,
          title: t('client.adminRequestEmailTitle'),
          bodyLines: [
            `Demandeur : ${ownerName.trim()} (${user.email})`,
            t('client.adminRequestEmailLine')
              .replace('{business}', businessName.trim())
              .replace('{plan}', planCode),
            `${t('client.adminPaymentReference')} ${paymentReference.trim() || t('client.paymentNotProvided')}`,
          ],
          highlightCode: trackingNumber,
        }),
      ]);

      toast('success', t('client.requestSubmitted').replace('{tracking}', trackingNumber));
      setReviewStep(false);
      setBusinessName('');
      setAddress('');
      setPaymentReference('');
      setAcceptedTerms(false);
      setTab('overview');
      await loadData();
    } catch {
      toast('error', t('client.requestError'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    try {
      await upsertUserProfile({
        uid: user.uid,
        fullName: pName.trim() || user.email || 'Client',
        email: user.email || '',
        phone: pPhone.trim(),
        company: pCompany.trim(),
        role: profile?.role || 'client',
        status: profile?.status || 'active',
        twoFactorEnabled: pTwoFa,
        language: lang,
      });
      await refreshProfile();
      toast('success', t('client.profileUpdated'));
    } catch {
      toast('error', t('client.profileError'));
    }
  };

  const activeLicenses = licenses.filter((l) => l.status === 'active');
  const nextExpiry = activeLicenses
    .map((l) => l.expiresAt)
    .filter(Boolean)
    .sort()[0];

  const navGroups: { title: string; items: { id: ClientTab; label: string; icon: typeof LayoutDashboard }[] }[] = [
    {
      title: t('client.groupDashboard'),
      items: [
        { id: 'overview', label: t('client.tabOverview'), icon: LayoutDashboard },
        { id: 'request', label: t('client.tabRequest'), icon: FilePlus2 },
      ],
    },
    {
      title: t('client.groupLicenses'),
      items: [
        { id: 'licenses', label: t('client.tabLicenses'), icon: KeyRound },
        { id: 'stores', label: t('client.tabStores'), icon: Store },
      ],
    },
    {
      title: t('client.groupAccount'),
      items: [
        { id: 'profile', label: t('client.tabProfile'), icon: UserCircle },
      ],
    },
  ];

  const activeTabLabel =
    navGroups.flatMap((g) => g.items).find((i) => i.id === tab)?.label || t('client.title');

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
      <Breadcrumb
        items={[
          { label: t('common.home'), onClick: () => navigate('home') },
          { label: t('client.title'), onClick: () => setTab('overview') },
          { label: activeTabLabel },
        ]}
      />
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
        <div>
          <p className="text-xs font-semibold text-[#EA580C] mb-1.5">
            {user?.email}
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0B1F3A] dark:text-white">
            {t('client.title')}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t('client.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => navigate('admin')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#0B1F3A] text-white hover:opacity-90 cursor-pointer whitespace-nowrap shadow-sm"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>{t('nav.admin')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t('nav.logout')}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Sidebar / Mobile strip */}
        <aside className="lg:col-span-3">
          <div className="lg:p-3 lg:rounded-2xl lg:bg-white lg:dark:bg-[#0D1A2E] lg:border lg:border-slate-200 lg:dark:border-slate-800 lg:shadow-sm lg:sticky lg:top-24">
            <nav className="flex lg:flex-col gap-1 lg:gap-4 overflow-x-auto pb-2 lg:pb-0">
              {navGroups.map((group) => (
                <div key={group.title} className="flex lg:flex-col gap-1 shrink-0">
                  <p className="hidden lg:block px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-0.5">
                    {group.title}
                  </p>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = tab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setTab(item.id);
                          setReviewStep(false);
                        }}
                        className={`inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                          active
                            ? 'bg-[#0B1F3A] text-white dark:bg-[#EA580C] shadow-sm'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
          </div>
        </aside>

        {/* Main Workspace */}
        <div className="lg:col-span-9 space-y-6">
          {loading ? (
            <div className="p-6 rounded-2xl bg-white dark:bg-[#0D1A2E] border border-slate-200 dark:border-slate-800">
              <SkeletonRows rows={5} />
            </div>
          ) : tab === 'overview' ? (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { label: t('client.kpiActiveLicenses'), value: String(activeLicenses.length) },
                  { label: t('client.kpiRequests'), value: String(requests.filter((r) => r.status === 'pending' || r.status === 'in_review').length) },
                  { label: t('client.kpiStores'), value: String(establishments.length) },
                  { label: t('client.kpiExpiry'), value: formatDateShort(nextExpiry) },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="p-5 rounded-xl bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800"
                  >
                    <p className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</p>
                    <p className="mt-2 text-xl font-bold font-mono tabular-nums text-[#0B1F3A] dark:text-white">
                      {kpi.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
                    {t('client.requestHistory')}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setTab('request')}
                    className="text-xs font-semibold text-[#EA580C] hover:underline cursor-pointer"
                  >
                    {t('client.newRequest')}
                  </button>
                </div>
                {requests.length === 0 ? (
                  <div className="p-8 text-center space-y-3">
                    <p className="text-sm text-slate-500 dark:text-slate-400">{t('client.noRequests')}</p>
                    <button
                      type="button"
                      onClick={() => setTab('request')}
                      className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#EA580C] text-white cursor-pointer"
                    >
                      {t('client.tabRequest')}
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                          <th className="px-6 py-3 font-medium">{t('client.tableTracking')}</th>
                          <th className="px-6 py-3 font-medium">{t('client.tablePlan')}</th>
                          <th className="px-6 py-3 font-medium">{t('client.tableEstablishment')}</th>
                          <th className="px-6 py-3 font-medium">{t('client.tablePayment')}</th>
                          <th className="px-6 py-3 font-medium">{t('client.tableStatus')}</th>
                          <th className="px-6 py-3 font-medium text-right">{t('client.tableDate')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {requests.map((req) => (
                          <tr key={req.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="px-6 py-3.5 font-mono text-xs font-semibold text-[#0B1F3A] dark:text-white">
                              {req.trackingNumber}
                            </td>
                            <td className="px-6 py-3.5 text-slate-700 dark:text-slate-200">{req.planCode}</td>
                            <td className="px-6 py-3.5 text-slate-700 dark:text-slate-200">
                              <p>{req.businessName}</p>
                              {req.rejectionReason && (
                                <p className="text-xs text-rose-600 dark:text-rose-400 mt-0.5">
                                  {t('client.rejectionReason')} {req.rejectionReason}
                                </p>
                              )}
                            </td>
                            <td className="px-6 py-3.5"><StatusLabel status={req.paymentStatus} /></td>
                            <td className="px-6 py-3.5"><StatusLabel status={req.status} /></td>
                            <td className="px-6 py-3.5 text-right text-xs text-slate-500 tabular-nums">
                              {formatDateShort(req.createdAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : tab === 'request' ? (
            <form
              onSubmit={handleSubmitRequest}
              className="p-0 sm:p-8 rounded-none sm:rounded-2xl bg-transparent sm:bg-white sm:dark:bg-[#0D1A2E] border-0 sm:border border-slate-200 dark:border-slate-800 shadow-none sm:shadow-sm space-y-6"
            >
              {/* Intuitive 3-step horizontal stepper */}
              <div className="grid grid-cols-3 gap-2 pb-5 border-b border-slate-200 dark:border-slate-800">
                {[
                  { num: 1, label: t('client.tablePlan'), done: reviewStep || Boolean(planCode), active: !reviewStep },
                  {
                    num: 2,
                    label: t('client.stepEstablishment'),
                    done: reviewStep,
                    active: !reviewStep && Boolean(businessName.trim()),
                  },
                  { num: 3, label: t('client.stepVerification'), done: false, active: reviewStep },
                ].map((s) => (
                  <div key={s.num} className="flex items-center gap-2.5">
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 transition-colors ${
                        s.done
                          ? 'bg-emerald-600 text-white'
                          : s.active
                          ? 'bg-[#EA580C] text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                      }`}
                    >
                      {s.done ? <Check className="w-3.5 h-3.5" /> : s.num}
                    </span>
                    <span
                      className={`text-xs font-semibold truncate ${
                        s.active || s.done
                          ? 'text-[#0B1F3A] dark:text-white'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {s.label}
                    </span>
                  </div>
                ))}
              </div>

              <div>
                <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">
                  {reviewStep ? t('client.reviewBeforeSubmit') : t('client.newLicenseRequest')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {t('client.quotaForm')} {planCode}.
                </p>
              </div>

              {!reviewStep ? (
                <>
                  {/* Plan selector */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {plans.filter((p) => p.active).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setPlanCode(p.code)}
                        className={`p-4 rounded-lg border text-left transition-colors cursor-pointer ${
                          planCode === p.code
                            ? 'border-[#EA580C] bg-orange-50/60 dark:bg-orange-950/20'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <p className="text-sm font-bold text-[#0B1F3A] dark:text-white">{p.name}</p>
                        <p className="mt-1 font-mono tabular-nums text-xs font-semibold text-[#EA580C]">
                          {formatAriary(p.priceAr)} / an
                        </p>
                        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          {p.maxDevices} appareil(s) · {p.maxStores} magasin(s)
                        </p>
                      </button>
                    ))}
                  </div>

                  {/* Owner & Business info */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {planCode === 'PRO' ? t('client.legalRepresentative') : t('client.ownerName')}
                      </label>
                      <input
                        type="text"
                        required
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('client.workPhone')}
                      </label>
                      <input
                        type="tel"
                        required
                        value={ownerPhone}
                        onChange={(e) => setOwnerPhone(e.target.value)}
                        placeholder="+261 34 ..."
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {planCode === 'PRO' ? t('client.businessName') : t('client.storeName')}
                      </label>
                      <input
                        type="text"
                        required
                        value={businessName}
                        onChange={(e) => setBusinessName(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('client.businessActivity')}
                      </label>
                      <input
                        type="text"
                        value={activityType}
                        onChange={(e) => setActivityType(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('client.fullAddress')}
                      </label>
                      <input
                        type="text"
                        required
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('client.nifOptional')}
                      </label>
                      <input
                        type="text"
                        value={nif}
                        onChange={(e) => setNif(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('client.statOptional')}
                      </label>
                      <input
                        type="text"
                        value={stat}
                        onChange={(e) => setStat(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('client.requestedDevices')} {maxDevices})
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={maxDevices}
                        value={requestedDevices}
                        onChange={(e) => setRequestedDevices(Math.min(maxDevices, Math.max(1, Number(e.target.value) || 1)))}
                        className="w-full px-3.5 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('client.paymentReference')}
                      </label>
                      <input
                        type="text"
                        value={paymentReference}
                        onChange={(e) => setPaymentReference(e.target.value)}
                        placeholder={t('client.paymentOptional')}
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white"
                      />
                    </div>
                    {planCode === 'SOLO' && (
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {t('client.deviceInfo')}
                        </label>
                        <input
                          type="text"
                          value={deviceInfo}
                          onChange={(e) => setDeviceInfo(e.target.value)}
                          placeholder={t('client.deviceExample')}
                          className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526] text-slate-900 dark:text-white"
                        />
                      </div>
                    )}
                  </div>

                  {/* Dynamic stores for COMMERCE & PRO */}
                  {maxStores > 1 && (
                    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                          {t('client.storesToLink')} ({stores.length} / {maxStores})
                        </h3>
                        {stores.length < maxStores && (
                          <button
                            type="button"
                            onClick={() => setStores((prev) => [...prev, { name: '', address: '', phone: '' }])}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#EA580C] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{t('client.addStore')}</span>
                          </button>
                        )}
                      </div>
                      {stores.map((st, idx) => (
                        <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <input
                            type="text"
                            placeholder={`${t('client.storePlaceholder')} ${idx + 1} (${t('client.namePlaceholder')})`}
                            value={st.name}
                            onChange={(e) => {
                              const next = [...stores];
                              next[idx] = { ...st, name: e.target.value };
                              setStores(next);
                            }}
                            className="sm:col-span-4 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                          />
                          <input
                            type="text"
                            placeholder={t('client.addressPlaceholder')}
                            value={st.address}
                            onChange={(e) => {
                              const next = [...stores];
                              next[idx] = { ...st, address: e.target.value };
                              setStores(next);
                            }}
                            className="sm:col-span-4 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                          />
                          <input
                            type="text"
                            placeholder={t('client.phonePlaceholder')}
                            value={st.phone}
                            onChange={(e) => {
                              const next = [...stores];
                              next[idx] = { ...st, phone: e.target.value };
                              setStores(next);
                            }}
                            className="sm:col-span-3 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                          />
                          <button
                            type="button"
                            disabled={stores.length === 1}
                            onClick={() => setStores((prev) => prev.filter((_, i) => i !== idx))}
                            className="sm:col-span-1 p-2 text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                            aria-label={t('client.removeStore')}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) => setAcceptedTerms(e.target.checked)}
                      className="mt-0.5 accent-[#EA580C]"
                    />
                    <span>
                      {t('client.termsConfirm')} {planCode}.
                    </span>
                  </label>

                  <button
                    type="submit"
                    className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#EA580C] text-white hover:bg-[#C2410C] cursor-pointer"
                  >
                    {t('client.verifyInformation')}
                  </button>
                </>
              ) : (
                <div className="space-y-5 text-sm">
                  <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#091526] border border-slate-200 dark:border-slate-800 space-y-2">
                    <p><strong>{t('client.offerLabel')}</strong> {planCode} ({formatAriary(activePlan?.priceAr || 0)} / {t('plan.perYear')})</p>
                    <p><strong>{t('client.ownerLabel')}</strong> {ownerName} · {ownerPhone}</p>
                    <p><strong>{t('client.establishmentLabel')}</strong> {businessName} ({activityType})</p>
                    <p><strong>{t('client.addressLabel')}</strong> {address}</p>
                    <p><strong>{t('client.devicesRequestedLabel')}</strong> {requestedDevices} / {maxDevices}</p>
                    <p><strong>{t('client.declaredStoresLabel')}</strong> {stores.filter((s) => s.name.trim()).length || 1} / {maxStores}</p>
                    <p><strong>{t('client.paymentReferenceLabel')}</strong> {paymentReference || t('client.paymentMissing')}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setReviewStep(false)}
                      className="px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer"
                    >
                      Modifier
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#EA580C] text-white hover:bg-[#C2410C] disabled:opacity-60 cursor-pointer"
                    >
                      {submitting ? t('common.loading') : t('client.submitRequest')}
                    </button>
                  </div>
                </div>
              )}
            </form>
          ) : tab === 'licenses' ? (
            <div className="space-y-4">
              {licenses.length === 0 ? (
                <div className="p-8 text-center rounded-xl bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 space-y-3">
                  <p className="text-sm text-slate-500 dark:text-slate-400">{t('client.noLicenses')}</p>
                  <button
                    type="button"
                    onClick={() => setTab('request')}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#EA580C] text-white cursor-pointer"
                  >
                    {t('client.tabRequest')}
                  </button>
                </div>
              ) : (
                licenses.map((lic) => (
                  <div
                    key={lic.id}
                    className="p-6 rounded-xl bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {lic.planCode} · {lic.businessName || t('client.tableEstablishment')}
                        </p>
                        <p className="mt-1 font-mono text-lg sm:text-xl font-bold tracking-wider text-[#0B1F3A] dark:text-white">
                          {lic.licenseKey}
                        </p>
                      </div>
                      <StatusLabel status={lic.status} />
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3 border-y border-slate-100 dark:border-slate-800 text-xs">
                      <div>
                        <p className="text-slate-500">{t('client.device')}</p>
                        <p className="mt-0.5 font-mono font-semibold tabular-nums">
                          {lic.activeDevicesCount || 0} / {lic.maxDevices}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">{t('client.tableEstablishment')}</p>
                        <p className="mt-0.5 font-mono font-semibold tabular-nums">
                          {lic.activeStoresCount || 0} / {lic.maxStores}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">{t('client.activation')}</p>
                        <p className="mt-0.5 font-medium tabular-nums">{formatDateShort(lic.activatedAt)}</p>
                      </div>
                      <div>
                        <p className="text-slate-500">{t('client.expiration')}</p>
                        <p className="mt-0.5 font-medium tabular-nums">{formatDateShort(lic.expiresAt)}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(lic.licenseKey);
                          toast('success', t('client.keyCopied'));
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0B1F3A] text-white dark:bg-slate-800 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{t('client.copyKey')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadLicensePdf(lic)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-[#0B1F3A] dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{t('client.downloadPdf')}</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : tab === 'stores' ? (
            <div className="space-y-6">
              <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
                    {t('client.establishmentsSynced')}
                  </h2>
                </div>
                {establishments.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500">{t('client.noEstablishments')}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                          <th className="px-6 py-3 font-medium">{t('client.namePlaceholder')}</th>
                          <th className="px-6 py-3 font-medium">Cloud ID</th>
                          <th className="px-6 py-3 font-medium">{t('client.device')}</th>
                          <th className="px-6 py-3 font-medium">{t('client.connection')}</th>
                          <th className="px-6 py-3 font-medium text-right">{t('client.lastSync')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {establishments.map((st) => (
                          <tr key={st.id}>
                            <td className="px-6 py-3 font-medium text-[#0B1F3A] dark:text-white">{st.name}</td>
                            <td className="px-6 py-3 font-mono text-xs text-slate-500">{st.externalStoreId}</td>
                            <td className="px-6 py-3 font-mono tabular-nums">{st.deviceCount || 0}</td>
                            <td className="px-6 py-3"><StatusLabel status={st.connectionStatus} /></td>
                            <td className="px-6 py-3 text-right text-xs text-slate-500 tabular-nums">{formatDateShort(st.lastSyncAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
                    {t('client.registeredDevices')}
                  </h2>
                </div>
                {devices.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500">{t('client.noDevices')}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                          <th className="px-6 py-3 font-medium">{t('client.device')}</th>
                          <th className="px-6 py-3 font-medium">{t('client.platform')}</th>
                          <th className="px-6 py-3 font-medium">{t('dl.version')}</th>
                          <th className="px-6 py-3 font-medium">{t('client.tableStatus')}</th>
                          <th className="px-6 py-3 font-medium text-right">{t('client.lastSeen')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {devices.map((dev) => (
                          <tr key={dev.id}>
                            <td className="px-6 py-3 font-medium text-[#0B1F3A] dark:text-white">{dev.deviceName}</td>
                            <td className="px-6 py-3 capitalize">{dev.platform}</td>
                            <td className="px-6 py-3 font-mono text-xs">{dev.appVersion || '—'}</td>
                            <td className="px-6 py-3"><StatusLabel status={dev.status} /></td>
                            <td className="px-6 py-3 text-right text-xs text-slate-500 tabular-nums">{formatDateShort(dev.lastSeenAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleSaveProfile}
              className="p-0 sm:p-8 rounded-none sm:rounded-xl bg-transparent sm:bg-white sm:dark:bg-[#0E1C30] border-0 sm:border border-slate-200 dark:border-slate-800 space-y-5"
            >
              <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">{t('client.accountInfo')}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">{t('auth.fullName')}</label>
                  <input
                    type="text"
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">{t('client.phone')}</label>
                  <input
                    type="tel"
                    value={pPhone}
                    onChange={(e) => setPPhone(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">{t('client.company')}</label>
                  <input
                    type="text"
                    value={pCompany}
                    onChange={(e) => setPCompany(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">{t('client.preferredLanguage')}</label>
                  <select
                    value={lang}
                    onChange={(e) => setLang(e.target.value as Language)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                  >
                    <option value="fr">Français</option>
                    <option value="mg">Malagasy</option>
                    <option value="en">English</option>
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pTwoFa}
                  onChange={(e) => setPTwoFa(e.target.checked)}
                  className="accent-[#EA580C]"
                />
                <span>{t('client.twoFactorPreference')}</span>
              </label>
              <button
                type="submit"
                className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#EA580C] text-white hover:bg-[#C2410C] cursor-pointer"
              >
                {t('common.save')}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Inbox,
  KeyRound,
  Store,
  Laptop,
  AlertTriangle,
  Users,
  Mail,
  Settings,
  ScrollText,
  Search,
  LogOut,
  Check,
  X,
  RefreshCw,
  ShieldAlert,
  Download,
  Database,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { useApp } from '../contexts/AppContext';
import {
  createAbuseIncident,
  createLicense,
  listAbuseIncidents,
  listAllDevices,
  listAllEstablishments,
  listAllLicenseRequests,
  listAllLicenses,
  listAllUsers,
  listAuditLogs,
  listContactMessages,
  listEmailLogs,
  logAudit,
  removeFaq,
  saveFaq,
  savePlan,
  saveRelease,
  saveSiteSettings,
  seedDefaultCatalogIfEmpty,
  sendTransactionalEmail,
  updateAbuseIncident,
  updateContactMessage,
  updateDevice,
  updateLicense,
  updateLicenseRequest,
  updateUserAdmin,
  upsertEstablishment,
} from '../lib/db';
import { formatAriary, formatDateShort } from '../lib/constants';
import { downloadLicensePdf } from '../lib/pdf';
import { Modal, SkeletonRows, StatusLabel } from '../components/UI';
import { Breadcrumb } from '../components/Effects3D';
import type {
  AbuseIncident,
  AuditLog,
  ContactMessage,
  DeviceRecord,
  EmailLog,
  EstablishmentRecord,
  FaqItem,
  LicenseRecord,
  LicenseRequest,
  PlanConfig,
  SiteSettings,
  SoftwareRelease,
  UserProfile,
} from '../types/varotra';

type AdminTab =
  | 'dashboard'
  | 'requests'
  | 'licenses'
  | 'stores'
  | 'devices'
  | 'abuse'
  | 'users'
  | 'messages'
  | 'settings'
  | 'logs';

export function AdminPortalPage() {
  const { user, isAdmin, navigate, t, toast, logout, plans, releases, faqs, siteSettings, refreshCatalog } = useApp();

  const [tab, setTab] = useState<AdminTab>('dashboard');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Data
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [requests, setRequests] = useState<LicenseRequest[]>([]);
  const [licenses, setLicenses] = useState<LicenseRecord[]>([]);
  const [establishments, setEstablishments] = useState<EstablishmentRecord[]>([]);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [incidents, setIncidents] = useState<AbuseIncident[]>([]);
  const [messages, setMessages] = useState<ContactMessage[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [emailLogs, setEmailLogs] = useState<EmailLog[]>([]);

  // Modals
  const [rejectModal, setRejectModal] = useState<LicenseRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [replyModal, setReplyModal] = useState<ContactMessage | null>(null);
  const [replyText, setReplyText] = useState('');
  const [resolveModal, setResolveModal] = useState<AbuseIncident | null>(null);
  const [resolveNote, setResolveNote] = useState('');
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncForm, setSyncForm] = useState({
    externalStoreId: '',
    name: '',
    address: '',
    phone: '',
    licenseKey: '',
  });

  // Editable CMS states
  const [editPlans, setEditPlans] = useState<PlanConfig[]>(plans);
  const [editReleases, setEditReleases] = useState<SoftwareRelease[]>(releases);
  const [editSettings, setEditSettings] = useState<SiteSettings>(siteSettings);
  const [newFaq, setNewFaq] = useState({ category: 'Licences', questionFr: '', answerFr: '' });

  useEffect(() => {
    setEditPlans(plans);
    setEditReleases(releases);
    setEditSettings(siteSettings);
  }, [plans, releases, siteSettings]);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [u, r, l, e, d, inc, m, a, em] = await Promise.all([
        listAllUsers(),
        listAllLicenseRequests(),
        listAllLicenses(),
        listAllEstablishments(),
        listAllDevices(),
        listAbuseIncidents(),
        listContactMessages(),
        listAuditLogs(),
        listEmailLogs(),
      ]);
      setUsers(u);
      setRequests(r);
      setLicenses(l);
      setEstablishments(e);
      setDevices(d);
      setIncidents(inc);
      setMessages(m);
      setAuditLogs(a);
      setEmailLogs(em);
    } catch {
      toast('error', t('adminUI.loadingError'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!user) {
      navigate('auth');
      return;
    }
    if (!isAdmin) {
      toast('error', t('adminUI.accessDenied'));
      navigate('client');
      return;
    }
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, isAdmin]);

  const recordAudit = async (action: string, targetType: string, targetId: string, summary: string) => {
    if (!user) return;
    await logAudit({
      actorUid: user.uid,
      actorEmail: user.email || 'admin',
      action,
      targetType,
      targetId,
      summary,
    });
  };

  const handleApproveRequest = async (req: LicenseRequest) => {
    if (!req.id) return;
    if (req.generatedLicenseId) {
      toast('warning', t('adminUI.duplicateLicense'));
      return;
    }
    try {
      const genRes = await fetch('/api/licenses/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planCode: req.planCode, requestId: req.id }),
      });
      const gen = await genRes.json();
      if (!genRes.ok) throw new Error(gen.error || t('adminUI.keyGenerationFailed'));

      const matchedPlan = plans.find((p) => p.code === req.planCode);
      const maxDevices = matchedPlan?.maxDevices || (req.planCode === 'PRO' ? 6 : req.planCode === 'COMMERCE' ? 3 : 1);
      const maxStores = matchedPlan?.maxStores || (req.planCode === 'PRO' ? 6 : req.planCode === 'COMMERCE' ? 3 : 1);

      const licenseId = await createLicense({
        licenseKey: gen.licenseKey,
        signature: gen.signature,
        requestId: req.id,
        trackingNumber: req.trackingNumber,
        ownerUid: req.ownerUid,
        ownerEmail: req.ownerEmail,
        ownerName: req.ownerName,
        businessName: req.businessName,
        planCode: req.planCode,
        maxDevices,
        maxStores,
        activeDevicesCount: 0,
        activeStoresCount: 1,
        status: 'active',
        activatedAt: gen.activatedAt,
        expiresAt: gen.expiresAt,
      });

      const nextHistory = [
        ...(req.history || []),
        {
          status: 'key_generated',
          note: t('adminUI.generatedEmailTitle'),
          actor: user?.email || 'admin',
          at: new Date().toISOString(),
        },
      ];

      await updateLicenseRequest(req.id, {
        status: 'key_generated',
        paymentStatus: 'verified',
        generatedLicenseId: licenseId,
        history: nextHistory,
      });

      await recordAudit(
        'LICENSE_APPROVED',
        'licenseRequests',
        req.id,
        t('adminUI.approvedEmailLine')
          .replace('{tracking}', req.trackingNumber)
          .replace('{business}', req.businessName),
      );

      await sendTransactionalEmail(
        {
          to: req.ownerEmail,
          template: 'license_generated',
          subject: t('adminUI.generatedEmailSubject').replace('{plan}', req.planCode),
          title: t('adminUI.generatedEmailTitle'),
          bodyLines: [
            `${t('contact.emailGreeting')} ${req.ownerName},`,
            t('adminUI.approvedEmailLine')
              .replace('{tracking}', req.trackingNumber)
              .replace('{business}', req.businessName),
            t('adminUI.generatedEmailHelp'),
          ],
          highlightCode: req.trackingNumber,
        },
        true,
      );

      toast('success', t('adminUI.licenseGenerated').replace('{business}', req.businessName));
      await loadAll();
    } catch {
      toast('error', t('adminUI.approvalError'));
    }
  };

  const handleRejectRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectModal?.id || !rejectReason.trim()) return;
    try {
      await updateLicenseRequest(rejectModal.id, {
        status: 'rejected',
        rejectionReason: rejectReason.trim(),
        history: [
          ...(rejectModal.history || []),
          {
            status: 'rejected',
            note: rejectReason.trim(),
            actor: user?.email || 'admin',
            at: new Date().toISOString(),
          },
        ],
      });
      await recordAudit(
        'LICENSE_REJECTED',
        'licenseRequests',
        rejectModal.id,
        `Demande ${rejectModal.trackingNumber} refusée : ${rejectReason.trim()}`,
      );
      await sendTransactionalEmail(
        {
          to: rejectModal.ownerEmail,
          template: 'license_rejected',
          subject: t('adminUI.rejectEmailSubject').replace('{tracking}', rejectModal.trackingNumber),
          title: t('adminUI.rejectEmailTitle'),
          bodyLines: [
            `${t('contact.emailGreeting')} ${rejectModal.ownerName},`,
            t('adminUI.rejectEmailLine').replace('{tracking}', rejectModal.trackingNumber),
            rejectReason.trim(),
            t('adminUI.rejectEmailHelp'),
          ],
        },
        true,
      );
      setRejectModal(null);
      setRejectReason('');
      toast('info', t('adminUI.rejectedSent'));
      await loadAll();
    } catch {
      toast('error', t('adminUI.rejectError'));
    }
  };

  const handleLicenseAction = async (lic: LicenseRecord, action: 'suspend' | 'reactivate' | 'revoke' | 'renew') => {
    if (!lic.id) return;
    try {
      if (action === 'renew') {
        const base = lic.expiresAt ? Math.max(Date.now(), new Date(lic.expiresAt).getTime()) : Date.now();
        const nextExpiry = new Date(base + 365 * 24 * 60 * 60 * 1000).toISOString();
        await updateLicense(lic.id, { status: 'active', expiresAt: nextExpiry });
        await recordAudit('LICENSE_RENEWED', 'licenses', lic.id, `Licence ${lic.licenseKey} renouvelée jusqu’au ${formatDateShort(nextExpiry)}.`);
      } else {
        const status = action === 'suspend' ? 'suspended' : action === 'revoke' ? 'revoked' : 'active';
        await updateLicense(lic.id, { status });
        await recordAudit(`LICENSE_${status.toUpperCase()}`, 'licenses', lic.id, `Statut de ${lic.licenseKey} changé en ${status}.`);
      }
      toast('success', t('adminUI.licenseUpdated'));
      await loadAll();
    } catch {
      toast('error', t('adminUI.licenseUpdateError'));
    }
  };

  const runAbuseScan = async () => {
    let created = 0;
    for (const lic of licenses) {
      if (!lic.id || lic.status !== 'active') continue;
      const activeDevs = devices.filter((d) => d.licenseId === lic.id && d.status === 'active').length;
      const linkedStores = establishments.filter((s) => s.licenseId === lic.id).length;

      const existingOpenDev = incidents.some(
        (inc) => inc.licenseId === lic.id && inc.type === 'device_limit_exceeded' && (inc.status === 'open' || inc.status === 'investigating'),
      );
      if (activeDevs > lic.maxDevices && !existingOpenDev) {
        await createAbuseIncident({
          type: 'device_limit_exceeded',
          severity: activeDevs >= lic.maxDevices + 2 ? 'critical' : 'high',
          licenseId: lic.id,
          licenseKey: lic.licenseKey,
          ownerUid: lic.ownerUid,
          ownerName: lic.ownerName || lic.ownerEmail,
          establishmentName: lic.businessName || '—',
          allowedCount: lic.maxDevices,
          detectedCount: activeDevs,
          details: t('adminUI.deviceLimitDetails')
            .replace('{active}', String(activeDevs))
            .replace('{limit}', String(lic.maxDevices))
            .replace('{plan}', lic.planCode),
          status: 'open',
        });
        created += 1;
      }

      const existingOpenStore = incidents.some(
        (inc) => inc.licenseId === lic.id && inc.type === 'store_limit_exceeded' && (inc.status === 'open' || inc.status === 'investigating'),
      );
      if (linkedStores > lic.maxStores && !existingOpenStore) {
        await createAbuseIncident({
          type: 'store_limit_exceeded',
          severity: 'high',
          licenseId: lic.id,
          licenseKey: lic.licenseKey,
          ownerUid: lic.ownerUid,
          ownerName: lic.ownerName || lic.ownerEmail,
          establishmentName: lic.businessName || '—',
          allowedCount: lic.maxStores,
          detectedCount: linkedStores,
          details: t('adminUI.storeLimitDetails')
            .replace('{stores}', String(linkedStores))
            .replace('{limit}', String(lic.maxStores)),
          status: 'open',
        });
        created += 1;
      }
    }
    await recordAudit('ABUSE_SCAN', 'abuseIncidents', 'batch', t('adminUI.scanCompleted').replace('{count}', String(created)));
    toast(
      created > 0 ? 'warning' : 'success',
      created > 0 ? t('adminUI.limitCount').replace('{count}', String(created)) : t('adminUI.noNewLimits'),
    );
    await loadAll();
  };

  const handleSyncEstablishment = async (e: FormEvent) => {
    e.preventDefault();
    if (!syncForm.externalStoreId.trim() || !syncForm.name.trim()) return;
    const matchedLic = licenses.find((l) => l.licenseKey.toUpperCase() === syncForm.licenseKey.trim().toUpperCase());
    try {
      await upsertEstablishment({
        externalStoreId: syncForm.externalStoreId.trim(),
        name: syncForm.name.trim(),
        address: syncForm.address.trim(),
        phone: syncForm.phone.trim(),
        ownerUid: matchedLic?.ownerUid || '',
        ownerName: matchedLic?.ownerName || matchedLic?.ownerEmail || '',
        planCode: matchedLic?.planCode || '',
        licenseId: matchedLic?.id || '',
        licenseKey: matchedLic?.licenseKey || '',
        deviceCount: 1,
        lastSyncAt: new Date().toISOString(),
        connectionStatus: 'online',
        licenseStatus: matchedLic ? matchedLic.status : 'unlinked',
      });
      await recordAudit('ESTABLISHMENT_SYNCED', 'establishments', syncForm.externalStoreId, `Établissement ${syncForm.name} synchronisé.`);
      setSyncModalOpen(false);
      setSyncForm({ externalStoreId: '', name: '', address: '', phone: '', licenseKey: '' });
      toast('success', t('adminUI.storeSynced'));
      await loadAll();
    } catch {
      toast('error', t('adminUI.syncError'));
    }
  };

  const handleReplyMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (!replyModal?.id || !replyText.trim()) return;
    try {
      await updateContactMessage(replyModal.id, {
        fullName: replyModal.fullName,
        email: replyModal.email,
        subject: replyModal.subject,
        requestType: replyModal.requestType,
        message: replyModal.message,
        attachmentName: replyModal.attachmentName || '',
        status: 'replied',
        adminReply: replyText.trim(),
      });
      await sendTransactionalEmail(
        {
          to: replyModal.email,
          template: 'support_reply',
          subject: `Re : ${replyModal.subject}`,
          title: t('adminUI.replyEmailTitle'),
          bodyLines: [`${t('contact.emailGreeting')} ${replyModal.fullName},`, replyText.trim()],
        },
        true,
      );
      setReplyModal(null);
      setReplyText('');
      toast('success', t('adminUI.replyArchived'));
      await loadAll();
    } catch {
      toast('error', t('adminUI.replyError'));
    }
  };

  // KPI computations
  const activeLicCount = licenses.filter((l) => l.status === 'active').length;
  const expiredLicCount = licenses.filter((l) => l.status === 'expired').length;
  const pendingReqCount = requests.filter((r) => r.status === 'pending' || r.status === 'in_review').length;
  const rejectedReqCount = requests.filter((r) => r.status === 'rejected').length;
  const openAlertsCount = incidents.filter((i) => i.status === 'open' || i.status === 'investigating').length;

  const planChartData = ['SOLO', 'COMMERCE', 'PRO'].map((code) => ({
    plan: code,
    licences: licenses.filter((l) => l.planCode === code).length,
    demandes: requests.filter((r) => r.planCode === code).length,
  }));

  const navGroups: {
    title: string;
    items: { id: AdminTab; label: string; icon: typeof BarChart3; count?: number }[];
  }[] = [
    {
      title: t('adminUI.groupControl'),
      items: [{ id: 'dashboard', label: t('admin.tabDashboard'), icon: BarChart3 }],
    },
    {
      title: t('adminUI.groupLicenses'),
      items: [
        { id: 'requests', label: t('admin.tabRequests'), icon: Inbox, count: pendingReqCount || undefined },
        { id: 'licenses', label: t('admin.tabLicenses'), icon: KeyRound },
        { id: 'users', label: t('admin.tabUsers'), icon: Users },
      ],
    },
    {
      title: t('adminUI.groupCloud'),
      items: [
        { id: 'stores', label: t('admin.tabStores'), icon: Store },
        { id: 'devices', label: t('admin.tabDevices'), icon: Laptop },
        { id: 'abuse', label: t('admin.tabAbuse'), icon: AlertTriangle, count: openAlertsCount || undefined },
      ],
    },
    {
      title: t('adminUI.groupSystem'),
      items: [
        { id: 'messages', label: t('admin.tabMessages'), icon: Mail },
        { id: 'settings', label: t('admin.tabSettings'), icon: Settings },
        { id: 'logs', label: t('admin.tabLogs'), icon: ScrollText },
      ],
    },
  ];

  const activeAdminLabel =
    navGroups.flatMap((g) => g.items).find((i) => i.id === tab)?.label || t('admin.title');

  const q = search.trim().toLowerCase();

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
      <Breadcrumb
        items={[
          { label: t('common.home'), onClick: () => navigate('home') },
          { label: t('nav.admin'), onClick: () => setTab('dashboard') },
          { label: activeAdminLabel },
        ]}
      />
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
        <div>
          <p className="text-xs font-semibold text-[#EA580C] mb-1.5">{t('nav.admin')} · {user?.email}</p>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0B1F3A] dark:text-white">{t('admin.title')}</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t('admin.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('adminUI.refresh')}</span>
          </button>
          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-[#0B1F3A] text-white cursor-pointer shadow-sm"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t('nav.logout')}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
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
                          setSearch('');
                          setStatusFilter('all');
                        }}
                        className={`inline-flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                          active
                            ? 'bg-[#0B1F3A] text-white dark:bg-[#EA580C] shadow-sm'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <Icon className="w-4 h-4 shrink-0" />
                          <span>{item.label}</span>
                        </span>
                        {item.count !== undefined && (
                          <span className={`font-mono text-xs font-semibold tabular-nums ${active ? 'text-white/90' : 'text-[#EA580C]'}`}>
                            {item.count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
          </div>
        </aside>

        <div className="lg:col-span-9 space-y-6">
          {loading ? (
            <div className="p-6 rounded-2xl bg-white dark:bg-[#0D1A2E] border border-slate-200 dark:border-slate-800">
              <SkeletonRows rows={6} />
            </div>
          ) : tab === 'dashboard' ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { label: t('adminUI.dashboardClients'), value: users.length },
                  { label: t('adminUI.dashboardStores'), value: establishments.length },
                  { label: t('adminUI.activeLicenses'), value: activeLicCount },
                  { label: t('adminUI.expiredLicenses'), value: expiredLicCount },
                  { label: t('adminUI.pendingRequests'), value: pendingReqCount },
                  { label: t('adminUI.rejectedRequests'), value: rejectedReqCount },
                  { label: t('adminUI.activeDevices'), value: devices.filter((d) => d.status === 'active').length },
                  { label: t('adminUI.openAlerts'), value: openAlertsCount },
                ].map((k) => (
                  <div
                    key={k.label}
                    className="p-4 rounded-xl bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800"
                  >
                    <p className="text-xs text-slate-500 dark:text-slate-400">{k.label}</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#0B1F3A] dark:text-white">
                      {k.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 p-6 rounded-xl bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800">
                  <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white mb-4">
                    {t('adminUI.planDistribution')}
                  </h2>
                  <div className="h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={planChartData}>
                        <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                        <XAxis dataKey="plan" tick={{ fontSize: 12 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Bar dataKey="licences" name={t('adminUI.licenses')} fill="#0B1F3A" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="demandes" name={t('adminUI.requests')} fill="#EA580C" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                <div className="p-6 rounded-xl bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white mb-2">
                      {t('adminUI.quickActions')}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {t('adminUI.quickActionsDesc')}
                    </p>
                  </div>
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={runAbuseScan}
                      className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold rounded-lg bg-[#EA580C] text-white hover:bg-[#C2410C] cursor-pointer"
                    >
                      <ShieldAlert className="w-4 h-4" />
                      <span>{t('adminUI.scanLimits')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await seedDefaultCatalogIfEmpty();
                        await refreshCatalog();
                        await recordAudit('CATALOG_SEEDED', 'siteSettings', 'general', t('adminUI.catalogSaved'));
                        toast('success', t('adminUI.catalogSaved'));
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-[#0B1F3A] dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Database className="w-4 h-4" />
                      <span>{t('adminUI.seedCatalog')}</span>
                    </button>
                  </div>
                </div>
              </div>
            </>
          ) : tab === 'requests' ? (
            <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder={t('common.search')}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                >
                  <option value="all">{t('adminUI.allStatuses')}</option>
                  <option value="pending">{t('adminUI.pendingStatus')}</option>
                  <option value="key_generated">{t('adminUI.generatedStatus')}</option>
                  <option value="rejected">{t('adminUI.rejectedStatus')}</option>
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                      <th className="px-4 py-3 font-medium">{t('adminUI.tracking')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.requesterEstablishment')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.offer')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.payment')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.status')}</th>
                      <th className="px-4 py-3 font-medium text-right">{t('adminUI.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {requests
                      .filter(
                        (r) =>
                          (statusFilter === 'all' || r.status === statusFilter) &&
                          (!q ||
                            r.trackingNumber.toLowerCase().includes(q) ||
                            r.businessName.toLowerCase().includes(q) ||
                            r.ownerEmail.toLowerCase().includes(q)),
                      )
                      .map((req) => (
                        <tr key={req.id}>
                          <td className="px-4 py-3 font-mono text-xs font-semibold">{req.trackingNumber}</td>
                          <td className="px-4 py-3">
                            <p className="font-medium text-[#0B1F3A] dark:text-white">{req.businessName}</p>
                            <p className="text-xs text-slate-500">{req.ownerName} · {req.ownerEmail}</p>
                            {req.paymentReference && (
                              <p className="text-[11px] font-mono text-slate-400">{t('adminUI.paymentRef')} {req.paymentReference}</p>
                            )}
                          </td>
                          <td className="px-4 py-3">{req.planCode}</td>
                          <td className="px-4 py-3"><StatusLabel status={req.paymentStatus} /></td>
                          <td className="px-4 py-3"><StatusLabel status={req.status} /></td>
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                            {!req.generatedLicenseId && req.status !== 'rejected' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleApproveRequest(req)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>{t('adminUI.approve')}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRejectModal(req)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-rose-300 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  <span>{t('adminUI.reject')}</span>
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    {requests.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                          {t('adminUI.noRequests')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : tab === 'licenses' ? (
            <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800">
                <input
                  type="text"
                  placeholder={t('adminUI.licenseSearch')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full max-w-md px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                      <th className="px-4 py-3 font-medium">{t('adminUI.officialKey')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.holder')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.quotas')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.expiration')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.status')}</th>
                      <th className="px-4 py-3 font-medium text-right">{t('adminUI.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {licenses
                      .filter(
                        (l) =>
                          !q ||
                          l.licenseKey.toLowerCase().includes(q) ||
                          l.ownerEmail.toLowerCase().includes(q) ||
                          (l.businessName || '').toLowerCase().includes(q),
                      )
                      .map((lic) => (
                        <tr key={lic.id}>
                          <td className="px-4 py-3 font-mono text-xs font-bold text-[#0B1F3A] dark:text-white">
                            {lic.licenseKey}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-medium">{lic.businessName || '—'}</p>
                            <p className="text-xs text-slate-500">{lic.ownerEmail} · {lic.planCode}</p>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs tabular-nums">
                            {lic.maxDevices} {t('client.device')} / {lic.maxStores} {t('client.tableEstablishment')}
                          </td>
                          <td className="px-4 py-3 text-xs tabular-nums">{formatDateShort(lic.expiresAt)}</td>
                          <td className="px-4 py-3"><StatusLabel status={lic.status} /></td>
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => downloadLicensePdf(lic)}
                              className="p-1.5 rounded-md border border-slate-300 dark:border-slate-700 cursor-pointer"
                              title={t('client.downloadPdf')}
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleLicenseAction(lic, 'renew')}
                              className="px-2 py-1 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 cursor-pointer"
                            >
                              {t('adminUI.year')}
                            </button>
                            {lic.status === 'active' ? (
                              <button
                                type="button"
                                onClick={() => handleLicenseAction(lic, 'suspend')}
                                className="px-2 py-1 text-xs font-medium rounded-md text-rose-700 dark:text-rose-400 border border-rose-300 cursor-pointer"
                              >
                                {t('admin.suspend')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleLicenseAction(lic, 'reactivate')}
                                className="px-2 py-1 text-xs font-medium rounded-md text-emerald-700 dark:text-emerald-400 border border-emerald-300 cursor-pointer"
                              >
                                {t('admin.reactivate')}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : tab === 'stores' ? (
            <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
                  {t('adminUI.syncedStores')}
                </h2>
                <button
                  type="button"
                  onClick={() => setSyncModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#EA580C] text-white cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t('adminUI.addSyncStore')}</span>
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                      <th className="px-4 py-3 font-medium">{t('adminUI.store')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.uniqueId')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.ownerKey')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.devices')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.connection')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.license')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {establishments.map((st) => (
                      <tr key={st.id}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-[#0B1F3A] dark:text-white">{st.name}</p>
                          <p className="text-xs text-slate-500">{st.address || '—'}</p>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">{st.externalStoreId}</td>
                        <td className="px-4 py-3 text-xs">
                          <p>{st.ownerName || '—'}</p>
                          <p className="font-mono text-slate-500">{st.licenseKey || t('adminUI.notLinked')}</p>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">{st.deviceCount || 0}</td>
                        <td className="px-4 py-3"><StatusLabel status={st.connectionStatus} /></td>
                        <td className="px-4 py-3"><StatusLabel status={st.licenseStatus} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : tab === 'devices' ? (
            <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">{t('adminUI.registeredDevices')}</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                      <th className="px-4 py-3 font-medium">{t('adminUI.devices')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.installationId')}</th>
                      <th className="px-4 py-3 font-medium">{t('client.platform')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.status')}</th>
                      <th className="px-4 py-3 font-medium text-right">{t('adminUI.action')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {devices.map((dev) => (
                      <tr key={dev.id}>
                        <td className="px-4 py-3 font-medium">{dev.deviceName}</td>
                        <td className="px-4 py-3 font-mono text-xs">{dev.installationId}</td>
                        <td className="px-4 py-3 capitalize">{dev.platform}</td>
                        <td className="px-4 py-3"><StatusLabel status={dev.status} /></td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              if (!dev.id) return;
                              const next = dev.status === 'active' ? 'deactivated' : 'active';
                              await updateDevice(dev.id, { status: next });
                              toast('success', `${t('adminUI.devices')} ${next === 'active' ? t('adminUI.activate').toLowerCase() : t('adminUI.deactivate').toLowerCase()}.`);
                              await loadAll();
                            }}
                            className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 cursor-pointer"
                          >
                            {dev.status === 'active' ? t('adminUI.deactivate') : t('adminUI.activate')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : tab === 'abuse' ? (
            <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
                  {t('adminUI.abuseDetection')}
                </h2>
                <button
                  type="button"
                  onClick={runAbuseScan}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#EA580C] text-white cursor-pointer"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>{t('adminUI.runCheck')}</span>
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {incidents.length === 0 ? (
                  <p className="p-8 text-center text-sm text-slate-500">{t('adminUI.noIncidents')}</p>
                ) : (
                  incidents.map((inc) => (
                    <div key={inc.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-xs">
                          <StatusLabel status={inc.severity} />
                          <span>·</span>
                          <span className="font-mono font-semibold">{inc.licenseKey}</span>
                          <span>·</span>
                          <StatusLabel status={inc.status} />
                        </div>
                        <p className="text-sm font-medium text-[#0B1F3A] dark:text-white">{inc.details}</p>
                        <p className="text-xs text-slate-500">
                          {inc.ownerName} · {formatDateShort(inc.detectedAt)}
                        </p>
                      </div>
                      {inc.status !== 'resolved' && (
                        <button
                          type="button"
                          onClick={() => setResolveModal(inc)}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer whitespace-nowrap"
                        >
                          {t('adminUI.resolve')}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : tab === 'users' ? (
            <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">{t('adminUI.accounts')}</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                      <th className="px-4 py-3 font-medium">{t('adminUI.name')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.email')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.role')}</th>
                      <th className="px-4 py-3 font-medium">{t('adminUI.status')}</th>
                      <th className="px-4 py-3 font-medium text-right">{t('adminUI.action')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {users.map((u) => (
                      <tr key={u.uid}>
                        <td className="px-4 py-3 font-medium">{u.fullName}</td>
                        <td className="px-4 py-3 text-xs">{u.email}</td>
                        <td className="px-4 py-3 capitalize">{u.role}</td>
                        <td className="px-4 py-3"><StatusLabel status={u.status} /></td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              const next = u.status === 'active' ? 'suspended' : 'active';
                              await updateUserAdmin(u.uid, { status: next });
                              toast('success', t('adminUI.accountUpdated'));
                              await loadAll();
                            }}
                            className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 cursor-pointer"
                          >
                            {u.status === 'active' ? t('admin.suspend') : t('admin.reactivate')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : tab === 'messages' ? (
            <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
              {messages.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">{t('adminUI.noMessages')}</p>
              ) : (
                messages.map((m) => (
                  <div key={m.id} className="p-5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#0B1F3A] dark:text-white">{m.subject}</p>
                        <p className="text-xs text-slate-500">
                          {m.fullName} · {m.email} · {m.requestType} · {formatDateShort(m.createdAt)}
                        </p>
                      </div>
                      <StatusLabel status={m.status} />
                    </div>
                    <p className="text-sm text-slate-700 dark:text-slate-300">{m.message}</p>
                    {m.adminReply && (
                      <p className="text-xs text-emerald-700 dark:text-emerald-400">{t('adminUI.replySent')} {m.adminReply}</p>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setReplyModal(m);
                        setReplyText(m.adminReply || '');
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer"
                    >
                      {t('adminUI.replyEmail')}
                    </button>
                  </div>
                ))
              )}
            </div>
          ) : tab === 'settings' ? (
            <div className="space-y-6">
              {/* Plans Config */}
              <div className="p-0 sm:p-6 rounded-none sm:rounded-xl bg-transparent sm:bg-white sm:dark:bg-[#0E1C30] border-0 sm:border border-slate-200 dark:border-slate-800 space-y-4">
                <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">{t('adminUI.plansSettings')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {editPlans.map((plan, idx) => (
                    <div key={plan.id} className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 space-y-3">
                      <p className="font-bold text-sm">{plan.name}</p>
                      <div>
                        <label className="text-[11px] text-slate-500">{t('adminUI.annualPrice')}</label>
                        <input
                          type="number"
                          value={plan.priceAr}
                          onChange={(e) => {
                            const next = [...editPlans];
                            next[idx] = { ...plan, priceAr: Number(e.target.value) || 0 };
                            setEditPlans(next);
                          }}
                          className="w-full px-2.5 py-1.5 text-sm font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[11px] text-slate-500">{t('adminUI.maxDevices')}</label>
                          <input
                            type="number"
                            value={plan.maxDevices}
                            onChange={(e) => {
                              const next = [...editPlans];
                              next[idx] = { ...plan, maxDevices: Math.max(1, Number(e.target.value) || 1) };
                              setEditPlans(next);
                            }}
                            className="w-full px-2 py-1 text-sm font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-slate-500">{t('adminUI.maxStores')}</label>
                          <input
                            type="number"
                            value={plan.maxStores}
                            onChange={(e) => {
                              const next = [...editPlans];
                              next[idx] = { ...plan, maxStores: Math.max(1, Number(e.target.value) || 1) };
                              setEditPlans(next);
                            }}
                            className="w-full px-2 py-1 text-sm font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await savePlan(plan);
                          await refreshCatalog();
                          toast('success', t('adminUI.planSaved').replace('{plan}', plan.name));
                        }}
                        className="w-full py-1.5 text-xs font-semibold rounded bg-[#0B1F3A] text-white cursor-pointer"
                      >
                        {t('adminUI.save')}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Releases Config */}
              <div className="p-0 sm:p-6 rounded-none sm:rounded-xl bg-transparent sm:bg-white sm:dark:bg-[#0E1C30] border-0 sm:border border-slate-200 dark:border-slate-800 space-y-4">
                <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">{t('adminUI.releaseSettings')}</h2>
                <div className="space-y-4">
                  {editReleases.map((rel, idx) => (
                    <div key={rel.id} className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-2">
                        <label className="text-[11px] text-slate-500 uppercase">{rel.platform} version</label>
                        <input
                          type="text"
                          value={rel.version}
                          onChange={(e) => {
                            const next = [...editReleases];
                            next[idx] = { ...rel, version: e.target.value };
                            setEditReleases(next);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="text-[11px] text-slate-500">{t('adminUI.size')}</label>
                        <input
                          type="text"
                          value={rel.fileSize}
                          onChange={(e) => {
                            const next = [...editReleases];
                            next[idx] = { ...rel, fileSize: e.target.value };
                            setEditReleases(next);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                        />
                      </div>
                      <div className="sm:col-span-6">
                        <label className="text-[11px] text-slate-500">{t('adminUI.secureUrl')}</label>
                        <input
                          type="text"
                          value={rel.downloadUrl}
                          onChange={(e) => {
                            const next = [...editReleases];
                            next[idx] = { ...rel, downloadUrl: e.target.value };
                            setEditReleases(next);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await saveRelease(rel);
                          await refreshCatalog();
                          toast('success', t('adminUI.releaseUpdated').replace('{platform}', rel.platform));
                        }}
                        className="sm:col-span-2 py-1.5 text-xs font-semibold rounded bg-[#EA580C] text-white cursor-pointer"
                      >
                        {t('adminUI.saveChanges')}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Site Settings */}
              <div className="p-0 sm:p-6 rounded-none sm:rounded-xl bg-transparent sm:bg-white sm:dark:bg-[#0E1C30] border-0 sm:border border-slate-200 dark:border-slate-800 space-y-4">
                <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">{t('adminUI.generalSettings')}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <input
                    type="email"
                    placeholder={t('adminUI.supportEmail')}
                    value={editSettings.supportEmail}
                    onChange={(e) => setEditSettings({ ...editSettings, supportEmail: e.target.value })}
                    className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                  />
                  <input
                    type="text"
                    placeholder={t('adminUI.phone')}
                    value={editSettings.phone || ''}
                    onChange={(e) => setEditSettings({ ...editSettings, phone: e.target.value })}
                    className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                  />
                  <input
                    type="text"
                    placeholder={t('adminUI.whatsappLink')}
                    value={editSettings.whatsappUrl || ''}
                    onChange={(e) => setEditSettings({ ...editSettings, whatsappUrl: e.target.value })}
                    className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                  />
                  <input
                    type="text"
                    placeholder={t('adminUI.facebookLink')}
                    value={editSettings.facebookUrl || ''}
                    onChange={(e) => setEditSettings({ ...editSettings, facebookUrl: e.target.value })}
                    className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await saveSiteSettings(editSettings);
                    await refreshCatalog();
                    toast('success', t('adminUI.settingsSaved'));
                  }}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0B1F3A] text-white cursor-pointer"
                >
                  {t('adminUI.saveSettings')}
                </button>
              </div>

              {/* FAQ Manager */}
              <div className="p-0 sm:p-6 rounded-none sm:rounded-xl bg-transparent sm:bg-white sm:dark:bg-[#0E1C30] border-0 sm:border border-slate-200 dark:border-slate-800 space-y-4">
                <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">{t('adminUI.faqManager')}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    type="text"
                    placeholder={t('adminUI.questionFr')}
                    value={newFaq.questionFr}
                    onChange={(e) => setNewFaq({ ...newFaq, questionFr: e.target.value })}
                    className="sm:col-span-5 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                  />
                  <input
                    type="text"
                    placeholder={t('adminUI.answerFr')}
                    value={newFaq.answerFr}
                    onChange={(e) => setNewFaq({ ...newFaq, answerFr: e.target.value })}
                    className="sm:col-span-5 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newFaq.questionFr.trim() || !newFaq.answerFr.trim()) return;
                      const item: FaqItem = {
                        id: `faq-${Date.now().toString(36)}`,
                        category: newFaq.category,
                        questionFr: newFaq.questionFr.trim(),
                        answerFr: newFaq.answerFr.trim(),
                        order: faqs.length + 1,
                        active: true,
                      };
                      await saveFaq(item);
                      await refreshCatalog();
                      setNewFaq({ category: 'Licences', questionFr: '', answerFr: '' });
                      toast('success', t('adminUI.faqAdded'));
                    }}
                    className="sm:col-span-2 py-2 text-xs font-semibold rounded-lg bg-[#EA580C] text-white cursor-pointer"
                  >
                    {t('adminUI.add')}
                  </button>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {faqs.map((f) => (
                    <div key={f.id} className="py-2.5 flex items-center justify-between gap-3">
                      <span className="font-medium truncate">{f.questionFr}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await removeFaq(f.id);
                          await refreshCatalog();
                          toast('info', t('adminUI.faqDeleted'));
                        }}
                        className="text-rose-600 cursor-pointer shrink-0"
                        aria-label={t('adminUI.deleteFaq')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-sm">
                  {t('adminUI.auditJournal')}
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto text-xs">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="p-3.5 space-y-0.5">
                      <div className="flex justify-between">
                        <span className="font-mono font-semibold text-[#EA580C]">{log.action}</span>
                        <span className="text-slate-400 tabular-nums">{formatDateShort(log.createdAt)}</span>
                      </div>
                      <p className="text-slate-700 dark:text-slate-300">{log.summary}</p>
                    </div>
                  ))}
                </div>
              </div>
              <div className="bg-white dark:bg-[#0E1C30] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-sm">
                  {t('adminUI.emailJournal')}
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto text-xs">
                  {emailLogs.map((em) => (
                    <div key={em.id} className="p-3.5 space-y-0.5">
                      <div className="flex justify-between">
                        <span className="font-medium truncate">{em.to}</span>
                        <StatusLabel status={em.status} />
                      </div>
                      <p className="text-slate-500">{em.subject} · {em.deliveryMode}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Reject Request Modal */}
      <Modal open={Boolean(rejectModal)} title={t('adminUI.rejectModal')} onClose={() => setRejectModal(null)}>
        <form onSubmit={handleRejectRequest} className="space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Demande {rejectModal?.trackingNumber} — {rejectModal?.businessName}
          </p>
          <textarea
            required
            rows={4}
            placeholder={t('adminUI.reasonPlaceholder')}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRejectModal(null)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer">
              {t('common.cancel')}
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-700 text-white cursor-pointer">
              {t('adminUI.confirmRejection')}
            </button>
          </div>
        </form>
      </Modal>

      {/* Reply Contact Modal */}
      <Modal open={Boolean(replyModal)} title={t('adminUI.replyModal')} onClose={() => setReplyModal(null)}>
        <form onSubmit={handleReplyMessage} className="space-y-4">
          <p className="text-xs text-slate-500">{t('adminUI.recipient')} {replyModal?.email}</p>
          <textarea
            required
            rows={5}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder={t('adminUI.replyPlaceholder')}
            className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReplyModal(null)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer">
              {t('common.cancel')}
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#EA580C] text-white cursor-pointer">
              {t('adminUI.sendReply')}
            </button>
          </div>
        </form>
      </Modal>

      {/* Resolve Abuse Incident Modal */}
      <Modal open={Boolean(resolveModal)} title={t('adminUI.resolveModal')} onClose={() => setResolveModal(null)}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!resolveModal?.id) return;
            await updateAbuseIncident(resolveModal.id, {
              status: 'resolved',
              resolutionNote: resolveNote.trim(),
            });
            await recordAudit('INCIDENT_RESOLVED', 'abuseIncidents', resolveModal.id, `Incident ${resolveModal.licenseKey} résolu.`);
            setResolveModal(null);
            setResolveNote('');
            toast('success', t('adminUI.incidentResolved'));
            await loadAll();
          }}
          className="space-y-4"
        >
          <p className="text-xs text-slate-600 dark:text-slate-300">{resolveModal?.details}</p>
          <textarea
            required
            rows={3}
            placeholder={t('adminUI.resolutionPlaceholder')}
            value={resolveNote}
            onChange={(e) => setResolveNote(e.target.value)}
            className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setResolveModal(null)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer">
              {t('common.cancel')}
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 text-white cursor-pointer">
              {t('adminUI.markResolved')}
            </button>
          </div>
        </form>
      </Modal>

      {/* Sync Establishment Modal */}
      <Modal open={syncModalOpen} title={t('adminUI.syncModal')} onClose={() => setSyncModalOpen(false)}>
        <form onSubmit={handleSyncEstablishment} className="space-y-3.5">
          <input
            type="text"
            required
            placeholder={t('adminUI.storeIdPlaceholder')}
            value={syncForm.externalStoreId}
            onChange={(e) => setSyncForm({ ...syncForm, externalStoreId: e.target.value })}
            className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
          />
          <input
            type="text"
            required
            placeholder={t('adminUI.storeNamePlaceholder')}
            value={syncForm.name}
            onChange={(e) => setSyncForm({ ...syncForm, name: e.target.value })}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
          />
          <input
            type="text"
            placeholder={t('adminUI.addressPlaceholder')}
            value={syncForm.address}
            onChange={(e) => setSyncForm({ ...syncForm, address: e.target.value })}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
          />
          <input
            type="text"
            placeholder={t('adminUI.licenseKeyPlaceholder')}
            value={syncForm.licenseKey}
            onChange={(e) => setSyncForm({ ...syncForm, licenseKey: e.target.value })}
            className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091526]"
          />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSyncModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer">
              {t('common.cancel')}
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#EA580C] text-white cursor-pointer">
              {t('adminUI.sync')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

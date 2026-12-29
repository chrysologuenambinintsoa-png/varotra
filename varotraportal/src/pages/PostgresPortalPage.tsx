import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  Globe,
  Inbox,
  KeyRound,
  Laptop,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Search,
  ScrollText,
  Settings,
  Store,
  Sun,
  Users,
} from 'lucide-react';
import { auth as firebaseAuth, googleProvider, signInWithPopup, signOut as signOutFirebase } from '../lib/firebase';
import { useApp } from '../contexts/AppContext';
import { readPortalGateToken } from '../components/TurnstileGate';
import { VarotraLogo } from '../components/VarotraLogo';
import { PortalDropdown } from '../components/PortalDropdown';
import { PortalLoadingSkeleton } from '../components/PortalLoadingSkeleton';
import { API_BASE } from '../lib/apiBase';
import { listenForForegroundPush, registerBrowserPush, revokeBrowserPush } from '../lib/push';

const AUTH_STORAGE_KEY = 'varotra.portal.session';
const ADMIN_LAST_ACTIVITY_KEY = 'varotra.portal.admin.lastActivity';
const ADMIN_IDLE_MS = 30 * 60 * 1000;
const API_TIMEOUT_MS = 20_000;
type DevPreviewRole = 'client' | 'admin';
type PortalTab = 'overview' | 'request' | 'requests' | 'licenses' | 'stores' | 'devices' | 'users' | 'abuse' | 'billing' | 'support' | 'profile' | 'messages' | 'settings' | 'logs';

const PORTAL_TAB_STORAGE_KEY = 'varotra.portal.tab';
const PORTAL_TABS: PortalTab[] = [
  'overview', 'request', 'requests', 'licenses', 'stores', 'devices', 'users',
  'abuse', 'billing', 'support', 'profile', 'messages', 'settings', 'logs',
];
const ADMIN_PORTAL_TABS: PortalTab[] = [
  'overview', 'requests', 'licenses', 'stores', 'devices', 'users', 'abuse',
  'profile', 'messages', 'settings', 'logs',
];
const CLIENT_PORTAL_TABS: PortalTab[] = [
  'overview', 'request', 'requests', 'licenses', 'stores', 'billing', 'support', 'profile',
];

function isStrongPassword(password: string): boolean {
  return password.length >= 8
    && /[a-z]/.test(password)
    && /[A-Z]/.test(password)
    && /\d/.test(password);
}

function readStoredPortalTab(): PortalTab {
  const savedTab = sessionStorage.getItem(PORTAL_TAB_STORAGE_KEY);
  return PORTAL_TABS.find((tab) => tab === savedTab) || 'overview';
}

function readStoredPortalTabForRole(isAdmin: boolean): PortalTab {
  const savedTab = readStoredPortalTab();
  const allowedTabs = isAdmin ? ADMIN_PORTAL_TABS : CLIENT_PORTAL_TABS;
  return allowedTabs.includes(savedTab) ? savedTab : 'overview';
}

interface PortalHeaderNotification {
  id: string;
  title: string;
  detail: string;
  tab: PortalTab;
  readAt?: string | null;
}

interface PortalNotificationRecord {
  id: string;
  kind: string;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  createdAt: string;
  readAt: string | null;
}

interface AdminSearchResult {
  id: string;
  label: string;
  detail: string;
  tab: 'users' | 'stores' | 'requests';
}

interface PortalPlan {
  code: string;
  name: string;
  price: number;
  currency: string;
  maxStores: number;
  maxDevices: number | null;
  maxRegisters: number;
}

interface PortalFaq {
  id: string;
  questionFr: string;
  answerFr: string;
  questionEn: string;
  answerEn: string;
  questionMg: string;
  answerMg: string;
  category: string;
  sortOrder: number;
}

interface PortalRequest {
  id: string;
  reference: string;
  planCode: string;
  contactName: string;
  email: string;
  phone: string | null;
  address: string;
  storeName: string;
  businessActivity: string;
  nif: string;
  stat: string;
  requestedDevices: number;
  deviceInfo: string;
  paymentMethod: string;
  paymentReference: string;
  paymentStatus: string;
  declaredStores: Array<{ name: string; address: string; phone: string }>;
  status: string;
  decisionNote: string | null;
  storeId: string | null;
  createdAt: string;
  downloadAvailable: boolean;
}

interface PortalUser {
  id: string;
  email: string;
  full_name: string;
  account_type: string;
  is_active: boolean;
  store_count?: number;
}

interface PortalProfile {
  fullName: string;
  email: string;
  phone: string;
  companyName: string;
  taxIdentifier: string;
  statisticalIdentifier: string;
  preferredLanguage: 'fr' | 'mg' | 'en';
  twoFactorPreference: boolean;
  avatarFileId: string | null;
  licenseNotifications: boolean;
  supportNotifications: boolean;
}

interface PortalTicket {
  id: string;
  subject: string;
  category: string;
  message: string;
  status: string;
  adminReply: string | null;
  createdAt: string;
  ownerName?: string;
  ownerEmail?: string;
}

interface AdminStore {
  id: string;
  storeCode: string;
  name: string;
  ownerName: string;
  ownerEmail: string;
  status: string;
  planCode: string | null;
  licenseStatus: string | null;
  activeDevices: number;
  maxDevices: number | null;
  createdAt: string;
}

interface AdminDevice {
  id: string;
  storeId: string;
  storeName: string;
  ownerName: string;
  ownerEmail: string;
  platform: string;
  deviceName: string;
  status: string;
  enrolledAt: string;
  lastSeenAt: string | null;
}

interface AdminAlert {
  ownerEmail: string;
  planName: string;
  quota: string;
  observed: number;
  allowed: number;
  detectedAt: string;
}

interface TokenPair {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at_ms?: number;
}

class PortalApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function readStoredTokens(): TokenPair | null {
  try {
    const storedTokens = localStorage.getItem(AUTH_STORAGE_KEY);
    const raw = storedTokens || sessionStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as TokenPair;
    if (!value.access_token || !value.refresh_token) return null;
    if (!storedTokens) localStorage.setItem(AUTH_STORAGE_KEY, raw);
    sessionStorage.removeItem(AUTH_STORAGE_KEY);
    return value;
  } catch {
    return null;
  }
}

function storeTokens(tokens: TokenPair) {
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(tokens));
  sessionStorage.removeItem(AUTH_STORAGE_KEY);
}

function clearStoredTokens() {
  localStorage.removeItem(AUTH_STORAGE_KEY);
  sessionStorage.removeItem(AUTH_STORAGE_KEY);
}

function formatPrice(price: number, currency: string): string {
  return `${new Intl.NumberFormat('fr-FR').format(price)} ${currency}`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(date);
}

function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function matchesPortalSearch(query: string, values: Array<string | null | undefined>): boolean {
  const normalizedQuery = query.trim().toLocaleLowerCase('fr');
  if (!normalizedQuery) return false;
  const compactQuery = normalizedQuery.replace(/[^a-z0-9]/g, '');
  return values.some((value) => {
    if (!value) return false;
    const normalizedValue = value.toLocaleLowerCase('fr');
    return normalizedValue.includes(normalizedQuery)
      || (compactQuery.length >= 4 && normalizedValue.replace(/[^a-z0-9]/g, '').includes(compactQuery));
  });
}

function licenseTokenFromFile(value: unknown): string {
  if (!value || typeof value !== 'object') throw new Error('Fichier de licence invalide.');
  const data = value as { payloadB64?: unknown; signature?: unknown };
  if (typeof data.payloadB64 !== 'string' || typeof data.signature !== 'string') {
    throw new Error('Fichier de licence incomplet.');
  }
  return `${data.payloadB64}.${data.signature}`;
}

export function PostgresPortalPage() {
  const { route, selectedPlan: requestedPlan, navigate, siteSettings, t, theme, toggleTheme, lang, setLang } = useApp();
  const [mode, setMode] = useState<'login' | 'register' | 'verify' | 'forgot' | 'reset_password' | 'password_change'>(
    () => {
      const portalMode = new URLSearchParams(window.location.search).get('portal');
      if (portalMode === 'register') return 'register';
      if (portalMode === 'password-reset') return 'reset_password';
      if (portalMode === 'password-change') return 'password_change';
      return 'login';
    },
  );
  const [busy, setBusy] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tokens, setTokens] = useState<TokenPair | null>(null);
  const [user, setUser] = useState<PortalUser | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(() => Boolean(readStoredTokens()));
  const [sessionRestoring, setSessionRestoring] = useState(() => Boolean(readStoredTokens()));
  const [sessionRestoreFailed, setSessionRestoreFailed] = useState(false);
  const [challenge, setChallenge] = useState<{
    challenge_id: string;
    challenge_token: string;
    expires_at?: string;
    resend_after_seconds?: number;
  } | null>(null);
  const [expirySec, setExpirySec] = useState(300);
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  const [emailAvailability, setEmailAvailability] = useState<'idle' | 'checking' | 'available' | 'used'>('idle');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [resetToken, setResetToken] = useState(() => new URLSearchParams(window.location.search).get('token') || '');
  const [plans, setPlans] = useState<PortalPlan[]>([]);
  const [requests, setRequests] = useState<PortalRequest[]>([]);
  const [profile, setProfile] = useState<PortalProfile | null>(null);
  const [tickets, setTickets] = useState<PortalTicket[]>([]);
  const [portalNotifications, setPortalNotifications] = useState<PortalNotificationRecord[]>([]);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState('');
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [faqs, setFaqs] = useState<PortalFaq[]>([]);
  const [cmsSettings, setCmsSettings] = useState<Record<string, unknown>>({});
  const [newFaq, setNewFaq] = useState({
    questionFr: '',
    answerFr: '',
    questionEn: '',
    answerEn: '',
    questionMg: '',
    answerMg: '',
    category: 'Licences',
  });
  const [users, setUsers] = useState<PortalUser[]>([]);
  const [stores, setStores] = useState<AdminStore[]>([]);
  const [devices, setDevices] = useState<AdminDevice[]>([]);
  const [alerts, setAlerts] = useState<AdminAlert[]>([]);
  const [selectedPlan, setSelectedPlan] = useState('');
  const [storeName, setStoreName] = useState('');
  const [address, setAddress] = useState('');
  const [requestPhone, setRequestPhone] = useState('');
  const [businessActivity, setBusinessActivity] = useState('Commerce général');
  const [nif, setNif] = useState('');
  const [stat, setStat] = useState('');
  const [requestedDevices, setRequestedDevices] = useState(1);
  const [deviceInfo, setDeviceInfo] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('MVola');
  const [paymentReference, setPaymentReference] = useState('');
  const [declaredStores, setDeclaredStores] = useState([{ name: '', address: '', phone: '' }]);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketCategory, setTicketCategory] = useState('Activation et clé');
  const [ticketMessage, setTicketMessage] = useState('');
  const [profileForm, setProfileForm] = useState<PortalProfile | null>(null);
  const [profileAvatarUrl, setProfileAvatarUrl] = useState<string | null>(null);
  const [profileAvatarError, setProfileAvatarError] = useState('');
  const [profileLoadError, setProfileLoadError] = useState('');
  const [profileLoading, setProfileLoading] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [deactivateDialogOpen, setDeactivateDialogOpen] = useState(false);
  const [deactivateConfirmationEmail, setDeactivateConfirmationEmail] = useState('');
  const [activeTab, setActiveTab] = useState<PortalTab>(readStoredPortalTab);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [requestSearch, setRequestSearch] = useState('');
  const [requestStatus, setRequestStatus] = useState('all');
  const [adminSearch, setAdminSearch] = useState('');
  const [copiedReference, setCopiedReference] = useState('');
  const tokensRef = useRef<TokenPair | null>(null);
  const lastAdminActivity = useRef<number | null>(null);
  const sessionRestoreStarted = useRef(false);
  tokensRef.current = tokens;

  useEffect(() => {
    sessionStorage.setItem(PORTAL_TAB_STORAGE_KEY, activeTab);
  }, [activeTab]);

  useEffect(() => {
    setPasswordVisible(false);
    setConfirmPasswordVisible(false);
    setConfirmPassword('');
  }, [mode]);

  useEffect(() => {
    if (!authLoading) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [authLoading]);

  useEffect(() => {
    if (mode !== 'verify') return;
    const timer = window.setInterval(() => {
      setExpirySec((seconds) => Math.max(0, seconds - 1));
      setResendCooldownSec((seconds) => Math.max(0, seconds - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [mode]);

  useEffect(() => {
    const fileId = profile?.avatarFileId;
    const accessToken = tokens?.access_token;
    let disposed = false;
    let objectUrl: string | null = null;
    setProfileAvatarUrl(null);
    setProfileAvatarError('');
    if (!fileId || !accessToken) return;

    const loadAvatar = async () => {
      try {
        const response = await fetch(`${API_BASE}/v1/files/${encodeURIComponent(fileId)}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!response.ok) {
          throw new Error(`Impossible de charger la photo (${response.status}).`);
        }
        const image = await response.blob();
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type)) {
          throw new Error('Le fichier de photo reçu n’est pas une image autorisée.');
        }
        objectUrl = URL.createObjectURL(image);
        if (disposed) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        setProfileAvatarUrl(objectUrl);
      } catch (cause) {
        if (!disposed) setProfileAvatarError(cause instanceof Error ? cause.message : 'La photo de profil est indisponible.');
      }
    };
    void loadAvatar();
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [profile?.avatarFileId, tokens?.access_token]);

  const callApi = useCallback(async <T,>(
    path: string,
    options: { method?: string; body?: unknown; token?: string | null; auth?: boolean } = {},
  ): Promise<T> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const gateToken = readPortalGateToken();
    if (gateToken) headers['X-Portal-Gate-Token'] = gateToken;
    if (options.auth !== false && options.token) headers.Authorization = `Bearer ${options.token}`;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), API_TIMEOUT_MS);
    let response: Response;
    try {
      try {
        response = await fetch(`${API_BASE}/v1${path}`, {
          method: options.method || 'GET',
          headers,
          ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted) {
          throw new PortalApiError(0, 'Le serveur Varotra ne répond pas. Vérifiez votre connexion puis réessayez.');
        }
        throw new PortalApiError(0, 'Nous ne parvenons pas à joindre les services Varotra pour le moment. Vérifiez votre connexion Internet, puis réessayez.');
      }
      if (!response.ok) {
        let message = response.status >= 500 ? t('portal.serverError') : t('portal.requestFailed');
        if (response.status < 500) {
          try {
            const body = await response.json() as { error?: string; message?: string };
            message = body.error || body.message || message;
          } catch {
            if (controller.signal.aborted) {
              throw new PortalApiError(0, 'Le serveur Varotra ne répond pas. Vérifiez votre connexion puis réessayez.');
            }
          }
        }
        throw new PortalApiError(response.status, message);
      }
      if (response.status === 204) return undefined as T;
      return await response.json() as T;
    } catch (cause) {
      if (controller.signal.aborted) {
        throw new PortalApiError(0, 'Le serveur Varotra ne répond pas. Vérifiez votre connexion puis réessayez.');
      }
      throw cause;
    } finally {
      window.clearTimeout(timeoutId);
    }
  }, [t]);

  useEffect(() => {
    if (mode !== 'register' || !email.trim() || !email.includes('@')) {
      setEmailAvailability('idle');
      return;
    }
    setEmailAvailability('checking');
    const timer = window.setTimeout(() => {
      void callApi<{ available: boolean }>(`/auth/email-availability?email=${encodeURIComponent(email.trim())}`, { auth: false })
        .then((result) => setEmailAvailability(result.available ? 'available' : 'used'))
        .catch(() => setEmailAvailability('idle'));
    }, 500);
    return () => window.clearTimeout(timer);
  }, [callApi, email, mode]);

  const loadClientData = useCallback(async (token: string) => {
    setLoading(true);
    setError('');
    try {
      const [planList, requestList, profileData, ticketList, faqList] = await Promise.all([
        callApi<PortalPlan[]>('/portal/plans', { auth: false }),
        callApi<PortalRequest[]>('/portal/license-requests', { token }),
        callApi<PortalProfile>('/portal/profile', { token }),
        callApi<PortalTicket[]>('/portal/tickets', { token }),
        callApi<PortalFaq[]>('/portal/faqs', { token }),
      ]);
      setPlans(planList);
      setRequests(requestList);
      setProfile(profileData);
      setProfileForm(profileData);
      setProfileLoadError('');
      setTickets(ticketList);
      setFaqs(faqList);
      const selected = requestedPlan === 'SOLO' ? 'standard-2026' : requestedPlan === 'COMMERCE' ? 'pro-2026' : requestedPlan === 'PRO' ? 'multi-2026' : '';
      setSelectedPlan((current) => current || selected || planList[0]?.code || '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('client.loadError'));
    } finally {
      setLoading(false);
    }
  }, [callApi, requestedPlan, t]);

  const loadAccountProfile = useCallback(async (token: string) => {
    setProfileLoading(true);
    setProfileLoadError('');
    try {
      const profileData = await callApi<PortalProfile>('/portal/profile', { token });
      setProfile(profileData);
      setProfileForm(profileData);
    } catch (cause) {
      setProfileLoadError(cause instanceof Error ? cause.message : t('client.profileError'));
    } finally {
      setProfileLoading(false);
    }
  }, [callApi, t]);

  const loadAdminData = useCallback(async (token: string) => {
    setLoading(true);
    setError('');
    try {
      const [requestList, userList, storeList, deviceList, alertList, ticketList, auditList, settings, faqList] = await Promise.all([
        callApi<PortalRequest[]>('/portal/admin/license-requests', { token }),
        callApi<PortalUser[]>('/portal/admin/users', { token }),
        callApi<AdminStore[]>('/portal/admin/stores', { token }),
        callApi<AdminDevice[]>('/portal/admin/devices', { token }),
        callApi<AdminAlert[]>('/portal/admin/alerts', { token }),
        callApi<PortalTicket[]>('/portal/admin/tickets', { token }),
        callApi<Array<Record<string, unknown>>>('/portal/admin/audit-logs', { token }),
        callApi<Record<string, unknown>>('/portal/admin/settings', { token }),
        callApi<PortalFaq[]>('/portal/admin/faqs', { token }),
      ]);
      setRequests(requestList);
      setUsers(userList);
      setStores(storeList);
      setDevices(deviceList);
      setAlerts(alertList);
      setTickets(ticketList);
      setAuditLogs(auditList);
      setCmsSettings(settings);
      setFaqs(faqList);
      setIsAdmin(true);
      void loadAccountProfile(token);
    } catch (cause) {
      if (cause instanceof PortalApiError && cause.status === 403) {
        setIsAdmin(false);
        await loadClientData(token);
      } else {
        setError(cause instanceof Error ? cause.message : t('adminUI.loadingError'));
      }
    } finally {
      setLoading(false);
    }
  }, [callApi, loadAccountProfile, loadClientData, t]);

  const loadPortalNotifications = useCallback(async (token: string) => {
    const records = await callApi<PortalNotificationRecord[]>('/portal/notifications', { token });
    setPortalNotifications(records);
  }, [callApi]);

  useEffect(() => {
    const token = tokens?.access_token;
    if (!token) {
      setPortalNotifications([]);
      return;
    }
    let active = true;
    const refresh = () => {
      void loadPortalNotifications(token).catch((cause) => {
        if (active) console.error('Impossible de charger les notifications du portail :', cause);
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [loadPortalNotifications, tokens?.access_token]);

  useEffect(() => {
    if (!tokens || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void listenForForegroundPush((title, body) => {
      try {
        new Notification(title, { body, icon: '/brand/Varotra_icone.svg' });
      } catch (cause) {
        console.error('Impossible d’afficher la notification navigateur :', cause);
      }
    }).then((stop) => {
      if (active) unsubscribe = stop;
      else stop();
    }).catch((cause) => console.error('Impossible d’écouter les notifications Firebase :', cause));
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [tokens?.access_token]);

  const enablePortalPush = async () => {
    if (!tokens) return;
    setPushBusy(true);
    setPushError('');
    try {
      const token = await registerBrowserPush();
      await callApi<void>('/portal/push-token', {
        method: 'POST',
        token: tokens.access_token,
        body: { token },
      });
    } catch (cause) {
      setPushError(cause instanceof Error ? cause.message : 'Impossible d’activer les notifications.');
    } finally {
      setPushBusy(false);
    }
  };

  const markPortalNotificationRead = async (id: string) => {
    if (!tokens) return;
    try {
      await callApi<void>(`/portal/notifications/${encodeURIComponent(id)}/read`, {
        method: 'POST',
        token: tokens.access_token,
      });
      setPortalNotifications((current) => current.map((item) =>
        item.id === id ? { ...item, readAt: item.readAt || new Date().toISOString() } : item));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de marquer la notification comme lue.');
    }
  };

  const markAllPortalNotificationsRead = async () => {
    if (!tokens) return;
    try {
      await callApi<void>('/portal/notifications/read-all', {
        method: 'POST',
        token: tokens.access_token,
      });
      const readAt = new Date().toISOString();
      setPortalNotifications((current) => current.map((item) => ({ ...item, readAt: item.readAt || readAt })));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de marquer les notifications comme lues.');
    }
  };

  const establishSession = useCallback(async (pair: TokenPair) => {
    setLoading(true);
    setSessionRestoring(true);
    try {
      const activePair = pair.expires_at_ms && pair.expires_at_ms > Date.now() + 60_000
        ? pair
        : await callApi<TokenPair>('/auth/refresh', {
          method: 'POST',
          auth: false,
          body: { refresh_token: pair.refresh_token },
        }).then((refreshed) => ({ ...refreshed, expires_at_ms: Date.now() + refreshed.expires_in * 1000 }));
      storeTokens(activePair);
      setTokens(activePair);
      const account = await callApi<PortalUser>('/auth/me', { token: activePair.access_token });
      setUser(account);
      try {
        const adminRequests = await callApi<PortalRequest[]>('/portal/admin/license-requests', { token: activePair.access_token });
        setRequests(adminRequests);
        setIsAdmin(true);
        setActiveTab(readStoredPortalTabForRole(true));
        storeTokens(activePair);
        await loadAdminData(activePair.access_token);
        navigate('admin');
      } catch (cause) {
        if (cause instanceof PortalApiError && cause.status === 403) {
          setIsAdmin(false);
          setActiveTab(readStoredPortalTabForRole(false));
          storeTokens(activePair);
          await loadClientData(activePair.access_token);
          navigate('client');
        } else {
          throw cause;
        }
      }
    } finally {
      setLoading(false);
      setSessionRestoring(false);
    }
  }, [callApi, loadAdminData, loadClientData, navigate]);

  const restoreSession = useCallback(async (pair: TokenPair) => {
    setSessionRestoreFailed(false);
    setError('');
    try {
      await establishSession(pair);
    } catch (cause) {
      const sessionExpired = cause instanceof PortalApiError && cause.status === 401;
      if (sessionExpired) {
        clearStoredTokens();
        sessionStorage.removeItem(ADMIN_LAST_ACTIVITY_KEY);
      } else {
        setSessionRestoreFailed(true);
      }
      setTokens(null);
      setUser(null);
      setIsAdmin(false);
      setError(sessionExpired
        ? t('auth.sessionExpired')
        : cause instanceof Error ? cause.message : t('auth.loginError'));
      setLoading(false);
      setSessionRestoring(false);
    }
  }, [establishSession, t]);

  useEffect(() => {
    if (!tokens?.expires_at_ms) return;
    const delay = Math.max(1000, (tokens.expires_at_ms || Date.now()) - Date.now() - 60_000);
    const timer = window.setTimeout(() => {
      void callApi<TokenPair>('/auth/refresh', {
        method: 'POST',
        auth: false,
        body: { refresh_token: tokens.refresh_token },
      }).then((pair) => {
        const refreshed = { ...pair, expires_at_ms: Date.now() + pair.expires_in * 1000 };
        setTokens(refreshed);
        storeTokens(refreshed);
      }).catch((cause) => {
        if (cause instanceof PortalApiError && cause.status === 401) {
          clearStoredTokens();
          sessionStorage.removeItem(ADMIN_LAST_ACTIVITY_KEY);
          setTokens(null);
          setUser(null);
          setIsAdmin(false);
          setProfile(null);
          setProfileForm(null);
          setMode('login');
          setError(t('auth.sessionExpired'));
        } else {
          setError(cause instanceof Error ? cause.message : t('auth.sessionExpired'));
        }
      });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [callApi, t, tokens]);

  useEffect(() => {
    let cancelled = false;
    void callApi<PortalPlan[]>('/portal/plans', { auth: false })
      .then((items) => {
        if (!cancelled) {
          setPlans(items);
          const selected = requestedPlan === 'SOLO' ? 'standard-2026' : requestedPlan === 'COMMERCE' ? 'pro-2026' : requestedPlan === 'PRO' ? 'multi-2026' : '';
          setSelectedPlan((current) => current || selected || items[0]?.code || '');
        }
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : t('client.plansLoadError'));
      });
    if (!sessionRestoreStarted.current) {
      sessionRestoreStarted.current = true;
      const saved = readStoredTokens();
      if (saved) {
        setTokens(saved);
        void restoreSession(saved);
      }
    }
    const portalMode = new URLSearchParams(window.location.search).get('portal');
    if (portalMode === 'license') setMode('login');
    if (portalMode === 'register') setMode('register');
    if (portalMode === 'password-reset') {
      setMode('reset_password');
      setResetToken(new URLSearchParams(window.location.search).get('token') || '');
    }
    if (portalMode === 'password-change') {
      setMode('password_change');
      setResetToken(new URLSearchParams(window.location.search).get('token') || '');
    }
    return () => { cancelled = true; };
  }, [callApi, requestedPlan, restoreSession, t]);

  useEffect(() => {
    if (!isAdmin) {
      lastAdminActivity.current = null;
      return;
    }
    if (lastAdminActivity.current === null) {
      const savedActivity = Number(sessionStorage.getItem(ADMIN_LAST_ACTIVITY_KEY));
      lastAdminActivity.current = Number.isSafeInteger(savedActivity) && savedActivity > 0 ? savedActivity : Date.now();
      sessionStorage.setItem(ADMIN_LAST_ACTIVITY_KEY, String(lastAdminActivity.current));
    }
    let timer = 0;
    const signOutForInactivity = () => {
      const currentTokens = tokensRef.current;
      if (!currentTokens) return;
      void callApi('/auth/logout', { method: 'POST', body: { refresh_token: currentTokens.refresh_token }, token: currentTokens.access_token })
        .catch(() => undefined)
        .finally(() => {
          clearStoredTokens();
          sessionStorage.removeItem(ADMIN_LAST_ACTIVITY_KEY);
          setTokens(null);
          setUser(null);
          setIsAdmin(false);
          setMode('login');
          setError(t('auth.adminSessionExpired'));
        });
    };
    const resetTimer = () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - (lastAdminActivity.current || Date.now());
      const remaining = ADMIN_IDLE_MS - elapsed;
      if (remaining <= 0) signOutForInactivity();
      else timer = window.setTimeout(signOutForInactivity, remaining);
    };
    const recordActivity = () => {
      lastAdminActivity.current = Date.now();
      sessionStorage.setItem(ADMIN_LAST_ACTIVITY_KEY, String(lastAdminActivity.current));
      resetTimer();
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((name) => window.addEventListener(name, recordActivity, { passive: true }));
    resetTimer();
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => window.removeEventListener(name, recordActivity));
    };
  }, [callApi, isAdmin, t]);

  const submitAuth = async (event: FormEvent) => {
    event.preventDefault();
    if (mode === 'register') {
      if (emailAvailability === 'used') {
        setError('Cet identifiant (e-mail) est déjà utilisé.');
        return;
      }
      if (!isStrongPassword(password)) {
        setError('Le mot de passe doit contenir au moins 8 caractères, une majuscule, une minuscule et un chiffre.');
        return;
      }
      if (password !== confirmPassword) {
        setError(t('auth.passwordMismatch'));
        return;
      }
    }
    setBusy(true);
    setAuthLoading(true);
    setError('');
    setNotice('');
    try {
      if (mode === 'register') {
        await callApi('/portal/auth/register', {
          method: 'POST',
          auth: false,
          body: {
            email: email.trim(),
            password,
            full_name: fullName.trim(),
            phone: phone.trim() || null,
          },
        });
        const login = await callApi<{
          challenge_id: string;
          challenge_token: string;
          expires_at?: string;
          resend_after_seconds?: number;
        }>('/portal/auth/login', {
          method: 'POST',
          auth: false,
          body: {
            email: email.trim(),
            password,
          },
        });
        setChallenge(login);
        setExpirySec(Math.max(0, login.expires_at ? Math.ceil((new Date(login.expires_at).getTime() - Date.now()) / 1000) : 300));
        setResendCooldownSec(login.resend_after_seconds ?? 60);
        setCode('');
        setMode('verify');
        setNotice(t('auth.registrationSuccess'));
        return;
      }
      const login = await callApi<{
        challenge_id: string;
        challenge_token: string;
        expires_at?: string;
        resend_after_seconds?: number;
      }>(
        '/portal/auth/login',
        {
          method: 'POST',
          auth: false,
          body: {
            email: email.trim(),
            password,
          },
        },
      );
      setChallenge(login);
      setExpirySec(Math.max(0, login.expires_at ? Math.ceil((new Date(login.expires_at).getTime() - Date.now()) / 1000) : 300));
      setResendCooldownSec(login.resend_after_seconds ?? 60);
      setMode('verify');
      setCode('');
    } catch (cause) {
      if (cause instanceof PortalApiError) {
        if (cause.status === 401 || cause.status === 403) {
          setError(t('auth.invalidCredentials'));
        } else if (cause.status === 429) {
          setError(t('auth.loginRateLimited'));
        } else if (cause.status === 0) {
          setError(t('auth.loginUnavailable'));
        } else if (cause.status >= 500) {
          setError(t('auth.loginTemporaryError'));
        } else {
          setError(t('auth.loginError'));
        }
      } else {
        setError(t('auth.loginError'));
      }
    } finally {
      setBusy(false);
      setAuthLoading(false);
    }
  };

  const requestPasswordReset = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await callApi('/portal/auth/password-reset/request', {
        method: 'POST',
        auth: false,
        body: { email: email.trim() },
      });
      setNotice('Si ce compte existe, un lien de réinitialisation a été envoyé.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.resetError'));
    } finally {
      setBusy(false);
    }
  };

  const confirmPasswordReset = async (event: FormEvent) => {
    event.preventDefault();
    if (mode === 'password_change') {
      setBusy(true);
      setError('');
      setNotice('');
      try {
        await callApi('/portal/auth/password-reset/confirm', {
          method: 'POST',
          auth: false,
          body: { token: resetToken },
        });
        setMode('login');
        setNotice('Changement de mot de passe confirmé. Vous pouvez vous reconnecter.');
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : t('auth.resetError'));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (password !== confirmPassword) {
      setError(t('auth.passwordMismatch'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await callApi('/portal/auth/password-reset/confirm', {
        method: 'POST',
        auth: false,
        body: { token: resetToken, newPassword: password },
      });
      setPassword('');
      setConfirmPassword('');
      setMode('login');
      setNotice('Mot de passe réinitialisé. Vous pouvez vous connecter.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.resetError'));
    } finally {
      setBusy(false);
    }
  };

  const signInWithGoogle = async () => {
    setBusy(true);
    setAuthLoading(true);
    setError('');
    setNotice('');
    try {
      const credential = await signInWithPopup(firebaseAuth, googleProvider);
      const idToken = await credential.user.getIdToken();
      const login = await callApi<{
        challenge_id: string;
        challenge_token: string;
        expires_at?: string;
        resend_after_seconds?: number;
      }>('/portal/auth/google', {
        method: 'POST',
        auth: false,
        body: { idToken },
      });
      setEmail(credential.user.email || '');
      setFullName(credential.user.displayName || '');
      setChallenge(login);
      setExpirySec(Math.max(0, login.expires_at ? Math.ceil((new Date(login.expires_at).getTime() - Date.now()) / 1000) : 300));
      setResendCooldownSec(login.resend_after_seconds ?? 60);
      setCode('');
      setMode('verify');
      setNotice(t('auth.googleIdentityVerified'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.googleFailed'));
    } finally {
      setBusy(false);
      setAuthLoading(false);
    }
  };

  const verifyLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (!challenge) return;
    setBusy(true);
    setAuthLoading(true);
    setError('');
    try {
      const pair = await callApi<TokenPair>('/auth/two-factor/verify', {
        method: 'POST',
        auth: false,
        body: { challenge_id: challenge.challenge_id, challenge_token: challenge.challenge_token, code },
      });
      await establishSession({ ...pair, expires_at_ms: Date.now() + pair.expires_in * 1000 });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.invalidCode'));
    } finally {
      setBusy(false);
      setAuthLoading(false);
    }
  };

  const resendVerificationCode = async () => {
    if (!challenge || resendCooldownSec > 0) return;
    setBusy(true);
    setError('');
    try {
      const renewed = await callApi<{
        challenge_id: string;
        challenge_token: string;
        expires_at: string;
        resend_after_seconds: number;
      }>('/auth/two-factor/resend', {
        method: 'POST',
        auth: false,
        body: {
          challenge_id: challenge.challenge_id,
          challenge_token: challenge.challenge_token,
        },
      });
      setChallenge(renewed);
      setExpirySec(Math.max(0, Math.ceil((new Date(renewed.expires_at).getTime() - Date.now()) / 1000)));
      setResendCooldownSec(renewed.resend_after_seconds);
      setCode('');
      setNotice(t('auth.newCodeSent'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.sendCodeError'));
    } finally {
      setBusy(false);
    }
  };

  const submitLicenseRequest = async (event: FormEvent) => {
    event.preventDefault();
    if (!tokens) return;
    if (!acceptedTerms) {
      setError(t('client.acceptTermsError'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await callApi<PortalRequest>('/portal/license-requests', {
        method: 'POST',
        token: tokens.access_token,
        body: {
          planCode: selectedPlan,
          contactName: user?.full_name || fullName.trim(),
          email: user?.email || email.trim(),
          phone: requestPhone.trim() || null,
          address: address.trim(),
          storeName: storeName.trim(),
          businessActivity: businessActivity.trim(),
          nif: nif.trim(),
          stat: stat.trim(),
          requestedDevices,
          deviceInfo: deviceInfo.trim(),
          paymentMethod,
          paymentReference: paymentReference.trim(),
          declaredStores: declaredStores.filter((store) => store.name.trim()).slice(0, plans.find((plan) => plan.code === selectedPlan)?.maxStores || 1),
          acceptedTerms,
        },
      });
      setStoreName('');
      setAddress('');
      setRequestPhone('');
      setNif('');
      setStat('');
      setDeviceInfo('');
      setPaymentReference('');
      setAcceptedTerms(false);
      setDeclaredStores([{ name: '', address: '', phone: '' }]);
      await loadClientData(tokens.access_token);
      setActiveTab('requests');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('client.requestError'));
    } finally {
      setBusy(false);
    }
  };

  const submitSupportTicket = async (event: FormEvent) => {
    event.preventDefault();
    if (!tokens) return;
    setBusy(true);
    setError('');
    try {
      await callApi<PortalTicket>('/portal/tickets', {
        method: 'POST',
        token: tokens.access_token,
        body: { subject: ticketSubject.trim(), category: ticketCategory, message: ticketMessage.trim() },
      });
      setTicketSubject('');
      setTicketMessage('');
      await loadClientData(tokens.access_token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('client.ticketSubmitError'));
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (!tokens || !profileForm) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await callApi<PortalProfile>('/portal/profile', {
        method: 'PATCH',
        token: tokens.access_token,
        body: {
          fullName: profileForm.fullName,
          phone: profileForm.phone,
          companyName: profileForm.companyName,
          taxIdentifier: profileForm.taxIdentifier,
          statisticalIdentifier: profileForm.statisticalIdentifier,
          preferredLanguage: profileForm.preferredLanguage,
          twoFactorPreference: profileForm.twoFactorPreference,
          licenseNotifications: profileForm.licenseNotifications,
          supportNotifications: profileForm.supportNotifications,
        },
      });
      setProfile(saved);
      setProfileForm(saved);
      setUser((current) => current ? { ...current, full_name: saved.fullName } : current);
      setLang(saved.preferredLanguage);
      setNotice(t('client.profileUpdated'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('client.profileError'));
    } finally {
      setBusy(false);
    }
  };

  const uploadProfileAvatar = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || !tokens) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setError(t('client.photoTypeError'));
      return;
    }

    setBusy(true);
    setError('');
    setNotice('');
    const oldFileId = profile?.avatarFileId ?? null;
    let uploadedFileId: string | null = null;
    try {
      const extension = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/png' ? 'png' : 'webp';
      const response = await fetch(`${API_BASE}/v1/files`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          'Content-Type': file.type,
          'X-File-Name': `profile-photo.${extension}`,
        },
        body: file,
      });
      if (!response.ok) {
        let message = `${t('client.photoUploadFailed')} (${response.status}).`;
        try {
          const body = await response.json() as { error?: string; message?: string };
          message = body.error || body.message || message;
        } catch {
          // Keep the HTTP status message when the upload endpoint returns no JSON.
        }
        throw new Error(message);
      }
      const uploaded = await response.json() as { id: string };
      uploadedFileId = uploaded.id;
      const saved = await callApi<PortalProfile>('/portal/profile/avatar', {
        method: 'PUT',
        token: tokens.access_token,
        body: { avatarFileId: uploaded.id },
      });
      setProfile(saved);
      setProfileForm(saved);
      setNotice(t('client.photoUpdated'));
      if (oldFileId && oldFileId !== uploaded.id) {
        try {
          await callApi(`/files/${encodeURIComponent(oldFileId)}`, { method: 'DELETE', token: tokens.access_token });
        } catch {
          setError(t('client.photoCleanupWarning'));
        }
      }
    } catch (cause) {
      let cleanupNotice = '';
      if (uploadedFileId) {
        try {
          await callApi(`/files/${encodeURIComponent(uploadedFileId)}`, { method: 'DELETE', token: tokens.access_token });
        } catch {
          cleanupNotice = ` ${t('client.uploadCleanupWarning')}`;
        }
      }
      setError(`${cause instanceof Error ? cause.message : t('client.profileError')}${cleanupNotice}`);
    } finally {
      setBusy(false);
    }
  };

  const removeProfileAvatar = async () => {
    if (!tokens || !profile?.avatarFileId) return;
    setBusy(true);
    setError('');
    setNotice('');
    const oldFileId = profile.avatarFileId;
    try {
      const saved = await callApi<PortalProfile>('/portal/profile/avatar', {
        method: 'PUT',
        token: tokens.access_token,
        body: { avatarFileId: null },
      });
      setProfile(saved);
      setProfileForm(saved);
      setNotice(t('client.photoRemoved'));
      try {
        await callApi(`/files/${encodeURIComponent(oldFileId)}`, { method: 'DELETE', token: tokens.access_token });
      } catch {
        setError(t('client.photoRemovedCleanupWarning'));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('client.profileError'));
    } finally {
      setBusy(false);
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (!tokens) return;
    if (newPassword !== confirmNewPassword) {
      setError(t('client.passwordMismatch'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await callApi('/portal/profile/password', {
        method: 'POST',
        token: tokens.access_token,
        body: {
          currentPassword,
          newPassword,
          currentRefreshToken: tokens.refresh_token,
        },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setNotice('Une confirmation a été envoyée par e-mail. Votre mot de passe sera modifié après validation du lien.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('client.passwordUpdateError'));
    } finally {
      setBusy(false);
    }
  };

  const revokeSessions = async () => {
    if (!tokens) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await callApi('/portal/profile/sessions', { method: 'DELETE', token: tokens.access_token });
      await logout();
      navigate('auth');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('client.revokeSessionsError'));
      setBusy(false);
    }
  };

  const deactivateAccount = async (event: FormEvent) => {
    event.preventDefault();
    if (!tokens) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await callApi('/portal/profile/deactivate', {
        method: 'POST',
        token: tokens.access_token,
        body: { confirmEmail: deactivateConfirmationEmail },
      });
      await logout();
      navigate('auth');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('client.deactivateError'));
      setBusy(false);
    }
  };

  const replyToTicket = async (ticket: PortalTicket) => {
    if (!tokens) return;
    const reply = window.prompt(t('portal.replyTicketPrompt').replace('{subject}', ticket.subject));
    if (!reply?.trim()) return;
    setBusy(true);
    setError('');
    try {
      await callApi(`/portal/admin/tickets/${ticket.id}/reply`, {
        method: 'POST',
        token: tokens.access_token,
        body: { reply: reply.trim(), close: true },
      });
      await loadAdminData(tokens.access_token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('client.ticketReplyError'));
    } finally {
      setBusy(false);
    }
  };

  const setAccountActive = async (account: PortalUser) => {
    if (!tokens) return;
    setBusy(true);
    setError('');
    try {
      await callApi(`/portal/admin/users/${account.id}/status`, {
        method: 'PATCH',
        token: tokens.access_token,
        body: { isActive: !account.is_active },
      });
      await loadAdminData(tokens.access_token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('client.accountStatusError'));
    } finally {
      setBusy(false);
    }
  };

  const saveCmsSettings = async (event: FormEvent) => {
    event.preventDefault();
    if (!tokens) return;
    setBusy(true);
    setError('');
    try {
      await callApi('/portal/admin/settings', {
        method: 'PUT',
        token: tokens.access_token,
        body: cmsSettings,
      });
      setNotice(t('adminUI.settingsSaved'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('admin.settingsSaveError'));
    } finally {
      setBusy(false);
    }
  };

  const createFaq = async (event: FormEvent) => {
    event.preventDefault();
    if (!tokens) return;
    setBusy(true);
    setError('');
    try {
      await callApi('/portal/admin/faqs', {
        method: 'POST',
        token: tokens.access_token,
        body: newFaq,
      });
      setNewFaq({ questionFr: '', answerFr: '', questionEn: '', answerEn: '', questionMg: '', answerMg: '', category: 'Licences' });
      await loadAdminData(tokens.access_token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('admin.faqSaveError'));
    } finally {
      setBusy(false);
    }
  };

  const deleteFaq = async (faq: PortalFaq) => {
    if (!tokens || !window.confirm(t('portal.deleteFaqPrompt').replace('{question}', faq.questionFr))) return;
    setBusy(true);
    setError('');
    try {
      await callApi(`/portal/admin/faqs/${faq.id}`, { method: 'DELETE', token: tokens.access_token });
      await loadAdminData(tokens.access_token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('admin.faqDeleteError'));
    } finally {
      setBusy(false);
    }
  };

  const decideRequest = async (request: PortalRequest, decision: 'approve' | 'reject') => {
    if (!tokens) return;
    const note = decision === 'reject' ? window.prompt(t('portal.rejectReasonPrompt')) : window.prompt(t('portal.clientNotePrompt')) || '';
    if (decision === 'reject' && !note?.trim()) return;
    setBusy(true);
    setError('');
    try {
      await callApi(`/portal/admin/license-requests/${request.id}/decision`, {
        method: 'POST',
        token: tokens.access_token,
        body: { decision, note: note?.trim() || '' },
      });
      await loadAdminData(tokens.access_token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('admin.requestDecisionError'));
    } finally {
      setBusy(false);
    }
  };

  const getLicenseFile = async (request: PortalRequest) => {
    if (!tokens) return;
    try {
      const file = await callApi<unknown>(`/portal/license-requests/${request.id}/download`, { token: tokens.access_token });
      const text = JSON.stringify(file, null, 2);
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `VAROTRA-${request.reference}.lic`;
      link.click();
      URL.revokeObjectURL(url);
      const activation = licenseTokenFromFile(file);
      try {
        await navigator.clipboard.writeText(activation);
        setCopiedReference(request.reference);
        window.setTimeout(() => setCopiedReference(''), 2500);
      } catch {
        setError(t('client.licenseCopyWarning'));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('client.licenseDownloadError'));
    }
  };

  const logout = async () => {
    if (tokens) {
      try {
        const pushToken = await revokeBrowserPush();
        if (pushToken) {
          await callApi<void>('/portal/push-token', {
            method: 'DELETE',
            token: tokens.access_token,
            body: { token: pushToken },
          });
        }
      } catch (cause) {
        console.error('Impossible de révoquer le jeton push du navigateur :', cause);
      }
    }
    if (tokens) {
      await callApi('/auth/logout', {
        method: 'POST',
        body: { refresh_token: tokens.refresh_token },
        token: tokens.access_token,
      }).catch(() => undefined);
    }
    clearStoredTokens();
    sessionStorage.removeItem(ADMIN_LAST_ACTIVITY_KEY);
    await signOutFirebase(firebaseAuth).catch(() => undefined);
    setTokens(null);
    setUser(null);
    setIsAdmin(false);
    setMode('login');
  };

  const pendingRequests = useMemo(() => requests.filter((request) => request.status === 'pending'), [requests]);
  const activeStores = useMemo(() => stores.filter((store) => store.status === 'active').length, [stores]);
  const licensedRequests = useMemo(() => requests.filter((request) => request.downloadAvailable), [requests]);
  const primaryLicenseRequest = licensedRequests[0] ?? null;
  const primaryPlan = plans.find((plan) => plan.code === primaryLicenseRequest?.planCode) ?? null;
  const rejectedRequests = useMemo(() => requests.filter((request) => request.status === 'rejected'), [requests]);
  const visibleRequests = useMemo(() => requests.filter((request) => {
    const matchesQuery = (!requestSearch || matchesPortalSearch(requestSearch, [
      request.reference, request.contactName, request.email, request.storeName, request.paymentReference,
    ])) && (!isAdmin || !adminSearch || matchesPortalSearch(adminSearch, [
      request.reference, request.contactName, request.email, request.storeName, request.paymentReference, request.id,
    ]));
    const matchesStatus = requestStatus === 'all'
      || (requestStatus === 'pending_payment'
        ? request.paymentStatus === 'pending_verification'
        : request.status === requestStatus);
    return matchesQuery && matchesStatus;
  }), [adminSearch, isAdmin, requestSearch, requestStatus, requests]);
  const visibleAdminUsers = useMemo(
    () => users.filter((account) => !adminSearch || matchesPortalSearch(adminSearch, [account.full_name, account.email, account.id])),
    [adminSearch, users],
  );
  const visibleAdminStores = useMemo(
    () => stores.filter((store) => !adminSearch || matchesPortalSearch(adminSearch, [store.name, store.storeCode, store.ownerName, store.ownerEmail, store.id, store.planCode])),
    [adminSearch, stores],
  );
  const adminSearchResults = useMemo<AdminSearchResult[]>(() => {
    if (!adminSearch.trim()) return [];
    return [
      ...users.filter((account) => matchesPortalSearch(adminSearch, [account.full_name, account.email, account.id]))
        .map((account) => ({ id: `user-${account.id}`, label: account.full_name, detail: account.email, tab: 'users' as const })),
      ...stores.filter((store) => matchesPortalSearch(adminSearch, [store.name, store.storeCode, store.ownerName, store.ownerEmail, store.id, store.planCode]))
        .map((store) => ({ id: `store-${store.id}`, label: store.name, detail: `${store.ownerName} · ${store.storeCode}`, tab: 'stores' as const })),
      ...requests.filter((request) => matchesPortalSearch(adminSearch, [request.reference, request.contactName, request.email, request.storeName, request.paymentReference, request.id]))
        .map((request) => ({ id: `request-${request.id}`, label: request.storeName, detail: `${request.reference} · ${request.email}`, tab: 'requests' as const })),
    ].slice(0, 8);
  }, [adminSearch, requests, stores, users]);
  const priorityRequests = useMemo(
    () => requests.filter((request) => request.status === 'pending' || request.paymentStatus === 'pending_verification'),
    [requests],
  );
  const clientNotifications = useMemo<PortalHeaderNotification[]>(() => portalNotifications
    .filter((item) => isAdmin
      || (profile?.licenseNotifications !== false || !item.kind.startsWith('license_'))
        && (profile?.supportNotifications !== false || !item.kind.startsWith('support_')))
    .map((item) => {
      const targetTab = String(item.payload.tab || 'overview');
      const allowedTabs: PortalTab[] = [
        'overview', 'request', 'requests', 'licenses', 'stores', 'devices', 'users',
        'abuse', 'billing', 'support', 'profile', 'messages', 'settings', 'logs',
      ];
      return {
        id: item.id,
        title: item.title,
        detail: item.body,
        tab: allowedTabs.includes(targetTab as PortalTab) ? targetTab as PortalTab : 'overview',
        readAt: item.readAt,
      };
    }), [isAdmin, portalNotifications, profile?.licenseNotifications, profile?.supportNotifications]);
  const adminNotifications = clientNotifications;
  const unreadPortalNotificationCount = clientNotifications.filter((item) => !item.readAt).length;
  const clientEstablishments = useMemo(
    () => requests.filter((request) => request.storeId),
    [requests],
  );
  const paymentRequests = useMemo(
    () => requests.filter((request) => request.paymentReference.trim().length > 0),
    [requests],
  );
  const navGroups = isAdmin
    ? [
      { title: t('admin.tabDashboard'), items: [{ id: 'overview' as const, label: t('admin.tabDashboard'), icon: LayoutDashboard }] },
      { title: t('admin.groupLicense'), items: [
        { id: 'requests' as const, label: t('admin.tabRequests'), icon: Inbox, count: pendingRequests.length },
        { id: 'licenses' as const, label: t('admin.tabLicenses'), icon: KeyRound },
        { id: 'users' as const, label: t('admin.tabUsers'), icon: Users },
      ] },
      { title: t('admin.groupNetwork'), items: [
        { id: 'stores' as const, label: t('admin.tabStores'), icon: Store },
        { id: 'devices' as const, label: t('admin.tabDevices'), icon: Laptop },
        { id: 'abuse' as const, label: t('admin.tabAbuse'), icon: AlertTriangle, count: alerts.length },
      ] },
      { title: t('admin.groupSystem'), items: [
        { id: 'messages' as const, label: t('admin.tabMessages'), icon: Inbox, count: tickets.filter((ticket) => ticket.status === 'open').length },
        { id: 'settings' as const, label: t('admin.tabSettings'), icon: Settings },
        { id: 'logs' as const, label: t('admin.tabLogs'), icon: ScrollText },
      ] },
    ]
    : [
      { title: t('client.groupPilotage'), items: [
        { id: 'overview' as const, label: t('client.tabOverview'), icon: LayoutDashboard },
        { id: 'request' as const, label: t('client.tabRequest'), icon: FilePlus2 },
      ] },
      { title: t('client.groupLicense'), items: [
        { id: 'licenses' as const, label: t('client.tabLicenses'), icon: KeyRound, count: licensedRequests.length },
        { id: 'stores' as const, label: t('client.tabStores'), icon: Store },
      ] },
      { title: t('client.groupBilling'), items: [
        { id: 'billing' as const, label: t('client.billingHeading'), icon: CreditCard },
        { id: 'support' as const, label: t('client.tabSupport'), icon: CircleHelp },
      ] },
    ];
  const tabTitles: Record<typeof activeTab, string> = {
    overview: isAdmin ? t('admin.tabDashboard') : t('client.tabOverview'),
    request: t('client.newLicenseRequest'),
    requests: isAdmin ? t('admin.tabRequests') : t('client.requestHistory'),
    licenses: isAdmin ? t('admin.tabLicenses') : t('client.tabLicenses'),
    stores: isAdmin ? t('admin.tabStores') : t('client.tabStores'),
    devices: t('admin.tabDevices'),
    users: t('admin.tabUsers'),
    abuse: t('admin.tabAbuse'),
    billing: t('client.billingHeading'),
    support: t('client.tabSupport'),
    profile: isAdmin ? t('admin.profileTitle') : t('client.tabProfile'),
    messages: t('admin.tabMessages'),
    settings: t('admin.tabSettings'),
    logs: t('admin.tabLogs'),
  };
  const statusText = (status: string) => ({
    pending: t('portal.statusPending'),
    approved: t('portal.statusGenerated'),
    rejected: t('portal.statusRejected'),
    active: t('client.accountActive'),
    inactive: t('client.accountInactive'),
    expired: t('portal.statusExpired'),
    suspended: t('admin.suspend'),
    revoked: t('admin.revoke'),
  }[status] || status);
  const paymentStatusText = (status: string) => ({
    unpaid: t('client.paymentUnpaid'),
    pending_verification: t('client.paymentPending'),
    verified: t('client.paymentVerified'),
  }[status] || status);
  const statusClass = (status: string) => ({
    pending: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:ring-amber-900',
    approved: 'bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:ring-emerald-900',
    rejected: 'bg-rose-50 text-rose-800 ring-rose-200 dark:bg-rose-950/30 dark:text-rose-300 dark:ring-rose-900',
  }[status] || 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700');

  if (sessionRestoring) {
    return (
      <PortalLoadingSkeleton
        variant="session"
        label={t('common.loading')}
        isAdmin={route === 'admin'}
      />
    );
  }

  return (
    <div className="relative flex min-h-dvh flex-col bg-[#f4f6f9] text-slate-900 dark:bg-[#07111f] dark:text-slate-100">
      {(!tokens || !user) && <div aria-hidden="true" className="bg-varotra-grid pointer-events-none absolute inset-0 opacity-80 mask-[radial-gradient(ellipse_at_center,black_25%,transparent_78%)]" />}
      {authLoading && (!tokens || !user) && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-slate-950/35 backdrop-blur-[2px]" role="status" aria-live="polite" aria-busy="true">
          <div className="flex flex-col items-center rounded-2xl border border-white/20 bg-white px-8 py-7 shadow-2xl dark:border-slate-700 dark:bg-[#0D1A2E]">
            <div className="h-14 w-14 animate-spin rounded-full border-[4px] border-slate-200 border-t-[#EA580C] dark:border-slate-700 dark:border-t-orange-400" aria-hidden="true" />
            <p className="mt-4 text-sm font-semibold text-[#0B1F3A] dark:text-white">{t('common.loading')}</p>
          </div>
        </div>
      )}
      {tokens && user && (
        isAdmin ? (
          <AdminTopNav
            user={user}
            avatarUrl={profileAvatarUrl}
            mobileNavOpen={mobileNavOpen}
            onToggleMobileNav={() => setMobileNavOpen((open) => !open)}
            notifications={adminNotifications}
            onMarkRead={markPortalNotificationRead}
            onMarkAllRead={markAllPortalNotificationsRead}
            onEnablePush={enablePortalPush}
            pushBusy={pushBusy}
            pushError={pushError}
            unreadCount={unreadPortalNotificationCount}
            search={adminSearch}
            searchResults={adminSearchResults}
            onSearch={setAdminSearch}
            onSelectResult={(result) => {
              setActiveTab(result.tab);
              setRequestSearch('');
              if (result.tab === 'requests') setRequestStatus('all');
            }}
            onNavigateTab={(tab) => {
              setAdminSearch('');
              setRequestSearch('');
              setRequestStatus(tab === 'pending-payments' ? 'pending_payment' : 'all');
              setActiveTab(tab === 'pending-payments' ? 'requests' : tab);
            }}
            onHome={() => navigate('home')}
            onLogout={() => { void (async () => { await logout(); navigate('auth'); })(); }}
          />
        ) : (
          <ClientTopNav
            user={user}
            avatarUrl={profileAvatarUrl}
            mobileNavOpen={mobileNavOpen}
            onToggleMobileNav={() => setMobileNavOpen((open) => !open)}
            hasLicenses={licensedRequests.length > 0}
            notifications={clientNotifications}
            onMarkRead={markPortalNotificationRead}
            onMarkAllRead={markAllPortalNotificationsRead}
            onEnablePush={enablePortalPush}
            pushBusy={pushBusy}
            pushError={pushError}
            unreadCount={unreadPortalNotificationCount}
            onNavigateTab={(tab) => {
              if (tab === 'request' && primaryLicenseRequest) setSelectedPlan(primaryLicenseRequest.planCode);
              setActiveTab(tab);
            }}
            onHome={() => navigate('home')}
            onLogout={() => { void (async () => { await logout(); navigate('auth'); })(); }}
          />
        )
      )}
      <div className={`relative z-10 w-full flex-1 ${!tokens || !user ? 'mx-auto max-w-295 px-6 pb-12 pt-4 max-sm:flex max-sm:flex-col max-sm:px-0 max-sm:pb-0 max-sm:pt-0' : 'pb-8'}`}>
      {error && tokens && user && activeTab !== 'profile' && <p role="alert" className="my-5 rounded-[10px] border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">{error}</p>}

      {!tokens || !user ? loading ? (
        <PortalLoadingSkeleton variant="auth" label={t('common.loading')} />
      ) : (
        <section aria-label="Accès au compte Varotra" className="mx-auto mt-2 w-full max-w-110 rounded-[20px] border border-slate-200 bg-white p-8 shadow-stage dark:border-slate-800 dark:bg-[#0D1A2E] max-sm:mx-0 max-sm:mt-0 max-sm:flex-1 max-sm:max-w-none max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:p-6 max-sm:shadow-none dark:max-sm:bg-transparent">
          <div className="mb-6 flex min-w-0 items-center justify-between gap-2">
            <VarotraLogo className="max-h-8 max-w-[42%]" />
            <button type="button" onClick={() => navigate('home')} className="inline-flex min-w-0 max-w-[54%] shrink items-center justify-end gap-1.5 text-right text-xs font-semibold leading-tight text-slate-600 transition hover:text-[#EA580C] dark:text-slate-300 dark:hover:text-orange-400">
              <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 whitespace-normal wrap-break-word">{t('auth.backHome')}</span>
            </button>
          </div>
          <h1 className="mt-4.5 font-display text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            {mode === 'verify'
              ? t('auth.twoFactorTitle')
              : mode === 'register'
                ? t('auth.titleRegister')
                : mode === 'forgot'
                  ? t('auth.titleReset')
                  : mode === 'reset_password'
                    ? t('auth.newPasswordTitle')
                    : mode === 'password_change'
                      ? 'Confirmer le changement de mot de passe'
                    : t('auth.titleLogin')}
          </h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">
            {mode === 'verify'
              ? t('auth.portalVerifyDesc').replace('{email}', email)
              : mode === 'register'
                ? t('auth.portalRegisterDesc')
                : mode === 'forgot'
                  ? 'Saisissez votre adresse e-mail pour recevoir un lien sécurisé de réinitialisation.'
                  : mode === 'reset_password'
                    ? t('auth.newPasswordDesc')
                    : mode === 'password_change'
                      ? 'Confirmez la demande de changement initiée depuis votre compte.'
                : t('auth.portalLoginDesc')}
          </p>
          {error && <p role="alert" className="mt-4 rounded-[10px] border border-rose-200 bg-rose-50 p-3 text-sm leading-relaxed text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">{error}</p>}
          {sessionRestoreFailed && (
            <button
              type="button"
              onClick={() => {
                const saved = readStoredTokens();
                if (saved) void restoreSession(saved);
              }}
              className="mt-3 w-full rounded-[10px] border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-[#EA580C] hover:text-[#EA580C] dark:border-slate-700 dark:text-slate-200"
            >
              {t('common.retry')}
            </button>
          )}
          {notice && <p role="status" className="mb-4 rounded-[10px] border border-emerald-200 bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">{notice}</p>}
          {mode === 'verify' ? (
            <form onSubmit={verifyLogin}>
              <label className="mb-3.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">{t('auth.verificationCode')}
                <input required autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 11))} className="mt-1.5 w-full rounded-[10px] border border-slate-300 bg-white px-3 py-3 text-center font-mono text-xl font-bold tracking-[0.22em] text-slate-900 outline-none transition focus:border-[#EA580C] focus:ring-[3px] focus:ring-orange-600/15 dark:border-slate-700 dark:bg-[#091526] dark:text-white" placeholder="ABC-123-DEF" />
              </label>
              <div className="mb-4 mt-2 flex items-center justify-between gap-3 rounded-[10px] border border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-slate-700 dark:bg-[#091526]">
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{t('auth.expiry')}</p>
                  <p className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${expirySec <= 60 ? 'text-rose-600 dark:text-rose-400' : 'text-[#0B1F3A] dark:text-white'}`} aria-live="polite">
                    {formatCountdown(expirySec)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || resendCooldownSec > 0 || expirySec === 0}
                  onClick={() => void resendVerificationCode()}
                  className="shrink-0 text-xs font-semibold text-[#EA580C] disabled:cursor-not-allowed disabled:text-slate-400 dark:disabled:text-slate-600"
                >
                  {resendCooldownSec > 0
                    ? t('auth.resendIn').replace('{seconds}', String(resendCooldownSec))
                    : expirySec === 0
                      ? t('auth.codeExpired')
                      : t('auth.resendCode')}
                </button>
              </div>
              <button disabled={busy || !challenge} className="w-full rounded-[10px] bg-[#EA580C] px-4 py-2.75 text-sm font-semibold text-white transition hover:bg-[#C2410C] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60">{busy ? t('auth.verifying') : t('auth.verifyBtn')}</button>
              <button type="button" onClick={() => { setMode('login'); setChallenge(null); setCode(''); setError(''); setNotice(''); }} className="mt-4 text-xs font-semibold text-[#EA580C] hover:underline">{t('auth.switchToLogin')}</button>
            </form>
          ) : mode === 'forgot' ? (
            <form onSubmit={requestPasswordReset} className="mt-6 space-y-4">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                {t('auth.email')}
                <input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1.5 w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#EA580C] focus:ring-[3px] focus:ring-orange-600/15 dark:border-slate-700 dark:bg-[#091526] dark:text-white" />
              </label>
              <button disabled={busy} className="w-full rounded-[10px] bg-[#EA580C] px-4 py-2.75 text-sm font-semibold text-white disabled:opacity-60">{busy ? t('common.loading') : t('auth.submitReset')}</button>
              <button type="button" onClick={() => setMode('login')} className="w-full text-xs font-semibold text-[#EA580C] hover:underline">{t('auth.switchToLogin')}</button>
            </form>
          ) : mode === 'password_change' ? (
            <form onSubmit={confirmPasswordReset} className="mt-6 space-y-4">
              <p className="rounded-[10px] border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                Cette confirmation appliquera le nouveau mot de passe demandé depuis votre espace.
              </p>
              <button disabled={busy || !resetToken} className="w-full rounded-[10px] bg-[#EA580C] px-4 py-2.75 text-sm font-semibold text-white disabled:opacity-60">{busy ? t('common.loading') : 'Confirmer le changement'}</button>
            </form>
          ) : mode === 'reset_password' ? (
            <form onSubmit={confirmPasswordReset} className="mt-6 space-y-4">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                {t('auth.newPassword')}
                <span className="mt-1.5 block">
                  <span className="relative block">
                    <input
                      required
                      type={passwordVisible ? 'text' : 'password'}
                      minLength={8}
                      maxLength={128}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      className="w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 pr-11 text-sm outline-none focus:border-[#EA580C] focus:ring-[3px] focus:ring-orange-600/15 dark:border-slate-700 dark:bg-[#091526]"
                    />
                    {password.length > 0 && (
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => setPasswordVisible((visible) => !visible)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500"
                        aria-label={passwordVisible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                        aria-pressed={passwordVisible}
                      >
                        {passwordVisible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                      </button>
                    )}
                  </span>
                </span>
              </label>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                {t('auth.confirmNewPassword')}
                <span className="mt-1.5 block">
                  <span className="relative block">
                    <input
                      required
                      type={confirmPasswordVisible ? 'text' : 'password'}
                      minLength={8}
                      maxLength={128}
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      className="w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 pr-11 text-sm outline-none focus:border-[#EA580C] focus:ring-[3px] focus:ring-orange-600/15 dark:border-slate-700 dark:bg-[#091526]"
                    />
                    {confirmPassword.length > 0 && (
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => setConfirmPasswordVisible((visible) => !visible)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500"
                        aria-label={confirmPasswordVisible ? 'Masquer la confirmation' : 'Afficher la confirmation'}
                        aria-pressed={confirmPasswordVisible}
                      >
                        {confirmPasswordVisible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                      </button>
                    )}
                  </span>
                </span>
              </label>
              <button disabled={busy || !resetToken} className="w-full rounded-[10px] bg-[#EA580C] px-4 py-2.75 text-sm font-semibold text-white disabled:opacity-60">{busy ? t('common.loading') : t('auth.submitNewPassword')}</button>
            </form>
          ) : (
            <>
              <button type="button" disabled={busy} onClick={() => void signInWithGoogle()} className="flex w-full items-center justify-center gap-2.5 rounded-[10px] border border-slate-300 bg-white px-3.5 py-2.5 text-[13px] font-semibold text-slate-900 transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-[#091526] dark:text-slate-100 dark:hover:bg-slate-800">
                <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.9z" />
                  <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
                  <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
                  <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z" />
                </svg>
                {t('auth.googleBtn')}
              </button>
              <div className="my-4.5 flex items-center gap-3 text-[11px] text-slate-500"><span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />{t('auth.orDivider')}<span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" /></div>
            <form onSubmit={submitAuth}>
              {mode === 'register' && <>
                <label className="mb-3.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">{t('auth.fullName')} *
                  <input required autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} className="mt-1.5 w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-[#EA580C] focus:ring-[3px] focus:ring-orange-600/15 dark:border-slate-700 dark:bg-[#091526] dark:text-white" placeholder={t('auth.nameExample')} />
                </label>
                <label className="mb-3.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">{t('auth.phone')}
                  <input type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} className="mt-1.5 w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-[#EA580C] focus:ring-[3px] focus:ring-orange-600/15 dark:border-slate-700 dark:bg-[#091526] dark:text-white" placeholder="+261 34 00 000 00" />
                </label>
              </>}
              <label className="mb-3.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">{t('auth.email')} *
                <input type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1.5 w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-[#EA580C] focus:ring-[3px] focus:ring-orange-600/15 dark:border-slate-700 dark:bg-[#091526] dark:text-white" placeholder="contact@entreprise.mg" />
              </label>
              {mode === 'register' && emailAvailability !== 'idle' && (
                <p className={`-mt-2 mb-3.5 text-[11px] ${emailAvailability === 'used' ? 'text-rose-600' : emailAvailability === 'available' ? 'text-emerald-600' : 'text-slate-500'}`}>
                  {emailAvailability === 'checking' ? 'Vérification de l’identifiant…' : emailAvailability === 'used' ? 'Cet identifiant (e-mail) est déjà utilisé.' : 'Cet identifiant est disponible.'}
                </p>
              )}
              <label className="mb-3.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">{t('auth.password')} *
                <span className="relative mt-1.5 block">
                  <input
                    type={passwordVisible ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      if (!event.target.value) setPasswordVisible(false);
                    }}
                    className="w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 pr-11 text-sm text-slate-900 outline-none transition focus:border-[#EA580C] focus:ring-[3px] focus:ring-orange-600/15 dark:border-slate-700 dark:bg-[#091526] dark:text-white"
                    placeholder="••••••••"
                  />
                  {password.length > 0 && (
                    <button
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => setPasswordVisible((visible) => !visible)}
                      className="absolute right-2.5 top-1/2 inline-flex -translate-y-1/2 rounded-md p-1 text-slate-500 transition hover:text-[#EA580C] focus:outline-none focus:ring-2 focus:ring-orange-600/30 dark:text-slate-400"
                      aria-label={passwordVisible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      aria-pressed={passwordVisible}
                    >
                      {passwordVisible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  )}
                </span>
              </label>
              {mode === 'login' && (
                <div className="-mt-2 mb-3.5 text-right">
                  <button type="button" onClick={() => setMode('forgot')} className="text-xs font-semibold text-[#EA580C] hover:underline">
                    {t('auth.forgotPassword')}
                  </button>
                </div>
              )}
              {mode === 'register' && password && (
                <p className={`-mt-2 mb-3.5 text-[11px] ${isStrongPassword(password) ? 'text-emerald-600' : 'text-amber-600'}`}>
                  {isStrongPassword(password) ? 'Mot de passe conforme.' : 'Minimum 8 caractères avec majuscule, minuscule et chiffre.'}
                </p>
              )}
              {mode === 'register' && (
                <label className="mb-3.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">{t('auth.confirmPassword')} *
                  <span className="relative mt-1.5 block">
                    <input
                      type={confirmPasswordVisible ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      className="w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 pr-11 text-sm text-slate-900 outline-none transition focus:border-[#EA580C] focus:ring-[3px] focus:ring-orange-600/15 dark:border-slate-700 dark:bg-[#091526] dark:text-white"
                      placeholder="••••••••"
                    />
                    {confirmPassword.length > 0 && (
                      <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => setConfirmPasswordVisible((visible) => !visible)} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500" aria-label={confirmPasswordVisible ? 'Masquer la confirmation' : 'Afficher la confirmation'}>
                        {confirmPasswordVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    )}
                  </span>
                </label>
              )}
              <button disabled={busy} className="mt-1 w-full rounded-[10px] bg-[#EA580C] px-4 py-2.75 text-sm font-semibold text-white transition hover:bg-[#C2410C] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60">{busy ? t('common.loading') : mode === 'register' ? t('auth.submitRegister') : t('auth.submitLogin')}</button>
            </form>
            <p className="mt-5 border-t border-slate-200 pt-4 text-center text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setMode(mode === 'register' ? 'login' : 'register');
                  setChallenge(null);
                  setCode('');
                  setError('');
                  setNotice('');
                }}
                className="font-semibold text-[#EA580C] hover:underline disabled:opacity-60"
              >
                {mode === 'register' ? t('auth.switchToLogin') : t('auth.switchToRegister')}
              </button>
            </p>
            </>
          )}
        </section>
      ) : (
        <div className="grid min-h-[calc(100dvh-64px)] gap-0 bg-white dark:bg-[#0D1A2E] lg:grid-cols-[256px_minmax(0,1fr)]">
          {mobileNavOpen && <button type="button" onClick={() => setMobileNavOpen(false)} aria-label={t('portal.closeMenu')} className="fixed inset-16 z-40 bg-slate-950/30 lg:hidden" />}
          <aside className={`fixed bottom-0 left-0 top-16 z-50 flex w-67.5 flex-col gap-5 overflow-y-auto border-r border-slate-200 bg-white px-3.5 py-5 transition-transform dark:border-slate-800 dark:bg-[#0D1A2E] lg:sticky lg:top-16 lg:z-auto lg:h-[calc(100dvh-64px)] lg:w-auto lg:translate-x-0 lg:border-r ${mobileNavOpen ? 'translate-x-0' : '-translate-x-full'}`}>
            <nav aria-label={isAdmin ? 'Administration' : 'Espace client'} className="block">
              {!isAdmin && <button type="button" onClick={() => { navigate('downloads'); setMobileNavOpen(false); }} className="mb-4 inline-flex w-full items-center gap-2 rounded-[9px] px-3 py-2 text-left text-[13px] text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"><Download className="h-4 w-4" />{t('client.navDownloads')}</button>}
              {navGroups.map((group) => (
                <div key={group.title} className="shrink-0 lg:mb-4">
                  <p className="hidden px-3 pb-1.5 text-[11px] font-semibold text-slate-400 lg:block">{group.title}</p>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button key={item.id} type="button" onClick={() => { setActiveTab(item.id); setMobileNavOpen(false); }} className={`mb-0.5 flex w-full items-center justify-between gap-2 rounded-[9px] px-3 py-2 text-left text-[13px] transition lg:mb-0.5 ${activeTab === item.id ? 'bg-[#0B1F3A] font-semibold text-white dark:bg-[#EA580C]' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'}`}>
                        <span className="inline-flex items-center gap-2.5 whitespace-nowrap"><Icon className="h-4 w-4 shrink-0" />{item.label}</span>
                        {'count' in item && item.count !== undefined && item.count > 0 && <span className={`font-mono text-[11px] font-bold ${activeTab === item.id ? 'text-white/90' : 'text-[#EA580C]'}`}>{item.count}</span>}
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
          </aside>
          <main className="mx-auto min-w-0 w-full max-w-326 bg-[#f4f6f9] px-4 py-5 sm:px-7 lg:px-8 lg:py-6.5 dark:bg-[#07111f]">
            <div className="mb-5 flex items-center gap-1.5 text-xs text-slate-400">
              <span className="font-semibold text-[#0B1F3A] dark:text-slate-200">{isAdmin ? t('admin.title') : t('client.title')}</span>
              <ChevronRight className="h-3.5 w-3.5" />
              <span>{tabTitles[activeTab]}</span>
            </div>
            <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-[clamp(22px,2.5vw,30px)] font-extrabold leading-tight tracking-tight text-[#0B1F3A] dark:text-white">{activeTab === 'overview' ? isAdmin ? t('admin.tabDashboard') : t('client.tabOverview') : tabTitles[activeTab]}</h1>
                <p className="mt-1 max-w-165 text-[13.5px] text-slate-500">
                  {activeTab === 'overview'
                    ? isAdmin ? t('admin.subtitle') : t('client.subtitle')
                    : activeTab === 'request' ? t('client.quotaForm') : t('client.accountInfoHelp')}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {!isAdmin && activeTab === 'overview' && <>
                  <button type="button" onClick={() => setActiveTab('licenses')} className="rounded-[9px] border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-slate-400 dark:border-slate-700 dark:bg-[#0D1A2E] dark:text-slate-200">{t('client.tabLicenses')}</button>
                  <button type="button" onClick={() => setActiveTab('request')} className="rounded-[9px] bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#122e55] dark:bg-[#EA580C] dark:hover:bg-[#C2410C]">{t('client.tabRequest')}</button>
                </>}
                {isAdmin && <button type="button" onClick={() => tokens && void loadAdminData(tokens.access_token)} className="rounded-md border border-slate-300 bg-white p-2 text-slate-600 hover:text-[#EA580C] dark:border-slate-700 dark:bg-[#0D1A2E] dark:text-slate-300" aria-label={t('portal.refreshData')}><RefreshCw className="h-4 w-4" /></button>}
                {isAdmin && activeTab === 'overview' && <button type="button" onClick={() => setActiveTab('requests')} className="rounded-[9px] bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#122e55] dark:bg-[#EA580C] dark:hover:bg-[#C2410C]">{t('portal.processPendingRequests')}</button>}
              </div>
            </div>
            {loading ? <PortalLoadingSkeleton
              variant={activeTab === 'overview' ? 'overview' : activeTab === 'request' ? 'form' : activeTab === 'profile' ? 'profile' : activeTab === 'settings' ? 'settings' : 'table'}
              label={t('common.loading')}
              isAdmin={isAdmin}
            /> : (
              <>
                {activeTab === 'overview' && isAdmin && <>
                  <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {[
                      [t('portal.users'), users.length, `${users.filter((item) => item.is_active).length} ${t('portal.active').toLowerCase()}`],
                      [t('admin.tabStores'), stores.length, `${activeStores} ${t('portal.online')}`],
                      [t('client.kpiActiveLicenses'), stores.filter((item) => item.licenseStatus === 'active').length, t('portal.validKeys')],
                      [t('portal.expiredLicenses'), stores.filter((item) => item.licenseStatus === 'expired').length, t('portal.renew')],
                      [t('client.kpiRequests'), pendingRequests.length, t('portal.awaitingApproval')],
                      [t('portal.rejectedRequests'), rejectedRequests.length, t('portal.history')],
                      [t('admin.tabDevices'), devices.filter((item) => item.status === 'active').length, t('portal.platforms')],
                      [t('portal.openAlerts'), alerts.length, t('portal.overQuota')],
                    ].map(([label, value, detail]) => (
                      <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]">
                        <p className="text-xs font-medium text-slate-500">{label}</p><p className="mt-2 text-[26px] font-extrabold leading-none tabular-nums text-[#0B1F3A] dark:text-white">{value}</p><p className="mt-1.5 text-[11px] text-slate-400">{detail}</p>
                      </div>
                    ))}
                  </div>
                  <div className="mb-5 grid gap-4 xl:grid-cols-[1.7fr_1fr]">
                    <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                        <div><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('portal.chartTitle')}</h2><p className="mt-0.5 text-xs text-slate-500">{t('portal.chartDescription')}</p></div>
                        <div className="flex gap-4 text-xs text-slate-500"><span className="text-[#0B1F3A] dark:text-blue-400">{t('portal.licensesLegend')}</span><span className="text-[#EA580C]">{t('portal.requestsLegend')}</span></div>
                      </div>
                      <div className="space-y-5 p-5">
                        {plans.map((plan) => {
                          const licensesForPlan = stores.filter((store) => store.planCode === plan.code && store.licenseStatus === 'active').length;
                          const requestsForPlan = requests.filter((request) => request.planCode === plan.code && request.status === 'pending').length;
                          const maxCount = Math.max(licensesForPlan, requestsForPlan, 1);
                          return <div key={plan.code}>
                            <div className="mb-1 flex justify-between text-xs"><span>{plan.name}</span><span className="text-slate-500">{licensesForPlan} licence(s) · {requestsForPlan} demande(s)</span></div>
                            <div className="flex h-1.75 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="bg-[#0B1F3A] dark:bg-blue-500" style={{ width: `${(licensesForPlan / maxCount) * 50}%` }} /><div className="bg-[#EA580C]" style={{ width: `${(requestsForPlan / maxCount) * 50}%` }} /></div>
                          </div>;
                        })}
                        {!plans.length && <p className="text-xs text-slate-500">{t('portal.noPlans')}</p>}
                      </div>
                    </section>
                    <section className="flex flex-col justify-between gap-4 rounded-[14px] border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]">
                      <div>
                        <h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('portal.annualRevenue')}</h2>
                        <p className="mb-3 mt-0.5 text-xs text-slate-500">{t('portal.activeLicensesPerPlan')}</p>
                        {plans.map((plan) => {
                          const count = stores.filter((store) => store.planCode === plan.code && store.licenseStatus === 'active').length;
                          return <div key={plan.code} className="flex justify-between border-b border-slate-100 py-2 text-xs last:border-0 dark:border-slate-800"><span>{plan.name} ({count})</span><strong>{formatPrice(count * plan.price, plan.currency)}</strong></div>;
                        })}
                        <div className="mt-2 flex justify-between text-sm font-bold"><span>{t('portal.annualTotalActive')}</span><strong>{formatPrice(stores.filter((store) => store.licenseStatus === 'active').reduce((total, store) => total + (plans.find((plan) => plan.code === store.planCode)?.price ?? 0), 0), plans[0]?.currency || 'MGA')}</strong></div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => setActiveTab('abuse')} className="min-w-0 rounded-lg bg-[#EA580C] px-2 py-2 text-center text-xs font-semibold leading-tight text-white">{t('portal.scanOverages')}</button>
                        <button type="button" onClick={() => setActiveTab('requests')} className="min-w-0 rounded-lg border border-slate-300 px-2 py-2 text-center text-xs font-semibold leading-tight text-slate-700 dark:border-slate-700 dark:text-slate-200">{t('portal.processPendingRequests')}</button>
                      </div>
                    </section>
                  </div>
                  <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                      <div><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('portal.priorityRequests')}</h2><p className="mt-0.5 text-xs text-slate-500">{t('portal.approveToIssueKey')}</p></div>
                      <button type="button" onClick={() => setActiveTab('requests')} className="text-xs font-semibold text-[#EA580C] hover:underline">{t('portal.viewAll')}</button>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-170 text-left text-xs">
                        <thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-[#091526]"><tr><th className="px-5 py-3">{t('client.tableTracking')}</th><th className="px-5 py-3">{t('portal.requesterEstablishment')}</th><th className="px-5 py-3">{t('client.tablePlan')}</th><th className="px-5 py-3">{t('client.tablePayment')}</th><th className="px-5 py-3 text-right">{t('portal.actions')}</th></tr></thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {pendingRequests.slice(0, 5).map((request) => <tr key={request.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                            <td className="whitespace-nowrap px-5 py-3 font-mono font-semibold text-[#EA580C]">{request.reference}</td><td className="px-5 py-3"><p className="font-semibold text-slate-800 dark:text-slate-100">{request.storeName}</p><p className="mt-0.5 text-[11px] text-slate-500">{request.contactName}</p></td><td className="px-5 py-3">{plans.find((plan) => plan.code === request.planCode)?.name || request.planCode}</td><td className="px-5 py-3"><p className="font-medium">{request.paymentMethod || '—'}</p><p className="mt-0.5 text-[10px] text-slate-500">{paymentStatusText(request.paymentStatus)}</p>{request.paymentReference && <p className="mt-0.5 font-mono text-[10px] text-slate-500">{request.paymentReference}</p>}</td>                                                        <td className="px-5 py-3 text-right"><button disabled={busy} onClick={() => void decideRequest(request, 'approve')} className="rounded-[7px] bg-emerald-700 px-2.5 py-1.5 font-semibold text-white disabled:opacity-50"><Check className="mr-1 inline h-3.5 w-3.5" />{t('admin.approve')}</button></td>
                          </tr>)}
                          {!pendingRequests.length && <tr><td colSpan={5} className="px-5 py-8 text-center text-slate-500">{t('portal.noPendingRequests')}</td></tr>}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>}
                {activeTab === 'overview' && !isAdmin && <>
                  <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {[
                      [t('client.kpiActiveLicenses'), licensedRequests.length, t('portal.validKeys')],
                      [t('client.kpiRequests'), pendingRequests.length, t('portal.awaitingApproval')],
                      [t('client.kpiStores'), clientEstablishments.length, t('portal.statusGenerated')],
                      [t('portal.rejectedRequests'), rejectedRequests.length, t('portal.history')],
                    ].map(([label, value, detail]) => <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]"><p className="text-xs font-medium text-slate-500">{label}</p><p className="mt-2 text-[26px] font-extrabold leading-none tabular-nums text-[#0B1F3A] dark:text-white">{value}</p><p className="mt-1.5 text-[11px] text-slate-400">{detail}</p></div>)}
                  </div>
                  <div className="mb-5 grid gap-4 xl:grid-cols-2">
                    <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]">
                      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800"><div><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('portal.quotaUsage')}</h2><p className="mt-0.5 text-xs text-slate-500">{primaryPlan ? `${primaryPlan.name} · ${primaryLicenseRequest?.storeName}` : t('portal.approvedRequestQuotas')}</p></div><button type="button" onClick={() => setActiveTab('stores')} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold dark:border-slate-700">{t('portal.manageFleet')}</button></div>
                      <div className="space-y-5 p-5">
                        <div><div className="mb-2 flex justify-between text-xs"><span>{t('portal.plannedDevices')}</span><strong>{primaryLicenseRequest?.requestedDevices ?? 0}{primaryPlan?.maxDevices ? ` / ${primaryPlan.maxDevices}` : ''}</strong></div><div className="h-1.75 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-[#EA580C]" style={{ width: `${primaryPlan?.maxDevices ? Math.min(100, (primaryLicenseRequest?.requestedDevices ?? 0) / primaryPlan.maxDevices * 100) : 0}%` }} /></div></div>
                        <div><div className="mb-2 flex justify-between text-xs"><span>{t('portal.licensedEstablishments')}</span><strong>{clientEstablishments.length}{primaryPlan?.maxStores ? ` / ${primaryPlan.maxStores}` : ''}</strong></div><div className="h-1.75 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-[#0B1F3A] dark:bg-blue-500" style={{ width: `${primaryPlan?.maxStores ? Math.min(100, clientEstablishments.length / primaryPlan.maxStores * 100) : 0}%` }} /></div></div>
                      </div>
                    </section>
                    <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]">
                      <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('portal.recentActivity')}</h2><p className="mt-0.5 text-xs text-slate-500">{t('portal.recentUpdates')}</p></div>
                      <div className="divide-y divide-slate-100 px-5 dark:divide-slate-800">{requests.slice(0, 3).map((request) => <div key={request.id} className="py-3"><p className="text-xs font-semibold">{request.storeName} · {statusText(request.status)}</p><p className="mt-1 text-[11px] text-slate-500">{formatDate(request.createdAt)}{request.paymentReference ? ` · ${request.paymentReference}` : ''}</p></div>)}{!requests.length && <p className="py-6 text-xs text-slate-500">{t('portal.noActivity')}</p>}</div>
                    </section>
                  </div>
                  <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800"><div><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('client.requestHistory')}</h2><p className="mt-0.5 text-xs text-slate-500">{t('portal.requestHistoryHelp')}</p></div><button type="button" onClick={() => setActiveTab('requests')} className="text-xs font-semibold text-[#EA580C] hover:underline">{t('portal.showAll')}</button></div>
                    <RequestTable requests={requests.slice(0, 5)} plans={plans} statusText={statusText} paymentStatusText={paymentStatusText} paymentHeader={t('client.tablePayment')} statusClass={statusClass} onDownload={(request) => void getLicenseFile(request)} copiedReference={copiedReference} />
                  </section>
                </>}
                {activeTab === 'request' && !isAdmin && (
                  <form onSubmit={submitLicenseRequest} className="max-w-3xl space-y-5 rounded-[14px] border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(11,31,58,0.05)] sm:p-6 dark:border-slate-800 dark:bg-[#0D1A2E]">
                    <div><h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">{t('portal.choosePlan')}</h2><p className="mt-1 text-xs text-slate-500">{t('portal.requestSubmissionHelp')}</p></div>
                    <div className="grid gap-3 sm:grid-cols-3">{plans.map((plan) => <button key={plan.code} type="button" onClick={() => { setSelectedPlan(plan.code); setRequestedDevices((count) => Math.min(count, plan.maxDevices || count)); setDeclaredStores((current) => current.slice(0, plan.maxStores)); }} className={`rounded-[11px] border p-4 text-left transition-colors ${selectedPlan === plan.code ? 'border-[#EA580C] bg-orange-50 dark:bg-orange-950/20' : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 dark:border-slate-800 dark:bg-[#091526]'}`}><span className="font-bold text-[#0B1F3A] dark:text-white">{plan.name}</span><span className="mt-2 block font-mono text-sm font-bold text-[#EA580C]">{formatPrice(plan.price, plan.currency)} / an</span><span className="mt-1 block text-xs text-slate-500">{plan.maxStores} établissement(s) · {plan.maxDevices ?? '—'} appareil(s)</span></button>)}</div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">{t('client.ownerName')}<input required readOnly value={profile?.fullName || user.full_name} className="mt-1.5 w-full rounded-[9px] border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">{t('client.workPhone')}<input required type="tel" value={requestPhone || profile?.phone || ''} onChange={(event) => setRequestPhone(event.target.value)} className="mt-1.5 w-full rounded-[9px] border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">{t('client.businessName')}<input required value={storeName} onChange={(event) => setStoreName(event.target.value)} className="mt-1.5 w-full rounded-[9px] border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">{t('client.businessActivity')}<PortalDropdown className="mt-1.5" value={businessActivity} onChange={setBusinessActivity} options={[
                        { value: 'Commerce général', label: t('portal.activityGeneral') },
                        { value: 'Épicerie et alimentation', label: t('portal.activityGrocery') },
                        { value: 'Quincaillerie', label: t('portal.activityHardware') },
                        { value: 'Pharmacie', label: t('portal.activityPharmacy') },
                        { value: 'Restauration', label: t('portal.activityRestaurant') },
                      ]} /></label>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 sm:col-span-2">{t('client.fullAddress')}<input required value={address} onChange={(event) => setAddress(event.target.value)} className="mt-1.5 w-full rounded-[9px] border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">{t('client.nifOptional')}<input value={nif} onChange={(event) => setNif(event.target.value)} className="mt-1.5 w-full rounded-[9px] border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">{t('client.statOptional')}<input value={stat} onChange={(event) => setStat(event.target.value)} className="mt-1.5 w-full rounded-[9px] border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">{t('client.requestedDevices')} {plans.find((plan) => plan.code === selectedPlan)?.maxDevices ?? 1})<input type="number" min={1} max={plans.find((plan) => plan.code === selectedPlan)?.maxDevices ?? 1} value={requestedDevices} onChange={(event) => setRequestedDevices(Number(event.target.value))} className="mt-1.5 w-full rounded-[9px] border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">{t('client.paymentMethod')}<PortalDropdown className="mt-1.5" value={paymentMethod} onChange={setPaymentMethod} options={['MVola', 'Orange Money', 'Airtel Money', 'Virement BNI / BOA'].map((label) => ({ value: label, label }))} /></label>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 sm:col-span-2">{t('client.paymentReference')}<input value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} className="mt-1.5 w-full rounded-[9px] border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                      {selectedPlan === 'standard-2026' && <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 sm:col-span-2">{t('client.deviceInfo')}<input value={deviceInfo} onChange={(event) => setDeviceInfo(event.target.value)} className="mt-1.5 w-full rounded-[9px] border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" placeholder={t('client.deviceExample')} /></label>}
                    </div>
                    {(plans.find((plan) => plan.code === selectedPlan)?.maxStores || 1) > 1 && <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                      <div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-bold">{t('client.storesToLink')}</h3><button type="button" disabled={declaredStores.length >= (plans.find((plan) => plan.code === selectedPlan)?.maxStores || 1)} onClick={() => setDeclaredStores((current) => [...current, { name: '', address: '', phone: '' }])} className="text-xs font-semibold text-[#EA580C] disabled:opacity-50">{t('client.addStore')}</button></div>
                      <div className="space-y-3">{declaredStores.map((store, index) => <div key={index} className="grid gap-2 sm:grid-cols-3"><input aria-label={`${t('client.storePlaceholder')} ${index + 1} ${t('client.namePlaceholder')}`} value={store.name} onChange={(event) => setDeclaredStores((current) => current.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#091526]" placeholder={`${t('client.storePlaceholder')} ${index + 1}`} /><input aria-label={`${t('client.storePlaceholder')} ${index + 1} ${t('client.addressPlaceholder')}`} value={store.address} onChange={(event) => setDeclaredStores((current) => current.map((item, i) => i === index ? { ...item, address: event.target.value } : item))} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#091526]" placeholder={t('client.addressPlaceholder')} /><input aria-label={`${t('client.storePlaceholder')} ${index + 1} ${t('client.phonePlaceholder')}`} value={store.phone} onChange={(event) => setDeclaredStores((current) => current.map((item, i) => i === index ? { ...item, phone: event.target.value } : item))} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#091526]" placeholder={t('client.phonePlaceholder')} /></div>)}</div>
                    </div>}
                    <label className="flex items-start gap-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300"><input type="checkbox" checked={acceptedTerms} onChange={(event) => setAcceptedTerms(event.target.checked)} className="mt-0.5 accent-[#EA580C]" /><span>{t('client.termsConfirm')}</span></label>
                    <button disabled={busy || loading || !selectedPlan} className="rounded-[9px] bg-[#0B1F3A] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#122e55] disabled:opacity-60 dark:bg-[#EA580C] dark:hover:bg-[#C2410C]">{busy ? t('common.loading') : t('client.submitRequest')}</button>
                  </form>
                )}
                {activeTab === 'requests' && (
                  <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                      <div><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{isAdmin ? t('portal.allRequests') : t('client.requestHistory')}</h2><p className="mt-0.5 text-xs text-slate-500">{isAdmin ? t('portal.reviewRequests') : t('portal.followRequestProgress')}</p></div>
                      <div className="flex flex-wrap gap-2">
                        <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 dark:border-slate-700"><Search className="h-3.5 w-3.5 text-slate-400" /><input value={requestSearch} onChange={(event) => setRequestSearch(event.target.value)} className="w-36 bg-transparent py-2 text-xs outline-none" placeholder={t('portal.searchReferenceOrStore')} /></label>
                        <PortalDropdown value={requestStatus} onChange={setRequestStatus} options={[{ value: 'all', label: t('portal.allStatuses') }, { value: 'pending', label: t('portal.statusPending') }, ...(isAdmin ? [{ value: 'pending_payment', label: t('portal.paymentToVerify') }] : []), { value: 'approved', label: t('portal.statusGenerated') }, { value: 'rejected', label: t('portal.statusRejected') }]} className="min-w-42.5" />
                      </div>
                    </div>
                    <RequestTable requests={visibleRequests} plans={plans} statusText={statusText} paymentStatusText={paymentStatusText} paymentHeader={t('client.tablePayment')} statusClass={statusClass} onDownload={(request) => void getLicenseFile(request)} copiedReference={copiedReference} admin={isAdmin} busy={busy} onDecision={(request, decision) => void decideRequest(request, decision)} />
                  </section>
                )}
                {activeTab === 'licenses' && (
                  <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]">
                    <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{isAdmin ? t('admin.tabLicenses') : t('client.tabLicenses')}</h2><p className="mt-0.5 text-xs text-slate-500">{t('portal.licenseDownloadHelp')}</p></div>
                    <RequestTable requests={(isAdmin ? requests.filter((request) => request.downloadAvailable) : licensedRequests).filter((request) => !isAdmin || !adminSearch || matchesPortalSearch(adminSearch, [request.reference, request.contactName, request.email, request.storeName, request.paymentReference, request.id]))} plans={plans} statusText={statusText} paymentStatusText={paymentStatusText} paymentHeader={t('client.tablePayment')} statusClass={statusClass} onDownload={(request) => void getLicenseFile(request)} copiedReference={copiedReference} />
                  </section>
                )}
                {activeTab === 'stores' && (isAdmin ? (
                  <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]">
                    <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('portal.syncedEstablishments')}</h2></div>
                    <div className="overflow-x-auto"><table className="w-full min-w-175 text-left text-xs"><thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-[#091526]"><tr><th className="px-5 py-3">{t('client.tableEstablishment')}</th><th className="px-5 py-3">{t('portal.customer')}</th><th className="px-5 py-3">{t('portal.planLicense')}</th><th className="px-5 py-3">{t('portal.devices')}</th><th className="px-5 py-3">{t('portal.status')}</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{visibleAdminStores.map((store) => <tr key={store.id}><td className="px-5 py-3"><p className="font-semibold">{store.name}</p><p className="mt-0.5 font-mono text-[10px] text-slate-500">{store.storeCode}</p></td><td className="px-5 py-3">{store.ownerName}<p className="mt-0.5 text-[10px] text-slate-500">{store.ownerEmail}</p></td><td className="px-5 py-3">{store.planCode || '—'} · {store.licenseStatus ? statusText(store.licenseStatus) : '—'}</td><td className="px-5 py-3">{store.activeDevices}/{store.maxDevices ?? '—'}</td><td className="px-5 py-3">{statusText(store.status)}</td></tr>)}{!visibleAdminStores.length && <tr><td colSpan={5} className="px-5 py-8 text-center text-slate-500">{t('admin.searchNoResults')}</td></tr>}</tbody></table></div>
                  </section>
                ) : (
                  <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]">
                    <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('portal.linkedEstablishments')}</h2></div>
                    <div className="overflow-x-auto"><table className="w-full min-w-155 text-left text-xs"><thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-[#091526]"><tr><th className="px-5 py-3">{t('client.tableEstablishment')}</th><th className="px-5 py-3">{t('client.tablePlan')}</th><th className="px-5 py-3">{t('client.tableTracking')}</th><th className="px-5 py-3">{t('client.tableStatus')}</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{clientEstablishments.map((request) => <tr key={request.id}><td className="px-5 py-3 font-semibold">{request.storeName}</td><td className="px-5 py-3">{plans.find((plan) => plan.code === request.planCode)?.name || request.planCode}</td><td className="px-5 py-3 font-mono text-[#EA580C]">{request.reference}</td><td className="px-5 py-3">{statusText(request.status)}</td></tr>)}{!clientEstablishments.length && <tr><td colSpan={4} className="px-5 py-8 text-center text-slate-500">{t('portal.noLinkedEstablishments')}</td></tr>}</tbody></table></div>
                  </section>
                ))}
                {activeTab === 'devices' && isAdmin && <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('portal.registeredDevices')}</h2></div><div className="overflow-x-auto"><table className="w-full min-w-175 text-left text-xs"><thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-[#091526]"><tr><th className="px-5 py-3">{t('client.device')}</th><th className="px-5 py-3">{t('client.tableEstablishment')}</th><th className="px-5 py-3">{t('portal.customer')}</th><th className="px-5 py-3">{t('portal.lastActivity')}</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{devices.map((device) => <tr key={device.id}><td className="px-5 py-3"><p className="font-semibold">{device.deviceName}</p><p className="mt-0.5 text-[10px] text-slate-500">{device.platform} · {statusText(device.status)}</p></td><td className="px-5 py-3">{device.storeName}</td><td className="px-5 py-3">{device.ownerName}<p className="mt-0.5 text-[10px] text-slate-500">{device.ownerEmail}</p></td><td className="px-5 py-3">{device.lastSeenAt ? formatDate(device.lastSeenAt) : '—'}</td></tr>)}{!devices.length && <tr><td colSpan={4} className="px-5 py-8 text-center text-slate-500">{t('portal.noDevices')}</td></tr>}</tbody></table></div></section>}
                {activeTab === 'abuse' && isAdmin && <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('portal.quotaAlerts')}</h2></div><div className="divide-y divide-slate-100 dark:divide-slate-800">{alerts.map((alert, index) => <article key={`${alert.ownerEmail}-${alert.detectedAt}-${index}`} className="grid gap-2 px-5 py-4 sm:grid-cols-4"><p className="font-semibold">{alert.ownerEmail}</p><p className="text-slate-600 dark:text-slate-300">{alert.planName}</p><p className="text-slate-600 dark:text-slate-300">{alert.quota}: {alert.observed}/{alert.allowed}</p><p className="text-slate-500">{formatDate(alert.detectedAt)}</p></article>)}{!alerts.length && <p className="px-5 py-8 text-center text-xs text-slate-500">{t('portal.noOpenAlerts')}</p>}</div></section>}
                {activeTab === 'users' && isAdmin && <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('portal.users')}</h2></div><div className="overflow-x-auto"><table className="w-full min-w-175 text-left text-xs"><thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-[#091526]"><tr><th className="px-5 py-3">{t('portal.name')}</th><th className="px-5 py-3">{t('client.accountEmail')}</th><th className="px-5 py-3">{t('portal.accountType')}</th><th className="px-5 py-3">{t('admin.tabStores')}</th><th className="px-5 py-3">{t('portal.status')}</th><th className="px-5 py-3 text-right">{t('portal.action')}</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{visibleAdminUsers.map((account) => <tr key={account.id}><td className="px-5 py-3 font-semibold">{account.full_name}</td><td className="px-5 py-3">{account.email}</td><td className="px-5 py-3">{account.account_type}</td><td className="px-5 py-3">{account.store_count ?? 0}</td><td className="px-5 py-3">{account.is_active ? t('portal.active') : t('portal.inactive')}</td><td className="px-5 py-3 text-right"><button disabled={busy} onClick={() => void setAccountActive(account)} className="rounded-[7px] border border-slate-200 px-2.5 py-1.5 font-semibold hover:border-[#EA580C] disabled:opacity-50 dark:border-slate-700">{account.is_active ? t('portal.deactivate') : t('portal.reactivate')}</button></td></tr>)}{!visibleAdminUsers.length && <tr><td colSpan={6} className="px-5 py-8 text-center text-slate-500">{t('admin.searchNoResults')}</td></tr>}</tbody></table></div></section>}
                {activeTab === 'billing' && !isAdmin && <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-[0_1px_2px_rgba(11,31,58,0.05)] dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800"><div><h2 className="text-[15px] font-bold text-[#0B1F3A] dark:text-white">{t('client.billingHeading')}</h2><p className="mt-0.5 text-xs text-slate-500">{t('client.billingSubtitle')}</p></div><button type="button" onClick={() => { const rows = [[t('client.paymentReference'), t('client.paymentObject'), t('client.paymentMethod'), t('client.tableStatus'), t('client.paymentAmount'), t('client.tableDate')], ...paymentRequests.map((request) => [request.paymentReference, `${plans.find((plan) => plan.code === request.planCode)?.name || request.planCode} — ${request.storeName}`, request.paymentMethod, request.paymentStatus, plans.find((plan) => plan.code === request.planCode)?.price ?? '', request.createdAt])]; const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\\r\\n'); const url = URL.createObjectURL(new Blob([`\\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = 'varotra-paiements.csv'; link.click(); URL.revokeObjectURL(url); }} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:border-[#EA580C] dark:border-slate-700 dark:text-slate-200">{t('client.exportCsv')}</button></div><div className="overflow-x-auto"><table className="w-full min-w-225 text-left text-xs"><thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-[#091526]"><tr><th className="px-5 py-3">{t('client.paymentReference')}</th><th className="px-5 py-3">{t('client.paymentObject')}</th><th className="px-5 py-3">{t('client.paymentMethod')}</th><th className="px-5 py-3">{t('client.tableStatus')}</th><th className="px-5 py-3 text-right">{t('client.paymentAmount')}</th><th className="px-5 py-3">{t('client.tableDate')}</th><th className="px-5 py-3 text-right">{t('client.receipt')}</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{paymentRequests.map((request) => { const plan = plans.find((item) => item.code === request.planCode); return <tr key={request.id}><td className="px-5 py-3 font-mono text-[#EA580C]">{request.paymentReference}</td><td className="px-5 py-3">{plan?.name || request.planCode} — {request.storeName}</td><td className="px-5 py-3">{request.paymentMethod || '—'}</td><td className="px-5 py-3">{request.paymentStatus === 'verified' ? t('client.paymentVerified') : request.paymentStatus === 'pending_verification' ? t('client.paymentPending') : t('client.paymentUnpaid')}</td><td className="px-5 py-3 text-right tabular-nums">{plan ? formatPrice(plan.price, plan.currency) : '—'}</td><td className="px-5 py-3">{formatDate(request.createdAt)}</td><td className="px-5 py-3 text-right"><button type="button" onClick={() => window.print()} className="text-xs font-semibold text-[#EA580C] hover:underline">{t('client.receipt')}</button></td></tr>; })}{!paymentRequests.length && <tr><td colSpan={7} className="px-5 py-8 text-center text-slate-500">{t('client.noPayments')}</td></tr>}</tbody></table></div></section>}
                {activeTab === 'support' && !isAdmin && <div className="grid gap-5 xl:grid-cols-2"><section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="text-[15px] font-bold">{t('client.faqHeading')}</h2></div><div className="divide-y divide-slate-100 px-5 dark:divide-slate-800">{faqs.map((faq) => <details key={faq.id} className="py-3"><summary className="cursor-pointer text-sm font-semibold">{lang === 'en' ? faq.questionEn || faq.questionFr : lang === 'mg' ? faq.questionMg || faq.questionFr : faq.questionFr}</summary><p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{lang === 'en' ? faq.answerEn || faq.answerFr : lang === 'mg' ? faq.answerMg || faq.answerFr : faq.answerFr}</p></details>)}{!faqs.length && <p className="py-6 text-xs text-slate-500">{t('client.noFaq')}</p>}</div></section><div className="space-y-5"><form onSubmit={submitSupportTicket} className="space-y-3 rounded-[14px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1A2E]"><h2 className="text-[15px] font-bold">{t('client.openTicket')}</h2><label className="block text-xs font-semibold">{t('client.ticketSubject')}<input required maxLength={160} value={ticketSubject} onChange={(event) => setTicketSubject(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label><label className="block text-xs font-semibold">{t('client.ticketCategory')}<PortalDropdown className="mt-1.5" value={ticketCategory} onChange={setTicketCategory} options={[
                    { value: 'Activation et clé', label: t('portal.ticketActivation') },
                    { value: 'Synchronisation cloud', label: t('portal.ticketCloudSync') },
                    { value: 'Paiement et facturation', label: t('portal.ticketBilling') },
                    { value: 'Changement d’appareil', label: t('portal.ticketDeviceChange') },
                  ]} /></label><label className="block text-xs font-semibold">{t('client.ticketMessage')}<textarea required maxLength={5000} value={ticketMessage} onChange={(event) => setTicketMessage(event.target.value)} rows={4} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label><button disabled={busy} className="rounded-lg bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white dark:bg-[#EA580C]">{t('client.sendTicket')}</button></form><section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="text-[15px] font-bold">{t('client.myTickets')}</h2></div><div className="divide-y divide-slate-100 dark:divide-slate-800">{tickets.map((ticket) => <article key={ticket.id} className="px-5 py-3"><div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold">{ticket.subject}</p><span className="text-[11px] text-slate-500">{statusText(ticket.status)}</span></div><p className="mt-1 text-xs text-slate-500">{ticket.category} · {formatDate(ticket.createdAt)}</p>{ticket.adminReply && <p className="mt-2 border-l-2 border-[#EA580C] pl-2 text-xs">{ticket.adminReply}</p>}</article>)}{!tickets.length && <p className="px-5 py-6 text-xs text-slate-500">{t('client.noTickets')}</p>}</div></section></div></div>}
                {activeTab === 'profile' && profileForm && (
                  <div className="max-w-3xl space-y-5">
                    {error && <p role="alert" className="rounded-[10px] border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">{error}</p>}
                    {busy && <p role="status" className="text-xs text-slate-500">{t('common.loading')}</p>}
                    {notice && <p role="status" className="rounded-[10px] border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">{notice}</p>}
                    {isAdmin && <section className="rounded-[14px] border border-slate-200 bg-linear-to-r from-[#0B1F3A] to-[#173B67] p-5 text-white shadow-sm">
                      <p className="text-xs font-semibold uppercase tracking-wide text-blue-100">{t('admin.profileTitle')}</p>
                      <h2 className="mt-1 text-xl font-bold">{profileForm.fullName}</h2>
                      <p className="mt-1 text-sm text-blue-100">{profileForm.email}</p>
                      <div className="mt-4 flex flex-wrap gap-2 text-[11px]">
                        <span className="rounded-full bg-white/15 px-3 py-1.5 font-semibold">{profileForm.preferredLanguage.toUpperCase()}</span>
                        <span className="rounded-full bg-emerald-400/20 px-3 py-1.5 font-semibold">{user?.is_active ? t('client.accountActive') : t('client.accountInactive')}</span>
                      </div>
                    </section>}
                    <section className="flex flex-wrap items-center gap-4 rounded-[14px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1A2E]">
                      {profileAvatarUrl ? (
                        <img src={profileAvatarUrl} alt="" className="h-16 w-16 rounded-full object-cover ring-2 ring-slate-100 dark:ring-slate-700" />
                      ) : (
                        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#0B1F3A] text-lg font-bold text-white dark:bg-[#EA580C]">
                          {profileForm.fullName.trim().split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <div className="min-w-55 flex-1">
                        <h2 className="text-[15px] font-bold">{t('client.profilePhoto')}</h2>
                        <p className="mt-1 text-xs text-slate-500">{t('client.profilePhotoHelp')}</p>
                        {profileAvatarError && <p role="alert" className="mt-2 text-xs text-rose-700 dark:text-rose-300">{profileAvatarError}</p>}
                        <div className="mt-3 flex flex-wrap gap-2">
                          <label className={`cursor-pointer rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold hover:border-[#EA580C] dark:border-slate-700 ${busy ? 'pointer-events-none opacity-50' : ''}`}>
                            {t('client.changePhoto')}
                            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={busy} onChange={(event) => void uploadProfileAvatar(event)} />
                          </label>
                          {profileForm.avatarFileId && <button type="button" disabled={busy} onClick={() => void removeProfileAvatar()} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 hover:border-rose-400 hover:text-rose-700 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:text-rose-300">{t('client.removePhoto')}</button>}
                        </div>
                      </div>
                    </section>

                    <form onSubmit={saveProfile} className="space-y-5 rounded-[14px] border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#0D1A2E]">
                      <div>
                        <h2 className="text-[15px] font-bold">{t('client.accountInfo')}</h2>
                        <p className="mt-1 text-xs text-slate-500">{t('client.accountInfoHelp')}</p>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="text-xs font-semibold">{t('client.profileName')}<input required maxLength={160} value={profileForm.fullName} onChange={(event) => setProfileForm({ ...profileForm, fullName: event.target.value })} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                        <label className="text-xs font-semibold">{t('client.accountEmail')}<input type="email" value={profileForm.email} readOnly className="mt-1.5 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-normal text-slate-500 dark:border-slate-800 dark:bg-[#091526]" /></label>
                        <label className="text-xs font-semibold">{t('client.phone')}<input type="tel" maxLength={40} value={profileForm.phone} onChange={(event) => setProfileForm({ ...profileForm, phone: event.target.value })} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                        <label className="text-xs font-semibold">{t('client.company')}<input maxLength={160} value={profileForm.companyName} onChange={(event) => setProfileForm({ ...profileForm, companyName: event.target.value })} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                        <label className="text-xs font-semibold">NIF<input maxLength={64} value={profileForm.taxIdentifier} onChange={(event) => setProfileForm({ ...profileForm, taxIdentifier: event.target.value })} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                        <label className="text-xs font-semibold">STAT<input maxLength={64} value={profileForm.statisticalIdentifier} onChange={(event) => setProfileForm({ ...profileForm, statisticalIdentifier: event.target.value })} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                        <label className="text-xs font-semibold">{t('client.preferredLanguage')}<PortalDropdown className="mt-1.5" value={profileForm.preferredLanguage} onChange={(value) => setProfileForm({ ...profileForm, preferredLanguage: value as PortalProfile['preferredLanguage'] })} options={[{ value: 'fr', label: 'Français' }, { value: 'mg', label: 'Malagasy' }, { value: 'en', label: 'English' }]} /></label>
                      </div>
                      <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                        <h3 className="text-sm font-bold">{t('client.notificationSettings')}</h3>
                        <label className="flex items-start gap-2.5 text-xs"><input type="checkbox" checked={profileForm.licenseNotifications} onChange={(event) => setProfileForm({ ...profileForm, licenseNotifications: event.target.checked })} className="mt-0.5 accent-[#EA580C]" /><span><span className="font-semibold">{t('client.licenseNotifications')}</span><span className="mt-0.5 block text-slate-500">{t('client.licenseNotificationsHelp')}</span></span></label>
                        <label className="flex items-start gap-2.5 text-xs"><input type="checkbox" checked={profileForm.supportNotifications} onChange={(event) => setProfileForm({ ...profileForm, supportNotifications: event.target.checked })} className="mt-0.5 accent-[#EA580C]" /><span><span className="font-semibold">{t('client.supportNotifications')}</span><span className="mt-0.5 block text-slate-500">{t('client.supportNotificationsHelp')}</span></span></label>
                      </div>
                      <label className="flex items-center gap-2 border-t border-slate-100 pt-4 text-xs dark:border-slate-800"><input type="checkbox" checked={profileForm.twoFactorPreference} onChange={(event) => setProfileForm({ ...profileForm, twoFactorPreference: event.target.checked })} className="accent-[#EA580C]" />{t('client.twoFactorPreference')}</label>
                      <button disabled={busy} className="rounded-lg bg-[#0B1F3A] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 dark:bg-[#EA580C]">{busy ? t('common.loading') : t('common.save')}</button>
                    </form>

                    <form onSubmit={changePassword} className="space-y-4 rounded-[14px] border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#0D1A2E]">
                      <div><h2 className="text-[15px] font-bold">{t('client.securitySettings')}</h2><p className="mt-1 text-xs text-slate-500">{t('client.changePasswordHelp')}</p></div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="text-xs font-semibold sm:col-span-2">{t('client.currentPassword')}<input required type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                        <label className="text-xs font-semibold">{t('client.newPassword')}<input required minLength={8} maxLength={128} type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                        <label className="text-xs font-semibold">{t('client.confirmNewPassword')}<input required minLength={8} maxLength={128} type="password" autoComplete="new-password" value={confirmNewPassword} onChange={(event) => setConfirmNewPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>
                      </div>
                      <button disabled={busy} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold hover:border-[#EA580C] disabled:opacity-50 dark:border-slate-700">{busy ? t('common.loading') : t('client.updatePassword')}</button>
                    </form>

                    <section className="flex flex-wrap items-center justify-between gap-4 rounded-[14px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1A2E]">
                      <div><h2 className="text-[15px] font-bold">{t('client.activeSessions')}</h2><p className="mt-1 max-w-xl text-xs text-slate-500">{t('client.activeSessionsHelp')}</p></div>
                      <button type="button" disabled={busy} onClick={() => { if (window.confirm(t('client.revokeSessionsConfirm'))) void revokeSessions(); }} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold hover:border-[#EA580C] disabled:opacity-50 dark:border-slate-700">{t('client.revokeSessions')}</button>
                    </section>

                    {!isAdmin && <section className="rounded-[14px] border border-rose-200 bg-rose-50/70 p-5 dark:border-rose-900/70 dark:bg-rose-950/20">
                      <h2 className="text-[15px] font-bold text-rose-800 dark:text-rose-200">{t('client.dangerZone')}</h2>
                      <p className="mt-1 max-w-2xl text-xs leading-relaxed text-rose-700 dark:text-rose-300">{t('client.deactivateAccountHelp')}</p>
                      {!deactivateDialogOpen ? (
                        <button type="button" disabled={busy} onClick={() => { setDeactivateConfirmationEmail(''); setDeactivateDialogOpen(true); }} className="mt-4 rounded-lg border border-rose-300 px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:text-rose-200 dark:hover:bg-rose-950/50">{t('client.deactivateAccount')}</button>
                      ) : (
                        <form onSubmit={deactivateAccount} className="mt-4 space-y-3">
                          <label className="block text-xs font-semibold text-rose-900 dark:text-rose-100">{t('client.confirmAccountEmail')}<input required type="email" autoComplete="email" value={deactivateConfirmationEmail} onChange={(event) => setDeactivateConfirmationEmail(event.target.value)} className="mt-1.5 w-full max-w-md rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm font-normal text-slate-900 dark:border-rose-800 dark:bg-[#091526] dark:text-white" /></label>
                          <div className="flex flex-wrap gap-2">
                            <button disabled={busy} className="rounded-lg bg-rose-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{t('client.confirmDeactivate')}</button>
                            <button type="button" disabled={busy} onClick={() => setDeactivateDialogOpen(false)} className="rounded-lg border border-rose-300 px-3 py-2 text-xs font-semibold text-rose-800 dark:border-rose-800 dark:text-rose-200">{t('common.cancel')}</button>
                          </div>
                        </form>
                      )}
                    </section>}
                  </div>
                )}
                {activeTab === 'profile' && !profileForm && (profileLoading
                  ? <PortalLoadingSkeleton variant="profile" label={t('common.loading')} />
                  : <section role={profileLoadError ? 'alert' : 'status'} className={`max-w-3xl rounded-[14px] border p-5 text-sm ${profileLoadError ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300' : 'border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-[#0D1A2E] dark:text-slate-300'}`}>
                    {profileLoadError || t('client.profileError')}
                  </section>)}
                {activeTab === 'messages' && isAdmin && <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="text-[15px] font-bold">{t('admin.tabMessages')}</h2></div><div className="divide-y divide-slate-100 dark:divide-slate-800">{tickets.map((ticket) => <article key={ticket.id} className="flex flex-wrap items-start justify-between gap-4 px-5 py-4"><div><p className="font-semibold">{ticket.subject}</p><p className="mt-0.5 text-xs text-slate-500">{ticket.ownerName} · {ticket.ownerEmail} · {ticket.category}</p><p className="mt-2 whitespace-pre-wrap text-xs">{ticket.message}</p>{ticket.adminReply && <p className="mt-2 border-l-2 border-[#EA580C] pl-2 text-xs text-slate-500">{ticket.adminReply}</p>}</div>{ticket.status !== 'closed' && <button disabled={busy} onClick={() => void replyToTicket(ticket)} className="rounded-lg bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 dark:bg-[#EA580C]">{t('admin.replyTicket')}</button>}</article>)}{!tickets.length && <p className="px-5 py-8 text-center text-xs text-slate-500">{t('admin.noMessages')}</p>}</div></section>}
                {activeTab === 'settings' && isAdmin && <div className="grid gap-5 xl:grid-cols-2"><form onSubmit={saveCmsSettings} className="space-y-4 rounded-[14px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1A2E]"><h2 className="text-[15px] font-bold">{t('admin.settingsTitle')}</h2>{[['supportEmail', t('admin.supportEmail')], ['address', t('admin.companyAddress')], ['siteName', t('admin.siteName')]].map(([key, label]) => <label key={key} className="block text-xs font-semibold">{label}<input value={String(cmsSettings[key] ?? '')} onChange={(event) => setCmsSettings((current) => ({ ...current, [key]: event.target.value }))} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#091526]" /></label>)}<button disabled={busy} className="rounded-lg bg-[#0B1F3A] px-4 py-2.5 text-xs font-semibold text-white dark:bg-[#EA580C]">{t('common.save')}</button></form><div className="space-y-4 rounded-[14px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1A2E]"><h2 className="text-[15px] font-bold">{t('admin.faqManagement')}</h2><form onSubmit={createFaq} className="space-y-2"><input required value={newFaq.questionFr} onChange={(event) => setNewFaq({ ...newFaq, questionFr: event.target.value })} placeholder={t('admin.faqQuestion')} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#091526]" /><textarea required value={newFaq.answerFr} onChange={(event) => setNewFaq({ ...newFaq, answerFr: event.target.value })} placeholder={t('admin.faqAnswer')} rows={3} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#091526]" /><input value={newFaq.questionMg} onChange={(event) => setNewFaq({ ...newFaq, questionMg: event.target.value })} placeholder={t('admin.faqQuestionMg')} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#091526]" /><textarea value={newFaq.answerMg} onChange={(event) => setNewFaq({ ...newFaq, answerMg: event.target.value })} placeholder={t('admin.faqAnswerMg')} rows={2} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#091526]" /><input value={newFaq.questionEn} onChange={(event) => setNewFaq({ ...newFaq, questionEn: event.target.value })} placeholder={t('admin.faqQuestionEn')} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#091526]" /><textarea value={newFaq.answerEn} onChange={(event) => setNewFaq({ ...newFaq, answerEn: event.target.value })} placeholder={t('admin.faqAnswerEn')} rows={2} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#091526]" /><button disabled={busy} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold dark:border-slate-700">{t('admin.addFaq')}</button></form><div className="divide-y divide-slate-100 dark:divide-slate-800">{faqs.map((faq) => <div key={faq.id} className="flex items-center justify-between gap-3 py-2"><p className="text-xs font-semibold">{faq.questionFr}</p><button disabled={busy} onClick={() => void deleteFaq(faq)} className="text-xs font-semibold text-rose-700 dark:text-rose-300">{t('common.delete')}</button></div>)}</div></div></div>}
                {activeTab === 'logs' && isAdmin && <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="text-[15px] font-bold">{t('admin.auditTitle')}</h2></div><div className="divide-y divide-slate-100 dark:divide-slate-800">{auditLogs.map((log, index) => <article key={String(log.id ?? index)} className="grid gap-1 px-5 py-3 sm:grid-cols-[1fr_2fr_1fr]"><p className="font-mono text-[11px] font-bold text-[#EA580C]">{String(log.action ?? '—')}</p><p className="text-xs">{String(log.actorEmail ?? '—')} · {String(log.entityType ?? '')} {String(log.entityId ?? '')}</p><p className="text-[11px] text-slate-500">{typeof log.occurredAt === 'string' ? formatDate(log.occurredAt) : '—'}</p></article>)}{!auditLogs.length && <p className="px-5 py-8 text-center text-xs text-slate-500">{t('admin.noAuditLogs')}</p>}</div></section>}
              </>
            )}
          </main>
        </div>
      )}
      </div>
    <footer className="relative z-10 flex flex-col gap-3 border-t border-slate-200/70 bg-white/80 px-6 py-4 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0D1A2E]/80 dark:text-slate-400 sm:flex-row sm:items-center sm:justify-between">
      <p>© {new Date().getFullYear()} Varotra. {t('portal.rightsReserved')}</p>
      <p>Antananarivo, Madagascar</p>
    </footer>
    </div>
  );
}

function ClientTopNav({ user, avatarUrl, mobileNavOpen, onToggleMobileNav, hasLicenses, notifications, onMarkRead, onMarkAllRead, onEnablePush, pushBusy, pushError, unreadCount, onNavigateTab, onHome, onLogout }: {
  user: PortalUser;
  avatarUrl?: string | null;
  mobileNavOpen: boolean;
  onToggleMobileNav: () => void;
  hasLicenses: boolean;
  notifications: PortalHeaderNotification[];
  onMarkRead: (id: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onEnablePush: () => Promise<void>;
  pushBusy: boolean;
  pushError: string;
  unreadCount: number;
  onNavigateTab: (tab: PortalTab) => void;
  onHome: () => void;
  onLogout: () => void;
}) {
  const { t, lang, setLang, theme, toggleTheme } = useApp();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [languageOpen, setLanguageOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const closeMenus = (event: PointerEvent) => {
      if (event.target instanceof Node && !headerRef.current?.contains(event.target)) {
        setNotificationsOpen(false);
        setProfileOpen(false);
        setLanguageOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNotificationsOpen(false);
        setProfileOpen(false);
        setLanguageOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeMenus);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeMenus);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  const initials = user.full_name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase();
  const languages = [
    { code: 'fr', label: 'Français' },
    { code: 'mg', label: 'Malagasy' },
    { code: 'en', label: 'English' },
  ] as const;
  return (
    <header ref={headerRef} className="sticky top-0 z-40 h-16 border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-[#0D1A2E]/95">
      <div className="mx-auto flex h-full max-w-[1600px] items-center gap-3 px-3 sm:gap-5 sm:px-6">
        <div className="flex shrink-0 items-center gap-2.5">
          <button type="button" onClick={onHome} aria-label="Varotra, accueil" className="shrink-0">
            <VarotraLogo className="max-h-7 max-w-20 sm:max-w-28" />
          </button>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2.5 sm:gap-3.5 lg:gap-4">
          <button type="button" onClick={() => onNavigateTab('request')} className="rounded-[9px] bg-[#EA580C] px-2 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#C2410C] sm:px-3 sm:py-2 sm:text-xs">
            <span className="sm:hidden">{hasLicenses ? t('client.navRenewShort') : t('client.navOrderShort')}</span>
            <span className="hidden sm:inline">{hasLicenses ? t('client.navRenew') : t('client.navOrder')}</span>
          </button>
          <button type="button" onClick={() => { setNotificationsOpen((open) => !open); setProfileOpen(false); setLanguageOpen(false); }} aria-label={t('client.navNotifications')} aria-expanded={notificationsOpen} className="relative rounded-[9px] p-1.5 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 sm:p-2">
            <Bell className="h-4.5 w-4.5" />
            {unreadCount > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#EA580C] px-1 text-[9px] font-bold text-white ring-2 ring-white dark:ring-[#0D1A2E]">{unreadCount > 9 ? '9+' : unreadCount}</span>}
          </button>
          <div className="relative">
            <button type="button" onClick={() => { setLanguageOpen((open) => !open); setNotificationsOpen(false); setProfileOpen(false); }} aria-label={`Langue : ${lang.toUpperCase()}`} aria-expanded={languageOpen} className="inline-flex items-center gap-1 rounded-[9px] border border-slate-200 px-1.5 py-1.5 text-[11px] font-semibold text-slate-600 transition hover:border-slate-400 dark:border-slate-700 dark:text-slate-300 sm:px-2.5 sm:py-2">
              <Globe className="hidden h-4 w-4 sm:block" aria-hidden="true" />
              <span>{lang.toUpperCase()}</span>
              <ChevronDown className={`hidden h-3.5 w-3.5 transition-transform sm:block ${languageOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {languageOpen && <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-40 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-[#0D1A2E]">
              {languages.map((language) => (
                <button key={language.code} type="button" onClick={() => { setLang(language.code); setLanguageOpen(false); }} aria-pressed={lang === language.code} className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-xs transition ${lang === language.code ? 'bg-slate-100 font-semibold text-[#0B1F3A] dark:bg-slate-800 dark:text-white' : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/70'}`}>
                  <span>{language.label}</span>
                  {lang === language.code && <Check className="h-4 w-4 text-[#EA580C]" aria-hidden="true" />}
                </button>
              ))}
            </div>}
          </div>
          <button type="button" onClick={toggleTheme} aria-label={theme === 'dark' ? t('nav.themeLight') : t('nav.themeDark')} className="inline-flex rounded-[9px] border border-slate-200 p-1.5 text-slate-600 transition hover:border-slate-400 dark:border-slate-700 dark:text-slate-300 sm:p-2">
            {theme === 'dark' ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
          </button>
          <button type="button" onClick={onToggleMobileNav} aria-label="Menu" aria-expanded={mobileNavOpen} className="rounded-[9px] border border-slate-200 p-1.5 text-slate-600 dark:border-slate-700 dark:text-slate-300 sm:p-2 lg:hidden"><Menu className="h-4 w-4" /></button>
          <button type="button" onClick={() => { setProfileOpen((open) => !open); setNotificationsOpen(false); setLanguageOpen(false); }} aria-label={user.full_name} aria-expanded={profileOpen} className="inline-flex items-center gap-1.5 rounded-[9px] border border-slate-200 p-1 text-left hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600 sm:p-1.5">
            {avatarUrl ? <img src={avatarUrl} alt="" className="h-6 w-6 rounded-full object-cover sm:h-7 sm:w-7" /> : <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0B1F3A] text-[10px] font-bold text-white dark:bg-[#EA580C] sm:h-7 sm:w-7">{initials}</span>}
            <span className="hidden max-w-28 truncate text-xs font-semibold sm:block">{user.full_name}</span>
            <ChevronDown className="hidden h-3.5 w-3.5 text-slate-500 sm:block" />
          </button>
        </div>
      </div>
      {notificationsOpen && <div className="absolute right-3 top-[calc(100%+8px)] w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-[#0D1A2E]">
        <div className="flex items-center border-b border-slate-100 px-4 py-3 dark:border-slate-800"><span className="text-xs font-bold">{t('client.navNotifications')}</span>{unreadCount > 0 && <button type="button" onClick={() => { void onMarkAllRead(); }} className="ml-auto text-[10px] font-semibold text-[#EA580C]">{t('portal.notificationsMarkAll')}</button>}</div>
        <div className="max-h-80 overflow-y-auto">
          {notifications.length ? notifications.slice(0, 8).map((item) => <button key={item.id} type="button" onClick={() => { void onMarkRead(item.id); onNavigateTab(item.tab); setNotificationsOpen(false); }} className={`block w-full border-b border-slate-100 px-4 py-3 text-left last:border-0 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60 ${item.readAt ? 'opacity-60' : ''}`}><span className="block text-xs font-semibold">{item.title}</span><span className="mt-1 block truncate text-[11px] text-slate-500">{item.detail}</span></button>) : <p className="px-4 py-6 text-center text-xs text-slate-500">{t('client.navNoNotifications')}</p>}
        </div>
        <div className="border-t border-slate-100 p-3 dark:border-slate-800"><button type="button" disabled={pushBusy} onClick={() => { void onEnablePush(); }} className="w-full rounded-lg bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 dark:bg-slate-700">{pushBusy ? t('portal.notificationsEnabling') : t('portal.notificationsEnablePush')}</button>{pushError && <p role="alert" className="mt-2 text-[10px] text-rose-600">{pushError}</p>}</div>
      </div>}
      {profileOpen && <div className="absolute right-3 top-[calc(100%+8px)] w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-[#0D1A2E]">
        <div className="border-b border-slate-100 px-3 py-2.5 dark:border-slate-800"><p className="truncate text-xs font-semibold">{user.full_name}</p><p className="truncate text-[11px] text-slate-500">{user.email}</p></div>
        <button type="button" onClick={() => { onNavigateTab('profile'); setProfileOpen(false); }} className="w-full px-3 py-2.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800">{t('client.navProfile')}</button>
        <button type="button" onClick={() => { onHome(); setProfileOpen(false); }} className="w-full px-3 py-2.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800">{t('client.navBackToSite')}</button>
        <button type="button" onClick={onLogout} className="inline-flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/30"><LogOut className="h-3.5 w-3.5" />{t('nav.logout')}</button>
      </div>}
    </header>
  );
}

function AdminTopNav({ user, avatarUrl, mobileNavOpen, onToggleMobileNav, notifications, onMarkRead, onMarkAllRead, onEnablePush, pushBusy, pushError, unreadCount, search, searchResults, onSearch, onSelectResult, onNavigateTab, onHome, onLogout }: {
  user: PortalUser;
  avatarUrl?: string | null;
  mobileNavOpen: boolean;
  onToggleMobileNav: () => void;
  notifications: PortalHeaderNotification[];
  onMarkRead: (id: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onEnablePush: () => Promise<void>;
  pushBusy: boolean;
  pushError: string;
  unreadCount: number;
  search: string;
  searchResults: AdminSearchResult[];
  onSearch: (value: string) => void;
  onSelectResult: (result: AdminSearchResult) => void;
  onNavigateTab: (tab: PortalTab | 'pending-payments') => void;
  onHome: () => void;
  onLogout: () => void;
}) {
  const { t, lang, setLang, theme, toggleTheme } = useApp();
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [languageOpen, setLanguageOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const closeMenus = (event: PointerEvent) => {
      if (event.target instanceof Node && !headerRef.current?.contains(event.target)) {
        setSearchOpen(false);
        setMobileSearchOpen(false);
        setNotificationsOpen(false);
        setLanguageOpen(false);
        setProfileOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSearchOpen(false);
        setMobileSearchOpen(false);
        setNotificationsOpen(false);
        setLanguageOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeMenus);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeMenus);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  const initials = user.full_name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase();
  const languages = [
    { code: 'fr', label: 'Français' },
    { code: 'mg', label: 'Malagasy' },
    { code: 'en', label: 'English' },
  ] as const;

  return (
    <header ref={headerRef} className="sticky top-0 z-40 h-16 border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-[#0D1A2E]/95">
      <div className="mx-auto flex h-full max-w-[1600px] items-center gap-3 px-3 sm:gap-5 sm:px-6">
        <div className="flex shrink-0 items-center">
          <button type="button" onClick={onHome} aria-label="Varotra, accueil" className="shrink-0"><VarotraLogo className="max-h-7 max-w-24 sm:max-w-28" /></button>
        </div>
        <div className="relative hidden min-w-0 max-w-105 flex-1 items-center sm:flex">
          <div className="relative w-full">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={search} onFocus={() => { setSearchOpen(true); setNotificationsOpen(false); setLanguageOpen(false); setProfileOpen(false); }} onChange={(event) => { onSearch(event.target.value); setSearchOpen(true); }} aria-label={t('admin.navSearch')} placeholder={t('admin.navSearchPlaceholder')} className="h-9 w-full rounded-[9px] border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs outline-none transition focus:border-[#EA580C] focus:bg-white dark:border-slate-700 dark:bg-[#091526] dark:focus:bg-[#0D1A2E]" />
            {searchOpen && search.trim() && <div className="absolute left-0 right-0 top-[calc(100%+8px)] z-50 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-[#0D1A2E]">
              {searchResults.length ? searchResults.map((result) => <button key={result.id} type="button" onClick={() => { onSelectResult(result); setSearchOpen(false); }} className="block w-full border-b border-slate-100 px-3.5 py-2.5 text-left last:border-0 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"><span className="block truncate text-xs font-semibold">{result.label}</span><span className="mt-0.5 block truncate text-[10px] text-slate-500">{result.detail}</span></button>) : <p className="px-3.5 py-4 text-center text-xs text-slate-500">{t('admin.searchNoResults')}</p>}
            </div>}
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2.5 sm:gap-3.5 lg:gap-4">
          <button type="button" onClick={() => { setMobileSearchOpen((open) => !open); setSearchOpen(false); setNotificationsOpen(false); setLanguageOpen(false); setProfileOpen(false); }} aria-label={t('admin.navSearch')} aria-expanded={mobileSearchOpen} className="rounded-[9px] border border-slate-200 p-2 text-slate-600 dark:border-slate-700 dark:text-slate-300 sm:hidden"><Search className="h-4 w-4" /></button>
          <button type="button" onClick={() => { setNotificationsOpen((open) => !open); setProfileOpen(false); setLanguageOpen(false); setSearchOpen(false); setMobileSearchOpen(false); }} aria-label={t('admin.navNotifications')} aria-expanded={notificationsOpen} className="relative rounded-[9px] p-1.5 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 sm:p-2">
            <Bell className="h-4.5 w-4.5" />
            {unreadCount > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#EA580C] px-1 text-[9px] font-bold text-white ring-2 ring-white dark:ring-[#0D1A2E]">{unreadCount > 9 ? '9+' : unreadCount}</span>}
          </button>
          <div className="relative">
            <button type="button" onClick={() => { setLanguageOpen((open) => !open); setNotificationsOpen(false); setProfileOpen(false); setSearchOpen(false); setMobileSearchOpen(false); }} aria-label={`Langue : ${lang.toUpperCase()}`} aria-expanded={languageOpen} className="inline-flex items-center gap-1 rounded-[9px] border border-slate-200 px-1.5 py-1.5 text-[11px] font-semibold text-slate-600 transition hover:border-slate-400 dark:border-slate-700 dark:text-slate-300 sm:px-2.5 sm:py-2">
              <Globe className="hidden h-4 w-4 sm:block" aria-hidden="true" />
              <span>{lang.toUpperCase()}</span>
              <ChevronDown className={`hidden h-3.5 w-3.5 transition-transform sm:block ${languageOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {languageOpen && <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-40 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-[#0D1A2E]">
              {languages.map((language) => (
                <button key={language.code} type="button" onClick={() => { setLang(language.code); setLanguageOpen(false); }} aria-pressed={lang === language.code} className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-xs transition ${lang === language.code ? 'bg-slate-100 font-semibold text-[#0B1F3A] dark:bg-slate-800 dark:text-white' : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/70'}`}>
                  <span>{language.label}</span>
                  {lang === language.code && <Check className="h-4 w-4 text-[#EA580C]" aria-hidden="true" />}
                </button>
              ))}
            </div>}
          </div>
          <button type="button" onClick={toggleTheme} aria-label={theme === 'dark' ? t('nav.themeLight') : t('nav.themeDark')} className="inline-flex rounded-[9px] border border-slate-200 p-1.5 text-slate-600 transition hover:border-slate-400 dark:border-slate-700 dark:text-slate-300 sm:p-2">
            {theme === 'dark' ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
          </button>
          <button type="button" onClick={onToggleMobileNav} aria-label="Menu" aria-expanded={mobileNavOpen} className="rounded-[9px] border border-slate-200 p-1.5 text-slate-600 dark:border-slate-700 dark:text-slate-300 sm:p-2 lg:hidden"><Menu className="h-4 w-4" /></button>
          <button type="button" onClick={() => { setProfileOpen((open) => !open); setNotificationsOpen(false); setLanguageOpen(false); setSearchOpen(false); setMobileSearchOpen(false); }} aria-label={user.full_name} aria-expanded={profileOpen} className="inline-flex items-center gap-1.5 rounded-[9px] border border-slate-200 p-1.5 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600">
            {avatarUrl ? <img src={avatarUrl} alt="" className="h-7 w-7 rounded-full object-cover" /> : <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0B1F3A] text-[10px] font-bold text-white dark:bg-[#EA580C]">{initials}</span>}<span className="hidden max-w-24 truncate text-xs font-semibold md:block">{user.full_name}</span><ChevronDown className="hidden h-3.5 w-3.5 text-slate-500 md:block" />
          </button>
        </div>
      </div>
      {mobileSearchOpen && <div className="absolute left-2 right-2 top-[calc(100%+8px)] z-50 rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-[#0D1A2E] sm:hidden">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input autoFocus value={search} onFocus={() => { setSearchOpen(true); setNotificationsOpen(false); setLanguageOpen(false); setProfileOpen(false); }} onChange={(event) => { onSearch(event.target.value); setSearchOpen(true); }} aria-label={t('admin.navSearch')} placeholder={t('admin.navSearchPlaceholder')} className="h-10 w-full rounded-[9px] border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs outline-none transition focus:border-[#EA580C] focus:bg-white dark:border-slate-700 dark:bg-[#091526] dark:focus:bg-[#0D1A2E]" />
        </div>
        {searchOpen && search.trim() && <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700">
          {searchResults.length ? searchResults.map((result) => <button key={result.id} type="button" onClick={() => { onSelectResult(result); setSearchOpen(false); setMobileSearchOpen(false); }} className="block w-full border-b border-slate-100 px-3.5 py-2.5 text-left last:border-0 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"><span className="block truncate text-xs font-semibold">{result.label}</span><span className="mt-0.5 block truncate text-[10px] text-slate-500">{result.detail}</span></button>) : <p className="px-3.5 py-4 text-center text-xs text-slate-500">{t('admin.searchNoResults')}</p>}
        </div>}
      </div>}
      {notificationsOpen && <div className="absolute right-3 top-[calc(100%+8px)] w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-[#0D1A2E]">
        <div className="flex items-center border-b border-slate-100 px-4 py-3 dark:border-slate-800"><span className="text-xs font-bold">{t('admin.navNotifications')}</span>{unreadCount > 0 && <button type="button" onClick={() => { void onMarkAllRead(); }} className="ml-auto text-[10px] font-semibold text-[#EA580C]">{t('portal.notificationsMarkAll')}</button>}</div>
        <div className="max-h-80 overflow-y-auto">
          {notifications.length ? notifications.slice(0, 8).map((item) => <button key={item.id} type="button" onClick={() => { void onMarkRead(item.id); onNavigateTab(item.tab === 'requests' ? 'pending-payments' : item.tab); setNotificationsOpen(false); }} className={`block w-full border-b border-slate-100 px-4 py-3 text-left last:border-0 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60 ${item.readAt ? 'opacity-60' : ''}`}><span className="block text-xs font-semibold">{item.title}</span><span className="mt-1 block truncate text-[11px] text-slate-500">{item.detail}</span></button>) : <p className="px-4 py-6 text-center text-xs text-slate-500">{t('admin.navNoNotifications')}</p>}
        </div>
        <div className="border-t border-slate-100 p-3 dark:border-slate-800"><button type="button" disabled={pushBusy} onClick={() => { void onEnablePush(); }} className="w-full rounded-lg bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 dark:bg-slate-700">{pushBusy ? t('portal.notificationsEnabling') : t('portal.notificationsEnablePush')}</button>{pushError && <p role="alert" className="mt-2 text-[10px] text-rose-600">{pushError}</p>}</div>
      </div>}
      {profileOpen && <div className="absolute right-3 top-[calc(100%+8px)] w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-[#0D1A2E]">
        <div className="border-b border-slate-100 px-3 py-2.5 dark:border-slate-800"><p className="truncate text-xs font-semibold">{user.full_name}</p><p className="truncate text-[11px] text-slate-500">{user.email}</p></div>
        <button type="button" onClick={() => { onNavigateTab('profile'); setProfileOpen(false); }} className="w-full px-3 py-2.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800">{t('admin.profileTitle')}</button>
        <button type="button" onClick={onLogout} className="inline-flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/30"><LogOut className="h-3.5 w-3.5" />{t('nav.logout')}</button>
      </div>}
    </header>
  );
}

function DevelopmentPortalPreview({ role, theme, toggleTheme, onClose, onNavigate, onLogout }: { role: DevPreviewRole; theme: 'light' | 'dark'; toggleTheme: () => void; onClose: () => void; onNavigate: (route: 'home' | 'pricing' | 'auth' | 'client' | 'admin' | 'downloads') => void; onLogout: () => void }) {
  const { t } = useApp();
  const isAdmin = role === 'admin';
  const [tab, setTab] = useState(isAdmin ? 'dashboard' : 'overview');
  const [search, setSearch] = useState('');
  const [adminSearch, setAdminSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const initialRequests = [
    { id: 'req1', reference: 'VRT-9P4N1-C3D', owner: 'Nantenaina Rakoto', email: 'nantenaina@tsara-distribution.mg', store: 'Tsara Express Mahamasina', plan: 'COMMERCE', payment: 'MVola · MVL-20261218-4490', paymentStatus: 'En vérification', status: 'En attente', date: '2026-12-18' },
    { id: 'req2', reference: 'VRT-3M8Q2-H5J', owner: 'Tiana Andria', email: 'tiana@quincaillerie-toamasina.mg', store: 'Quincaillerie du Port', plan: 'PRO', payment: 'Virement · BNI-2026-1204', paymentStatus: 'En vérification', status: 'En attente', date: '2026-12-21' },
    { id: 'req3', reference: 'VRT-8K2M4-A7B', owner: 'Nantenaina Rakoto', email: 'nantenaina@tsara-distribution.mg', store: 'Tsara Distribution — Siège', plan: 'PRO', payment: 'Virement · BNI-2026-0412', paymentStatus: 'Vérifié', status: 'Clé générée', date: '2026-09-14' },
    { id: 'req4', reference: 'VRT-4B7Z9-K1L', owner: 'Miora Rasoa', email: 'miora@pharmacie-analakely.mg', store: 'Pharmacie Analakely', plan: 'COMMERCE', payment: 'Orange Money · OM-20260711-3081', paymentStatus: 'Vérifié', status: 'Clé générée', date: '2026-07-11' },
    { id: 'req5', reference: 'VRT-7L1X8-E9F', owner: 'Hery Rabe', email: 'hery@epicerie-mahamasina.mg', store: 'Épicerie Mahamasina', plan: 'SOLO', payment: 'Orange Money · OM-88120', paymentStatus: 'Non réglé', status: 'Refusée', date: '2026-11-04' },
  ];
  const [requests, setRequests] = useState(initialRequests);
  const previewUser: PortalUser = isAdmin
    ? { id: 'preview-admin', email: 'contact@varotra.site', full_name: 'Administration', account_type: 'admin', is_active: true }
    : { id: 'preview-client', email: 'nantenaina@tsara-distribution.mg', full_name: 'Nantenaina Rakoto', account_type: 'client', is_active: true };
  const previewNotifications: PortalHeaderNotification[] = isAdmin
    ? requests.filter((request) => request.status === 'En attente').map((request) => ({
      id: request.id,
      title: request.paymentStatus === 'En vérification' ? t('admin.noticePendingPayment') : t('admin.noticePendingRequest'),
      detail: `${request.store} · ${request.reference}`,
      tab: 'requests',
    }))
    : requests.filter((request) => request.status === 'Clé générée' || request.paymentStatus === 'En vérification').slice(0, 4).map((request) => ({
      id: request.id,
      title: request.status === 'Clé générée' ? t('client.noticeLicenseReady') : t('client.noticePaymentPending'),
      detail: request.store,
      tab: request.status === 'Clé générée' ? 'licenses' : 'billing',
    }));
  const previewSearchResults: AdminSearchResult[] = requests
    .filter((request) => matchesPortalSearch(adminSearch, [request.store, request.owner, request.email, request.reference, request.payment]))
    .slice(0, 8)
    .map((request) => ({ id: request.id, label: request.store, detail: `${request.reference} · ${request.email}`, tab: 'requests' }));
  const navGroups = isAdmin
    ? [
      { title: t('admin.tabDashboard'), items: [{ id: 'dashboard', label: t('admin.tabDashboard'), icon: LayoutDashboard }] },
      { title: t('admin.groupLicense'), items: [{ id: 'requests', label: t('admin.tabRequests'), icon: Inbox, count: requests.filter((request) => request.status === 'En attente').length }, { id: 'licenses', label: t('admin.tabLicenses'), icon: KeyRound }, { id: 'users', label: t('admin.tabUsers'), icon: Users }] },
      { title: t('admin.groupNetwork'), items: [{ id: 'stores', label: t('admin.tabStores'), icon: Store }, { id: 'devices', label: t('admin.tabDevices'), icon: Laptop }, { id: 'abuse', label: t('admin.tabAbuse'), icon: AlertTriangle, count: 1 }] },
      { title: t('admin.groupSystem'), items: [{ id: 'messages', label: t('admin.tabMessages'), icon: Inbox }, { id: 'settings', label: t('admin.tabSettings'), icon: Settings }, { id: 'logs', label: t('admin.tabLogs'), icon: ScrollText }] },
    ]
    : [
      { title: t('client.groupDashboard'), items: [{ id: 'overview', label: t('client.tabOverview'), icon: LayoutDashboard }, { id: 'request', label: t('client.newRequest'), icon: FilePlus2 }] },
      { title: t('client.groupLicense'), items: [{ id: 'licenses', label: t('client.tabLicenses'), icon: KeyRound, count: 2 }, { id: 'stores', label: t('client.tabStores'), icon: Store }] },
      { title: t('client.groupBilling'), items: [{ id: 'billing', label: t('client.billingHeading'), icon: CreditCard }, { id: 'support', label: t('client.tabSupport'), icon: CircleHelp }] },
    ];
  const titles: Record<string, string> = isAdmin ? {
    dashboard: t('admin.tabDashboard'), requests: t('admin.tabRequests'), licenses: t('admin.tabLicenses'),
    users: t('admin.tabUsers'), stores: t('admin.tabStores'), devices: t('admin.tabDevices'),
    abuse: t('admin.tabAbuse'), messages: t('admin.tabMessages'), settings: t('admin.tabSettings'), logs: t('admin.tabLogs'),
  } : {
    overview: t('client.tabOverview'), request: t('client.newLicenseRequest'), licenses: t('client.tabLicenses'),
    stores: t('client.tabStores'), billing: t('client.billingHeading'), support: t('client.tabSupport'),
    profile: t('client.tabProfile'),
  };
  const selectedTitle = titles[tab] || (isAdmin ? titles.dashboard : titles.overview);
  const metrics = isAdmin
    ? [[t('portal.users'), '5', `4 ${t('portal.active').toLowerCase()}`], [t('admin.tabStores'), '4', `3 ${t('portal.online')}`], [t('client.kpiActiveLicenses'), '3', t('portal.validKeys')], [t('portal.expiredLicenses'), '1', t('portal.renew')], [t('client.kpiRequests'), String(requests.filter((request) => request.status === 'En attente').length), t('portal.awaitingApproval')], [t('portal.rejectedRequests'), '1', t('portal.history')], [t('admin.tabDevices'), '5', t('portal.platforms')], [t('portal.openAlerts'), '1', t('portal.overQuota')]]
    : [[t('client.kpiActiveLicenses'), '2', '6'], [t('client.kpiRequests'), String(requests.filter((request) => request.status === 'En attente').length), t('portal.paymentToVerify')], [t('client.kpiStores'), '4', `3 ${t('portal.online')}`], [t('client.kpiExpiry'), '12 Jan 2027', t('portal.renew')]];
  const visibleRequests = requests.filter((request) => {
    const matchesSearch = matchesPortalSearch(search, [request.reference, request.store, request.owner, request.email, request.payment]);
    return matchesSearch && (filter === 'all' || request.status === filter);
  });
  const tableRequests = tab === 'dashboard' || tab === 'overview' ? visibleRequests.slice(0, 3) : visibleRequests;
  const previewStatusText = (status: string) => ({
    'En attente': t('portal.statusPending'),
    'Clé générée': t('portal.statusGenerated'),
    Refusée: t('portal.statusRejected'),
  }[status] || status);
  const previewPaymentStatusText = (status: string) => ({
    'En vérification': t('client.paymentPending'),
    Vérifié: t('client.paymentVerified'),
    'Non réglé': t('client.paymentUnpaid'),
  }[status] || status);
  const table = (
    <div className="overflow-x-auto">
      <table className="w-full min-w-190 border-collapse text-left text-[13px]">
        <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 dark:bg-[#091526]"><tr>
          <th className="whitespace-nowrap border-b border-slate-200 px-4 py-3 dark:border-slate-800">{t('client.tableTracking')}</th>
          {isAdmin && <th className="whitespace-nowrap border-b border-slate-200 px-4 py-3 dark:border-slate-800">{t('portal.requesterEstablishment')}</th>}
          {!isAdmin && <th className="whitespace-nowrap border-b border-slate-200 px-4 py-3 dark:border-slate-800">{t('client.tableEstablishment')}</th>}
          <th className="whitespace-nowrap border-b border-slate-200 px-4 py-3 dark:border-slate-800">{t('client.tablePlan')}</th>
          <th className="whitespace-nowrap border-b border-slate-200 px-4 py-3 dark:border-slate-800">{t('client.tablePayment')}</th>
          <th className="whitespace-nowrap border-b border-slate-200 px-4 py-3 dark:border-slate-800">{t('client.tableStatus')}</th>
          <th className="whitespace-nowrap border-b border-slate-200 px-4 py-3 dark:border-slate-800">{t('client.tableDate')}</th>
          <th className="whitespace-nowrap border-b border-slate-200 px-4 py-3 text-right dark:border-slate-800">{t(isAdmin ? 'portal.actions' : 'portal.action')}</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {tableRequests.map((request) => <tr key={request.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
            <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-[#EA580C]">{request.reference}</td>
            <td className="px-4 py-3">{isAdmin && <p className="font-semibold">{request.owner}</p>}<p className="font-medium">{request.store}</p>{isAdmin && <p className="text-[11px] text-slate-500">{request.email}</p>}</td>
            <td className="px-4 py-3">{request.plan}</td>
            <td className="px-4 py-3">{request.payment}<p className="mt-0.5 text-[11px] text-slate-500">{previewPaymentStatusText(request.paymentStatus)}</p></td>
            <td className="px-4 py-3"><span className={`font-semibold ${request.status === 'En attente' ? 'text-amber-700' : request.status === 'Refusée' ? 'text-rose-700' : 'text-emerald-700'}`}>{previewStatusText(request.status)}</span></td>
            <td className="whitespace-nowrap px-4 py-3 text-slate-500">{request.date}</td>
            <td className="whitespace-nowrap px-4 py-3 text-right">{isAdmin ? request.status === 'En attente' ? <button type="button" onClick={() => setRequests((current) => current.map((item) => item.id === request.id ? { ...item, paymentStatus: 'Vérifié', status: 'Clé générée' } : item))} className="rounded-md bg-emerald-700 px-2.5 py-1.5 text-xs font-semibold text-white">{t('admin.approve')}</button> : <span className="text-slate-400">{t('portal.processed')}</span> : <button type="button" onClick={() => setTab('requests')} className="font-semibold text-[#EA580C] hover:underline">{t('client.tableDetails')}</button>}</td>
          </tr>)}
          {!tableRequests.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">{t('client.noRequests')}</td></tr>}
        </tbody>
      </table>
    </div>
  );

  return (
    <div data-theme={theme} className={`${theme === 'dark' ? 'dark' : ''} min-h-dvh bg-[#f4f6f9] text-[#0f172a] dark:bg-[#07111f] dark:text-slate-100`}>
      {isAdmin ? <AdminTopNav
        user={previewUser}
        mobileNavOpen={false}
        onToggleMobileNav={() => undefined}
        notifications={previewNotifications}
        onMarkRead={async () => undefined}
        onMarkAllRead={async () => undefined}
        onEnablePush={async () => undefined}
        pushBusy={false}
        pushError=""
        unreadCount={0}
        search={adminSearch}
        searchResults={previewSearchResults}
        onSearch={setAdminSearch}
        onSelectResult={(result) => setTab(result.tab === 'requests' ? 'requests' : result.tab)}
        onNavigateTab={(nextTab) => {
          setAdminSearch('');
          if (nextTab === 'pending-payments') { setFilter('En attente'); setTab('requests'); return; }
          setFilter('all');
          setTab(nextTab);
        }}
        onHome={() => onNavigate('home')}
        onLogout={onLogout}
      /> : <ClientTopNav
        user={previewUser}
        mobileNavOpen={false}
        onToggleMobileNav={() => undefined}
        hasLicenses={requests.some((request) => request.status === 'Clé générée')}
        notifications={previewNotifications}
        onMarkRead={async () => undefined}
        onMarkAllRead={async () => undefined}
        onEnablePush={async () => undefined}
        pushBusy={false}
        pushError=""
        unreadCount={0}
        onNavigateTab={(nextTab) => setTab(nextTab)}
        onHome={() => onNavigate('home')}
        onLogout={onLogout}
      />}
      <div className="grid min-h-[calc(100dvh-64px)] lg:grid-cols-[256px_minmax(0,1fr)]">
        <aside className="flex flex-col border-b border-slate-200 bg-white px-3 py-5 dark:border-slate-800 dark:bg-[#0D1A2E] lg:sticky lg:top-16 lg:h-[calc(100dvh-64px)] lg:border-b-0 lg:border-r">
          <nav>{navGroups.map((group) => <div key={group.title} className="mb-4"><p className="mb-1 px-3 text-[11px] font-semibold text-slate-500">{group.title}</p>{group.items.map((item) => { const Icon = item.icon; return <button key={item.id} type="button" onClick={() => setTab(item.id)} className={`mb-0.5 flex w-full items-center justify-between gap-2 rounded-[9px] px-3 py-2 text-left text-[13px] ${tab === item.id ? 'bg-[#0B1F3A] font-semibold text-white dark:bg-[#EA580C]' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}><span className="inline-flex items-center gap-2.5"><Icon className="h-4 w-4" />{item.label}</span>{'count' in item && item.count ? <span className="font-mono text-[11px] text-[#EA580C]">{item.count}</span> : null}</button>; })}</div>)}</nav>
        </aside>
        <main className="min-w-0 px-4 py-5 sm:px-7 lg:px-8">
          <div className="mb-4.5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 text-xs text-slate-500 dark:border-slate-800"><span>{t('portal.previewDataNote')}</span><button type="button" onClick={onClose} className="font-semibold text-[#EA580C] hover:underline">{t('auth.back')}</button></div>
          <div className="mb-2 flex items-center gap-2 text-xs text-slate-500"><button type="button" onClick={() => setTab(isAdmin ? 'dashboard' : 'overview')}>{isAdmin ? t('admin.title') : t('client.title')}</button><span>/</span><span>{selectedTitle}</span></div>
          <div className="mb-5.5 flex flex-wrap items-end justify-between gap-4">
            <div><h1 className="font-display text-[clamp(22px,2.5vw,30px)] font-extrabold leading-tight tracking-tight">{selectedTitle}</h1><p className="mt-1 max-w-165 text-[13.5px] text-slate-600 dark:text-slate-300">{isAdmin ? t('admin.subtitle') : t('client.subtitle')}</p></div>
            {isAdmin && tab === 'dashboard' && <div className="flex gap-2"><button type="button" className="rounded-[9px] border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-[#0D1A2E]">{t('client.exportCsv')}</button><button type="button" onClick={() => setTab('licenses')} className="rounded-[9px] bg-[#EA580C] px-3.5 py-2 text-xs font-semibold text-white">{t('admin.tabLicenses')}</button></div>}
            {!isAdmin && tab === 'overview' && <div className="flex gap-2"><button type="button" onClick={() => setTab('licenses')} className="rounded-[9px] border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-[#0D1A2E]">{t('client.tabLicenses')}</button><button type="button" onClick={() => setTab('request')} className="rounded-[9px] bg-[#EA580C] px-3.5 py-2 text-xs font-semibold text-white">{t('client.tabRequest')}</button></div>}
          </div>
          {(tab === 'dashboard' || tab === 'overview') && <>
            <div className={`mb-5 grid gap-3.5 sm:grid-cols-2 ${isAdmin ? 'xl:grid-cols-4' : 'xl:grid-cols-4'}`}>{metrics.map(([label, value, detail]) => <div key={label} className="rounded-[14px] border border-slate-200 bg-white p-4.25 shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]"><p className="text-xs text-slate-500">{label}</p><p className="mt-2 font-mono text-2xl font-bold tabular-nums">{value}</p><p className="mt-1 text-[11px] text-slate-500">{detail}</p></div>)}</div>
            {isAdmin ? <div className="mb-5 grid gap-4.5 xl:grid-cols-[1.7fr_1fr]">
              <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800"><div><h2 className="font-display text-[15px] font-bold">{t('portal.chartTitle')}</h2><p className="mt-0.5 text-xs text-slate-500">{t('portal.chartDescription')}</p></div><div className="flex gap-4 text-xs text-slate-600 dark:text-slate-300"><span>{t('portal.licensesLegend')}</span><span className="text-[#EA580C]">{t('portal.requestsLegend')}</span></div></div><div className="space-y-5 p-5">{[['SOLO', 2, 1], ['COMMERCE', 1, 2], ['PRO', 1, 2]].map(([name, licenses, count]) => <div key={name}><div className="mb-1 flex justify-between text-xs"><span>{name}</span><span>{licenses} · {count}</span></div><div className="flex h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="bg-[#0B1F3A] dark:bg-blue-500" style={{ width: `${Number(licenses) * 20}%` }} /><div className="bg-[#EA580C]" style={{ width: `${Number(count) * 20}%` }} /></div></div>)}</div></section>
              <section className="flex flex-col justify-between gap-4 rounded-[14px] border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]"><div><h2 className="font-display text-[15px] font-bold">{t('portal.annualRevenue')}</h2><p className="mb-4 mt-0.5 text-xs text-slate-500">{t('portal.activeLicensesPerPlan')}</p>{[['SOLO (1)', '180 000 Ar'], ['COMMERCE (1)', '360 000 Ar'], ['PRO (1)', '690 000 Ar']].map(([label, amount]) => <div key={label} className="flex justify-between border-b border-slate-100 py-2 text-xs last:border-0 dark:border-slate-800"><span>{label}</span><strong>{amount}</strong></div>)}<div className="mt-2 flex justify-between text-sm font-bold"><span>{t('portal.annualTotalActive')}</span><strong>1 230 000 Ar</strong></div></div><div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => setTab('abuse')} className="min-w-0 rounded-lg bg-[#EA580C] px-2 py-2 text-center text-xs font-semibold leading-tight text-white">{t('portal.scanOverages')}</button><button type="button" onClick={() => setTab('requests')} className="min-w-0 rounded-lg border border-slate-300 px-2 py-2 text-center text-xs font-semibold leading-tight dark:border-slate-700">{t('portal.processPendingRequests')}</button></div></section>
            </div> : <div className="mb-5 grid gap-4.5 xl:grid-cols-2">
              <section className="rounded-[14px] border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="font-display text-[15px] font-bold">Utilisation des quotas</h2><p className="mt-0.5 text-xs text-slate-500">Offre principale PRO · Tsara Distribution</p></div><div className="space-y-5 p-5">{[['Appareils activés', '4 / 6', 67], ['Magasins rattachés', '3 / 6', 50], ['Validité annuelle restante', '265 jours', 73]].map(([label, value, width]) => <div key={label}><div className="mb-2 flex justify-between text-xs"><span>{label}</span><strong>{value}</strong></div><div className="h-1.75 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-[#EA580C]" style={{ width: `${width}%` }} /></div></div>)}</div></section>
              <section className="rounded-[14px] border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="font-display text-[15px] font-bold">Activité récente</h2><p className="mt-0.5 text-xs text-slate-500">Synchronisations et mises à jour</p></div><div className="space-y-4 p-5 text-xs"><p><strong>Synchro réussie — Tsara Analakely</strong><span className="mt-1 block text-slate-500">2026-12-23 04:41</span></p><p><strong>Demande COMMERCE transmise</strong><span className="mt-1 block text-slate-500">2026-12-18 · MVL-20261218-4490</span></p><p><strong>Ticket TCK-418 ouvert</strong><span className="mt-1 block text-slate-500">2026-12-19 · Cloud</span></p></div></section>
            </div>}
            <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div>
                  <h2 className="font-display text-[15px] font-bold">{isAdmin ? t('portal.priorityRequests') : t('client.requestHistory')}</h2>
                  <p className="mt-0.5 text-xs text-slate-500">{isAdmin ? t('portal.approveToIssueKey') : t('portal.requestHistoryHelp')}</p>
                </div>
                {!isAdmin && <div className="flex flex-wrap gap-2">
                  <input value={search} onChange={(event) => setSearch(event.target.value)} className="w-48 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#091526]" placeholder={t('portal.searchReferenceOrStore')} />
                  <PortalDropdown value={filter} onChange={setFilter} options={[
                    { value: 'all', label: t('portal.allStatuses') },
                    { value: 'En attente', label: t('portal.statusPending') },
                    { value: 'Clé générée', label: t('portal.statusGenerated') },
                    { value: 'Refusée', label: t('portal.statusRejected') },
                  ]} className="min-w-38.75" />
                </div>}
                <button type="button" onClick={() => setTab('requests')} className="text-xs font-semibold text-[#EA580C] hover:underline">{isAdmin ? t('portal.viewAll') : t('portal.showAll')}</button>
              </div>
              {isAdmin ? <div className="overflow-x-auto">
                <table className="w-full min-w-175 border-collapse text-left text-[13px]">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 dark:bg-[#091526]"><tr>
                    <th className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">{t('client.tableTracking')}</th>
                    <th className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">{t('portal.requesterEstablishment')}</th>
                    <th className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">{t('client.tablePlan')}</th>
                    <th className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">{t('client.tablePayment')}</th>
                    <th className="border-b border-slate-200 px-4 py-3 text-right dark:border-slate-800">{t('portal.actions')}</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{requests.filter((request) => request.status === 'En attente').slice(0, 5).map((request) => <tr key={request.id}>
                    <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-[#EA580C]">{request.reference}</td>
                    <td className="px-4 py-3"><p className="font-semibold">{request.store}</p><p className="text-[11px] text-slate-500">{request.owner}</p></td>
                    <td className="px-4 py-3">{request.plan}</td>
                    <td className="px-4 py-3">{previewPaymentStatusText(request.paymentStatus)}</td>
                    <td className="px-4 py-3 text-right"><button type="button" onClick={() => setRequests((current) => current.map((item) => item.id === request.id ? { ...item, paymentStatus: 'Vérifié', status: 'Clé générée' } : item))} className="rounded-md bg-emerald-700 px-2.5 py-1.5 text-xs font-semibold text-white">{t('admin.approve')}</button></td>
                  </tr>)}</tbody>
                </table>
              </div> : table}
            </section>
          </>}
          {tab === 'requests' && <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div><h2 className="font-display text-[15px] font-bold">{t('portal.allRequests')}</h2><p className="mt-1 text-xs text-slate-500">{t('portal.reviewRequests')}</p></div>
              <div className="flex gap-2">
                <input value={search} onChange={(event) => setSearch(event.target.value)} className="w-48 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#091526]" placeholder={t('portal.searchReferenceOrStore')} />
                <PortalDropdown value={filter} onChange={setFilter} options={[
                  { value: 'all', label: t('portal.allStatuses') },
                  { value: 'En attente', label: t('portal.statusPending') },
                  { value: 'Clé générée', label: t('portal.statusGenerated') },
                  { value: 'Refusée', label: t('portal.statusRejected') },
                ]} className="min-w-38.75" />
              </div>
            </div>{table}
          </section>}
          {tab === 'request' && <section className="max-w-225 rounded-[14px] border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]">
            <h2 className="mb-1 font-display text-lg font-bold">{t('portal.choosePlan')}</h2>
            <p className="mb-5 text-xs text-slate-500">{t('portal.requestSubmissionHelp')}</p>
            <div className="mb-5 grid gap-3 sm:grid-cols-3">{[['SOLO', '180 000 Ar / an', 1, 1], ['COMMERCE', '360 000 Ar / an', 3, 3], ['PRO', '690 000 Ar / an', 6, 6]].map(([name, price, deviceCount, storeCount]) => <button key={name} type="button" className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-left hover:border-[#EA580C] dark:border-slate-700 dark:bg-[#091526]"><strong>{name}</strong><span className="mt-2 block font-mono text-sm font-bold text-[#EA580C]">{price}</span><span className="mt-1 block text-[11px] text-slate-500">{deviceCount} {t('portal.devices')} · {storeCount} {t('admin.tabStores')}</span></button>)}</div>
            <div className="grid gap-3 sm:grid-cols-2">{[
              t('client.profileName'), t('client.phone'), t('client.businessName'), t('client.businessActivity'), t('client.fullAddress'),
              'NIF', 'STAT', t('client.requestedDevices'), t('client.paymentMethod'), t('client.paymentReference'),
            ].map((label) => <label key={label} className="text-xs font-semibold">{label}<input className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-[#091526]" /></label>)}</div>
            <label className="mt-4 flex items-center gap-2 text-xs"><input type="checkbox" />{t('client.termsConfirm')}</label>
            <button type="button" className="mt-4 rounded-lg bg-[#0B1F3A] px-4 py-2.5 text-sm font-semibold text-white dark:bg-[#EA580C]">{t('client.submitRequest')}</button>
          </section>}
          {tab === 'licenses' && <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]"><div className="border-b border-slate-200 px-5 py-4"><h2 className="font-display text-[15px] font-bold">{isAdmin ? t('admin.tabLicenses') : t('client.tabLicenses')}</h2><p className="mt-1 text-xs text-slate-500">{t('portal.licenseInfoHelp')}</p></div>{table}</section>}
          {tab === 'profile' && !isAdmin && <section className="max-w-3xl rounded-[14px] border border-amber-200 bg-amber-50 p-5 dark:border-amber-900 dark:bg-amber-950/20">
            <h2 className="text-[15px] font-bold text-amber-900 dark:text-amber-200">{t('client.previewProfileUnavailable')}</h2>
            <p className="mt-2 text-sm leading-relaxed text-amber-800 dark:text-amber-300">{t('client.previewProfileDescription')}</p>
            <button type="button" onClick={onClose} className="mt-4 rounded-lg bg-[#0B1F3A] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#122e55] dark:bg-[#EA580C] dark:hover:bg-[#C2410C]">{t('client.previewLogin')}</button>
          </section>}
          {(tab === 'stores' || tab === 'devices' || tab === 'users' || tab === 'abuse' || tab === 'messages' || tab === 'billing' || tab === 'support' || tab === 'settings' || tab === 'logs') && <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]">
            <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="font-display text-[15px] font-bold">{selectedTitle}</h2><p className="mt-1 text-xs text-slate-500">{t('portal.previewSampleDescription')}</p></div>
            {tab === 'support' ? <div className="grid gap-5 p-5 xl:grid-cols-2">
              <div><h3 className="mb-3 font-bold">{t('client.faqHeading')}</h3>
                <details className="border-b border-slate-200 py-3"><summary>{t('portal.faqRenewalQuestion')}</summary><p className="mt-2 text-xs text-slate-500">{t('portal.faqRenewalAnswer')}</p></details>
                <details className="border-b border-slate-200 py-3"><summary>{t('portal.faqPaymentQuestion')}</summary><p className="mt-2 text-xs text-slate-500">{t('portal.faqPaymentAnswer')}</p></details>
              </div>
              <form className="space-y-3"><h3 className="font-bold">{t('client.openTicket')}</h3>
                <input className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#091526]" placeholder={t('client.ticketSubject')} />
                <textarea className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#091526]" placeholder={t('client.ticketMessage')} rows={4} />
                <button type="button" className="rounded-lg bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white dark:bg-[#EA580C]">{t('client.sendTicket')}</button>
              </form>
            </div> : tab === 'settings' ? <div className="grid gap-4 p-5 md:grid-cols-2">
              {[t('portal.planSettings'), t('portal.downloadSettings'), t('admin.settingsTitle'), t('admin.faqManagement')].map((label) => <div key={label} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700"><h3 className="font-bold">{label}</h3><p className="mt-2 text-xs text-slate-500">{t('portal.contentManagement')}</p></div>)}
            </div> : <div className="overflow-x-auto">{table}</div>}
          </section>}
        </main>
      </div>
      <footer className="flex flex-col gap-3 border-t border-slate-200 bg-white px-6 py-4 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0D1A2E] dark:text-slate-400 sm:flex-row sm:items-center sm:justify-between">
        <p>© {new Date().getFullYear()} Varotra. {t('portal.rightsReserved')}</p>
        <p>Antananarivo, Madagascar</p>
      </footer>
    </div>
  );
}

function RequestTable({
  requests,
  plans,
  statusText,
  paymentStatusText,
  paymentHeader,
  statusClass,
  onDownload,
  copiedReference,
  admin = false,
  busy = false,
  onDecision,
}: {
  requests: PortalRequest[];
  plans: PortalPlan[];
  statusText: (status: string) => string;
  paymentStatusText: (status: string) => string;
  paymentHeader: string;
  statusClass: (status: string) => string;
  onDownload: (request: PortalRequest) => void;
  copiedReference: string;
  admin?: boolean;
  busy?: boolean;
  onDecision?: (request: PortalRequest, decision: 'approve' | 'reject') => void;
}) {
  const { t } = useApp();

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-180 text-left text-xs">
        <thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-[#091526]"><tr><th className="px-5 py-3">{t('client.tableTracking')}</th>{admin && <th className="px-5 py-3">{t('portal.requester')}</th>}<th className="px-5 py-3">{t('client.tablePlan')}</th><th className="px-5 py-3">{t('client.tableEstablishment')}</th><th className="px-5 py-3">{paymentHeader}</th><th className="px-5 py-3">{t('client.tableStatus')}</th><th className="px-5 py-3">{t('client.tableDate')}</th><th className="px-5 py-3 text-right">{t('portal.action')}</th></tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {requests.map((request) => <tr key={request.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
            <td className="whitespace-nowrap px-5 py-3 font-mono font-semibold text-[#EA580C]">{request.reference}</td>
            {admin && <td className="px-5 py-3">{request.contactName}<p className="mt-0.5 text-[10px] text-slate-500">{request.email}</p></td>}
            <td className="px-5 py-3">{plans.find((plan) => plan.code === request.planCode)?.name || request.planCode}</td>
            <td className="px-5 py-3"><p className="font-medium">{request.storeName}</p><p className="mt-0.5 max-w-60 truncate text-[10px] text-slate-500">{request.address}</p>{request.declaredStores?.length > 0 && <p className="mt-0.5 text-[10px] text-slate-500">+{request.declaredStores.length} {request.declaredStores.length === 1 ? t('portal.declaredEstablishment') : t('portal.declaredEstablishments')}</p>}</td>
            <td className="px-5 py-3"><p>{request.paymentMethod || '—'}</p><p className="mt-0.5 text-[10px] text-slate-500">{paymentStatusText(request.paymentStatus)}</p>{request.paymentReference && <p className="mt-0.5 font-mono text-[10px] text-slate-500">{request.paymentReference}</p>}</td>
            <td className="px-5 py-3"><span className={`whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-semibold ring-1 ring-inset ${statusClass(request.status)}`}>{statusText(request.status)}</span>{request.decisionNote && <p className="mt-1 max-w-45 truncate text-[10px] text-slate-500" title={request.decisionNote}>{request.decisionNote}</p>}</td>
            <td className="whitespace-nowrap px-5 py-3 text-slate-500">{formatDate(request.createdAt)}</td>
            <td className="whitespace-nowrap px-5 py-3 text-right">
              {admin && request.status === 'pending' && onDecision ? <div className="flex justify-end gap-1.5"><button disabled={busy} onClick={() => onDecision(request, 'approve')} className="rounded-[7px] bg-emerald-700 px-2 py-1.5 font-semibold text-white disabled:opacity-50">{t('admin.approve')}</button><button disabled={busy} onClick={() => onDecision(request, 'reject')} className="rounded-[7px] border border-rose-200 px-2 py-1.5 font-semibold text-rose-700 disabled:opacity-50 dark:border-rose-900 dark:text-rose-300">{t('admin.reject')}</button></div>
                : request.downloadAvailable ? <button type="button" onClick={() => onDownload(request)} className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#0B1F3A] px-2.5 py-1.5 font-semibold text-white dark:bg-[#EA580C]">{copiedReference === request.reference ? <Check className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}{copiedReference === request.reference ? t('portal.copied') : t('portal.download')}</button> : <span className="text-slate-400">—</span>}
            </td>
          </tr>)}
          {!requests.length && <tr><td colSpan={admin ? 8 : 7} className="px-5 py-8 text-center text-slate-500">{t('client.noRequests')}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

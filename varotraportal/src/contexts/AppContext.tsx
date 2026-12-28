import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, signOut } from '../lib/firebase';
import { API_BASE } from '../lib/apiBase';
import { ADMIN_BOOTSTRAP_EMAIL } from '../lib/constants';
import { translate } from '../lib/i18n';
import {
  DEFAULT_FAQS,
  DEFAULT_PLANS,
  DEFAULT_RELEASES,
  DEFAULT_SITE_SETTINGS,
} from '../lib/constants';
import type {
  AppRoute,
  FaqItem,
  Language,
  PlanCode,
  PlanConfig,
  SiteSettings,
  SoftwareRelease,
  ThemeMode,
  UserProfile,
} from '../types/varotra';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
}

interface AppContextValue {
  route: AppRoute;
  navigate: (next: AppRoute, options?: { plan?: PlanCode; clientTab?: string }) => void;
  selectedPlan: PlanCode | null;
  setSelectedPlan: (plan: PlanCode | null) => void;
  requestedClientTab: string | null;
  clearRequestedClientTab: () => void;

  lang: Language;
  setLang: (l: Language) => void;
  t: (key: string) => string;

  theme: ThemeMode;
  toggleTheme: () => void;

  authReady: boolean;
  user: User | null;
  profile: UserProfile | null;
  isAdmin: boolean;
  refreshProfile: () => Promise<void>;
  logout: () => Promise<void>;

  plans: PlanConfig[];
  releases: SoftwareRelease[];
  faqs: FaqItem[];
  siteSettings: SiteSettings;
  refreshCatalog: () => Promise<void>;

  toasts: ToastItem[];
  toast: (type: ToastItem['type'], message: string) => void;
  dismissToast: (id: string) => void;

  cookieChoice: 'accepted' | 'essential' | null;
  setCookieChoice: (choice: 'accepted' | 'essential') => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const PORTAL_ROUTE_STORAGE_KEY = 'varotra.portal.route';

const ROUTE_PATHS: Partial<Record<AppRoute, string>> = {
  home: '/',
  discover: '/discover',
  features: '/features',
  pricing: '/pricing',
  downloads: '/downloads',
  contact: '/contact',
  faq: '/faq',
  legal: '/legal',
  privacy: '/privacy',
  cookies: '/cookies',
  terms: '/terms',
  auth: '/auth',
  client: '/client',
  admin: '/admin',
  portal: '/portal',
};

function routeFromLocation(): AppRoute {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const portalMode = new URLSearchParams(window.location.search).get('portal');
  if (portalMode === 'license' || portalMode === 'register' || portalMode === 'password-reset' || portalMode === 'password-change') return 'portal';
  const match = (Object.entries(ROUTE_PATHS) as Array<[AppRoute, string]>).find(([, path]) => path !== '/' && path === pathname);
  return match?.[0] ?? 'home';
}

function getInitialRoute(): AppRoute {
  return routeFromLocation();
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [route, setRoute] = useState<AppRoute>(getInitialRoute);
  const [selectedPlan, setSelectedPlan] = useState<PlanCode | null>(null);
  const [requestedClientTab, setRequestedClientTab] = useState<string | null>(null);

  const [hasLocalLanguageChoice] = useState(() => {
    const saved = localStorage.getItem('varotra_lang');
    return saved === 'fr' || saved === 'mg' || saved === 'en';
  });
  const localLanguageChoice = useRef(hasLocalLanguageChoice);
  const [lang, setLangState] = useState<Language>(() => {
    const saved = localStorage.getItem('varotra_lang');
    return saved === 'mg' || saved === 'en' ? saved : 'fr';
  });

  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('varotra_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const [cookieChoice, setCookieChoiceState] = useState<'accepted' | 'essential' | null>(() => {
    const saved = localStorage.getItem('varotra_cookies');
    return saved === 'accepted' || saved === 'essential' ? saved : null;
  });

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const [plans, setPlans] = useState<PlanConfig[]>(DEFAULT_PLANS);
  const [releases, setReleases] = useState<SoftwareRelease[]>(DEFAULT_RELEASES);
  const [faqs, setFaqs] = useState<FaqItem[]>(DEFAULT_FAQS);
  const [siteSettings, setSiteSettings] = useState<SiteSettings>(DEFAULT_SITE_SETTINGS);

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const onPopState = () => setRoute(routeFromLocation());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('varotra_theme', theme);
  }, [theme]);

  useLayoutEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem('varotra_lang', lang);
  }, [lang]);

  const setLang = useCallback((l: Language) => {
    localLanguageChoice.current = true;
    setLangState(l);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const setCookieChoice = useCallback((choice: 'accepted' | 'essential') => {
    setCookieChoiceState(choice);
    localStorage.setItem('varotra_cookies', choice);
  }, []);

  const t = useCallback((key: string) => translate(lang, key), [lang]);

  const toast = useCallback((type: ToastItem['type'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const navigate = useCallback((next: AppRoute, options?: { plan?: PlanCode; clientTab?: string }) => {
    if (options?.plan) {
      setSelectedPlan(options.plan);
    }
    if (options?.clientTab) {
      setRequestedClientTab(options.clientTab);
    }
    if (next === 'auth' || next === 'client' || next === 'admin' || next === 'portal') {
      sessionStorage.setItem(PORTAL_ROUTE_STORAGE_KEY, next);
    } else {
      sessionStorage.removeItem(PORTAL_ROUTE_STORAGE_KEY);
    }

    const url = new URL(window.location.href);
    url.pathname = ROUTE_PATHS[next] || '/';
    if (next === 'portal') {
      const currentMode = url.searchParams.get('portal');
      const validModes = ['license', 'register', 'password-reset', 'password-change'];
      if (!currentMode || !validModes.includes(currentMode)) url.searchParams.set('portal', 'license');
    } else {
      url.search = '';
    }
    if (`${url.pathname}${url.search}${url.hash}` !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.pushState({ route: next }, '', url);
    }
    setRoute(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const clearRequestedClientTab = useCallback(() => {
    setRequestedClientTab(null);
  }, []);

  const refreshCatalog = useCallback(async () => {
    try {
      const [plansResponse, releasesResponse, faqsResponse, settingsResponse] = await Promise.all([
        fetch(`${API_BASE}/v1/catalog/plans`),
        fetch(`${API_BASE}/v1/catalog/releases`),
        fetch(`${API_BASE}/v1/catalog/faqs`),
        fetch(`${API_BASE}/v1/catalog/settings`),
      ]);
      if (!plansResponse.ok || !releasesResponse.ok || !faqsResponse.ok || !settingsResponse.ok) {
        throw new Error('Le catalogue PostgreSQL n’est pas disponible');
      }
      const apiPlans = await plansResponse.json() as Array<{ code: string; name: string; price: number; currency: string; maxStores: number; maxDevices: number | null }>;
      const planCodeMap: Record<string, PlanCode> = {
        'standard-2026': 'SOLO',
        'pro-2026': 'COMMERCE',
        'multi-2026': 'PRO',
      };
      setPlans(apiPlans.map((plan, index) => ({
        id: plan.code,
        code: planCodeMap[plan.code] || 'SOLO',
        name: plan.name,
        priceAr: plan.price,
        billingPeriod: '/ an',
        maxDevices: plan.maxDevices || 1,
        maxStores: plan.maxStores,
        active: true,
        order: index + 1,
      })));
      setReleases(await releasesResponse.json() as SoftwareRelease[]);
      setFaqs(await faqsResponse.json() as FaqItem[]);
      setSiteSettings({ ...DEFAULT_SITE_SETTINGS, ...(await settingsResponse.json() as Partial<SiteSettings>) });
    } catch {
      setPlans(DEFAULT_PLANS);
      setReleases(DEFAULT_RELEASES);
      setFaqs(DEFAULT_FAQS);
      setSiteSettings(DEFAULT_SITE_SETTINGS);
    }
  }, []);

  const loadUserProfile = useCallback(async (u: User | null) => {
    if (!u) {
      setProfile(null);
      setIsAdmin(false);
      return;
    }
    const adminFlag = Boolean(
      u.emailVerified &&
      u.email &&
      u.email.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL.toLowerCase(),
    );
    setIsAdmin(adminFlag);
    setProfile({
      uid: u.uid,
      fullName: u.displayName || u.email?.split('@')[0] || 'Utilisateur Varotra',
      email: u.email || '',
      phone: u.phoneNumber || '',
      role: adminFlag ? 'admin' : 'client',
      status: 'active',
      emailVerified: u.emailVerified,
      language: lang,
    });
  }, [lang]);

  const refreshProfile = useCallback(async () => {
    await loadUserProfile(auth.currentUser);
  }, [loadUserProfile]);

  const logout = useCallback(async () => {
    await signOut(auth);
    setProfile(null);
    setIsAdmin(false);
    sessionStorage.removeItem(PORTAL_ROUTE_STORAGE_KEY);
    setRoute('home');
    toast('info', lang === 'en' ? 'Signed out.' : lang === 'mg' ? 'Tafavoaka soa aman-tsara.' : 'Déconnexion effectuée.');
  }, [lang, toast]);

  useEffect(() => {
    refreshCatalog();
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      await loadUserProfile(firebaseUser);
      setAuthReady(true);
    });
    return unsub;
  }, [loadUserProfile, refreshCatalog]);

  return (
    <AppContext.Provider
      value={{
        route,
        navigate,
        selectedPlan,
        setSelectedPlan,
        requestedClientTab,
        clearRequestedClientTab,
        lang,
        setLang,
        t,
        theme,
        toggleTheme,
        authReady,
        user,
        profile,
        isAdmin,
        refreshProfile,
        logout,
        plans,
        releases,
        faqs,
        siteSettings,
        refreshCatalog,
        toasts,
        toast,
        dismissToast,
        cookieChoice,
        setCookieChoice,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

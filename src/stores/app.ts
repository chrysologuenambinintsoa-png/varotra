// État applicatif global : langue, thème, session, magasin, paramètres.
import { create } from "zustand";
import { invoke } from "@/services/ipc";
import { setLanguage, type LangCode } from "@/i18n";
import type { LicenseStatus } from "@/services/api";

export { useSession } from "./session";

export type Theme = "light" | "dark";

export interface AuthContext {
  userId: string;
  username: string;
  fullName: string;
  roles: string[];
  permissions: string[];
}

export interface StoreInfo {
  id: string;
  name: string;
  legalName?: string | null;
  shopType: string;
  address?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  phone?: string | null;
  email?: string | null;
  logoPath?: string | null;
  nif?: string | null;
  stat?: string | null;
  rcs?: string | null;
  otherLegal?: string | null;
  mainCurrency: string;
  timezone: string;
  dateFormat: string;
  numberFormat: string;
}

export interface BootStatus {
  setupDone: boolean;
  hasUsers: boolean;
  licenseStatus: LicenseStatus;
  integrity: string;
  appVersion: string;
  dbVersion: string;
}

export interface AppSettings {
  [key: string]: string | number | boolean | null;
}

interface AppState {
  theme: Theme;
  lang: LangCode;
  booted: boolean;
  bootStatus: BootStatus | null;
  store: StoreInfo | null;
  settings: AppSettings;
  currencies: Currency[];
  mainCurrency: Currency | null;
  locked: boolean;
  notifications: NotificationRow[];
  unreadCount: number;

  setTheme: (t: Theme) => void;
  setLang: (l: LangCode) => void;
  setLocked: (v: boolean) => void;
  loadBoot: () => Promise<void>;
  loadStore: () => Promise<void>;
  loadSettings: (token: string) => Promise<void>;
  saveSettings: (token: string, values: Record<string, unknown>) => Promise<void>;
  loadCurrencies: () => Promise<void>;
  refreshNotifications: (token: string) => Promise<void>;
}

export interface Currency {
  id: string;
  code: string;
  name: string;
  symbol: string;
  decimals: number;
  isMain: boolean;
  rateToMainScaled: number;
}

export interface NotificationRow {
  id: string;
  level: string;
  title: string;
  message?: string | null;
  module?: string | null;
  isRead: boolean;
  createdAt: string;
}

function applyTheme(theme: Theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("varotra.theme", theme);
}

const themeDefaultMigrationKey = "varotra.theme-dark-default-v1";
if (!localStorage.getItem(themeDefaultMigrationKey)) {
  localStorage.setItem("varotra.theme", "dark");
  localStorage.setItem(themeDefaultMigrationKey, "done");
}

const storedTheme = localStorage.getItem("varotra.theme");
const savedTheme: Theme = storedTheme === "light" || storedTheme === "dark" ? storedTheme : "dark";
applyTheme(savedTheme);

export const useApp = create<AppState>((set, get) => ({
  theme: savedTheme,
  lang: (localStorage.getItem("varotra.lang") as LangCode) || "fr",
  booted: false,
  bootStatus: null,
  store: null,
  settings: {},
  currencies: [],
  mainCurrency: null,
  locked: false,
  notifications: [],
  unreadCount: 0,

  setTheme: (t) => {
    applyTheme(t);
    set({ theme: t });
  },
  setLang: (l) => {
    setLanguage(l);
    set({ lang: l });
  },
  setLocked: (v) => set({ locked: v }),

  loadBoot: async () => {
    const status = await invoke<BootStatus>("boot_status");
    set({ bootStatus: status });
  },

  loadStore: async () => {
    try {
      const store = await invoke<StoreInfo | null>("get_store");
      set({ store });
      await get().loadCurrencies();
    } catch {
      set({ store: null });
    }
  },

  loadSettings: async (token) => {
    const settings = await invoke<AppSettings>("settings_get", { token });
    set({ settings });
  },

  saveSettings: async (token, values) => {
    await invoke("settings_set", { token, values });
    await get().loadSettings(token);
  },

  loadCurrencies: async () => {
    try {
      const list = await invoke<Currency[]>("currencies_list");
      const main = list.find((c) => c.isMain) || null;
      set({ currencies: list, mainCurrency: main });
    } catch {
      set({ currencies: [], mainCurrency: null });
    }
  },

  refreshNotifications: async (token) => {
    try {
      const rows = await invoke<NotificationRow[]>("notifications_list", { token });
      set({ notifications: rows, unreadCount: rows.filter((r) => !r.isRead).length });
    } catch {
      /* silencieux */
    }
  },
}));

/** Symbole de la devise principale (fallback "Ar" si base non chargée). */
export function mainSymbol(state: AppState): string {
  return state.mainCurrency?.symbol || "Ar";
}

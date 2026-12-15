// Session utilisateur : jeton + contexte d'autorisations + vérification de permission.
import { create } from "zustand";
import { invoke } from "@/services/ipc";
import type { AuthContext } from "./app";

interface SessionState {
  token: string | null;
  ctx: AuthContext | null;
  setSession: (token: string, ctx: AuthContext) => void;
  refreshCtx: () => Promise<void>;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
  isAdmin: () => boolean;
}

export const useSession = create<SessionState>((set, get) => ({
  token: null,
  ctx: null,

  setSession: (token, ctx) => set({ token, ctx }),

  refreshCtx: async () => {
    const token = get().token;
    if (!token) return;
    const ctx = await invoke<AuthContext>("me", { token });
    set({ ctx });
  },

  logout: async () => {
    const token = get().token;
    if (token) {
      try {
        await invoke("logout", { token });
      } catch {
        /* la session peut déjà être expirée */
      }
    }
    set({ token: null, ctx: null });
  },

  can: (permission) => {
    const ctx = get().ctx;
    if (!ctx) return false;
    return ctx.permissions.includes(permission) || ctx.roles.includes("admin");
  },

  isAdmin: () => {
    const ctx = get().ctx;
    return !!ctx && (ctx.roles.includes("admin") || ctx.roles.includes("owner"));
  },
}));

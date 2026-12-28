// App — machine à états du démarrage : splash → assistant/licence/connexion → application.
import { useCallback, useEffect, useRef, useState } from "react";
import { SplashScreen } from "@/screens/SplashScreen";
import { SetupWizard } from "@/screens/SetupWizard";
import { LicenseScreen } from "@/screens/LicenseScreen";

import { AppLayout, type ViewKey } from "@/layouts/AppLayout";
import { useApp, useSession } from "@/stores/app";
import { DashboardModule } from "@/modules/dashboard/Dashboard";
import { PosModule } from "@/modules/pos/PosScreen";
import { ProductsModule } from "@/modules/products/ProductsScreen";
import { CategoriesModule } from "@/modules/categories/CategoriesScreen";
import { InventoryModule } from "@/modules/inventory/InventoryScreen";
import { SuppliersModule } from "@/modules/suppliers/SuppliersScreen";
import { PurchasesModule } from "@/modules/purchases/PurchasesScreen";
import { CustomersModule } from "@/modules/customers/CustomersScreen";
import { SalesModule } from "@/modules/sales/SalesScreen";
import { ExpensesModule } from "@/modules/finance/ExpensesScreen";
import { RevenuesModule } from "@/modules/finance/RevenuesScreen";
import { LossesModule } from "@/modules/finance/LossesScreen";
import { AccountingModule } from "@/modules/accounting/AccountingScreen";
import { ReportsModule } from "@/modules/reports/ReportsScreen";
import { LicenseModule } from "@/modules/licenses/LicenseScreen";
import { PlatformModule } from "@/modules/platform/PlatformDashboard";
import { SettingsModule } from "@/modules/settings/SettingsScreen";
import { LoginLocked, LoginScreen } from "@/screens/LoginScreen";
import { ProtectedViewPrompt } from "@/components/ProtectedViewPrompt";
import { getLicenseExpirationBoundary } from "@/services/license-expiry";
import { getAutoLockTimeoutSeconds } from "@/services/auto-lock";
import { api } from "@/services/api";
import { activateDeviceClient, clearDeviceClient, CLOUD_BASE_URL_KEY } from "@/services/cloud";
import { DeviceActivationScreen } from "@/screens/DeviceActivationScreen";
import { CloudClient, storedCloudClient } from "@/services/cloud";
import type { PairDeviceDto, StoreDto } from "@/services/cloud-types";
import { SyncedStoreModule } from "@/modules/platform/SyncedStoreModule";
import { toastError } from "@/components/ui";

type Phase = "splash" | "setup" | "license" | "login" | "activation" | "app";

export default function App() {
  const app = useApp();
  const session = useSession();
  const [phase, setPhase] = useState<Phase>("splash");
  const [view, setView] = useState<ViewKey>("home");
  const [adminStores, setAdminStores] = useState<StoreDto[]>([]);
  const [adminCloudClient, setAdminCloudClient] = useState<CloudClient | null>(null);
  const [selectedRemoteStoreId, setSelectedRemoteStoreId] = useState(
    () => localStorage.getItem("varotra.admin.selectedStore") ?? "",
  );
  const [pendingProtectedView, setPendingProtectedView] = useState<ViewKey | null>(null);
  const [adminBypassRequested, setAdminBypassRequested] = useState(false);
  const previewMode = import.meta.env.DEV ? new URLSearchParams(window.location.search).get("preview") : null;
  const isSetupPreview = previewMode === "setup";
  const isDeviceActivationPreview = previewMode === "device-activation";
  const autoLockSeconds = getAutoLockTimeoutSeconds(app.settings);
  const selectPosStartup = () => {
    if (app.settings["app.security.protect_pos_accounting"] === true) {
      setPendingProtectedView("pos");
    } else {
      setView("pos");
    }
  };
  const canManageRemoteStores = Boolean(session.ctx?.permissions.includes("employees.manage"));
  const selectedRemoteStore = adminStores.find((store) => store.id === selectedRemoteStoreId) ?? null;

  useEffect(() => {
    if (!selectedRemoteStoreId) localStorage.removeItem("varotra.admin.selectedStore");
    else localStorage.setItem("varotra.admin.selectedStore", selectedRemoteStoreId);
  }, [selectedRemoteStoreId]);

  useEffect(() => {
    if (phase !== "app" || !session.token || !canManageRemoteStores) {
      setAdminStores([]);
      setAdminCloudClient(null);
      return;
    }
    let active = true;
    const loadStores = () => {
      const client = storedCloudClient();
      setAdminCloudClient(client);
      if (!client) {
        setAdminStores([]);
        setSelectedRemoteStoreId("");
        return;
      }
      void client.api.listStores()
        .then((stores) => {
          if (!active) return;
          setAdminStores(stores);
          setSelectedRemoteStoreId((current) =>
            stores.some((store) => store.id === current) ? current : "",
          );
        })
        .catch((error: unknown) => {
          if (active) toastError(error instanceof Error ? error.message : String(error));
        });
    };
    loadStores();
    window.addEventListener("varotra:cloud-owner-connected", loadStores);
    return () => {
      active = false;
      window.removeEventListener("varotra:cloud-owner-connected", loadStores);
    };
  }, [canManageRemoteStores, phase, session.token]);

  const determinePhase = useCallback(async (): Promise<Phase> => {
    await app.loadBoot().catch(() => undefined);
    await app.loadStore().catch(() => undefined);
    const boot = useApp.getState().bootStatus;
    const store = useApp.getState().store;
    if (!boot || boot.licenseStatus.state !== "valid") return "license";
    if (!boot.hasUsers || !store) return "setup";
    return "login";
  }, []);

  const afterSplash = useCallback(async () => {
    const next = await determinePhase();
    setPhase(next);
  }, [determinePhase]);

  const afterStoreDeleted = async () => {
    setPhase("setup");
    setView("home");
    setPendingProtectedView(null);
    app.setLocked(false);
    await session.logout();
  };

  const afterLocalLogin = async () => {
    if (adminBypassRequested && session.token) {
      try {
        const context = await api.deviceRoleBypass(session.token);
        session.setSession(session.token, context);
        setAdminBypassRequested(false);
        setPhase("app");
        return;
      } catch (error) {
        setAdminBypassRequested(false);
        toastError(String(error));
        setPhase("activation");
        return;
      }
    }
    try {
      const profile = await api.deviceProfileGet();
      const baseUrl = localStorage.getItem(CLOUD_BASE_URL_KEY);
      if (!profile && session.can("employees.manage")) {
        clearDeviceClient();
        setPhase("app");
        return;
      }
      if (!profile || !baseUrl) {
        clearDeviceClient();
        setPhase("activation");
        return;
      }
      activateDeviceClient(baseUrl, profile.device_token);
      selectPosStartup();
      setPhase("app");
    } catch (error) {
      console.error("Impossible de charger le profil du terminal :", error);
      setPhase("activation");
    }
  };

  const afterDeviceActivation = async (profile: PairDeviceDto, baseUrl: string) => {
    await api.syncConfigurePaired(profile.store.id, profile.device_id);
    await api.deviceProfileSave(profile);
    if (session.token) {
      const context = await api.deviceRoleApply(session.token);
      session.setSession(session.token, context);
    }
    localStorage.setItem(CLOUD_BASE_URL_KEY, baseUrl);
    activateDeviceClient(baseUrl, profile.device_token);
    selectPosStartup();
    setPhase("app");
  };

  const licenseExpiresAt = app.bootStatus?.licenseStatus.expiresAt ?? null;

  const handleViewChange = (nextView: ViewKey) => {
    if ((nextView === "license" || nextView === "platform") && !session.isAdmin()) return;
    if (nextView === view) return;
    const requiresVerification = app.settings["app.security.protect_pos_accounting"] === true;
    if (requiresVerification && (nextView === "pos" || nextView === "accounting")) {
      setPendingProtectedView(nextView);
      return;
    }
    setView(nextView);
  };

  useEffect(() => {
    if (
      phase === "app"
      && (view === "license" || view === "platform")
      && !session.isAdmin()
    ) {
      setView("home");
    }
  }, [phase, session.ctx?.roles, session.isAdmin, view]);

  // Verrouille l'application à la frontière UTC correspondant à la fin de validité.
  useEffect(() => {
    if (phase !== "app") return;

    const expirationBoundary = getLicenseExpirationBoundary(licenseExpiresAt);
    const checkLicense = async () => {
      await app.loadBoot().catch(() => undefined);
      const boot = useApp.getState().bootStatus;
      if (
        (boot && boot.licenseStatus.state !== "valid") ||
        (expirationBoundary !== null && Date.now() >= expirationBoundary)
      ) {
        setPhase("license");
      }
    };

    const checkWhenVisible = () => {
      if (document.visibilityState === "visible") void checkLicense();
    };
    let expirationTimer: number | undefined;
    const scheduleExpirationLock = () => {
      if (expirationBoundary === null) return;
      const remaining = expirationBoundary - Date.now();
      if (remaining <= 0) {
        setPhase("license");
        return;
      }
      expirationTimer = window.setTimeout(scheduleExpirationLock, Math.min(remaining, 2_147_000_000));
    };
    scheduleExpirationLock();
    const interval = window.setInterval(() => void checkLicense(), 15 * 60_000);
    window.addEventListener("focus", checkWhenVisible);
    document.addEventListener("visibilitychange", checkWhenVisible);

    return () => {
      if (expirationTimer !== undefined) window.clearTimeout(expirationTimer);
      window.clearInterval(interval);
      window.removeEventListener("focus", checkWhenVisible);
      document.removeEventListener("visibilitychange", checkWhenVisible);
    };
  }, [app.loadBoot, licenseExpiresAt, phase]);

  // Verrouillage automatique après inactivité (paramétrable)
  const lastActivity = useRef(Date.now());
  useEffect(() => {
    if (phase === "app" && !app.locked) lastActivity.current = Date.now();
  }, [app.locked, phase]);

  useEffect(() => {
    let timeout: number | undefined;
    const scheduleLock = () => {
      if (timeout !== undefined) window.clearTimeout(timeout);
      if (phase !== "app" || app.locked || autoLockSeconds <= 0) return;

      const remaining = lastActivity.current + autoLockSeconds * 1000 - Date.now();
      if (remaining <= 0) {
        app.setLocked(true);
        return;
      }
      timeout = window.setTimeout(() => {
        timeout = undefined;
        scheduleLock();
      }, remaining);
    };
    const bump = () => {
      lastActivity.current = Date.now();
      scheduleLock();
    };

    window.addEventListener("mousemove", bump);
    window.addEventListener("keydown", bump);
    window.addEventListener("mousedown", bump);
    window.addEventListener("touchstart", bump);
    scheduleLock();
    return () => {
      window.removeEventListener("mousemove", bump);
      window.removeEventListener("keydown", bump);
      window.removeEventListener("mousedown", bump);
      window.removeEventListener("touchstart", bump);
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
  }, [app.locked, app.setLocked, autoLockSeconds, phase]);

  const renderView = () => {
    if (selectedRemoteStore && adminCloudClient
      && !["home", "license", "platform"].includes(view)) {
      return (
        <SyncedStoreModule
          key={`${selectedRemoteStore.id}:${view}`}
          client={adminCloudClient}
          localToken={session.token!}
          store={selectedRemoteStore}
          view={view}
        />
      );
    }
    switch (view) {
      case "home": return null;
      case "dashboard": return <DashboardModule onView={handleViewChange} />;
      case "pos": return <PosModule />;
      case "products": return <ProductsModule />;
      case "categories": return <CategoriesModule />;
      case "inventory": return <InventoryModule />;
      case "suppliers": return <SuppliersModule />;
      case "purchases": return <PurchasesModule />;
      case "customers": return <CustomersModule />;
      case "sales": return <SalesModule />;
      case "expenses": return <ExpensesModule />;
      case "revenues": return <RevenuesModule />;
      case "losses": return <LossesModule />;
      case "accounting": return <AccountingModule />;
      case "reports": return <ReportsModule />;
      case "license": return <LicenseModule />;
      case "platform": return <PlatformModule />;
      case "settings": return <SettingsModule onStoreDeleted={afterStoreDeleted} />;
    }
  };

  if (isDeviceActivationPreview) {
    return <DeviceActivationScreen onActivated={async () => undefined} onAdminLogin={() => undefined} />;
  }

  if (isSetupPreview) return <SetupWizard previewOnly done={() => undefined} />;

  if (phase === "splash") return <SplashScreen onDone={() => void afterSplash()} />;

  if (phase === "setup") {
    return (
      <SetupWizard
        done={async () => {
          const next = await determinePhase();
          setPhase(next);
        }}
      />
    );
  }

  if (phase === "license") {
    return (
      <LicenseScreen
        activated={async () => {
          const next = await determinePhase();
          setPhase(next);
        }}
        allowSkip={false}
      />
    );
  }

  if (phase === "login") {
    return <LoginScreen loggedIn={() => void afterLocalLogin()} />;
  }

  if (phase === "activation") {
    return (
      <DeviceActivationScreen
        onActivated={afterDeviceActivation}
        onAdminLogin={async () => {
          clearDeviceClient();
          setAdminBypassRequested(true);
          await session.logout();
          setPhase("login");
        }}
      />
    );
  }

  if (phase === "app" && (app.locked || !session.token)) {
    return (
      <LoginLocked
        loggedIn={() => setPhase("app")}
        changeUser={async () => {
          await session.logout();
          app.setLocked(false);
          setPhase("login");
        }}
      />
    );
  }

  return (
    <>
      <AppLayout
        view={view}
        onView={handleViewChange}
        remoteStores={adminStores}
        selectedRemoteStoreId={selectedRemoteStoreId}
        onRemoteStoreChange={setSelectedRemoteStoreId}
      >
        {renderView()}
      </AppLayout>
      {(pendingProtectedView === "pos" || pendingProtectedView === "accounting") && session.ctx && (
        <ProtectedViewPrompt
          username={session.ctx.username}
          userId={session.ctx.userId}
          module={pendingProtectedView}
          onCancel={() => setPendingProtectedView(null)}
          onVerified={() => {
            setView(pendingProtectedView);
            setPendingProtectedView(null);
          }}
        />
      )}
    </>
  );
}

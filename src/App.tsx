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
import { SettingsModule } from "@/modules/settings/SettingsScreen";
import { LoginLocked, LoginScreen } from "@/screens/LoginScreen";

type Phase = "splash" | "setup" | "license" | "login" | "app";

export default function App() {
  const app = useApp();
  const session = useSession();
  const [phase, setPhase] = useState<Phase>("splash");
  const [view, setView] = useState<ViewKey>("dashboard");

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

  // Re-vérifie la licence quand la fenêtre revient au premier plan
  useEffect(() => {
    if (phase !== "license" && phase !== "app") return;
    const id = setInterval(async () => {
      if (phase !== "app") return;
      await app.loadBoot().catch(() => undefined);
      const boot = useApp.getState().bootStatus;
      if (boot && boot.licenseStatus.state !== "valid") setPhase("license");
    }, 15 * 60_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // Verrouillage automatique après inactivité (paramétrable)
  const lastActivity = useRef(Date.now());
  useEffect(() => {
    const bump = () => {
      lastActivity.current = Date.now();
    };
    window.addEventListener("mousemove", bump);
    window.addEventListener("keydown", bump);
    window.addEventListener("mousedown", bump);
    const id = setInterval(() => {
      const minutes = Number(app.settings["app.security.auto_lock_minutes"] ?? 0);
      if (phase === "app" && minutes > 0 && Date.now() - lastActivity.current > minutes * 60_000) {
        app.setLocked(true);
      }
    }, 30_000);
    return () => {
      window.removeEventListener("mousemove", bump);
      window.removeEventListener("keydown", bump);
      window.removeEventListener("mousedown", bump);
      clearInterval(id);
    };
  }, [app, phase]);

  const renderView = () => {
    switch (view) {
      case "dashboard": return <DashboardModule onView={setView} />;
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
      case "settings": return <SettingsModule />;
    }
  };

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
    return <LoginScreen loggedIn={() => setPhase("app")} />;
  }

  if (phase === "app" && (app.locked || !session.token)) {
    return <LoginLocked loggedIn={() => setPhase("app")} />;
  }

  return (
    <AppLayout view={view} onView={setView}>
      {renderView()}
    </AppLayout>
  );
}

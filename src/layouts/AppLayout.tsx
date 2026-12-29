// Layout applicatif : barre supérieure personnalisée, navigation latérale, barre d'état.
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@/services/ipc";
import { Icons, FontAwesomeIcon } from "@/components/icons";
import { Badge, ToastStack, useClickOutside } from "@/components/ui";
import { MALAGASY_MONTHS, MALAGASY_WEEKDAYS } from "@/i18n/mg";
import { useApp, useSession } from "@/stores/app";
import { api } from "@/services/api";
import { requestSyncNow, startSyncRuntime, useSyncStatus } from "@/services/sync-runtime";
import { isPermissionGranted, requestPermission } from "@tauri-apps/plugin-notification";
import { syncCloudClient } from "@/services/cloud";

export type ViewKey =
  | "home" | "dashboard" | "pos" | "products" | "categories" | "inventory"
  | "suppliers" | "purchases" | "customers" | "sales"
  | "expenses" | "revenues" | "losses" | "accounting" | "reports"
  | "license" | "platform" | "settings";

interface NavEntry {
  key: ViewKey;
  icon: keyof typeof Icons;
  perm?: string;
  adminOnly?: boolean;
}

const NAV: Array<{ group?: string; items: NavEntry[] }> = [
  {
    items: [
      { key: "home", icon: "home" },
      { key: "dashboard", icon: "dashboard", perm: "reports.view" },
      { key: "pos", icon: "pos", perm: "pos.access" },
    ],
  },
  {
    group: "groupCommerce",
    items: [
      { key: "inventory", icon: "inventory", perm: "inventory.view" },
      { key: "purchases", icon: "purchases", perm: "purchases.view" },
      { key: "products", icon: "products", perm: "products.view" },
      { key: "sales", icon: "sales", perm: "pos.access" },
      { key: "customers", icon: "customers", perm: "customers.view" },
      { key: "suppliers", icon: "suppliers", perm: "suppliers.view" },
      { key: "categories", icon: "categories", perm: "products.view" },
    ],
  },
  {
    group: "groupFinance",
    items: [
      { key: "losses", icon: "losses", perm: "losses.manage" },
      { key: "revenues", icon: "revenues", perm: "revenues.manage" },
      { key: "accounting", icon: "accounting", perm: "accounting.view" },
      { key: "expenses", icon: "expenses", perm: "expenses.manage" },
      { key: "reports", icon: "reports", perm: "reports.view" },
    ],
  },
  {
    group: "groupSystem",
    items: [
      { key: "settings", icon: "settings" },
      { key: "platform", icon: "server", adminOnly: true },
      { key: "license", icon: "license", adminOnly: true },
    ],
  },
];

const NAV_COLORS: Record<ViewKey, string> = {
  home: "#546e7a",
  dashboard: "#ab47bc",
  pos: "#ef5350",
  products: "#ec407a",
  categories: "#8f6fd6",
  inventory: "#fb8c00",
  suppliers: "#7e57c2",
  purchases: "#00acc1",
  customers: "#26a69a",
  sales: "#1e88e5",
  expenses: "#e5604f",
  revenues: "#43a047",
  losses: "#8d6e63",
  accounting: "#3f51b5",
  reports: "#2f86c6",
  license: "#78909c",
  platform: "#607d8b",
  settings: "#546e7a",
};
const HOME_TILE_KEYS: ViewKey[] = [
  "dashboard", "pos", "inventory", "purchases", "products", "sales",
  "customers", "suppliers", "losses", "revenues", "accounting", "platform", "license", "settings",
];

export function AppLayout(props: {
  view: ViewKey;
  onView: (v: ViewKey) => void;
  children: React.ReactNode;
  remoteStores?: Array<{ id: string; name: string }>;
  selectedRemoteStoreId?: string;
  onRemoteStoreChange?: (storeId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const app = useApp();
  const session = useSession();
  const syncStatus = useSyncStatus();
  const sidebarCollapsed = app.settings["app.ui.sidebar_collapsed"] === true;
  const [storeLogoSrc, setStoreLogoSrc] = useState<string | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [maximized, setMaximized] = useState(true);
  const [now, setNow] = useState(() => new Date());
  const notifRef = useMemo(() => ({ current: null as HTMLDivElement | null }), []);
  useClickOutside(notifRef as unknown as React.RefObject<HTMLElement>, () => setNotifOpen(false));

  const win = isTauri() ? getCurrentWindow() : null;
  const activeLanguage = i18n.language || i18n.resolvedLanguage || "fr";
  const languageCode = activeLanguage.toLowerCase().split("-")[0];
  const dateLocale = languageCode === "mg" ? "mg-MG" : activeLanguage;
  const dateLabel = languageCode === "mg"
    ? `${MALAGASY_WEEKDAYS[now.getDay()]} ${now.getDate()} ${MALAGASY_MONTHS[now.getMonth()]} ${now.getFullYear()}`
    : new Intl.DateTimeFormat(dateLocale, {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(now);
  const timeLabel = new Intl.DateTimeFormat(dateLocale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!session.token) return;
    return startSyncRuntime(session.token);
  }, [session.token]);

  useEffect(() => {
    if (!win) return;
    const location = [app.store?.city, app.store?.country].filter(Boolean).join(", ");
    const title = [app.store?.name || "VAROTRA", location].filter(Boolean).join(" - ");
    void win.setTitle(title)
      .catch((error: unknown) => console.error("Impossible de mettre à jour le titre de la fenêtre :", error));
  }, [app.store?.name, app.store?.city, app.store?.country, win]);

  useEffect(() => {
    if (!win) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    const syncMaximizedState = () => {
      void win.isMaximized()
        .then((value) => {
          if (active) setMaximized(value);
        })
        .catch((error: unknown) => console.error("Impossible de lire l'état de la fenêtre :", error));
    };

    syncMaximizedState();
    void win.onResized(syncMaximizedState)
      .then((stopListening) => {
        if (active) unlisten = stopListening;
        else stopListening();
      })
      .catch((error: unknown) => console.error("Impossible de suivre le redimensionnement de la fenêtre :", error));

    return () => {
      active = false;
      unlisten?.();
    };
  }, [win]);

  useEffect(() => {
    let cancelled = false;
    setStoreLogoSrc(null);
    const logoPath = app.store?.logoPath;
    if (!logoPath) return () => { cancelled = true; };

    const extension = logoPath.split(".").pop()?.toLowerCase();
    const mimeTypes: Record<string, string> = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
    };
    const mimeType = extension ? mimeTypes[extension] : undefined;
    if (!mimeType) {
      console.error("Format de logo du magasin non pris en charge", logoPath);
      return () => { cancelled = true; };
    }

    void api.readFileB64(logoPath)
      .then((content) => {
        if (!cancelled) setStoreLogoSrc(`data:${mimeType};base64,${content}`);
      })
      .catch((error: unknown) => {
        if (!cancelled) console.error("Impossible de charger le logo du magasin", error);
      });
    return () => { cancelled = true; };
  }, [app.store?.logoPath]);

  const refreshNotifs = () => {
    if (session.token) void app.refreshNotifications(session.token);
  };
  const markAllNotificationsRead = async () => {
    if (!session.token) return;
    await api.notificationsMarkRead(session.token, null);
    const client = syncCloudClient();
    if (client?.deviceToken) {
      try {
        await client.api.markAllDeviceNotificationsRead();
      } catch (error) {
        console.error("Impossible de synchroniser les notifications :", error);
      }
    }
    refreshNotifs();
  };
  const markNotificationRead = async (id: string) => {
    if (!session.token) return;
    await api.notificationsMarkRead(session.token, id);
    const client = syncCloudClient();
    if (client?.deviceToken && /^[0-9a-f-]{36}$/i.test(id)) {
      try {
        await client.api.markDeviceNotificationRead(id);
      } catch (error) {
        console.error("Impossible de synchroniser la notification :", error);
      }
    }
    refreshNotifs();
  };
  const enableNativeNotifications = async () => {
    try {
      if (!(await isPermissionGranted())) {
        const permission = await requestPermission();
        if (permission !== "granted") {
          throw new Error("L’autorisation de notifications Windows a été refusée.");
        }
      }
    } catch (error) {
      console.error("Impossible d’activer les notifications :", error);
      throw error;
    }
  };
  useEffect(() => {
    refreshNotifs();
    const id = setInterval(refreshNotifs, 60_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.token]);

  const licensePill =
    app.bootStatus?.licenseStatus.state === "valid" ? (
      <Badge tone="green">{t("layout.licenseValid")}</Badge>
    ) : app.bootStatus?.licenseStatus.state === "expired" ? (
      <Badge tone="red">{t("layout.licenseExpired")}</Badge>
    ) : (
      <Badge tone="amber">{t("layout.licenseNone")}</Badge>
    );
  const syncTone = syncStatus.phase === "idle" ? "green"
    : syncStatus.phase === "syncing" ? "blue"
      : syncStatus.phase === "error" ? "red"
        : syncStatus.phase === "offline" ? "amber"
          : "gray";
  const syncLabel = t(`sync.phase.${syncStatus.phase}`);
  const activeNavGroup = NAV.find((group) => group.items.some((item) => item.key === props.view));
  const activeNavEntry = activeNavGroup?.items.find((item) => item.key === props.view);
  const canAccessNavEntry = (item: NavEntry) =>
    (!item.perm || session.can(item.perm)) && (!item.adminOnly || session.isAdmin());
  const moduleDescription = props.view === "dashboard"
    ? t("dashboard.basedOnSales")
    : props.view === "sales"
      ? t("sales.history")
      : props.view === "losses"
        ? t("losses.fromStock")
        : props.view === "pos"
          ? t("pos.keyboardShortcuts")
            : props.view === "platform"
              ? t("platform.systemSync")
          : props.view === "settings"
            ? t("settings.subtitle")
            : props.view === "reports"
              ? t("reports.pdfNote")
              : t(activeNavGroup?.group ? `nav.${activeNavGroup.group}` : "nav.home");
  const homeItems = HOME_TILE_KEYS.flatMap((key) => {
    const item = NAV.flatMap((group) => group.items).find((entry) => entry.key === key);
    return item && canAccessNavEntry(item) ? [item] : [];
  });

  return (
    <>
      <div className={`app-shell ${props.view === "home" ? "app-shell-home" : ""} ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
        <header className="topbar">
          <div className="drag-zone">
            <div className="store-identity">
              <StoreLogoMark src={storeLogoSrc} name={app.store?.name || "VAROTRA"} className="topbar-store-logo" />
              <div>
                <div className="store-name">{app.store?.name || "VAROTRA"}</div>
                <div className="store-sub">
                  {[app.store?.city, app.store?.country].filter(Boolean).join(" · ") || t("layout.offlineMode")}
                </div>
              </div>
            </div>
          </div>
          <time className="topbar-clock" dateTime={now.toISOString()} aria-label={`${t("layout.dateTime")}: ${dateLabel}, ${timeLabel}`}>
            <FontAwesomeIcon icon={Icons.calendar} className="topbar-clock-icon" aria-hidden="true" />
            <span className="topbar-clock-date">{dateLabel}</span>
            <span className="topbar-clock-divider" aria-hidden="true" />
            <FontAwesomeIcon icon={Icons.clock} className="topbar-clock-icon" aria-hidden="true" />
            <span className="topbar-clock-time">{timeLabel}</span>
          </time>
          <div className="topbar-actions">
            {licensePill}
            <button type="button" className="btn ghost sm" title={syncStatus.error ?? syncLabel} onClick={requestSyncNow}>
              <Badge tone={syncTone}>{syncLabel}</Badge>
              {syncStatus.pending > 0 && <span className="tiny">{t("sync.pending", { count: syncStatus.pending })}</span>}
              <FontAwesomeIcon icon={Icons.restore} />
            </button>
            <div className="topbar-notifications" ref={notifRef as React.RefObject<HTMLDivElement>}>
              <button className="btn ghost sm icon-only topbar-icon-btn" onClick={() => setNotifOpen((v) => !v)}>
                <FontAwesomeIcon icon={Icons.bell} />
                {app.unreadCount > 0 && <span style={{ position: "absolute", top: -3, right: -3, background: "var(--red-500)", color: "#fff", borderRadius: 8, fontSize: 9.5, fontWeight: 700, minWidth: 16, height: 16, display: "grid", placeItems: "center" }}>{app.unreadCount}</span>}
              </button>
              {notifOpen && (
                <div className="card" style={{ position: "absolute", right: 0, top: 40, width: 330, zIndex: 50, maxHeight: 380, overflowY: "auto" }}>
                  <div className="card-head">
                    <h3>{t("layout.notifications")}</h3>
                    <span className="spacer" />
                    <button
                      className="btn ghost sm"
                      onClick={async () => {
                        await markAllNotificationsRead();
                      }}
                    >
                      {t("layout.markAllRead")}
                    </button>
                  </div>
                  {app.notifications.length === 0 ? (
                    <div className="card-body muted tiny">{t("layout.noNotifications")}</div>
                  ) : (
                    app.notifications.map((n) => (
                      <div key={n.id} onClick={() => { void markNotificationRead(n.id); }} style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", opacity: n.isRead ? 0.6 : 1, cursor: "pointer" }}>
                        <div className="row">
                          <Badge tone={n.level === "danger" ? "red" : n.level === "warning" ? "amber" : "blue"}>{n.level}</Badge>
                          <strong className="tiny">{n.title}</strong>
                        </div>
                        {n.message && <div className="tiny muted mt-1">{n.message}</div>}
                      </div>
                    ))
                  )}
                  <div className="card-body">
                    <button className="btn ghost sm" onClick={() => { void enableNativeNotifications().catch((error: unknown) => console.error("Autorisation des notifications impossible :", error)); }}>
                      {t("layout.enableNotifications")}
                    </button>
                  </div>
                </div>
              )}
            </div>
            <button className="btn ghost sm icon-only topbar-icon-btn" onClick={() => app.setLocked(true)} title={t("layout.lock")}>
              <FontAwesomeIcon icon={Icons.lock} />
            </button>
            {win && (
              <div className="window-controls">
                <button className="window-btn" onClick={() => void win.minimize()} title={t("layout.minimize")}>
                  <FontAwesomeIcon icon={Icons.minus} style={{ fontSize: 12 }} />
                </button>
                <button className="window-btn" onClick={async () => { await win.toggleMaximize(); setMaximized(await win.isMaximized()); }} title={maximized ? t("layout.restore") : t("layout.maximize")}>
                  <FontAwesomeIcon icon={Icons.maximize} style={{ fontSize: 11 }} />
                </button>
                <button className="window-btn close" onClick={() => void win.close()} title={t("layout.closeToTray")}>
                  <FontAwesomeIcon icon={Icons.close} style={{ fontSize: 13 }} />
                </button>
              </div>
            )}
          </div>
        </header>

        <nav className={`sidebar ${props.view === "home" ? "sidebar-home" : ""} ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
          {props.view !== "home" && NAV.map((group, gi) => {
            const visibleItems = group.items.filter(canAccessNavEntry);
            if (visibleItems.length === 0) return null;
            return (
              <div className="nav-group" key={gi}>
                {group.group && <div className="nav-group-label">{t(`nav.${group.group}`)}</div>}
                {visibleItems.map((item) => (
                  <button
                    key={item.key}
                    className={`nav-item ${props.view === item.key ? "active" : ""}`}
                    onClick={() => props.onView(item.key)}
                    title={t(`nav.${item.key}`)}
                    aria-label={t(`nav.${item.key}`)}
                    aria-current={props.view === item.key ? "page" : undefined}
                  >
                    <span className="nav-icon" style={{ backgroundColor: NAV_COLORS[item.key] }}>
                      <ReferenceIcon name={item.key} fallback={Icons[item.icon]} />
                    </span>
                    <span className="nav-label">{t(`nav.${item.key}`)}</span>
                    {item.key === "inventory" && app.unreadCount > 0 && <span className="nav-badge">{app.unreadCount}</span>}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>

        <main className="content">
          {session.can("employees.manage") && (props.remoteStores?.length ?? 0) > 0 && (
            <div className="admin-store-scope">
              <label htmlFor="admin-store-scope">{t("layout.adminStoreScope")}</label>
              <select
                id="admin-store-scope"
                className="select"
                value={props.selectedRemoteStoreId ?? ""}
                onChange={(event) => props.onRemoteStoreChange?.(event.target.value)}
              >
                <option value="">{t("layout.localStoreOption", { store: app.store?.name ?? "VAROTRA" })}</option>
                {props.remoteStores?.map((store) => (
                  <option key={store.id} value={store.id}>{store.name}</option>
                ))}
              </select>
              {props.selectedRemoteStoreId && (
                <Badge tone="blue">{t("layout.syncedReadOnly")}</Badge>
              )}
            </div>
          )}
          {props.view === "home" ? (
            <div className="home-screen">
              <header className="home-welcome">
                <div className="home-welcome-copy">
                  <span>{app.store?.name || "VAROTRA"}</span>
                  <h1>{t("nav.home")}</h1>
                </div>
                <p>{t("layout.offlineMode")}</p>
              </header>
              <div className="home-tiles">
                {homeItems.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className={`home-tile home-tile-${item.key}`}
                      style={{ backgroundColor: NAV_COLORS[item.key] }}
                      onClick={() => props.onView(item.key)}
                    >
                      <ReferenceIcon name={item.key} fallback={Icons[item.icon]} className="home-tile-icon" />
                      <span className="home-tile-copy">
                        <strong>{t(`nav.${item.key}`)}</strong>
                        <small>{t(`homeTileHints.${item.key}`)}</small>
                      </span>
                    </button>
                  ))}
              </div>
            </div>
          ) : (
            <div className={`module-screen module-screen-${props.view}`}>
              {activeNavEntry && props.view !== "dashboard" && props.view !== "products" && props.view !== "inventory" && props.view !== "categories" && props.view !== "accounting" && props.view !== "purchases" && props.view !== "sales" && props.view !== "losses" && props.view !== "settings" && props.view !== "suppliers" && props.view !== "customers" && props.view !== "revenues" && props.view !== "expenses" && props.view !== "reports" && props.view !== "license" && (
                <header className="module-heading" style={{ borderLeftColor: NAV_COLORS[props.view] }}>
                  <span className="module-heading-icon" style={{ backgroundColor: NAV_COLORS[props.view] }}>
                    <ReferenceIcon name={activeNavEntry.key} fallback={Icons[activeNavEntry.icon]} />
                  </span>
                  <div className="module-heading-copy">
                    <h1>{t(`nav.${props.view}`)}</h1>
                    <p>{moduleDescription}</p>
                  </div>
                  <span className="spacer" />
                  <button type="button" className="btn module-home-link" onClick={() => props.onView("home")}>
                    <FontAwesomeIcon icon={Icons.home} />
                    {t("nav.allMenus")}
                  </button>
                </header>
              )}
              {props.children}
            </div>
          )}
        </main>

        <footer className="statusbar">
          <span className="pill"><span className="dot" /> {t("layout.offlineMode")}</span>
          {session.ctx && <span className="pill"><FontAwesomeIcon icon={Icons.userLock} /> {session.ctx.fullName}</span>}
          <span className="status-spacer" />
          <span className="pill">{t("layout.version")} {app.bootStatus?.appVersion ?? "1.0.0"}</span>
          <span className="pill">© VAROTRA</span>
        </footer>
      </div>
      <ToastStack />
    </>
  );
}

function ReferenceIcon(props: { name: ViewKey; fallback: typeof Icons[keyof typeof Icons]; className?: string }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const svgProps = { width: 24, height: 24, viewBox: "0 0 24 24", "aria-hidden": true, className: props.className, ...common };
  switch (props.name) {
    case "home": return <svg {...svgProps}><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" /><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>;
    case "dashboard": return <svg {...svgProps}><rect x="3" y="3" width="7" height="9" rx="1" /><rect x="14" y="3" width="7" height="5" rx="1" /><rect x="14" y="12" width="7" height="9" rx="1" /><rect x="3" y="16" width="7" height="5" rx="1" /></svg>;
    case "pos": return <svg {...svgProps}><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" /><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8" /><path d="M12 17.5v-11" /></svg>;
    case "inventory": return <svg {...svgProps}><path d="m7.5 4.27 9 5.15" /><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.73Z" /><path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" /></svg>;
    case "purchases": return <svg {...svgProps}><circle cx="8" cy="21" r="1" /><circle cx="19" cy="21" r="1" /><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" /></svg>;
    case "products": return <svg {...svgProps}><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" /><circle cx="7.5" cy="7.5" r=".5" fill="currentColor" /></svg>;
    case "sales": return <svg {...svgProps}><rect width="20" height="14" x="2" y="5" rx="2" /><line x1="2" x2="22" y1="10" y2="10" /></svg>;
    case "customers": return <svg {...svgProps}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>;
    case "suppliers": return <svg {...svgProps}><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" /><path d="M15 18H9" /><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14" /><circle cx="17" cy="18" r="2" /><circle cx="7" cy="18" r="2" /></svg>;
    case "losses": return <svg {...svgProps}><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4" /><path d="M12 17h.01" /></svg>;
    case "revenues": return <svg {...svgProps}><polyline points="22 7 13.5 15.5 8.5 10.5 2 17" /><polyline points="16 7 22 7 22 13" /></svg>;
    case "accounting": return <svg {...svgProps}><rect width="16" height="20" x="4" y="2" rx="2" /><line x1="8" x2="16" y1="6" y2="6" /><line x1="16" x2="16" y1="14" y2="18" /><path d="M16 10h.01M12 10h.01M8 10h.01M12 14h.01M8 14h.01M12 18h.01M8 18h.01" /></svg>;
    case "settings": return <svg {...svgProps}><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></svg>;
    default: return <FontAwesomeIcon icon={props.fallback} className={props.className} />;
  }
}

function StoreLogoMark(props: { src: string | null; name: string; className: string }) {
  return (
    <span className={`store-logo-mark ${props.className}`} role="img" aria-label={`Logo ${props.name}`} title={props.name}>
      {props.src ? <img src={props.src} alt="" /> : <FontAwesomeIcon icon={Icons.store} />}
    </span>
  );
}

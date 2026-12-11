// Layout applicatif : barre supérieure personnalisée, navigation latérale, barre d'état.
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Icons, FontAwesomeIcon } from "@/components/icons";
import { Badge, ToastStack, useClickOutside } from "@/components/ui";
import { MALAGASY_MONTHS, MALAGASY_WEEKDAYS } from "@/i18n/mg";
import { useApp, useSession } from "@/stores/app";
import { api } from "@/services/api";

export type ViewKey =
  | "dashboard" | "pos" | "products" | "categories" | "inventory"
  | "suppliers" | "purchases" | "customers" | "sales"
  | "expenses" | "revenues" | "losses" | "accounting" | "reports"
  | "license" | "settings";

interface NavEntry {
  key: ViewKey;
  icon: keyof typeof Icons;
  perm?: string;
}

const NAV: Array<{ group?: string; items: NavEntry[] }> = [
  {
    items: [
      { key: "dashboard", icon: "dashboard", perm: "reports.view" },
      { key: "pos", icon: "pos", perm: "pos.access" },
    ],
  },
  {
    group: "groupCommerce",
    items: [
      { key: "products", icon: "products", perm: "products.view" },
      { key: "categories", icon: "categories", perm: "products.view" },
      { key: "inventory", icon: "inventory", perm: "inventory.view" },
      { key: "suppliers", icon: "suppliers", perm: "suppliers.view" },
      { key: "purchases", icon: "purchases", perm: "purchases.view" },
      { key: "customers", icon: "customers", perm: "customers.view" },
      { key: "sales", icon: "sales", perm: "pos.access" },
    ],
  },
  {
    group: "groupFinance",
    items: [
      { key: "expenses", icon: "expenses", perm: "expenses.manage" },
      { key: "revenues", icon: "revenues", perm: "revenues.manage" },
      { key: "losses", icon: "losses", perm: "losses.manage" },
      { key: "accounting", icon: "accounting", perm: "accounting.view" },
      { key: "reports", icon: "reports", perm: "reports.view" },
    ],
  },
  {
    group: "groupSystem",
    items: [
      { key: "license", icon: "license" },
      { key: "settings", icon: "settings" },
    ],
  },
];

export function AppLayout(props: { view: ViewKey; onView: (v: ViewKey) => void; children: React.ReactNode }) {
  const { t, i18n } = useTranslation();
  const app = useApp();
  const session = useSession();
  const sidebarCollapsed = app.settings["app.ui.sidebar_collapsed"] === true;
  const [storeLogoSrc, setStoreLogoSrc] = useState<string | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [maximized, setMaximized] = useState(true);
  const [now, setNow] = useState(() => new Date());
  const notifRef = useMemo(() => ({ current: null as HTMLDivElement | null }), []);
  useClickOutside(notifRef as unknown as React.RefObject<HTMLElement>, () => setNotifOpen(false));

  const win = getCurrentWindow();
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
    const location = [app.store?.city, app.store?.country].filter(Boolean).join(", ");
    const title = [app.store?.name || "VAROTRA", location].filter(Boolean).join(" - ");
    void win.setTitle(title)
      .catch((error: unknown) => console.error("Impossible de mettre à jour le titre de la fenêtre :", error));
  }, [app.store?.name, app.store?.city, app.store?.country, win]);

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

  return (
    <>
      <div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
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
                        if (session.token) {
                          await api.notificationsMarkRead(session.token, null);
                          refreshNotifs();
                        }
                      }}
                    >
                      {t("layout.markAllRead")}
                    </button>
                  </div>
                  {app.notifications.length === 0 ? (
                    <div className="card-body muted tiny">{t("layout.noNotifications")}</div>
                  ) : (
                    app.notifications.map((n) => (
                      <div key={n.id} style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", opacity: n.isRead ? 0.6 : 1 }}>
                        <div className="row">
                          <Badge tone={n.level === "danger" ? "red" : n.level === "warning" ? "amber" : "blue"}>{n.level}</Badge>
                          <strong className="tiny">{n.title}</strong>
                        </div>
                        {n.message && <div className="tiny muted mt-1">{n.message}</div>}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
            <button className="btn ghost sm icon-only topbar-icon-btn" onClick={() => app.setLocked(true)} title={t("layout.lock")}>
              <FontAwesomeIcon icon={Icons.lock} />
            </button>
            <button className="window-btn" onClick={() => void win.minimize()} title={t("layout.minimize")}>
              <FontAwesomeIcon icon={Icons.minus} style={{ fontSize: 12 }} />
            </button>
            <button className="window-btn" onClick={async () => { await win.toggleMaximize(); setMaximized(!maximized); }} title={maximized ? t("layout.restore") : t("layout.maximize")}>
              <FontAwesomeIcon icon={Icons.maximize} style={{ fontSize: 11 }} />
            </button>
            <button className="window-btn close" onClick={() => void win.close()} title={t("layout.closeWindow")}>
              <FontAwesomeIcon icon={Icons.close} style={{ fontSize: 13 }} />
            </button>
          </div>
        </header>

        <nav className={`sidebar ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
          {NAV.map((group, gi) => (
            <div className="nav-group" key={gi}>
              {group.group && <div className="nav-group-label">{t(`nav.${group.group}`)}</div>}
              {group.items
                .filter((item) => !item.perm || session.can(item.perm))
                .map((item) => (
                  <button
                    key={item.key}
                    className={`nav-item ${props.view === item.key ? "active" : ""}`}
                    onClick={() => props.onView(item.key)}
                    title={t(`nav.${item.key}`)}
                  >
                    <span className="nav-icon">
                      <FontAwesomeIcon icon={Icons[item.icon]} />
                    </span>
                    <span className="nav-label">{t(`nav.${item.key}`)}</span>
                    {item.key === "inventory" && app.unreadCount > 0 && <span className="nav-badge">{app.unreadCount}</span>}
                  </button>
                ))}
            </div>
          ))}
        </nav>

        <main className="content">{props.children}</main>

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

function StoreLogoMark(props: { src: string | null; name: string; className: string }) {
  return (
    <span className={`store-logo-mark ${props.className}`} role="img" aria-label={`Logo ${props.name}`} title={props.name}>
      {props.src ? <img src={props.src} alt="" /> : <FontAwesomeIcon icon={Icons.store} />}
    </span>
  );
}

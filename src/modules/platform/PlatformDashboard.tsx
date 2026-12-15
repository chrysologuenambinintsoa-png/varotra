import { Select } from "@/components/Select";
// Tableau de bord plateforme (Phase 11) — vue propriétaire consolidée du
// serveur central : santé des magasins (/reports/stores-summary), comptabilité
// centrale (/reports/compta-consolidated, Phase 9) et gestion des périodes.
// Connexion au serveur via CloudClient (jetons persistés, refresh automatique).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ConfirmDialog, EmptyState, Field, Modal, Spinner, toastError, toastSuccess } from "@/components/ui";
import { CLOUD_BASE_URL_KEY, CLOUD_DEFAULT_BASE_URL, CloudClient, storedCloudClient } from "@/services/cloud";
import { api, type BackupRow, type LocalSyncConflict, type LocalSyncStats, type OfflineStoreCopy, type OfflineStoreCopyEntity } from "@/services/api";
import type { AccountingPeriodDto, AdminStoreDto, ConsolidatedComptaDto, DeviceDto, OwnerStoresSummaryDto, StoreDto, StoreSummaryDto } from "@/services/cloud-types";
import type { LoginChallengeDto } from "@/services/cloud-types";
import { platformAlerts, revenueTrend } from "@/services/platform-metrics";
import { useApp, useSession } from "@/stores/app";
import { requestSyncNow, useSyncStatus } from "@/services/sync-runtime";
import { OrganizationManagement } from "@/modules/platform/OrganizationManagement";

/** Client cloud partagé de la session (jetons persistés dans localStorage). */
let sharedClient: CloudClient | null = null;

function connectedClient(): CloudClient | null {
  if (sharedClient && sharedClient.tokens) return sharedClient;
  sharedClient = storedCloudClient();
  return sharedClient;
}

export function PlatformModule() {
  const { t } = useTranslation();
  const [client, setClient] = useState<CloudClient | null>(() => connectedClient());
  const [summary, setSummary] = useState<OwnerStoresSummaryDto | null>(null);
  const [compta, setCompta] = useState<ConsolidatedComptaDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [periodsFor, setPeriodsFor] = useState<StoreSummaryDto | null>(null);
  const [licenseConsoleOpen, setLicenseConsoleOpen] = useState(false);

  const load = async (c: CloudClient) => {
    setLoading(true);
    try {
      const [s, co] = await Promise.all([c.api.ownerStoresSummary(30), c.api.comptaConsolidated(12)]);
      setSummary(s);
      setCompta(co);
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const c = connectedClient();
    if (c) void load(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!client) {
    return (
      <div className="dashboard">
        <PlatformSystemOverview
          client={null}
          onConnected={(c) => { sharedClient = c; setClient(c); void load(c); }}
        />
        <OfflineStoreCopies client={null} />
      </div>
    );
  }

  const trend = compta ? revenueTrend(compta.totals) : [];
  const alerts = summary ? platformAlerts(summary) : [];

  return (
    <div className="dashboard">
      <PlatformSystemOverview client={client} />
      <header className="dashboard-hero">
        <div className="dashboard-hero-copy">
          <h1>{t("platform.title")}</h1>
          <div className="dashboard-hero-subtitle">
            <strong>{t("platform.subtitle")}</strong>
            {compta && <span>{t("platform.generatedAt", { date: new Date(compta.generated_at).toLocaleString() })}</span>}
          </div>
        </div>
        <button className="btn ghost sm" onClick={async () => {
          try {
            await client.api.logout();
          } catch (e) {
            toastError((e as Error).message);
          } finally {
            client.tokens = null;
            client.saveTokens(localStorage);
            localStorage.removeItem(CLOUD_BASE_URL_KEY);
            sharedClient = null;
            setClient(null);
            setSummary(null);
            setCompta(null);
          }
        }}>
          <FontAwesomeIcon icon={Icons.lock} /> {t("platform.disconnect")}
        </button>
        <button className="btn primary sm" onClick={() => setLicenseConsoleOpen((open) => !open)}>
          <FontAwesomeIcon icon={Icons.license} /> {t("platform.licenseConsole")}
        </button>
      </header>

      <CloudSyncLinkPanel client={client} />
      <OrganizationManagement client={client} />
      <OfflineStoreCopies client={client} />

      {loading && <Spinner lg label={t("common.loading")} />}

      {licenseConsoleOpen && <EditorLicenseConsole client={client} onClose={() => setLicenseConsoleOpen(false)} />}

      {!loading && summary && (
        <>
          <div className="dashboard-kpis-primary">
            <Kpi icon="moneyBills" tone="icon-green" label={t("platform.revenue30d")} value={String(summary.total_revenue)} />
            <Kpi icon="pos" tone="icon-navy" label={t("platform.sales30d")} value={String(summary.total_sales_count)} />
            <Kpi icon="bell" tone={summary.total_conflicts > 0 ? "icon-red" : "icon-navy"} label={t("platform.pendingConflicts")} value={String(summary.total_conflicts)} />
            <Kpi icon="store" tone="icon-orange" label={t("platform.storeCount")} value={String(summary.stores.length)} />
          </div>

          {alerts.length > 0 && (
            <div className="card mb-2">
              <div className="card-head"><h3>{t("platform.healthAlerts")}</h3><span className="spacer" /><Badge tone="red">{alerts.length}</Badge></div>
              {alerts.map((a, i) => (
                <div key={i} className="row" style={{ padding: "9px 16px", borderBottom: "1px solid var(--border)" }}>
                  <Badge tone={a.level === "danger" ? "red" : "amber"}>{a.storeCode}</Badge>
                  <span className="tiny">{a.message}</span>
                </div>
              ))}
            </div>
          )}

          <div className="grid-2 dashboard-chart-grid">
            <div className="card chart-card">
              <div className="card-head"><h3>{t("platform.monthlyRevenue")}</h3></div>
              <div className="table-wrap" style={{ maxHeight: 340, overflowY: "auto" }}>
                <table className="data">
                  <thead><tr>
                    <th>{t("platform.month")}</th><th className="num">{t("platform.revenue")}</th>
                    <th className="num">{t("platform.delta")}</th><th className="num">%</th>
                  </tr></thead>
                  <tbody>
                    {trend.slice().reverse().map((m) => (
                      <tr key={m.month}>
                        <td className="mono tiny">{m.month}</td>
                        <td className="num">{m.revenue.toLocaleString("fr-FR")}</td>
                        <td className="num">{m.delta >= 0 ? "+" : ""}{m.delta.toLocaleString("fr-FR")}</td>
                        <td className="num">{m.deltaPct === null ? "—" : `${m.deltaPct >= 0 ? "+" : ""}${m.deltaPct}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card chart-card">
              <div className="card-head"><h3>{t("platform.stores")}</h3></div>
              <div style={{ maxHeight: 340, overflowY: "auto" }}>
                {summary.stores.length === 0 ? (
                  <EmptyState icon="store" title={t("common.emptyTitle")} />
                ) : (
                  summary.stores.map((s) => (
                    <div key={s.store_id} style={{ padding: "10px 16px", borderBottom: "1px solid var(--border)" }}>
                      <div className="row">
                        <strong className="tiny">{s.store_name}</strong>
                        <span className="spacer" />
                        <Badge tone={s.sync_conflicts_pending > 0 ? "amber" : "green"}>{s.store_code}</Badge>
                      </div>
                      <div className="tiny muted mt-1">
                        {t("platform.revenue30d")} : {s.revenue.toLocaleString("fr-FR")} · {t("platform.variance")} : {s.variance_total.toLocaleString("fr-FR")} ·{" "}
                        {s.last_sync_at ? new Date(s.last_sync_at).toLocaleString() : t("platform.neverSynced")}
                      </div>
                      <div className="mt-1">
                        <button className="btn ghost sm" onClick={() => setPeriodsFor(s)}>
                          <FontAwesomeIcon icon={Icons.accounting} /> {t("platform.periods")}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {periodsFor && client && (
        <PeriodsModal
          client={client}
          store={periodsFor}
          compta={compta?.stores.find((x) => x.store_id === periodsFor.store_id) ?? null}
          onClose={() => setPeriodsFor(null)}
          onChanged={() => { const c = connectedClient(); if (c) void load(c); }}
        />
      )}
    </div>
  );
}

interface PlatformDeviceRow {
  id: string;
  name: string;
  terminal: string;
  lastSeenAt: string | null;
  isOnline: boolean;
}

function PlatformSystemOverview(props: { client: CloudClient | null; onConnected?: (client: CloudClient) => void }) {
  const { t, i18n } = useTranslation();
  const app = useApp();
  const session = useSession();
  const syncStatus = useSyncStatus();
  const [version, setVersion] = useState<string | null>(null);
  const [integrity, setIntegrity] = useState<string | null>(null);
  const [syncConfig, setSyncConfig] = useState<{ storeId: string | null; deviceId: string | null; lastSuccessAt: string | null } | null>(null);
  const [syncStats, setSyncStats] = useState<LocalSyncStats | null>(null);
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [devices, setDevices] = useState<PlatformDeviceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const canListBackups = session.can("backup.manage");

  const load = useCallback(async () => {
    if (!session.token) return;
    setLoading(true);
    setError(null);
    setDeviceError(null);
    try {
      const [info, dbStatus, config, stats, backupRows] = await Promise.all([
        api.appInfo(),
        api.dbIntegrity(),
        api.syncConfigGet(session.token),
        api.syncStats(session.token),
        canListBackups ? api.backupsList(session.token) : Promise.resolve([] as BackupRow[]),
      ]);
      setVersion(info.version);
      setIntegrity(dbStatus.result);
      setSyncConfig(config);
      setSyncStats(stats);
      setBackups(backupRows);

      let nextDevices: PlatformDeviceRow[] = [];
      if (props.client?.tokens && config.storeId) {
        try {
          const remoteDevices = await props.client.api.listDevices(config.storeId);
          nextDevices = remoteDevices.map(toPlatformDeviceRow);
        } catch (e) {
          setDeviceError((e as Error).message);
        }
      }
      if (nextDevices.length === 0 && config.deviceId) {
        nextDevices = [{
          id: config.deviceId,
          name: t("platform.currentDevice"),
          terminal: t("platform.localStation"),
          lastSeenAt: stats.lastSuccessAt ?? config.lastSuccessAt,
          isOnline: navigator.onLine && Boolean(stats.lastSuccessAt ?? config.lastSuccessAt),
        }];
      }
      setDevices(nextDevices);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [canListBackups, props.client, session.token, t]);

  useEffect(() => { void load(); }, [load]);

  const syncPhase = syncStatus.phase === "unlinked" && syncConfig?.storeId && syncConfig.deviceId
    ? "idle"
    : syncStatus.phase;
  const lastSyncAt = syncStatus.lastSuccessAt ?? syncStats?.lastSuccessAt ?? syncConfig?.lastSuccessAt ?? null;
  const lastBackup = backups.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  const onlineDevices = devices.filter((device) => device.isOnline).length;
  const dateLocale = i18n.language || "fr";
  const formatDateTime = (value: string | null, timeOnly = false) => {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleString(dateLocale, timeOnly
      ? { hour: "2-digit", minute: "2-digit" }
      : { dateStyle: "short", timeStyle: "short" });
  };
  const syncActive = Boolean(syncConfig?.storeId && syncConfig.deviceId)
    && syncPhase !== "offline" && syncPhase !== "error" && syncPhase !== "unlinked";
  const automaticBackup = app.settings["app.backup.auto"] === true;

  return (
    <section className="platform-reference" aria-label={t("platform.title")}>
      {error && <div className="license-error" role="alert">{error}</div>}
      <div className="platform-overview-kpis">
        <PlatformStatusCard
          icon="version"
          accent="blue"
          label={t("platform.version")}
          value={version ?? "—"}
          detail={loading ? t("common.loading") : t("platform.versionInstalled")}
        />
        <PlatformStatusCard
          icon="restore"
          accent={syncActive ? "green" : "orange"}
          label={t("platform.syncStatus")}
          value={loading ? "—" : t(syncActive ? "common.active" : "common.inactive")}
          detail={lastSyncAt ? t("platform.lastSyncAt", { date: formatDateTime(lastSyncAt) }) : t("platform.neverSynced")}
        />
        <PlatformStatusCard
          icon="database"
          accent="orange"
          label={t("platform.lastBackup")}
          value={formatDateTime(lastBackup?.createdAt ?? null, true)}
          detail={lastBackup ? formatDateTime(lastBackup.createdAt) : t(canListBackups ? "platform.noBackup" : "platform.backupAccessRequired")}
        />
        <PlatformStatusCard
          icon="connectedDevice"
          accent="violet"
          label={t("platform.deviceCount")}
          value={loading ? "—" : String(onlineDevices)}
          detail={t("platform.connected")}
        />
      </div>

      <div className="platform-overview-main">
        <section className="card">
          <div className="card-head">
            <h3>{t("platform.connectedDevices")}</h3>
            <span className="spacer" />
            <button
              className="btn primary sm"
              disabled={loading || !syncConfig?.storeId || !syncConfig.deviceId || syncPhase === "syncing"}
              onClick={requestSyncNow}
            >
              <FontAwesomeIcon icon={Icons.restore} /> {t("platform.syncNow")}
            </button>
          </div>
          {deviceError && <div className="card-body"><div className="license-error" role="alert">{deviceError}</div></div>}
          {loading ? <div className="card-body"><Spinner label={t("common.loading")} /></div> : devices.length === 0 ? (
            <div className="card-body"><EmptyState icon="server" title={t("platform.noDevices")} /></div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead><tr>
                  <th>{t("platform.device")}</th>
                  <th>{t("platform.terminal")}</th>
                  <th>{t("platform.lastActivity")}</th>
                  <th>{t("common.status")}</th>
                </tr></thead>
                <tbody>
                  {devices.map((device) => (
                    <tr key={device.id}>
                      <td>{device.name}</td>
                      <td>{device.terminal}</td>
                      <td>{formatDateTime(device.lastSeenAt)}</td>
                      <td><Badge tone={device.isOnline ? "green" : "gray"}>{t(device.isOnline ? "platform.online" : "platform.standby")}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {props.client ? (
          <section className="card">
            <div className="card-head"><h3>{t("platform.services")}</h3></div>
            <div className="card-body">
              <PlatformServiceRow label={t("platform.cloudSync")} value={t(syncActive ? "common.active" : "common.inactive")} tone={syncActive ? "green" : "gray"} />
              <PlatformServiceRow label={t("platform.autoBackup")} value={t(automaticBackup ? "common.active" : "common.inactive")} tone={automaticBackup ? "green" : "gray"} />
              <PlatformServiceRow label={t("platform.databaseIntegrity")} value={integrity ? t(integrity === "ok" ? "boot.integrityOk" : "boot.integrityBad") : "—"} tone={integrity === "ok" ? "green" : "amber"} />
              <PlatformServiceRow label={t("platform.ticketPrinter")} value={t("platform.localPrinting")} tone="blue" />
            </div>
          </section>
        ) : props.onConnected ? (
          <ConnectForm onConnected={props.onConnected} />
        ) : null}
      </div>
    </section>
  );
}

function toPlatformDeviceRow(device: DeviceDto): PlatformDeviceRow {
  const lastSeenAt = device.last_seen_at ?? null;
  const lastSeenMs = lastSeenAt ? new Date(lastSeenAt).getTime() : Number.NaN;
  const recentlySeen = Number.isFinite(lastSeenMs) && Date.now() - lastSeenMs <= 5 * 60_000;
  return {
    id: device.id,
    name: device.device_name,
    terminal: device.platform === "windows" ? "Windows" : device.platform === "android" ? "Android" : device.platform,
    lastSeenAt,
    isOnline: device.status === "active" && recentlySeen,
  };
}

function PlatformStatusCard(props: {
  icon: keyof typeof Icons;
  accent: "blue" | "green" | "orange" | "violet";
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className={`platform-status-card accent-${props.accent}`}>
      <div className="platform-status-card-heading">
        <h3>{props.label}</h3>
        <span className="platform-status-card-icon"><FontAwesomeIcon icon={Icons[props.icon]} /></span>
      </div>
      <strong>{props.value}</strong>
      <span>{props.detail}</span>
    </div>
  );
}

function PlatformServiceRow(props: { label: string; value: string; tone: "green" | "red" | "amber" | "blue" | "gray" }) {
  return (
    <div className="platform-service-row">
      <span>{props.label}</span>
      <Badge tone={props.tone}>{props.value}</Badge>
    </div>
  );
}

function OfflineStoreCopies(props: { client: CloudClient | null }) {
  const { t } = useTranslation();
  const session = useSession();
  const [copies, setCopies] = useState<OfflineStoreCopy[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState("");
  const [types, setTypes] = useState<Array<{ entityType: string; count: number }>>([]);
  const [selectedType, setSelectedType] = useState("");
  const [entities, setEntities] = useState<OfflineStoreCopyEntity[]>([]);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const syncing = useRef(false);

  useEffect(() => {
    let active = true;
    if (!session.token) return;
    void api.offlineStoreCopiesList(session.token)
      .then((stored) => {
        if (!active) return;
        setCopies(stored);
        setSelectedStoreId((current) =>
          stored.some((copy) => copy.storeId === current) ? current : stored[0]?.storeId ?? "",
        );
      })
      .catch((e) => { if (active) setError((e as Error).message); });
    return () => { active = false; };
  }, [session.token]);

  useEffect(() => {
    let active = true;
    if (!session.token || !selectedStoreId) {
      setTypes([]);
      setEntities([]);
      return;
    }
    void api.offlineStoreCopyTypes(session.token, selectedStoreId)
      .then((nextTypes) => {
        if (!active) return;
        setTypes(nextTypes);
        if (!nextTypes.some((item) => item.entityType === selectedType)) setSelectedType("");
      })
      .catch((e) => { if (active) setError((e as Error).message); });
    return () => { active = false; };
  }, [session.token, selectedStoreId, selectedType, copies]);

  useEffect(() => {
    let active = true;
    if (!session.token || !selectedStoreId) {
      setEntities([]);
      return;
    }
    void api.offlineStoreCopyEntities(
      session.token,
      selectedStoreId,
      selectedType || null,
      offset,
      100,
    )
      .then((rows) => { if (active) setEntities(rows); })
      .catch((e) => { if (active) setError((e as Error).message); });
    return () => { active = false; };
  }, [session.token, selectedStoreId, selectedType, offset, copies]);

  const synchronize = useCallback(async () => {
    if (!session.token || !props.client || syncing.current) return;
    syncing.current = true;
    setBusy(true);
    setError(null);
    try {
      const remoteStores = await props.client.api.listStores();
      let updated = await api.offlineStoreCopiesList(session.token);
      for (const store of remoteStores) {
        let cursor = updated.find((copy) => copy.storeId === store.id)?.cursor ?? 0;
        await api.offlineStoreCopyApply(session.token, store.id, store.name, [], cursor);
        let hasMore = true;
        while (hasMore) {
          const page = await props.client.api.offlineCopyPull(store.id, cursor, 500);
          await api.offlineStoreCopyApply(
            session.token,
            store.id,
            store.name,
            page.events,
            page.next_cursor,
          );
          cursor = page.next_cursor;
          hasMore = page.has_more;
        }
        updated = await api.offlineStoreCopiesList(session.token);
      }
      setCopies(updated);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      syncing.current = false;
      setBusy(false);
    }
  }, [props.client, session.token]);

  useEffect(() => {
    if (!props.client || !session.token) return;
    void synchronize();
    const timer = window.setInterval(() => { void synchronize(); }, 60_000);
    window.addEventListener("online", synchronize);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", synchronize);
    };
  }, [props.client, session.token, synchronize]);

  const selectedCopy = copies.find((copy) => copy.storeId === selectedStoreId);

  return (
    <section className="card platform-workspace-card platform-workspace-offline" aria-labelledby="offline-copies-title">
      <div className="card-head">
        <div className="platform-workspace-heading">
          <span className="platform-workspace-icon"><FontAwesomeIcon icon={Icons.offlineCopy} /></span>
          <div>
            <h3 id="offline-copies-title">{t("platform.offlineCopiesTitle")}</h3>
            <p>{t("platform.offlineCopiesSummary")}</p>
          </div>
        </div>
        <span className="spacer" />
        {props.client && (
          <button className="btn ghost sm" disabled={busy || !session.token} onClick={() => void synchronize()}>
            <FontAwesomeIcon icon={Icons.restore} /> {busy ? t("common.loading") : t("platform.offlineCopiesSync")}
          </button>
        )}
      </div>
      <div className="card-body">
        {error && <div className="license-error mt-1" role="alert">{error}</div>}
        {copies.length === 0 ? (
          <EmptyState icon="store" title={t("platform.offlineCopiesEmpty")} />
        ) : (
          <>
            <div className="platform-copy-filters">
              <Field label={t("platform.offlineCopiesStore")}>
                <Select
                  className="select"
                  value={selectedStoreId}
                  onChange={(event) => {
                    setSelectedStoreId(event.target.value);
                    setOffset(0);
                  }}
                >
                  {copies.map((copy) => (
                    <option key={copy.storeId} value={copy.storeId}>{copy.storeName}</option>
                  ))}
                </Select>
              </Field>
              <Field label={t("platform.offlineCopiesType")}>
                <Select
                  className="select"
                  value={selectedType}
                  onChange={(event) => {
                    setSelectedType(event.target.value);
                    setOffset(0);
                  }}
                >
                  <option value="">{t("platform.offlineCopiesAllTypes")}</option>
                  {types.map((item) => (
                    <option key={item.entityType} value={item.entityType}>
                      {item.entityType} ({item.count})
                    </option>
                  ))}
                </Select>
              </Field>
              {selectedCopy && (
                <span className="tiny muted">
                  {t("platform.offlineCopiesAvailable", { count: selectedCopy.entityCount })} ·{" "}
                  {t("platform.offlineCopiesLastSync", { date: new Date(selectedCopy.lastSyncedAt).toLocaleString() })}
                </span>
              )}
            </div>
            <div className="table-wrap platform-copy-table">
              <table className="data">
                <thead><tr>
                  <th>{t("platform.offlineCopiesType")}</th>
                  <th>{t("platform.offlineCopiesId")}</th>
                  <th>{t("platform.offlineCopiesData")}</th>
                </tr></thead>
                <tbody>
                  {entities.map((entity) => (
                    <tr key={`${entity.entityType}:${entity.entityId}`}>
                      <td className="mono tiny">{entity.entityType}</td>
                      <td className="mono tiny">{entity.entityId}</td>
                      <td><pre className="tiny" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{JSON.stringify(entity.payload, null, 2)}</pre></td>
                    </tr>
                  ))}
                  {entities.length === 0 && (
                    <tr><td colSpan={3} className="muted">{t("platform.offlineCopiesEmpty")}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="row mt-1">
              <button
                className="btn ghost sm"
                disabled={offset === 0}
                onClick={() => setOffset((current) => Math.max(0, current - 100))}
              >{t("common.previous")}</button>
              <span className="spacer" />
              <button
                className="btn ghost sm"
                disabled={entities.length < 100}
                onClick={() => setOffset((current) => current + 100)}
              >{t("common.next")}</button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function CloudSyncLinkPanel(props: { client: CloudClient }) {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const syncStatus = useSyncStatus();
  const [stores, setStores] = useState<StoreDto[] | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState("");
  const [installId, setInstallId] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [lastSuccessAt, setLastSuccessAt] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<LocalSyncConflict[]>([]);
  const [resolvingConflict, setResolvingConflict] = useState<number | null>(null);
  const [creatingStore, setCreatingStore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (!session.token) return;
    setError(null);
    try {
      const [remoteStores, localInfo, localConfig, localConflicts] = await Promise.all([
        props.client.api.listStores(),
        api.appInfo(),
        api.syncConfigGet(session.token),
        api.syncLocalConflicts(session.token),
      ]);
      setStores(remoteStores);
      setInstallId(localInfo.installId);
      setSelectedStoreId(localConfig.storeId && remoteStores.some((store) => store.id === localConfig.storeId)
        ? localConfig.storeId
        : remoteStores[0]?.id ?? "");
      setDeviceId(localConfig.deviceId);
      setLastSuccessAt(localConfig.lastSuccessAt);
      setConflicts(localConflicts);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => { void load(); }, [props.client, session.token]);
  useEffect(() => {
    if (!session.token) return;
    let active = true;
    void api.syncLocalConflicts(session.token)
      .then((items) => { if (active) setConflicts(items); })
      .catch((e) => { if (active) setError((e as Error).message); });
    return () => { active = false; };
  }, [session.token, syncStatus.conflicts]);

  const linkDevice = async () => {
    if (!session.token || !installId || !selectedStoreId) return;
    setBusy(true);
    setError(null);
    try {
      const [centralUser, centralDevices] = await Promise.all([
        props.client.api.me(),
        props.client.api.listDevices(selectedStoreId),
      ]);
      let linkedDevice = centralDevices.find((device) =>
        device.id === deviceId && device.status === "active" && device.user_id === centralUser.id);
      if (!linkedDevice) {
        linkedDevice = await props.client.api.enrollDevice({
          store_id: selectedStoreId,
          platform: "windows",
          device_name: `VAROTRA-${installId.slice(0, 8)}`,
          hardware_id: installId,
        });
      }
      await api.syncConfigure(session.token, selectedStoreId, linkedDevice.id);
      setDeviceId(linkedDevice.id);
      const [localRegisters, centralRegisters] = await Promise.all([
        api.registersList(session.token),
        props.client.api.listRegisters(selectedStoreId),
      ]);
      for (const register of localRegisters.filter((item) => item.isActive)) {
        if (!centralRegisters.some((remote) => remote.local_id === register.id)) {
          await props.client.api.createRegister(selectedStoreId, {
            local_id: register.id,
            name: register.name,
            location: register.location ?? undefined,
          });
        }
      }
      toastSuccess(t("sync.linked"));
    } catch (e) {
      const message = (e as Error).message;
      setError(message);
      toastError(message);
    } finally {
      setBusy(false);
    }
  };

  const resolveConflict = async (conflict: LocalSyncConflict, choice: "server" | "local") => {
    if (!session.token) return;
    setResolvingConflict(conflict.id);
    setError(null);
    try {
      const config = await api.syncConfigGet(session.token);
      if (config.storeId) {
        await props.client.api.syncResolveConflicts(config.storeId, {
          entity_type: conflict.entityType,
          entity_id: conflict.entityId,
          choice,
        });
      }
      await api.syncLocalConflictResolve(session.token, conflict.id, choice);
      setConflicts((current) => current.filter((entry) => entry.id !== conflict.id));
      toastSuccess(t("sync.conflictResolved"));
      requestSyncNow();
    } catch (e) {
      setError((e as Error).message);
      toastError((e as Error).message);
    } finally {
      setResolvingConflict(null);
    }
  };

  const createRemoteStore = async () => {
    if (!app.store || !session.token) return;
    setCreatingStore(true);
    setError(null);
    try {
      const store = await props.client.api.createStore({
        name: app.store.name,
        shop_type: app.store.shopType,
        address: app.store.address ?? undefined,
        city: app.store.city ?? undefined,
        region: app.store.region ?? undefined,
        country: app.store.country ?? undefined,
        phone: app.store.phone ?? undefined,
        email: app.store.email ?? undefined,
        nif: app.store.nif ?? undefined,
        stat: app.store.stat ?? undefined,
        main_currency: app.store.mainCurrency,
        timezone: app.store.timezone,
      });
      setStores((current) => [...(current ?? []), store]);
      setSelectedStoreId(store.id);
      toastSuccess(t("sync.remoteStoreCreated"));
    } catch (e) {
      setError((e as Error).message);
      toastError((e as Error).message);
    } finally {
      setCreatingStore(false);
    }
  };

  return (
    <section className="card mb-2">
      <div className="card-head">
        <h3>{t("sync.connectionTitle")}</h3>
        <span className="spacer" />
        <Badge tone={deviceId ? "green" : "amber"}>{t(deviceId ? "sync.linkedState" : "sync.notLinkedState")}</Badge>
        <button className="btn ghost sm" onClick={() => void load()} disabled={busy}>
          <FontAwesomeIcon icon={Icons.restore} /> {t("common.refresh")}
        </button>
      </div>
      <div className="card-body">
        <p className="tiny muted">{t("sync.connectionHint")}</p>
        {!session.can("employees.manage") && <div className="license-error" role="alert">{t("sync.adminRequired")}</div>}
        {error && <div className="license-error mt-1" role="alert">{error}</div>}
        {session.can("employees.manage") && (
          <div className="row wrap mt-1">
            {!stores ? <Spinner label={t("common.loading")} /> : stores.length === 0 ? (
              <>
                <span className="tiny muted">{t("sync.noRemoteStores")}</span>
                <button className="btn ghost sm" disabled={creatingStore || !app.store} onClick={() => void createRemoteStore()}>
                  <FontAwesomeIcon icon={Icons.add} /> {t("sync.createRemoteStore")}
                </button>
              </>
            ) : (
              <>
                <Field label={t("sync.remoteStore")}>
                  <Select className="select" value={selectedStoreId} disabled={busy || Boolean(deviceId)} onChange={(e) => setSelectedStoreId(e.target.value)}>
                    {stores.map((store) => <option key={store.id} value={store.id}>{store.name} ({store.store_code})</option>)}
                  </Select>
                </Field>
                <button className="btn primary sm" disabled={busy || !selectedStoreId || !installId} onClick={() => void linkDevice()}>
                  <FontAwesomeIcon icon={Icons.server} /> {t(deviceId ? "sync.relinkDevice" : "sync.linkDevice")}
                </button>
              </>
            )}
            {(syncStatus.lastSuccessAt ?? lastSuccessAt) && (
              <span className="tiny muted">
                {t("sync.lastSuccess", { date: new Date(syncStatus.lastSuccessAt ?? lastSuccessAt!).toLocaleString() })}
              </span>
            )}
          </div>
        )}
        {session.can("employees.manage") && conflicts.length > 0 && (
          <div className="license-error mt-2">
            <strong>{t("sync.conflictsTitle")}</strong>
            {conflicts.map((conflict) => (
              <details key={conflict.id} className="mt-1">
                <summary>
                  {t("sync.conflictSummary", { entity: conflict.entityType, id: conflict.entityId })}
                </summary>
                <div className="row wrap mt-1">
                  <button
                    className="btn ghost sm"
                    disabled={resolvingConflict !== null}
                    onClick={() => void resolveConflict(conflict, "server")}
                  >
                    {t("sync.useServer")}
                  </button>
                  <button
                    className="btn ghost sm"
                    disabled={resolvingConflict !== null}
                    onClick={() => void resolveConflict(conflict, "local")}
                  >
                    {t("sync.keepLocal")}
                  </button>
                </div>
                <div className="grid-2 mt-1">
                  <pre className="tiny">{t("sync.localVersion")}: {JSON.stringify(conflict.localPayload, null, 2)}</pre>
                  <pre className="tiny">{t("sync.serverVersion")}: {JSON.stringify(conflict.remotePayload, null, 2)}</pre>
                </div>
              </details>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function EditorLicenseConsole(props: { client: CloudClient; onClose: () => void }) {
  const { t } = useTranslation();
  const [stores, setStores] = useState<AdminStoreDto[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [planCode, setPlanCode] = useState("standard-2026");
  const [pendingAction, setPendingAction] = useState<{
    store: AdminStoreDto;
    kind: "issue" | "suspend" | "reactivate";
    planCode?: string;
  } | null>(null);

  const loadStores = async () => {
    setLoading(true);
    setError(null);
    try {
      setStores(await props.client.api.adminStores());
    } catch (e) {
      setStores(null);
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStores();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const performAction = async () => {
    if (!pendingAction) return;
    const { store, kind } = pendingAction;
    setWorking(store.id);
    try {
      if (kind === "issue") {
        const selectedPlan = pendingAction.planCode ?? "standard-2026";
        const maxDevices = selectedPlan === "standard-2026" ? 1 : 5;
        await props.client.api.issueLicense({
          store_id: store.id,
          plan_code: selectedPlan,
          expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
          max_devices: maxDevices,
        });
        toastSuccess(t("platform.licenseIssued"));
      } else if (kind === "suspend") {
        await props.client.api.suspendLicense(store.id, { reason: t("platform.suspensionByEditor") });
        toastSuccess(t("platform.licenseSuspended"));
      } else {
        await props.client.api.reactivateLicense(store.id);
        toastSuccess(t("platform.licenseReactivated"));
      }
      await loadStores();
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setWorking(null);
      setPendingAction(null);
    }
  };

  const actionMessage = pendingAction
    ? pendingAction.kind === "issue"
      ? t("platform.issuePlanConfirm", {
        store: pendingAction.store.name,
        plan: t(`platform.planNames.${pendingAction.planCode ?? planCode}`),
      })
      : pendingAction.kind === "suspend"
        ? t("platform.suspendLicenseConfirm", { store: pendingAction.store.name })
        : t("platform.reactivateLicenseConfirm", { store: pendingAction.store.name })
    : "";

  return (
    <section className="card mb-2" aria-labelledby="editor-license-title">
      <div className="card-head">
        <h3 id="editor-license-title">{t("platform.licenseManagement")}</h3>
        <span className="spacer" />
        <button className="btn ghost sm" disabled={loading} onClick={() => void loadStores()}>
          <FontAwesomeIcon icon={Icons.restore} /> {t("common.refresh")}
        </button>
        <button className="btn ghost sm icon-only" aria-label={t("common.close")} onClick={props.onClose}>
          <FontAwesomeIcon icon={Icons.close} />
        </button>
      </div>

      {loading && <Spinner label={t("common.loading")} />}
      {error && <div className="card-body" role="alert"><div className="license-error">{error}</div></div>}
      {!loading && (
        <div className="card-body">
          <Field label={t("platform.planToIssue")}>
            <Select className="select" value={planCode} onChange={(event) => setPlanCode(event.target.value)}>
              <option value="standard-2026">{t("platform.planNames.standard-2026")} — 200 000 Ar/an · 1 magasin · 1 appareil</option>
              <option value="pro-2026">{t("platform.planNames.pro-2026")} — 300 000 Ar/an · 3 magasins · 5 appareils par magasin</option>
              <option value="multi-2026">{t("platform.planNames.multi-2026")} — 600 000 Ar/an · 6 magasins · 5 appareils par magasin</option>
            </Select>
          </Field>
        </div>
      )}
      {!loading && stores && stores.length === 0 && (
        <div className="card-body"><EmptyState icon="store" title={t("platform.noStores")} /></div>
      )}
      {!loading && stores && stores.length > 0 && (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>{t("platform.licenseStore")}</th>
                <th>{t("platform.licenseOwner")}</th>
                <th>{t("platform.licenseStatus")}</th>
                <th>{t("platform.licensePlan")}</th>
                <th>{t("platform.licenseExpiry")}</th>
                <th className="num">{t("platform.licenseDevices")}</th>
                <th className="num">{t("platform.licenseMembers")}</th>
                <th>{t("common.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {stores.map((store) => {
                const status = store.license_status;
                const tone = status === "active" ? "green" : status === "suspended" || status === "expired" ? "red" : "amber";
                return (
                  <tr key={store.id}>
                    <td><strong>{store.name}</strong><div className="tiny muted">{store.store_code}</div></td>
                    <td>{store.owner_email}</td>
                    <td>
                      <Badge tone={status ? tone : "gray"}>
                        {t(`platform.licenseStates.${status ?? "none"}`, { defaultValue: status ?? t("platform.noLicense") })}
                      </Badge>
                    </td>
                    <td>{store.plan_code === "lifetime" ? t("platform.lifetime") : store.plan_code ?? "—"}</td>
                    <td>{store.expires_at ? new Date(store.expires_at).toLocaleDateString() : status ? t("platform.lifetime") : "—"}</td>
                    <td className="num">{store.devices.toLocaleString()}</td>
                    <td className="num">{store.members.toLocaleString()}</td>
                    <td className="row-actions">
                      {store.status === "active" && (!status || status === "expired" || status === "terminated") && (
                        <button className="btn primary sm" disabled={working === store.id} onClick={() => setPendingAction({ store, kind: "issue", planCode })}>
                          {t("platform.issuePlan")}
                        </button>
                      )}
                      {status === "active" && (
                        <button className="btn danger sm" disabled={working === store.id} onClick={() => setPendingAction({ store, kind: "suspend" })}>
                          {t("platform.suspendLicense")}
                        </button>
                      )}
                      {status === "suspended" && (
                        <button className="btn ghost sm" disabled={working === store.id} onClick={() => setPendingAction({ store, kind: "reactivate" })}>
                          {t("platform.reactivateLicense")}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pendingAction && (
        <ConfirmDialog
          title={t(`platform.${pendingAction.kind}LicenseTitle`)}
          message={actionMessage}
          danger={pendingAction.kind === "suspend"}
          onConfirm={() => void performAction()}
          onCancel={() => setPendingAction(null)}
        />
      )}
    </section>
  );
}

function ConnectForm(props: { onConnected: (c: CloudClient) => void }) {
  const { t } = useTranslation();
  const savedBase = useMemo(() => localStorage.getItem(CLOUD_BASE_URL_KEY) ?? CLOUD_DEFAULT_BASE_URL, []);
  const [baseUrl, setBaseUrl] = useState(savedBase);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<LoginChallengeDto | null>(null);
  const [code, setCode] = useState("");
  const [resendSeconds, setResendSeconds] = useState(0);
  const [expiresSeconds, setExpiresSeconds] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!challenge) return;
    const update = () => setExpiresSeconds(Math.max(
      0,
      Math.ceil((Date.parse(challenge.expires_at) - Date.now()) / 1000),
    ));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [challenge]);

  useEffect(() => {
    if (!challenge || resendSeconds <= 0) return;
    const timer = window.setTimeout(() => setResendSeconds((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [challenge, resendSeconds]);

  const submit = async () => {
    if (!baseUrl.trim() || !email.trim() || !password) return;
    setBusy(true);
    const c = new CloudClient(baseUrl.trim());
    try {
      const issued = await c.api.login({ email: email.trim(), password });
      setChallenge(issued);
      setResendSeconds(issued.resend_after_seconds);
      setExpiresSeconds(Math.max(0, Math.ceil((Date.parse(issued.expires_at) - Date.now()) / 1000)));
      setCode("");
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (!challenge || code.replace(/-/g, "").length !== 9) return;
    setBusy(true);
    const c = new CloudClient(baseUrl.trim());
    try {
      await c.api.verifyTwoFactor({
        challenge_id: challenge.challenge_id,
        challenge_token: challenge.challenge_token,
        code,
      });
      c.saveTokens(localStorage);
      localStorage.setItem(CLOUD_BASE_URL_KEY, baseUrl.trim());
      props.onConnected(c);
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!challenge || resendSeconds > 0) return;
    setBusy(true);
    const c = new CloudClient(baseUrl.trim());
    try {
      const renewed = await c.api.resendTwoFactor({
        challenge_id: challenge.challenge_id,
        challenge_token: challenge.challenge_token,
      });
      setChallenge(renewed);
      setResendSeconds(renewed.resend_after_seconds);
      setExpiresSeconds(Math.max(0, Math.ceil((Date.parse(renewed.expires_at) - Date.now()) / 1000)));
      setCode("");
      toastSuccess(t("platform.twoFactor.resendSuccess"));
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const formatCode = (value: string) => {
    const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, "")
      .split("")
      .filter((character) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789".includes(character))
      .slice(0, 9)
      .join("");
    return clean.match(/.{1,3}/g)?.join("-") ?? "";
  };

  return (
    <section className="card platform-connect-card" aria-labelledby="platform-connect-title">
      <div className="card-head platform-connect-head">
        <span className="platform-connect-icon"><FontAwesomeIcon icon={Icons.server} /></span>
        <div>
          <h3 id="platform-connect-title">{t("platform.connectTitle")}</h3>
          <p>{t("platform.connectHint")}</p>
        </div>
      </div>
      <form className="card-body platform-connect-form" onSubmit={(event) => {
        event.preventDefault();
        if (challenge) void verify();
        else void submit();
      }}>
        {!challenge && <Field label={t("platform.serverUrl")} required>
          <input
            className="input"
            type="url"
            autoComplete="url"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://serveur.exemple.mg"
            required
          />
        </Field>}
        {!challenge && <Field label={t("platform.email")} required>
          <input
            className="input"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </Field>}
        {!challenge && <Field label={t("platform.password")} required>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </Field>}
        {challenge && (
          <>
            <div className="platform-two-factor-message" role="status">
              <strong>{t("platform.twoFactor.title")}</strong>
              <p>{t("platform.twoFactor.hint", { email })}</p>
            </div>
            <Field label={t("platform.twoFactor.code")} required hint={t("platform.twoFactor.expiryHint", {
              minutes: Math.max(1, Math.ceil(expiresSeconds / 60)),
            })}>
              <input
                className="input platform-two-factor-code"
                autoComplete="one-time-code"
                inputMode="text"
                spellCheck={false}
                maxLength={11}
                value={code}
                onChange={(event) => setCode(formatCode(event.target.value))}
                placeholder="XXX-XXX-XXX"
                required
              />
            </Field>
            <button
              className="btn ghost platform-two-factor-resend"
              type="button"
              disabled={busy || resendSeconds > 0}
              onClick={() => void resend()}
            >
              {resendSeconds > 0
                ? t("platform.twoFactor.resendIn", { seconds: resendSeconds })
                : t("platform.twoFactor.resend")}
            </button>
          </>
        )}
        <button className="btn primary platform-connect-submit" type="submit" disabled={
          busy
          || (!challenge && (!baseUrl.trim() || !email.trim() || !password))
          || (Boolean(challenge) && code.replace(/-/g, "").length !== 9)
        }>
          <FontAwesomeIcon icon={Icons.server} /> {busy
            ? t("common.loading")
            : challenge ? t("platform.twoFactor.verify") : t("platform.connect")}
        </button>
      </form>
    </section>
  );
}

function PeriodsModal(props: { client: CloudClient; store: StoreSummaryDto; compta: ConsolidatedComptaDto["stores"][number] | null; onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation();
  const [periods, setPeriods] = useState<AccountingPeriodDto[] | null>(null);
  const [note, setNote] = useState("");
  const currentMonth = new Date().toISOString().slice(0, 7);

  const loadPeriods = async () => {
    try {
      setPeriods(await props.client.api.comptaPeriods(props.store.store_id));
    } catch (e) {
      toastError((e as Error).message);
      setPeriods([]);
    }
  };

  useEffect(() => {
    void loadPeriods();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toastSuccess(ok);
      await loadPeriods();
      props.onChanged();
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const monthRevenue = (m: string) => props.compta?.months.find((x) => x.month === m)?.revenue ?? null;

  return (
    <Modal wide title={`${t("platform.periods")} — ${props.store.store_name}`} onClose={props.onClose}
      footer={<button className="btn ghost" onClick={props.onClose}>{t("common.close")}</button>}
    >
      {!periods ? <Spinner lg label={t("common.loading")} /> : (
        <>
          <div className="row wrap mb-2" style={{ gap: 8 }}>
            <Badge tone="blue">{t("platform.currentMonth", { month: currentMonth })}</Badge>
            <span className="spacer" />
            {monthRevenue(currentMonth) !== null && (
              <span className="tiny muted">{t("platform.monthRevenue", { value: monthRevenue(currentMonth)!.toLocaleString("fr-FR") })}</span>
            )}
            <button className="btn primary sm" onClick={() => void act(() => props.client.api.comptaClosePeriod(props.store.store_id, currentMonth), t("platform.closed"))}>
              {t("platform.closeCurrent")}
            </button>
          </div>
          {periods.length === 0 ? (
            <EmptyState icon="accounting" title={t("common.emptyTitle")} text={t("platform.noPeriods")} />
          ) : (
            <table className="data">
              <thead><tr>
                <th>{t("platform.month")}</th><th>{t("common.status")}</th>
                <th className="num">{t("platform.snapshotRevenue")}</th><th>{t("platform.reconcile")}</th><th className="num">{t("common.actions")}</th>
              </tr></thead>
              <tbody>
                {periods.map((p) => (
                  <tr key={p.id}>
                    <td className="mono tiny">{p.period_month}</td>
                    <td><Badge tone={p.status === "closed" ? "green" : "gray"}>{t(`platform.periodStatus.${p.status}`, { defaultValue: p.status })}</Badge></td>
                    <td className="num">{Number(p.snapshot["revenue"] ?? 0).toLocaleString("fr-FR")}</td>
                    <td>{p.reconciled_at ? <Badge tone="green">{new Date(p.reconciled_at).toLocaleDateString()}</Badge> : <span className="tiny muted">—</span>}</td>
                    <td className="row-actions">
                      <button className="btn ghost sm" onClick={() => void act(() => props.client.api.comptaReopenPeriod(props.store.store_id, p.period_month), t("platform.reopened"))}>
                        {t("platform.reopen")}
                      </button>
                      <button className="btn primary sm" onClick={() => void act(() => props.client.api.comptaReconcilePeriod(props.store.store_id, p.period_month, note || null), t("platform.reconciled"))}>
                        {t("platform.reconcileAction")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <Field label={t("platform.reconcileNote")} hint={t("platform.reconcileHint")}>
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </>
      )}
    </Modal>
  );
}

function Kpi(props: { icon: keyof typeof Icons; tone: string; label: string; value: string }) {
  return (
    <div className={`kpi dashboard-kpi ${props.tone}`}>
      <div className="kpi-icon"><FontAwesomeIcon icon={Icons[props.icon]} /></div>
      <div className="dashboard-kpi-content">
        <div className="kpi-label">{props.label}</div>
        <div className="kpi-value">{props.value}</div>
      </div>
    </div>
  );
}

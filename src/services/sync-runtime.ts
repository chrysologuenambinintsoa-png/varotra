import { create } from "zustand";
import { api, type LocalSyncStats } from "./api";
import { CloudError, syncCloudClient } from "./cloud";
import { useSession } from "@/stores/session";
import { isPermissionGranted, sendNotification } from "@tauri-apps/plugin-notification";
import { isTauri } from "./ipc";

type SyncPhase = "unlinked" | "offline" | "idle" | "syncing" | "error";

interface SyncState extends LocalSyncStats {
  phase: SyncPhase;
  error: string | null;
  set: (value: Partial<SyncState>) => void;
}

const emptyStats: LocalSyncStats = {
  pending: 0,
  failed: 0,
  conflicts: 0,
  synced: 0,
  lastSuccessAt: null,
};

export const useSyncStatus = create<SyncState>((set) => ({
  ...emptyStats,
  phase: "unlinked",
  error: null,
  set: (value) => set(value),
}));

const RETRY_EVENT = "varotra:sync-now";

export function requestSyncNow(): void {
  window.dispatchEvent(new Event(RETRY_EVENT));
}

export function startSyncRuntime(token: string): () => void {
  let stopped = false;
  let running = false;
  let lastDeviceProfileCheck = 0;

  const setStats = (stats: LocalSyncStats) => useSyncStatus.getState().set(stats);

  const run = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const [config, stats] = await Promise.all([api.syncConfigGet(token), api.syncStats(token)]);
      setStats(stats);
      if (!config.storeId || !config.deviceId) {
        useSyncStatus.getState().set({ phase: "unlinked", error: null });
        return;
      }
      if (!navigator.onLine) {
        useSyncStatus.getState().set({ phase: "offline", error: null });
        return;
      }
      const client = syncCloudClient();
      if (!client || (!client.tokens && !client.deviceToken)) {
        useSyncStatus.getState().set({ phase: "unlinked", error: "Terminal non appairé au serveur central." });
        return;
      }
      if (client.deviceToken && Date.now() - lastDeviceProfileCheck >= 30_000) {
        const remoteProfile = await client.api.deviceProfile();
        if (remoteProfile.device_id !== config.deviceId || remoteProfile.store.id !== config.storeId) {
          useSyncStatus.getState().set({
            phase: "error",
            error: "Le terminal a été réaffecté à un autre établissement. La base locale doit être reconfigurée avant la synchronisation.",
          });
          return;
        }
        if (!remoteProfile.role) {
          throw new Error("Le terminal n’a plus de rôle attribué.");
        }
        const savedProfile = await api.deviceProfileGet();
        if (!savedProfile) {
          throw new Error("Le profil d’appairage local est introuvable.");
        }
        if (JSON.stringify(savedProfile.role) !== JSON.stringify(remoteProfile.role)) {
          await api.deviceProfileSave({
            ...savedProfile,
            device_name: remoteProfile.device_name,
            platform: remoteProfile.platform,
            store: remoteProfile.store,
            role: remoteProfile.role,
          });
          const updatedContext = await api.deviceRoleApply(token);
          useSession.getState().setSession(token, updatedContext);
        }
        lastDeviceProfileCheck = Date.now();
      }

      const events = await api.syncOutboxPending(token, 100);
      useSyncStatus.getState().set({ phase: "syncing", error: null });
      if (events.length > 0) {
        try {
          const results = await client.pushBatch(
            config.storeId,
            config.deviceId,
            events.map((event) => ({
              id: event.id,
              entityType: event.entityType,
              entityId: event.entityId,
              operation: event.operation,
              payload: event.payload,
              localSeq: event.localSeq,
              rowVersion: event.rowVersion ?? undefined,
              occurredAt: event.occurredAt,
            })),
          );
          const resultById = new Map(results.map((result) => [result.eventId, result]));
          for (const event of events) {
            const result = resultById.get(event.id);
            if (!result) {
              await api.syncOutboxDefer(token, event.id, "Le serveur n'a pas accusé réception de cet événement.");
              continue;
            }
            await api.syncOutboxRecordResult(token, {
              eventId: event.id,
              verdict: result.verdict,
              detail: result.detail,
            });
          }
        } catch (error) {
          const detail = error instanceof Error ? error.message : "Erreur réseau inconnue";
          for (const event of events) {
            await api.syncOutboxDefer(token, event.id, detail);
          }
          if (error instanceof CloudError && error.status >= 400 && error.status < 500) {
            useSyncStatus.getState().set({ phase: "error", error: detail });
          } else {
            useSyncStatus.getState().set({ phase: "offline", error: detail });
          }
          return;
        }
      }

      let cursor = config.lastCursor;
      for (let pageNumber = 0; pageNumber < 10; pageNumber += 1) {
        const page = await client.api.syncPull(config.storeId, config.deviceId, cursor, 500);
        const applied = await api.syncApplyRemote(
          token,
          page.events.map((event) => ({ ...event, row_version: event.row_version ?? null })),
          page.next_cursor,
        );
        if (applied.acknowledgedEventIds.length > 0) {
          await client.api.syncAck({
            store_id: config.storeId,
            device_id: config.deviceId,
            event_ids: applied.acknowledgedEventIds,
          });
        }
        cursor = page.next_cursor;
        if (!page.has_more) break;
      }

      if (client.deviceToken) {
        try {
          const remoteNotifications = await client.api.deviceNotifications();
          const newIds = await api.notificationsImportRemote(token, remoteNotifications);
          if (isTauri() && newIds.length > 0 && await isPermissionGranted()) {
            const newIdSet = new Set(newIds);
            for (const notification of remoteNotifications) {
              if (newIdSet.has(notification.id)) {
                sendNotification({ title: notification.title, body: notification.body });
              }
            }
          }
        } catch (error) {
          console.error("Impossible de synchroniser les notifications du serveur :", error);
        }
      }

      const refreshedStats = await api.syncStats(token);
      setStats(refreshedStats);
      const hasIssues = refreshedStats.failed > 0 || refreshedStats.conflicts > 0;
      useSyncStatus.getState().set({
        phase: hasIssues ? "error" : "idle",
        error: hasIssues ? "Certains événements nécessitent une vérification." : null,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : "État de synchronisation indisponible";
      useSyncStatus.getState().set({ phase: navigator.onLine ? "error" : "offline", error: detail });
    } finally {
      running = false;
    }
  };

  const onOnline = () => { void run(); };
  const onOffline = () => useSyncStatus.getState().set({ phase: "offline", error: null });
  const onManualSync = () => { void run(); };
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  window.addEventListener(RETRY_EVENT, onManualSync);
  const timer = window.setInterval(() => { void run(); }, 15_000);
  void run();

  return () => {
    stopped = true;
    window.clearInterval(timer);
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOffline);
    window.removeEventListener(RETRY_EVENT, onManualSync);
  };
}

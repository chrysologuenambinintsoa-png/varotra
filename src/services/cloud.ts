// Couche cloud du client VAROTRA — accès au serveur central `/v1` (Phases 3-5).
//
// Responsabilités :
//  1. `CloudClient` : appels HTTP typés (auth, magasins, invitations, appareils,
//     membres, caisses, rapports, audit, synchronisation) avec refresh
//     automatique du jeton d'accès.
//  2. `SyncQueue` : utilitaire générique de retry côté client. Le flux de ventes
//     desktop utilise l'outbox SQLite du cœur métier pour rendre l'enqueue
//     atomique avec la transaction commerciale.
//
// Les ventes restent exécutées localement (SQLite) ; cette couche ne fait que
// répliquer : aucune opération métier ne dépend du réseau.

import type { CloudEndpoints } from "./cloud-types";

const TOKEN_KEY = "varotra.cloud.tokens";
const QUEUE_KEY = "varotra.cloud.syncQueue";
export const CLOUD_BASE_URL_KEY = "varotra.cloud.baseUrl";
export const CLOUD_DEFAULT_BASE_URL = "https://api.varotra.site";

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresAtEpochSec: number;
}

export interface SyncEventInput {
  /** UUID v4 attribué localement — identité stable de l'événement. */
  id: string;
  entityType: string;
  entityId: string;
  operation: "upsert" | "delete" | "compensate";
  payload: Record<string, unknown>;
  localSeq: number;
  rowVersion?: number;
  occurredAt: string;
}

export type SyncVerdict = "applied" | "duplicate" | "conflict" | "rejected";

export interface SyncAckResult {
  eventId: string;
  verdict: SyncVerdict;
  detail?: string;
}

export interface QueuedEvent {
  storeId: string;
  deviceId: string;
  event: SyncEventInput;
  /** Nombre d'échecs consécutifs — pilote le backoff. */
  attempts: number;
  /** Prochaine tentative éligible (epoch ms) — undefined = prête. */
  nextAttemptAt?: number;
  /** Verdict terminal reçu du serveur (conflict / rejected) — conservé pour arbitrage. */
  lastError?: string;
}

export class CloudError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Client du serveur central. Aucun secret serveur n'est embarqué (§4). */
export class CloudClient {
  baseUrl: string;
  tokens: Tokens | null;
  deviceToken: string | null;
  private fetchImpl: typeof fetch;
  private refreshPromise: Promise<boolean> | null = null;
  /** Raccourci lisible des endpoints (typés dans cloud-types). */
  readonly api: CloudEndpoints;

  constructor(
    baseUrl: string,
    fetchImpl: typeof fetch = fetch,
    private readonly tokenStorage: Storage | null = typeof localStorage === "undefined" ? null : localStorage,
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.fetchImpl = fetchImpl.bind(globalThis);
    this.tokens = null;
    this.deviceToken = null;
    this.api = {
      register: (body) => this.request("POST", "/auth/register", { body, auth: false }),
      emailAvailability: (email) => this.request("GET", `/auth/email-availability?email=${encodeURIComponent(email)}`, { auth: false }),
      login: (body) => this.request("POST", "/auth/login", { body, auth: false }),
      resendTwoFactor: (body) => this.request("POST", "/auth/two-factor/resend", { body, auth: false }),
      verifyTwoFactor: async (body) => {
        const pair = await this.request<Awaited<ReturnType<CloudEndpoints["verifyTwoFactor"]>>>(
          "POST",
          "/auth/two-factor/verify",
          { body, auth: false },
        );
        this.setTokens(pair);
        return pair;
      },
      refresh: (body) => this.request("POST", "/auth/refresh", { body, auth: false }),
      logout: () => this.request("POST", "/auth/logout", { body: {} }),
      me: () => this.request("GET", "/auth/me"),
      createStore: (body) => this.request("POST", "/stores", { body }),
      listStores: () => this.request("GET", "/stores"),
      licenseStatus: (storeId) => this.request("GET", `/licenses/status?store_id=${storeId}`),
      claimLicense: (body) => this.request("POST", "/licenses/claim", { body }),
      activateLicense: (storeId) => this.request("POST", "/licenses/activate", { body: { store_id: storeId } }),
      createInvitation: (storeId, body) => this.request("POST", `/stores/${storeId}/invitations`, { body }),
      listInvitations: (storeId) => this.request("GET", `/stores/${storeId}/invitations`),
      myInvitations: () => this.request("GET", "/invitations/mine"),
      acceptInvitation: (token) => this.request("POST", "/invitations/accept", { body: { token } }),
      revokeInvitation: (id) => this.request("POST", `/invitations/${id}/revoke`, { body: {} }),
      enrollDevice: (body) => this.request("POST", "/devices/enroll", { body }),
      createPairingCode: (storeId, body) => this.request("POST", `/stores/${storeId}/pairing-codes`, { body }),
      pairDevice: (body) => this.request("POST", "/devices/pair", { body, auth: false }),
      listDevices: (storeId) => this.request("GET", `/stores/${storeId}/devices`),
      updateDevice: (id, body) => this.request("PATCH", `/devices/${id}`, { body }),
      deviceProfile: () => this.request("GET", "/devices/me"),
      revokeDevice: (id) => this.request("POST", `/devices/${id}/revoke`, { body: {} }),
      deviceHeartbeat: (id) => this.request("POST", `/devices/${id}/heartbeat`, { body: {} }),
      listMembers: (storeId) => this.request("GET", `/stores/${storeId}/members`),
      updateMember: (storeId, userId, body) =>
        this.request("PATCH", `/stores/${storeId}/members/${userId}`, { body }),
      storeAudit: (storeId, limit = 200) => this.request("GET", `/stores/${storeId}/audit?limit=${limit}`),
      syncConflicts: (storeId) => this.request("GET", `/stores/${storeId}/sync/conflicts`),
      syncPush: (body) => this.request("POST", "/sync/push", { body }),
      syncPull: (storeId, deviceId, since, limit = 200) =>
        this.request("GET", `/sync/pull?store_id=${storeId}&device_id=${deviceId}&since=${since}&limit=${limit}`),
      offlineCopyPull: (storeId, since, limit = 200) =>
        this.request("GET", `/stores/${storeId}/offline-copy/pull?since=${since}&limit=${limit}`),
      syncAck: (body) => this.request("POST", "/sync/ack", { body }),
      syncResolveConflicts: (storeId, body) =>
        this.request("POST", `/stores/${storeId}/sync/conflicts/resolve`, { body }),
      // Multi-caisses et consolidation (Phase 5, §E)
      createRegister: (storeId, body) => this.request("POST", `/stores/${storeId}/registers`, { body }),
      listRegisters: (storeId) => this.request("GET", `/stores/${storeId}/registers`),
      bindRegister: (storeId, registerId, body) =>
        this.request("POST", `/stores/${storeId}/registers/${registerId}/bind`, { body }),
      unbindRegister: (storeId, registerId) =>
        this.request("POST", `/stores/${storeId}/registers/${registerId}/unbind`, { body: {} }),
      registersSummary: (storeId, days = 30) =>
        this.request("GET", `/stores/${storeId}/registers/summary?days=${days}`),
      storeSummary: (storeId, days = 30) =>
        this.request("GET", `/stores/${storeId}/reports/summary?days=${days}`),
      ownerStoresSummary: (days = 30) => this.request("GET", `/reports/stores-summary?days=${days}`),
      // Comptabilité centrale — périodes, consolidation (Phase 9)
      comptaPeriods: (storeId) => this.request("GET", `/stores/${storeId}/compta/periods`),
      comptaClosePeriod: (storeId, month) => this.request("POST", `/stores/${storeId}/compta/periods/${month}/close`, { body: {} }),
      comptaReopenPeriod: (storeId, month) => this.request("POST", `/stores/${storeId}/compta/periods/${month}/reopen`, { body: {} }),
      comptaReconcilePeriod: (storeId, month, note) => this.request("POST", `/stores/${storeId}/compta/periods/${month}/reconcile`, { body: { note } }),
      comptaConsolidation: (storeId, months = 12) => this.request("GET", `/stores/${storeId}/compta/consolidation?months=${months}`),
      comptaConsolidated: (months = 12) => this.request("GET", `/reports/compta-consolidated?months=${months}`),
      // Notifications push (Phase 13)
      registerPushToken: (deviceId, token) => this.request("POST", `/devices/${deviceId}/push-token`, { body: { token } }),
      revokePushToken: (deviceId) => this.request("DELETE", `/devices/${deviceId}/push-token`),
      storePushOutbox: (storeId, status, limit = 100) =>
        this.request("GET", `/stores/${storeId}/push/outbox?limit=${limit}${status ? `&status=${status}` : ""}`),
      deviceNotifications: () => this.request("GET", "/devices/me/notifications"),
      markDeviceNotificationRead: (id) =>
        this.request("POST", `/devices/me/notifications/${encodeURIComponent(id)}/read`),
      markAllDeviceNotificationsRead: () =>
        this.request("POST", "/devices/me/notifications/read-all"),
    };
  }

  // ---------- persistance des jetons ----------

  loadTokens(storage: Storage): void {
    const raw = storage.getItem(TOKEN_KEY);
    if (raw) {
      try {
        this.tokens = JSON.parse(raw) as Tokens;
      } catch {
        this.tokens = null;
      }
    }
  }

  saveTokens(storage: Storage): void {
    if (this.tokens) {
      storage.setItem(TOKEN_KEY, JSON.stringify(this.tokens));
    } else {
      storage.removeItem(TOKEN_KEY);
    }
  }

  setDeviceToken(token: string | null): void {
    this.deviceToken = token;
    if (token) this.tokens = null;
  }

  // ---------- transport ----------

  private async request<T>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    opts: { body?: unknown; auth?: boolean } = {},
  ): Promise<T> {
    const auth = opts.auth !== false;
    const doFetch = async (): Promise<Response> => {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (auth && this.deviceToken) {
        headers["x-device-token"] = this.deviceToken;
      } else if (auth && this.tokens) {
        headers.Authorization = `Bearer ${this.tokens.accessToken}`;
      }
      return this.fetchImpl(`${this.baseUrl}/v1${path}`, {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
    };
    let res = await doFetch();
    // Jeton d'accès expiré (401) : une seule tentative de refresh puis rejeu.
    if (res.status === 401 && auth && this.tokens) {
      const refreshed = await this.refreshTokens();
      if (refreshed) {
        res = await doFetch();
      }
    }
    if (!res.ok) {
      let message = `erreur HTTP ${res.status}`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) message = body.error;
      } catch {
        /* corps non-JSON : message par défaut */
      }
      throw new CloudError(res.status, message);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  private refreshTokens(): Promise<boolean> {
    if (!this.refreshPromise) {
      this.refreshPromise = this.performTokenRefresh().finally(() => {
        this.refreshPromise = null;
      });
    }
    return this.refreshPromise;
  }

  private async performTokenRefresh(): Promise<boolean> {
    if (!this.tokens) return false;
    const res = await this.fetchImpl(`${this.baseUrl}/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: this.tokens.refreshToken }),
    });
    if (!res.ok) {
      // Refresh révoqué/expiré → session close côté client (le serveur fait foi).
      this.tokens = null;
      if (this.tokenStorage) this.saveTokens(this.tokenStorage);
      return false;
    }
    const pair = (await res.json()) as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
    };
    this.tokens = {
      accessToken: pair.access_token,
      refreshToken: pair.refresh_token,
      expiresAtEpochSec: Math.floor(Date.now() / 1000) + pair.expires_in,
    };
    if (this.tokenStorage) this.saveTokens(this.tokenStorage);
    return true;
  }

  private setTokens(pair: { access_token: string; refresh_token: string; expires_in: number }): void {
    this.tokens = {
      accessToken: pair.access_token,
      refreshToken: pair.refresh_token,
      expiresAtEpochSec: Math.floor(Date.now() / 1000) + pair.expires_in,
    };
    if (this.tokenStorage) this.saveTokens(this.tokenStorage);
  }

  // ---------- synchronisation ----------

  /** Push d'un lot ; renvoie les verdicts par événement (contrat snake_case). */
  async pushBatch(storeId: string, deviceId: string, events: SyncEventInput[]): Promise<SyncAckResult[]> {
    const res = await this.request<{ acks: Array<{ event_id: string; verdict: string; detail?: string }> }>(
      "POST",
      "/sync/push",
      {
        body: {
          store_id: storeId,
          device_id: deviceId,
          // Sérialisation contractuelle : snake_case côté serveur (§10.2).
          events: events.map((e) => ({
            id: e.id,
            entity_type: e.entityType,
            entity_id: e.entityId,
            operation: e.operation,
            payload: e.payload,
            local_seq: e.localSeq,
            row_version: e.rowVersion,
            occurred_at: e.occurredAt,
          })),
        },
      },
    );
    return res.acks.map((a) => ({
      eventId: a.event_id,
      verdict: a.verdict as SyncVerdict,
      detail: a.detail,
    }));
  }

  async pull(storeId: string, deviceId: string, since: number, limit = 200): Promise<{
    events: Array<{
      id: string;
      entity_type: string;
      entity_id: string;
      operation: string;
      payload: unknown;
      row_version?: number;
      occurred_at: string;
      server_seq: number;
    }>;
    next_cursor: number;
    has_more: boolean;
    server_time: string;
  }> {
    return this.request("GET", `/sync/pull?store_id=${storeId}&device_id=${deviceId}&since=${since}&limit=${limit}`);
  }

}

let activeDeviceClient: CloudClient | null = null;

export function activateDeviceClient(baseUrl: string, deviceToken: string): CloudClient {
  const client = new CloudClient(baseUrl);
  client.setDeviceToken(deviceToken);
  activeDeviceClient = client;
  return client;
}

export function clearDeviceClient(): void {
  activeDeviceClient = null;
}

export function storedCloudClient(storage?: Storage): CloudClient | null {
  const target = storage ?? (typeof localStorage === "undefined" ? null : localStorage);
  if (!target) return null;
  const baseUrl = target.getItem(CLOUD_BASE_URL_KEY);
  if (!baseUrl) return null;
  const client = new CloudClient(baseUrl);
  client.loadTokens(target);
  return client.tokens ? client : null;
}

export function syncCloudClient(): CloudClient | null {
  if (activeDeviceClient) return activeDeviceClient;
  return storedCloudClient();
}

// ---------- File de synchronisation locale ----------

export interface SyncQueueOptions {
  /** Taille maximale d'un lot de push (le serveur accepte jusqu'à 500). */
  batchSize?: number;
  /** Backoff exponentiel de base, en ms (2^n × base, plafonné). */
  backoffBaseMs?: number;
  /** Plafond du backoff, en ms. */
  backoffMaxMs?: number;
  /** Fonction d'attente (tests : injectable). */
  delay?: (ms: number) => Promise<void>;
  storage?: Storage;
}

const DEFAULTS: Required<Omit<SyncQueueOptions, "storage">> = {
  batchSize: 100,
  backoffBaseMs: 1_000,
  backoffMaxMs: 60_000,
  delay: (ms) => new Promise((r) => setTimeout(r, ms)),
};

/**
 * File d'attente locale, persistée, vidée avec backoff — §10.6 :
 * « Aucune vente n'est jamais bloquée par le réseau » : enqueue() est
 * synchrone et immédiate ; flush() ne fait que répliquer vers le serveur.
 */
export class SyncQueue {
  private items: QueuedEvent[];
  private opts: Required<Omit<SyncQueueOptions, "storage">>;
  private storage: Storage | null;
  private flushing = false;

  constructor(opts: SyncQueueOptions = {}) {
    this.opts = { ...DEFAULTS, ...opts, delay: opts.delay ?? DEFAULTS.delay };
    this.storage = opts.storage ?? null;
    this.items = [];
    if (this.storage) {
      const raw = this.storage.getItem(QUEUE_KEY);
      if (raw) {
        try {
          this.items = JSON.parse(raw) as QueuedEvent[];
        } catch {
          this.items = [];
        }
      }
    }
  }

  get size(): number {
    return this.items.length;
  }

  /** Durée d'attente avant la n-ième reprise : base × 2^n, plafonnée (§10.6). */
  backoffMs(attempts: number): number {
    return Math.min(this.opts.backoffBaseMs * 2 ** attempts, this.opts.backoffMaxMs);
  }

  /** Événements prêts à être rejoués à l'instant `nowMs` (indicateur UI §10.5). */
  pendingAt(nowMs: number): number {
    return this.items.filter((i) => (i.nextAttemptAt ?? 0) <= nowMs).length;
  }

  private persist(): void {
    this.storage?.setItem(QUEUE_KEY, JSON.stringify(this.items));
  }

  /** Mise en file immédiate (jamais bloquante, jamais perdue — §10.6). */
  enqueue(storeId: string, deviceId: string, event: SyncEventInput): void {
    this.items.push({ storeId, deviceId, event, attempts: 0 });
    this.persist();
  }

  /**
   * Vide la file vers le serveur. Verdicts :
   *  - `applied` / `duplicate` → retiré (doublon absorbé : retry sans doublon) ;
   *  - `conflict` / `rejected` → conservé avec `lastError` (arbitrage / re-base) ;
   *  - erreur réseau → conservé, backoff exponentiel, reprise plus tard.
   * Renvoie le récapitulatif (indicateurs UI §10.5).
   */
  async flush(client: CloudClient): Promise<{ pushed: number; duplicates: number; failed: number; remaining: number }> {
    if (this.flushing) {
      return { pushed: 0, duplicates: 0, failed: 0, remaining: this.items.length };
    }
    this.flushing = true;
    let pushed = 0;
    let duplicates = 0;
    let failed = 0;
    try {
      while (this.items.length > 0) {
        // Un lot = un seul magasin/appareil (contrat du serveur).
        const head = this.items[0];
        const batch: QueuedEvent[] = [];
        const rest: QueuedEvent[] = [];
        for (const item of this.items) {
          if (item.storeId === head.storeId && item.deviceId === head.deviceId && batch.length < this.opts.batchSize) {
            batch.push(item);
          } else {
            rest.push(item);
          }
        }
        try {
          const acks = await client.pushBatch(
            head.storeId,
            head.deviceId,
            batch.map((b) => b.event),
          );
          const verdictByEvent = new Map(acks.map((a) => [a.eventId, a]));
          const kept: QueuedEvent[] = [];
          for (const item of batch) {
            const ack = verdictByEvent.get(item.event.id);
            if (!ack) {
              item.attempts += 1;
              item.nextAttemptAt = Date.now() + this.backoffMs(item.attempts);
              kept.push(item);
              failed += 1;
            } else if (ack.verdict === "applied" || ack.verdict === "duplicate") {
              if (ack.verdict === "applied") pushed += 1;
              else duplicates += 1;
            } else {
              item.attempts += 1;
              item.nextAttemptAt = Date.now() + this.backoffMs(item.attempts);
              item.lastError = ack.detail ?? ack.verdict;
              kept.push(item);
              failed += 1;
            }
          }
          this.items = [...kept, ...rest];
          this.persist();
        } catch (err) {
          // Coupure réseau : tout le lot est conservé, backoff avant reprise (§10.6).
          for (const item of batch) {
            item.attempts += 1;
            item.nextAttemptAt = Date.now() + this.backoffMs(item.attempts);
          }
          failed += batch.length;
          this.persist();
          await this.opts.delay(this.backoffMs(head.attempts));
          if (err instanceof CloudError && err.status >= 400 && err.status < 500) {
            // Erreur applicative (403 licence/appareil…) : inutile d'insister en boucle.
            break;
          }
        }
        if (rest.length === 0) break;
      }
    } finally {
      this.flushing = false;
    }
    return { pushed, duplicates, failed, remaining: this.items.length };
  }

  /** Journal des opérations conservées (panneau de diagnostic §10.5). */
  inspect(): QueuedEvent[] {
    return [...this.items];
  }

  /** Retire un événement résolu manuellement (conflit arbitré côté magasin). */
  remove(eventId: string): boolean {
    const before = this.items.length;
    this.items = this.items.filter((i) => i.event.id !== eventId);
    this.persist();
    return this.items.length < before;
  }
}

// Tests de la couche cloud — file de synchronisation idempotente (§10.2, §10.6).
// Un faux `fetch` simule le serveur : verdicts par événement, coupures réseau.
import { describe, expect, it, vi } from "vitest";

import { activateDeviceClient, clearDeviceClient, CloudClient, CloudError, SyncQueue, storedCloudClient } from "../services/cloud";

type Handler = (method: string, path: string, body: unknown) => { status: number; json: unknown } | "réseau-kO";

function fakeClient(handler: Handler): CloudClient {
  return new CloudClient("http://serveur.test", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const path = url.replace("http://serveur.test", "");
    const method = (init?.method ?? "GET") as string;
    const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
    const out = handler(method, path, body);
    if (typeof out === "string") {
      throw new TypeError("Failed to fetch");
    }
    return new Response(out.status === 204 ? null : JSON.stringify(out.json), {
      status: out.status,
      headers: { "Content-Type": "application/json" },
    }) as unknown as Response;
  }) as typeof fetch);
}

function event(id: string, seq: number): {
  id: string;
  entityType: string;
  entityId: string;
  operation: "upsert";
  payload: Record<string, unknown>;
  localSeq: number;
  occurredAt: string;
} {
  return {
    id,
    entityType: "product",
    entityId: "prod-1",
    operation: "upsert",
    payload: { name: "Riz 5 kg" },
    localSeq: seq,
    occurredAt: "2026-12-11T10:00:00Z",
  };
}

const STORE = "11111111-1111-1111-1111-111111111111";
const DEVICE = "22222222-2222-2222-2222-222222222222";

describe("SyncQueue — file hors connexion (§10.6)", () => {
  it("enqueue est immédiat et non bloquant (une vente n'attend jamais le réseau)", () => {
    const queue = new SyncQueue();
    queue.enqueue(STORE, DEVICE, event("e1", 1));
    queue.enqueue(STORE, DEVICE, event("e2", 2));
    expect(queue.size).toBe(2);
    expect(queue.inspect()[0].attempts).toBe(0);
  });

  it("flush pousse par lots et retire applied/duplicate — aucun doublon après retry", async () => {
    const seen: string[] = [];
    const client = fakeClient((method, path, body) => {
      if (method === "POST" && path === "/v1/sync/push") {
        const events = (body as { events: Array<{ id: string }> }).events;
        for (const e of events) seen.push(e.id);
        // Le serveur répond applied au premier passage, duplicate au rejeu (idempotent).
        return {
          status: 200,
          json: { acks: events.map((e) => ({ event_id: e.id, verdict: seen.filter((s) => s === e.id).length > 1 ? "duplicate" : "applied" })) },
        };
      }
      return { status: 404, json: { error: "route inconnue" } };
    });
    const queue = new SyncQueue({ batchSize: 2, delay: async () => undefined });
    queue.enqueue(STORE, DEVICE, event("e1", 1));
    queue.enqueue(STORE, DEVICE, event("e2", 2));
    const r1 = await queue.flush(client);
    expect(r1.pushed).toBe(2);
    expect(queue.size).toBe(0);

    // Coupure réseau avant le push → les événements restent en file ; reprise → doublons absorbés.
    queue.enqueue(STORE, DEVICE, event("e1", 1));
    const offlineClient = fakeClient(() => "réseau-kO");
    const r2 = await queue.flush(offlineClient);
    expect(r2.remaining).toBe(1);
    expect(queue.inspect()[0].attempts).toBe(1);
    const r3 = await queue.flush(client);
    expect(r3.duplicates).toBe(1);
    expect(r3.remaining).toBe(0);
  });

  it("conflict et rejected restent en file avec le motif (arbitrage §10.4)", async () => {
    const verdicts: Record<string, string> = { e1: "conflict", e2: "rejected" };
    const client = fakeClient((_method, path, body) => {
      if (path === "/v1/sync/push") {
        const events = (body as { events: Array<{ id: string }> }).events;
        return {
          status: 200,
          json: {
            acks: events.map((e) => ({
              event_id: e.id,
              verdict: verdicts[e.id],
              detail: verdicts[e.id] === "rejected" ? "version obsolète" : undefined,
            })),
          },
        };
      }
      return { status: 404, json: {} };
    });
    const queue = new SyncQueue();
    queue.enqueue(STORE, DEVICE, event("e1", 1));
    queue.enqueue(STORE, DEVICE, event("e2", 2));
    const r = await queue.flush(client);
    expect(r.pushed).toBe(0);
    expect(r.failed).toBe(2);
    expect(queue.size).toBe(2);
    const kept = queue.inspect();
    expect(kept.find((k) => k.event.id === "e1")?.lastError).toContain("conflict");
    expect(kept.find((k) => k.event.id === "e2")?.lastError).toBe("version obsolète");
    // Résolution manuelle : retrait ciblé (§10.5).
    expect(queue.remove("e1")).toBe(true);
    expect(queue.size).toBe(1);
  });

  it("backoff exponentiel plafonné — reprise après coupure sans perte", async () => {
    const delays: number[] = [];
    const queue = new SyncQueue({
      backoffBaseMs: 100,
      backoffMaxMs: 400,
      delay: async (ms) => {
        delays.push(ms);
      },
    });
    // Événement prêt immédiatement après enqueue (nextAttemptAt undefined).
    queue.enqueue(STORE, DEVICE, event("e1", 1));
    expect(queue.pendingAt(0)).toBe(1);
    // Séquence de backoff : base × 2^n plafonnée.
    expect([0, 1, 2, 3, 4].map((n) => queue.backoffMs(n))).toEqual([100, 200, 400, 400, 400]);
    // Coupure réseau : tentative échouée → backoff planifié, puis de nouveau prêt après expiration.
    const offline = fakeClient(() => "réseau-kO");
    await queue.flush(offline);
    const item = queue.inspect()[0];
    expect(item.attempts).toBe(1);
    expect(item.nextAttemptAt).toBeGreaterThan(0);
    expect(queue.pendingAt(0)).toBe(0);
    expect(queue.pendingAt(item.nextAttemptAt ?? 0)).toBe(1);
    expect(delays.length).toBeGreaterThanOrEqual(1);
  });

  it("les erreurs 4xx applicatives interrompent la boucle (pas de martèlement)", async () => {
    let calls = 0;
    const client = fakeClient(() => {
      calls += 1;
      return { status: 403, json: { error: "licence du magasin inactive (suspended)" } };
    });
    const queue = new SyncQueue({ delay: async () => undefined });
    queue.enqueue(STORE, DEVICE, event("e1", 1));
    await queue.flush(client);
    expect(calls).toBe(1);
    expect(queue.size).toBe(1);
  });
});

describe("CloudClient — transport et refresh (§17)", () => {
  it("utilise le compte cloud stocké plutôt que le jeton d'appareil actif", () => {
    const values = new Map<string, string>([
      ["varotra.cloud.baseUrl", "https://api.varotra.test"],
      ["varotra.cloud.tokens", JSON.stringify({
        accessToken: "owner-access",
        refreshToken: "owner-refresh",
        expiresAtEpochSec: 1_900_000_000,
      })],
    ]);
    const storage: Storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key) => values.get(key) ?? null,
      key: (index) => Array.from(values.keys())[index] ?? null,
      removeItem: (key) => { values.delete(key); },
      setItem: (key, value) => { values.set(key, value); },
    };
    vi.stubGlobal("localStorage", storage);
    activateDeviceClient("https://device-api.varotra.test", "device-secret");

    try {
      const client = storedCloudClient();
      expect(client?.baseUrl).toBe("https://api.varotra.test");
      expect(client?.tokens?.accessToken).toBe("owner-access");
    } finally {
      clearDeviceClient();
      vi.unstubAllGlobals();
    }
  });

  it("appelle fetch avec le contexte global du navigateur", async () => {
    const originalFetch = globalThis.fetch;
    let fetchThis: unknown;
    globalThis.fetch = (async function (this: unknown) {
      fetchThis = this;
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const client = new CloudClient("http://serveur.test");
      await client.api.login({ email: "owner@example.test", password: "secret" });
      expect(fetchThis).toBe(globalThis);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("installe les jetons après la vérification 2FA pour autoriser les appels suivants", async () => {
    const values = new Map<string, string>();
    const storage: Storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key) => values.get(key) ?? null,
      key: (index) => Array.from(values.keys())[index] ?? null,
      removeItem: (key) => { values.delete(key); },
      setItem: (key, value) => { values.set(key, value); },
    };
    const authenticatedClient = new CloudClient("http://serveur.test", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/auth/login")) {
        return new Response(JSON.stringify({
          challenge_id: "11111111-1111-1111-1111-111111111111",
          challenge_token: "challenge-secret",
          expires_at: "2030-01-01T00:10:00Z",
          resend_after_seconds: 60,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      expect(url).toBe("http://serveur.test/v1/auth/two-factor/verify");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toMatchObject({
        challenge_id: "11111111-1111-1111-1111-111111111111",
        challenge_token: "challenge-secret",
        code: "ABC-DEF-GH2",
      });
      return new Response(JSON.stringify({
          access_token: "access-1",
          refresh_token: "refresh-1",
          token_type: "Bearer",
          expires_in: 900,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch, storage);

    const challenge = await authenticatedClient.api.login({ email: "owner@example.test", password: "secret" });
    expect(challenge.challenge_id).toBe("11111111-1111-1111-1111-111111111111");
    expect(authenticatedClient.tokens).toBeNull();
    await authenticatedClient.api.verifyTwoFactor({
      challenge_id: challenge.challenge_id,
      challenge_token: challenge.challenge_token,
      code: "ABC-DEF-GH2",
    });

    expect(authenticatedClient.tokens).toMatchObject({ accessToken: "access-1", refreshToken: "refresh-1" });
    expect(authenticatedClient.tokens?.expiresAtEpochSec).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(JSON.parse(storage.getItem("varotra.cloud.tokens") ?? "{}")).toMatchObject({
      accessToken: "access-1",
      refreshToken: "refresh-1",
    });
  });

  it("pushBatch sérialise les événements locaux au contrat snake_case du serveur", async () => {
    let requestBody: Record<string, unknown> | null = null;
    const client = new CloudClient("http://serveur.test", (async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({
        acks: [{ event_id: "event-1", verdict: "applied" }],
        server_time: "2026-12-12T10:00:00Z",
      }), { status: 200 });
    }) as typeof fetch);
    client.tokens = { accessToken: "access", refreshToken: "refresh", expiresAtEpochSec: 0 };
    const acks = await client.pushBatch(STORE, DEVICE, [{
      id: "event-1",
      entityType: "sale",
      entityId: "sale-1",
      operation: "upsert",
      payload: { total: 1000 },
      localSeq: 7,
      rowVersion: 3,
      occurredAt: "2026-12-12T10:00:00Z",
    }]);
    expect(acks).toEqual([{ eventId: "event-1", verdict: "applied", detail: undefined }]);
    expect(requestBody).toMatchObject({
      store_id: STORE,
      device_id: DEVICE,
      events: [{
        entity_type: "sale",
        entity_id: "sale-1",
        local_seq: 7,
        row_version: 3,
        occurred_at: "2026-12-12T10:00:00Z",
        payload: { total: 1000 },
      }],
    });

  });

  it("offlineCopyPull requests scoped, read-only store event history", async () => {
    let requestedPath = "";
    const client = new CloudClient("http://serveur.test", (async (input: RequestInfo | URL) => {
      requestedPath = String(input).replace("http://serveur.test", "");
      return new Response(JSON.stringify({
        events: [],
        next_cursor: 0,
        has_more: false,
        server_time: "2026-12-13T10:00:00Z",
      }), { status: 200 });
    }) as typeof fetch);
    const page = await client.api.offlineCopyPull(STORE, 42, 500);
    expect(page.next_cursor).toBe(0);
    expect(requestedPath).toBe(`/v1/stores/${STORE}/offline-copy/pull?since=42&limit=500`);
  });

  it("claimLicense transmits the selected store and signed token", async () => {
    let requestBody: unknown;
    const client = new CloudClient("http://serveur.test", (async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body)) as unknown;
      return new Response(JSON.stringify({ status: "active", plan_code: "pro-2026" }), { status: 200 });
    }) as typeof fetch);

    await client.api.claimLicense({ store_id: STORE, token: "signed.payload" });
    expect(requestBody).toEqual({ store_id: STORE, token: "signed.payload" });
  });

  it("rejeu automatique après refresh du jeton expiré", async () => {
    let refreshes = 0;
    // Simulation : jeton « expiré » (le fetch renvoie 401) puis succès après refresh.
    const flaky = new CloudClient("http://serveur.test", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace("http://serveur.test", "");
      if (path === "/v1/auth/refresh") {
        refreshes += 1;
        return new Response(JSON.stringify({ access_token: "a2", refresh_token: "r2", token_type: "Bearer", expires_in: 900 }), { status: 200 });
      }
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      if (auth === "Bearer vieux") {
        return new Response(JSON.stringify({ error: "jeton invalide" }), { status: 401 });
      }
      return new Response(JSON.stringify([{ id: "s1", store_code: "VTR-TEST1", name: "A", main_currency: "MGA", timezone: "UTC", status: "active", created_at: "2026-01-01T00:00:00Z" }]), { status: 200 });
    }) as typeof fetch);
    flaky.tokens = { accessToken: "vieux", refreshToken: "r1", expiresAtEpochSec: 0 };
    const stores = await flaky.api.listStores();
    expect(refreshes).toBe(1);
    expect(stores[0].store_code).toBe("VTR-TEST1");
    expect(flaky.tokens?.accessToken).toBe("a2");
  });

  it("partage un seul refresh lorsque plusieurs appels échouent simultanément", async () => {
    let refreshes = 0;
    const client = new CloudClient("http://serveur.test", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace("http://serveur.test", "");
      if (path === "/v1/auth/refresh") {
        refreshes += 1;
        await new Promise((resolve) => setTimeout(resolve, 0));
        return new Response(JSON.stringify({
          access_token: "access-renewed",
          refresh_token: "refresh-renewed",
          token_type: "Bearer",
          expires_in: 900,
        }), { status: 200 });
      }
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      if (auth === "Bearer access-expired") {
        return new Response(JSON.stringify({ error: "jeton invalide ou expiré" }), { status: 401 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as typeof fetch);
    client.tokens = { accessToken: "access-expired", refreshToken: "refresh-old", expiresAtEpochSec: 0 };

    await Promise.all([client.api.listStores(), client.api.listStores()]);

    expect(refreshes).toBe(1);
    expect(client.tokens?.accessToken).toBe("access-renewed");
  });

  it("erreurs serveur → CloudError avec message du contrat", async () => {
    const client = fakeClient(() => ({ status: 403, json: { error: "permission « platform.invite » requise (rôle cashier)" } }));
    let caught: CloudError | null = null;
    try {
      await client.api.createInvitation(STORE, { email_or_phone: "x@y.mg", role_code: "cashier" });
    } catch (e) {
      caught = e as CloudError;
    }
    expect(caught).not.toBeNull();
    expect(caught?.status).toBe(403);
    expect(caught?.message).toContain("platform.invite");
  });

  it("persistance des jetons et de la file dans un storage injecté", () => {
    const backing = new Map<string, string>();
    const storage: Storage = {
      get length(): number {
        return backing.size;
      },
      key: () => null,
      clear: () => backing.clear(),
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => void backing.set(k, v),
      removeItem: (k) => void backing.delete(k),
    };
    const client = new CloudClient("http://serveur.test");
    client.tokens = { accessToken: "a", refreshToken: "r", expiresAtEpochSec: 123 };
    client.saveTokens(storage);
    const client2 = new CloudClient("http://serveur.test");
    client2.loadTokens(storage);
    expect(client2.tokens?.accessToken).toBe("a");

    const queue = new SyncQueue({ storage });
    queue.enqueue(STORE, DEVICE, event("persist", 9));
    const queue2 = new SyncQueue({ storage });
    expect(queue2.size).toBe(1);
    expect(queue2.inspect()[0].event.id).toBe("persist");
  });

  it("authentifie les appels POS avec le jeton appareil sans envoyer de bearer central", async () => {
    const capturedHeaders: Headers[] = [];
    const client = new CloudClient("http://serveur.test", (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders.push(new Headers(init?.headers));
      return new Response(JSON.stringify({
        device_id: DEVICE,
        device_name: "Caisse 1",
        platform: "windows",
        status: "active",
        store: {
          id: STORE,
          store_code: "S001",
          name: "Magasin",
          main_currency: "MGA",
          timezone: "Indian/Antananarivo",
        },
        role: null,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch);
    client.setDeviceToken("a".repeat(64));

    await client.api.deviceProfile();

    expect(capturedHeaders[0]?.get("x-device-token")).toBe("a".repeat(64));
    expect(capturedHeaders[0]?.get("authorization")).toBeNull();
  });
});

describe("CloudClient — notifications push (Phase 13)", () => {
  it("enregistre le jeton d'un appareil (POST /devices/:id/push-token)", async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const client = fakeClient((method, path, body) => {
      calls.push({ method, path, body });
      return { status: 200, json: { device_id: "dev-1", registered: true } };
    });
    client.tokens = { accessToken: "a", refreshToken: "r", expiresAtEpochSec: Math.floor(Date.now() / 1000) + 900 };
    const res = await client.api.registerPushToken("dev-1", "fcm-token-abc");
    expect(res.registered).toBe(true);
    expect(calls[0]).toMatchObject({ method: "POST", path: "/v1/devices/dev-1/push-token", body: { token: "fcm-token-abc" } });
  });

  it("révoque le jeton via DELETE /devices/:id/push-token", async () => {
    const calls: Array<{ method: string; path: string }> = [];
    const client = fakeClient((method, path) => {
      calls.push({ method, path });
      return { status: 200, json: { device_id: "dev-1", registered: false } };
    });
    client.tokens = { accessToken: "a", refreshToken: "r", expiresAtEpochSec: Math.floor(Date.now() / 1000) + 900 };
    const res = await client.api.revokePushToken("dev-1");
    expect(res.registered).toBe(false);
    expect(calls[0]).toMatchObject({ method: "DELETE", path: "/v1/devices/dev-1/push-token" });
  });

  it("lit la boîte d'envoi du magasin avec filtre de statut", async () => {
    const calls: Array<{ method: string; path: string }> = [];
    const client = fakeClient((method, path) => {
      calls.push({ method, path });
      return { status: 200, json: [{ id: "n1", kind: "sync_conflict", status: "pending" }] };
    });
    client.tokens = { accessToken: "a", refreshToken: "r", expiresAtEpochSec: Math.floor(Date.now() / 1000) + 900 };
    const rows = await client.api.storePushOutbox("st-1", "pending", 50);
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("sync_conflict");
    expect(calls[0].path).toBe("/v1/stores/st-1/push/outbox?limit=50&status=pending");
  });
});

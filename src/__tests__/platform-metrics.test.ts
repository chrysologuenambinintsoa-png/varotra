// Tests des métriques plateforme (Phase 11) : tendance du CA consolidé et
// alertes de santé par magasin depuis la vue consolidée du propriétaire.
import { describe, expect, it } from "vitest";
import { lastMonth, platformAlerts, revenueTrend } from "../services/platform-metrics";
import type { ConsolidatedComptaDto, MonthConsolidationDto, OwnerStoresSummaryDto, StoreSummaryDto } from "../services/cloud-types";

function month(m: string, revenue: number): MonthConsolidationDto {
  return { month: m, sales_count: 10, revenue, refunds: 0, cash_in: revenue, cash_out: 0, variance_total: 0, events_count: 10 };
}

function store(fields: Partial<StoreSummaryDto> = {}): StoreSummaryDto {
  return {
    store_id: "st-1",
    store_code: "VTR-TEST1",
    store_name: "Magasin Test",
    period_days: 30,
    revenue: 100_000,
    sales_count: 20,
    refunds: 0,
    cash_in: 100_000,
    cash_out: 0,
    sessions_opened: 5,
    sessions_closed: 5,
    variance_total: 0,
    sync_events_total: 50,
    sync_conflicts_pending: 0,
    devices_active: 1,
    registers_active: 1,
    last_sync_at: new Date().toISOString(),
    ...fields,
  };
}

function ownerSummary(stores: StoreSummaryDto[]): OwnerStoresSummaryDto {
  return {
    generated_at: new Date().toISOString(),
    period_days: 30,
    stores,
    total_revenue: stores.reduce((s, x) => s + x.revenue, 0),
    total_sales_count: stores.reduce((s, x) => s + x.sales_count, 0),
    total_conflicts: stores.reduce((s, x) => s + x.sync_conflicts_pending, 0),
  };
}

describe("revenueTrend — tendance mensuelle du CA consolidé", () => {
  it("calcule les deltas absolus et relatifs mois par mois", () => {
    const trend = revenueTrend([month("2026-01", 100_000), month("2026-02", 120_000), month("2026-03", 90_000)]);
    expect(trend).toHaveLength(3);
    expect(trend[0]).toMatchObject({ month: "2026-01", revenue: 100_000, delta: 0, deltaPct: null });
    expect(trend[1]).toMatchObject({ month: "2026-02", revenue: 120_000, delta: 20_000, deltaPct: 20 });
    expect(trend[2]).toMatchObject({ month: "2026-03", revenue: 90_000, delta: -30_000, deltaPct: -25 });
  });

  it("retourne null en variation si le mois précédent est à zéro (pas de division par zéro)", () => {
    const trend = revenueTrend([month("2026-01", 0), month("2026-02", 50_000)]);
    expect(trend[0].deltaPct).toBeNull();
    expect(trend[1].deltaPct).toBeNull(); // mois précédent = 0
    expect(trend[1].delta).toBe(50_000);
  });
});

describe("platformAlerts — santé de synchronisation par magasin", () => {
  it("signale les conflits en attente en warning", () => {
    const alerts = platformAlerts(ownerSummary([store({ sync_conflicts_pending: 3 })]));
    expect(alerts).toHaveLength(1);
    expect(alerts[0].level).toBe("warning");
    expect(alerts[0].message).toContain("3 conflit(s)");
    expect(alerts[0].storeCode).toBe("VTR-TEST1");
  });

  it("signale en danger un magasin jamais synchronisé", () => {
    const alerts = platformAlerts(ownerSummary([store({ last_sync_at: null })]));
    expect(alerts).toHaveLength(1);
    expect(alerts[0].level).toBe("danger");
    expect(alerts[0].message).toContain("jamais synchronisé");
  });

  it("signale en danger une synchronisation de plus de 7 jours", () => {
    const old = new Date(Date.now() - 9 * 86_400_000).toISOString();
    const alerts = platformAlerts(ownerSummary([store({ last_sync_at: old })]));
    expect(alerts).toHaveLength(1);
    expect(alerts[0].level).toBe("danger");
    expect(alerts[0].message).toContain("7 jours");
  });

  it("un magasin sain ne génère aucune alerte", () => {
    expect(platformAlerts(ownerSummary([store()]))).toHaveLength(0);
  });

  it("cumule les alertes sur plusieurs magasins", () => {
    const alerts = platformAlerts(ownerSummary([store({ store_id: "a", sync_conflicts_pending: 1 }), store({ store_id: "b", last_sync_at: null })]));
    expect(alerts).toHaveLength(2);
  });
});

describe("lastMonth — dernier mois consolidé", () => {
  it("retourne le dernier mois des totaux", () => {
    const dto: ConsolidatedComptaDto = {
      generated_at: "",
      months_count: 2,
      stores: [],
      totals: [month("2026-01", 1), month("2026-02", 2)],
    };
    expect(lastMonth(dto)?.month).toBe("2026-02");
  });

  it("retourne null sans données", () => {
    expect(lastMonth({ generated_at: "", months_count: 0, stores: [], totals: [] })).toBeNull();
  });
});

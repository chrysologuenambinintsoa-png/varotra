// Métriques du tableau de bord plateforme (Phase 11) — fonctions pures,
// testées unitairement : tendances de CA et alertes de santé par magasin.
import type { ConsolidatedComptaDto, MonthConsolidationDto, OwnerStoresSummaryDto } from "./cloud-types";

export interface MonthDelta {
  month: string;
  revenue: number;
  /** Différence avec le mois précédent (0 pour le premier mois). */
  delta: number;
  /** Variation en % — null si le mois précédent est à zéro. */
  deltaPct: number | null;
}

/// Tendance mensuelle du CA consolidé : deltas absolus et relatifs.
export function revenueTrend(totals: MonthConsolidationDto[]): MonthDelta[] {
  return totals.map((m, i) => {
    if (i === 0) return { month: m.month, revenue: m.revenue, delta: 0, deltaPct: null };
    const prev = totals[i - 1].revenue;
    const delta = m.revenue - prev;
    const deltaPct = prev > 0 ? Math.round((delta / prev) * 1000) / 10 : null;
    return { month: m.month, revenue: m.revenue, delta, deltaPct };
  });
}

export interface StoreHealthAlert {
  storeId: string;
  storeCode: string;
  storeName: string;
  level: "danger" | "warning";
  message: string;
}

const SYNC_STALE_DAYS = 7;

/// Alertes de santé par magasin depuis la vue consolidée du propriétaire :
/// conflits de synchronisation en attente (warning) et synchronisation
/// absente ou plus ancienne que 7 jours (danger — données non répliquées).
export function platformAlerts(summary: OwnerStoresSummaryDto): StoreHealthAlert[] {
  const alerts: StoreHealthAlert[] = [];
  const nowMs = Date.now();
  for (const s of summary.stores) {
    if (s.sync_conflicts_pending > 0) {
      alerts.push({
        storeId: s.store_id,
        storeCode: s.store_code,
        storeName: s.store_name,
        level: "warning",
        message: `${s.sync_conflicts_pending} conflit(s) de synchronisation en attente`,
      });
    }
    const stale = !s.last_sync_at
      ? true
      : nowMs - new Date(s.last_sync_at).getTime() > SYNC_STALE_DAYS * 86_400_000;
    if (stale) {
      alerts.push({
        storeId: s.store_id,
        storeCode: s.store_code,
        storeName: s.store_name,
        level: "danger",
        message: !s.last_sync_at ? "jamais synchronisé" : "aucune synchronisation depuis plus de 7 jours",
      });
    }
  }
  return alerts;
}

/// Dernier mois de la consolidation disponible (ou null).
export function lastMonth(dto: ConsolidatedComptaDto): MonthConsolidationDto | null {
  return dto.totals.length > 0 ? dto.totals[dto.totals.length - 1] : null;
}

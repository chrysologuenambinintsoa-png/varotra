// Tableau de bord — indicateurs et graphiques issus de la base réelle.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, Spinner, toastError } from "@/components/ui";
import { BarChart, DonutChart, LineChart, HBarChart, type NamedValue } from "@/components/charts";
import { api, type AlertRow, type DashboardData } from "@/services/api";
import { useApp, useSession } from "@/stores/app";
import { formatMoney } from "@/services/format";
import type { ViewKey } from "@/layouts/AppLayout";

export function DashboardModule(props: { onView: (v: ViewKey) => void }) {
  const { t } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [data, setData] = useState<DashboardData | null>(null);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = session.token;
    if (!token) return;
    let cancelled = false;
    setLoading(true);
    api.dashboard(token)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((e) => {
        if (!cancelled) toastError((e as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    if (session.can("inventory.view")) {
      api.stockAlerts(token)
        .then((result) => {
          if (!cancelled) setAlerts(result);
        })
        .catch((e) => {
          if (!cancelled) toastError((e as Error).message);
        });
    } else {
      setAlerts([]);
    }

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.token]);

  const money = (v: number) =>
    formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 });

  const salesByDay = (data?.seriesDaily ?? []).map(([day, revenue]) => ({ label: day.slice(8), value: revenue }));
  const salesByHour = (data?.seriesHourly ?? []).map(([hour, revenue]) => ({ label: hour.slice(0, 2), value: revenue }));
  const catData: NamedValue[] = (data?.byCategory ?? []).map(([name, value]) => ({ name, value }));
  const payData: NamedValue[] = (data?.byPayment ?? []).map(([name, value]) => ({ name, value }));
  const expenseData: NamedValue[] = (data?.expenseByCategory ?? []).map(([name, value]) => ({ name, value }));

  if (loading) return <Spinner lg label={t("common.loading")} />;

  return (
    <div className="dashboard">
      <header className="dashboard-hero">
        <div className="dashboard-hero-copy">
          <h1>{t("dashboard.title")}</h1>
          <div className="dashboard-hero-subtitle">
            <strong>{app.store?.name ?? "VAROTRA"}</strong>
            <span>{t("dashboard.basedOnSales")}</span>
          </div>
        </div>
        <button className="btn accent" onClick={() => props.onView("pos")}>
          <FontAwesomeIcon icon={Icons.pos} /> {t("layout.posQuickAccess")}
        </button>
      </header>

      <div className="dashboard-kpis-primary">
        <Kpi featured icon="moneyBills" tone="icon-green" label={t("dashboard.revenueToday")} value={money(data?.revenueToday ?? 0)} />
        <Kpi featured icon="arrowUp" tone="icon-navy" label={t("dashboard.revenueMonth")} value={money(data?.revenueMonth ?? 0)} />
        <Kpi featured icon="pos" tone="icon-navy" label={t("dashboard.salesCount")} value={String(data?.salesCountToday ?? 0)} sub={`${t("dashboard.avgBasket")} : ${money(data?.avgBasketToday ?? 0)}`} />
        <Kpi featured icon="chartPie" tone="icon-orange" label={t("dashboard.grossProfit")} value={money(data?.grossProfitMonth ?? 0)} />
      </div>

      <div className="dashboard-kpis-secondary">
        <Kpi icon="expenses" tone="icon-red" label={t("dashboard.expenses")} value={money(data?.expensesMonth ?? 0)} />
        <Kpi icon="losses" tone="icon-amber" label={t("dashboard.losses")} value={money(data?.lossesMonth ?? 0)} />
        <Kpi icon="inventory" tone="icon-navy" label={t("dashboard.stockValue")} value={money(data?.stockValue ?? 0)} />
        <Kpi icon="wallet" tone="icon-red" label={t("dashboard.customerDebts")} value={money(data?.customerDebts ?? 0)} />
        <Kpi icon="suppliers" tone="icon-amber" label={t("dashboard.supplierDebts")} value={money(data?.supplierDebts ?? 0)} />
      </div>

      <div className="grid-2 dashboard-chart-grid">
        <div className="card chart-card">
          <div className="card-head"><h3>{t("dashboard.dailyComparison")}</h3></div>
          <div className="card-body">
            <BarChart data={salesByDay} formatValue={money} color="#2b57b8" />
          </div>
        </div>
        <div className="card chart-card">
          <div className="card-head"><h3>{t("dashboard.salesEvolution")}</h3></div>
          <div className="card-body">
            <LineChart data={salesByHour} formatValue={money} color="#f07800" />
          </div>
        </div>
        <div className="card chart-card">
          <div className="card-head"><h3>{t("dashboard.byCategory")}</h3></div>
          <div className="card-body dashboard-donut">
            <DonutChart data={catData} formatValue={money} />
          </div>
        </div>
        <div className="card chart-card">
          <div className="card-head"><h3>{t("dashboard.byPayment")}</h3></div>
          <div className="card-body dashboard-donut">
            <DonutChart data={payData} formatValue={money} />
          </div>
        </div>
        <div className="card chart-card">
          <div className="card-head"><h3>{t("dashboard.expensesEvolution")}</h3></div>
          <div className="card-body dashboard-donut">
            <DonutChart data={expenseData} formatValue={money} />
          </div>
        </div>
        <div className="card chart-card">
          <div className="card-head"><h3>{t("dashboard.topProducts")}</h3></div>
          <div className="card-body">
            <HBarChart data={(data?.topProducts ?? []).map(([name, qty]) => ({ name, value: qty }))} formatValue={(v) => String(v)} />
          </div>
        </div>
      </div>

      <div className="grid-2 dashboard-insights">
        {session.can("inventory.view") && (
          <div className="card">
            <div className="card-head"><h3>{t("dashboard.alerts")}</h3><span className="spacer" /><Badge tone="amber">{alerts.length}</Badge></div>
            <div style={{ maxHeight: 260, overflowY: "auto" }}>
              {alerts.length === 0 ? (
                <EmptyState icon="check" title={t("common.emptyTitle")} text={t("common.emptyText")} />
              ) : (
                alerts.map((a) => (
                  <div key={`${a.kind}-${a.productId}-${a.message}`} className="dashboard-alert-row" style={{ padding: "9px 16px", borderBottom: "1px solid var(--border)", display: "flex", gap: 10, alignItems: "center" }}>
                    <Badge tone={a.severity === "danger" ? "red" : a.severity === "warning" ? "amber" : "blue"}>
                      {t(`inventory.alertTypes.${a.kind}`, { defaultValue: a.kind })}
                    </Badge>
                    <span className="tiny ellipsis">{a.message}</span>
                  </div>
                ))
              )}
            </div>
            <div className="table-footer">
              <button className="btn ghost sm" onClick={() => props.onView("inventory")}>
                <FontAwesomeIcon icon={Icons.inventory} /> {t("nav.inventory")}
              </button>
            </div>
          </div>
        )}
        <div className="card">
          <div className="card-head">
            <h3>{t("dashboard.restockSuggestions")}</h3>
            <span className="spacer" />
            <span className="tiny muted">{t("dashboard.basedOnSales")}</span>
          </div>
          <RestockSuggestions />
        </div>
      </div>
    </div>
  );
}

function RestockSuggestions() {
  const { t } = useTranslation();
  const session = useSession();
  const [rows, setRows] = useState<Array<{ productId: string; productName: string; avgPerDay: number; stock: number; suggestedQty: number }> | null>(null);
  useEffect(() => {
    (async () => {
      if (!session.token) return;
      try {
        setRows(await api.restockSuggestions(session.token));
      } catch {
        setRows([]);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.token]);
  if (!rows || rows.length === 0) {
    return <EmptyState icon={null} title={t("common.emptyTitle")} text={t("common.emptyText")} />;
  }
  return (
    <div style={{ maxHeight: 260, overflowY: "auto" }}>
      {rows.map((r) => (
        <div key={r.productId} className="dashboard-restock-row" style={{ padding: "9px 16px", borderBottom: "1px solid var(--border)" }}>
          <div className="row">
            <strong className="tiny ellipsis">{r.productName}</strong>
            <span className="spacer" />
            <Badge tone="blue">{t("dashboard.suggestedQty")} : {r.suggestedQty}</Badge>
          </div>
          <div className="tiny muted mt-1">
            {t("inventory.restockSuggestion", { qty: r.suggestedQty, avg: r.avgPerDay.toFixed(1), days: Math.round(r.stock / Math.max(0.1, r.avgPerDay)) })}
          </div>
        </div>
      ))}
    </div>
  );
}

function Kpi(props: { icon: keyof typeof Icons; tone: string; label: string; value: string; sub?: string; featured?: boolean }) {
  return (
    <div className={`kpi dashboard-kpi ${props.featured ? "dashboard-kpi-featured" : ""} ${props.tone}`}>
      <div className="kpi-icon"><FontAwesomeIcon icon={Icons[props.icon]} /></div>
      <div className="dashboard-kpi-content">
        <div className="kpi-label">{props.label}</div>
        <div className="kpi-value">{props.value}</div>
        {props.sub && <div className="kpi-sub">{props.sub}</div>}
      </div>
    </div>
  );
}

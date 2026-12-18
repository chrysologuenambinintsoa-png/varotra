// Tableau de bord — indicateurs et graphiques issus de la base réelle.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, Spinner, TableSkeleton, toastError } from "@/components/ui";
import { BarChart, DonutChart, GaugeChart, GroupedBarChart, HBarChart, PieChart, type NamedValue } from "@/components/charts";
import { api, type AlertRow, type CustomerDebtRow, type DashboardData, type SaleRow } from "@/services/api";
import { useApp, useSession } from "@/stores/app";
import { formatMoney, formatMonthLabel, todayISO } from "@/services/format";
import type { ViewKey } from "@/layouts/AppLayout";

export function DashboardModule(props: { onView: (v: ViewKey) => void }) {
  const { t, i18n } = useTranslation();
  const app = useApp();
  const session = useSession();
  const [data, setData] = useState<DashboardData | null>(null);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [recentSales, setRecentSales] = useState<SaleRow[] | null>(null);
  const [customerDebtRows, setCustomerDebtRows] = useState<CustomerDebtRow[] | null>(null);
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

    const today = todayISO();
    api.salesList({ token, from: today, to: today, status: "completed", page: 1, pageSize: 5 })
      .then((result) => {
        if (!cancelled) setRecentSales(result.items);
      })
      .catch((e) => {
        if (!cancelled) toastError((e as Error).message);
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

    if (session.can("customers.view")) {
      setCustomerDebtRows(null);
      api.customerDebts(token)
        .then((result) => {
          if (!cancelled) setCustomerDebtRows(result);
        })
        .catch((e) => {
          if (!cancelled) toastError((e as Error).message);
        });
    } else {
      setCustomerDebtRows([]);
    }

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.token]);

  const money = (v: number) =>
    formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 });
  const quantityFormat = new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language, { maximumFractionDigits: 3 });

  const salesByDay = (data?.seriesDaily ?? []).slice(-7).map(([day, revenue]) => ({ label: day.slice(8), value: revenue }));
  const catData: NamedValue[] = (data?.byCategory ?? []).map(([name, value]) => ({ name, value }));
  const customerData: NamedValue[] = [
    { name: t("dashboard.loyalCustomers"), value: data?.loyalCustomers ?? 0 },
    { name: t("dashboard.newCustomers"), value: data?.newCustomers ?? 0 },
  ];
  const weeklyRevenue = salesByDay.reduce((sum, point) => sum + point.value, 0);
  const previousWeek = (data?.seriesDaily ?? []).slice(-14, -7);
  const dailyTarget = previousWeek.length
    ? Math.round(previousWeek.reduce((sum, [, revenue]) => sum + revenue, 0) / previousWeek.length)
    : 0;
  const monthlyFinances = (data?.seriesMonthly ?? []).map(([month, revenue, expenses]) => ({
    label: formatMonthLabel(month, i18n.resolvedLanguage ?? i18n.language),
    value: revenue,
    secondaryValue: expenses,
  }));
  const grossMarginRate = data && data.revenueMonth > 0
    ? `${((data.grossProfitMonth / data.revenueMonth) * 100).toFixed(1).replace(".", ",")} % ${t("dashboard.ofRevenue")}`
    : undefined;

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

      <div className={`dashboard-kpis-primary${session.can("customers.credit") ? " dashboard-kpis-with-credit" : ""}`}>
        <Kpi featured icon="moneyBills" tone="icon-green" label={t("dashboard.revenueToday")} value={money(data?.revenueToday ?? 0)} />
        <Kpi featured icon="pos" tone="icon-navy" label={t("dashboard.salesCount")} value={String(data?.salesCountToday ?? 0)} sub={`${t("dashboard.avgBasket")} : ${money(data?.avgBasketToday ?? 0)}`} />
        <Kpi featured icon="chartPie" tone="icon-orange" label={t("dashboard.grossProfit")} value={money(data?.grossProfitMonth ?? 0)} sub={grossMarginRate} />
        {session.can("inventory.view") ? (
          <Kpi featured icon="inventory" tone="icon-red" label={t("dashboard.alerts")} value={String(alerts.length)} />
        ) : (
          <Kpi featured icon="arrowUp" tone="icon-navy" label={t("dashboard.revenueMonth")} value={money(data?.revenueMonth ?? 0)} />
        )}
        {session.can("customers.credit") && (
          <Kpi featured icon="wallet" tone="icon-red" label={t("customers.debts")} value={money(data?.customerDebts ?? 0)} />
        )}
      </div>

      {session.can("customers.view") && (
        <section className="card dashboard-credit-debts">
          <div className="card-head">
            <h3>{t("customers.debts")}</h3>
            <div className="row">
              <Badge tone="red">{money(data?.customerDebts ?? 0)}</Badge>
              <button className="btn ghost sm" onClick={() => props.onView("customers")}>{t("customers.openFile")}</button>
            </div>
          </div>
          {customerDebtRows === null ? <TableSkeleton rows={3} /> : customerDebtRows.length === 0 ? (
            <EmptyState icon="wallet" title={t("customers.withoutDebt")} />
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead><tr>
                  <th>{t("common.name")}</th>
                  <th className="num">{t("customers.balance")}</th>
                  <th className="num">{t("customers.availableCredit")}</th>
                  <th className="num">{t("customers.creditTerm")}</th>
                </tr></thead>
                <tbody>
                  {customerDebtRows.slice(0, 5).map((customer) => (
                    <tr key={customer.id}>
                      <td><strong>{customer.name}</strong></td>
                      <td className="num">{money(customer.balance)}</td>
                      <td className="num">{money(Math.max(0, customer.creditLimit - customer.balance))}</td>
                      <td className="num">{customer.creditDays} {t("customers.daysUnit")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <div className="dashboard-reference-row">
        <section className="card chart-card dashboard-week-card">
          <div className="card-head"><h3>{t("dashboard.weeklyRevenue")}</h3></div>
          <div className="card-body">
            <strong className="dashboard-week-total">{money(weeklyRevenue)}</strong>
            <BarChart data={salesByDay} formatValue={money} color="#36b89a" height={130} />
          </div>
        </section>
        <section className="card chart-card dashboard-goal-card">
          <div className="card-head"><h3>{t("dashboard.dailyTargetAverage")}</h3></div>
          <div className="card-body dashboard-gauge">
            <GaugeChart value={data?.revenueToday ?? 0} target={dailyTarget} formatValue={money} />
            {dailyTarget > 0 && <div className="tiny muted" style={{ textAlign: "center" }}>{money(dailyTarget)}</div>}
          </div>
        </section>
        <section className="card chart-card dashboard-top-products">
          <div className="card-head"><h3>{t("dashboard.topProducts")}</h3></div>
          <div className="card-body">
            <HBarChart
              data={(data?.topProducts ?? []).map(([name, qty]) => ({ name, value: qty }))}
              formatValue={(v) => quantityFormat.format(v / 1000)}
            />
          </div>
        </section>
      </div>

      <div className="dashboard-reference-row dashboard-reference-row-equal">
        <section className="card dashboard-recent-sales">
          <div className="card-head"><h3>{t("dashboard.recentTickets")}</h3></div>
          {recentSales === null ? <TableSkeleton rows={5} /> : recentSales.length === 0 ? (
            <EmptyState icon="sales" title={t("common.emptyTitle")} text={t("common.emptyText")} />
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead><tr>
                  <th>{t("pos.ticket")}</th><th>{t("common.time")}</th><th>{t("pos.customer")}</th>
                  <th>{t("pos.payment")}</th><th className="num">{t("common.total")}</th>
                </tr></thead>
                <tbody>{recentSales.map((sale) => (
                  <tr key={sale.id}>
                    <td className="mono tiny">{sale.saleNo}</td>
                    <td className="tiny nowrap">{sale.saleDate.slice(11, 16) || "—"}</td>
                    <td>{sale.customerName ?? t("pos.walkIn")}</td>
                    <td><Badge tone="blue">{sale.paymentSummary ?? "—"}</Badge></td>
                    <td className="num"><strong>{money(sale.total)}</strong></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>
        <section className="card chart-card">
          <div className="card-head"><h3>{t("dashboard.byCategory")}</h3></div>
          <div className="card-body dashboard-pie"><PieChart data={catData} formatValue={money} /></div>
        </section>
        <section className="card chart-card">
          <div className="card-head"><h3>{t("dashboard.customerLoyalty")}</h3></div>
          <div className="card-body dashboard-donut"><DonutChart data={customerData} formatValue={(value) => quantityFormat.format(value)} /></div>
        </section>
      </div>

      <section className="card chart-card dashboard-finance-card">
        <div className="card-head"><h3>{t("dashboard.monthlyIncomeExpenses")}</h3></div>
        <div className="card-body">
          <GroupedBarChart
            data={monthlyFinances}
            firstLabel={t("reports.revenue")}
            secondLabel={t("expenses.title")}
            formatValue={money}
          />
        </div>
      </section>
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

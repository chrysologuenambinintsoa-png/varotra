import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState, OverviewMetrics, Spinner, toastError } from "@/components/ui";
import { GaugeChart, GroupedBarChart, paletteColor, PieChart, type NamedValue } from "@/components/charts";
import { api, type RevenueAnalytics } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatMoney, formatMonthLabel } from "@/services/format";

export function RevenuesModule() {
  const { t, i18n } = useTranslation();
  const session = useSession();
  const app = useApp();
  const year = new Date().getFullYear();
  const [analytics, setAnalytics] = useState<RevenueAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const money = useCallback(
    (value: number) => formatMoney(value, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    setLoading(true);
    setLoadFailed(false);
    try {
      setAnalytics(await api.revenueAnalytics(session.token, year));
    } catch (error) {
      setLoadFailed(true);
      toastError((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [session.token, year]);

  useEffect(() => { void load(); }, [load]);

  const categories: NamedValue[] = (analytics?.byCategory ?? []).map(({ name, revenue }) => ({ name, value: revenue }));
  const marginCategories = [...(analytics?.byCategory ?? [])].sort((a, b) => b.marginRate - a.marginRate);
  const grossMarginRate = analytics && analytics.revenue > 0
    ? `${new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language, { maximumFractionDigits: 1 }).format(analytics.grossProfit / analytics.revenue * 100)} %`
    : "—";

  return (
    <>
      {loading && !analytics ? <Spinner lg label={t("common.loading")} /> : loadFailed ? (
        <EmptyState
          icon="revenues"
          title={t("common.error")}
          action={<button className="btn ghost sm" onClick={() => void load()}>{t("common.refresh")}</button>}
        />
      ) : analytics && (
        <>
          <OverviewMetrics items={[
            { label: t("revenues.annualRevenue"), value: money(analytics.revenue), icon: "moneyBills", tone: "icon-green", detail: String(analytics.year) },
            { label: t("revenues.grossMargin"), value: money(analytics.grossProfit), icon: "chartPie", tone: "icon-navy", detail: grossMarginRate },
            { label: t("revenues.charges"), value: money(analytics.expenses), icon: "expenses", tone: "icon-orange" },
            { label: t("revenues.netResult"), value: money(analytics.netResult), icon: "arrowUp", tone: analytics.netResult >= 0 ? "icon-green" : "icon-red" },
          ]} />

          <div className="revenues-reference-grid">
            <section className="card chart-card">
              <div className="card-head"><h3>{t("revenues.monthlyComparison")}</h3></div>
              <div className="card-body">
                <GroupedBarChart
                  data={(analytics.monthly ?? []).map((month) => ({
                    label: formatMonthLabel(month.month, i18n.resolvedLanguage ?? i18n.language),
                    value: month.revenue,
                    secondaryValue: month.expenses,
                  }))}
                  firstLabel={t("revenues.annualRevenue")}
                  secondLabel={t("revenues.charges")}
                  formatValue={money}
                />
              </div>
            </section>
            <section className="card chart-card">
              <div className="card-head"><h3>{t("revenues.annualGoal")}</h3></div>
              <div className="card-body revenues-goal">
                <GaugeChart value={analytics.revenue} target={analytics.targetRevenue} formatValue={money} />
                <div className="tiny muted revenues-goal-note">
                  {analytics.targetRevenue > 0
                    ? t("revenues.previousYearTarget", { year: analytics.year - 1, value: money(analytics.targetRevenue) })
                    : t("revenues.noPreviousYearTarget", { year: analytics.year - 1 })}
                </div>
              </div>
            </section>
          </div>

          <div className="revenues-reference-grid revenues-category-grid">
            <section className="card chart-card">
              <div className="card-head"><h3>{t("revenues.byCategory")}</h3></div>
              <div className="card-body">
                <PieChart data={categories} formatValue={money} />
              </div>
            </section>
            <section className="card chart-card">
              <div className="card-head"><h3>{t("revenues.marginByCategory")}</h3></div>
              <div className="card-body">
                {marginCategories.length === 0 ? (
                  <div className="tiny muted revenues-empty">{t("charts.empty")}</div>
                ) : (
                  <div className="revenues-margin-list">
                    {marginCategories.map((category, index) => {
                      const rate = Math.round(category.marginRate);
                      const barWidth = Math.min(100, Math.max(0, category.marginRate));
                      return (
                        <div className="revenues-margin-row" key={category.name}>
                          <span className="revenues-margin-name">
                            <span className="revenues-margin-dot" style={{ backgroundColor: paletteColor(index) }} />
                            <span className="ellipsis">{category.name}</span>
                          </span>
                          <span className="revenues-margin-track" aria-hidden="true">
                            <span style={{ width: `${barWidth}%`, backgroundColor: paletteColor(index) }} />
                          </span>
                          <strong className="revenues-margin-rate">{rate} %</strong>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </>
  );
}

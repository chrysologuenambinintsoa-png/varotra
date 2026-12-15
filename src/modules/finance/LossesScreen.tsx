// Pertes — liste traçable des pertes (issues du module Stock : casse, péremption, vol…).
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { EmptyState, OverviewMetrics, TableSkeleton, pagesCount, toastError } from "@/components/ui";
import { BarChart, DonutChart, type NamedValue, type Point } from "@/components/charts";
import { api, type LossesPage } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, qtyMilliToString } from "@/services/format";
import { usePeriod, PeriodBar } from "@/components/period";

export function LossesModule() {
  const { t, i18n } = useTranslation();
  const session = useSession();
  const app = useApp();
  const period = usePeriod("month");
  const [rows, setRows] = useState<LossesPage | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [loadFailed, setLoadFailed] = useState(false);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    try {
      setRows(await api.lossesList({ token: session.token, from: period.from, to: period.to, page: pageNum, pageSize: 10 }));
      setLoadFailed(false);
    } catch (e) {
      setLoadFailed(true);
      toastError((e as Error).message);
    }
  }, [session.token, period.from, period.to, pageNum]);

  useEffect(() => { void load(); }, [load]);

  const total = rows?.totalAmount ?? 0;
  const pages = rows ? pagesCount(rows.total, rows.pageSize) : 1;
  const causeColors: Record<string, string> = {
    expiry: "#ef9a3c", damage: "#e5604f", theft: "#8f6fd6", inventory: "#2f86c6", other: "#78909c",
  };
  const causeBreakdown: NamedValue[] = (rows?.summary.byCause ?? []).map(([lossType, value]) => ({
    name: t(`inventory.lossTypes.${lossType}`, { defaultValue: lossType }),
    value,
    color: causeColors[lossType] ?? "#78909c",
  }));
  const weeklyValues = new Map(rows?.summary.weekly ?? []);
  const monthDays = period.preset === "month"
    ? new Date(Number(period.from.slice(0, 4)), Number(period.from.slice(5, 7)), 0).getDate()
    : 0;
  const weekCount = period.preset === "month" ? Math.ceil(monthDays / 7) : weeklyValues.size;
  const weeklySeries: Point[] = Array.from({ length: weekCount }, (_, index) => ({
    label: `S${index + 1}`,
    value: weeklyValues.get(`S${index + 1}`) ?? 0,
  }));
  const mainCause = rows?.summary.byCause.find(([, amount]) => amount > 0);
  const mainCauseShare = mainCause && total > 0 ? (mainCause[1] / total) * 100 : null;
  const lossRate = rows && rows.summary.revenueTotal > 0 ? (total / rows.summary.revenueTotal) * 100 : null;
  const formatDecimal = (value: number) => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(value);
  const targetGap = lossRate === null ? null : Math.abs(lossRate - 1.5);

  return (
    <>
      <OverviewMetrics items={[
        {
          label: period.preset === "month" ? t("losses.monthTotal") : t("losses.periodTotal"),
          value: money(total),
          icon: "losses",
          tone: "icon-red",
          detail: lossRate === null ? t("losses.noTurnover") : t("losses.ratioOfRevenue", { ratio: formatDecimal(lossRate) }),
        },
        {
          label: t("losses.itemsLost"),
          value: qtyMilliToString(rows?.summary.totalQuantityMilli ?? 0, 0),
          icon: "products",
          tone: "icon-orange",
          detail: `${rows?.total ?? 0} ${t("losses.declarations")}`,
        },
        {
          label: t("losses.mainCause"),
          value: mainCause ? t(`inventory.lossTypes.${mainCause[0]}`, { defaultValue: mainCause[0] }) : t("losses.noCause"),
          icon: "losses",
          tone: "icon-amber",
          detail: mainCauseShare === null ? "" : `${formatDecimal(mainCauseShare)} % ${t("losses.shareOfValue")}`,
        },
        {
          label: t("losses.target"),
          value: t("losses.targetValue", { target: formatDecimal(1.5) }),
          icon: "chartPie",
          tone: lossRate === null ? "icon-amber" : lossRate > 1.5 ? "icon-red" : "icon-green",
          detail: lossRate === null
            ? t("losses.noTurnover")
            : lossRate > 1.5
              ? t("losses.overTarget", { gap: formatDecimal(targetGap ?? 0) })
              : lossRate === 1.5
                ? t("losses.targetMet")
                : t("losses.underTarget", { gap: formatDecimal(targetGap ?? 0) }),
        },
      ]} />
      <PeriodBar value={period} onChange={() => setPageNum(1)} />

      <div className="losses-reference-grid">
        <section className="card">
          <div className="card-head"><h3>{t("losses.causeBreakdown")}</h3></div>
          <div className="card-body">
            {causeBreakdown.length ? <DonutChart data={causeBreakdown} formatValue={money} legendMode="percentage" /> : <EmptyState icon="losses" title={t("losses.noCause")} />}
          </div>
        </section>
        <section className="card">
          <div className="card-head"><h3>{t("losses.weeklyTrend")}</h3></div>
          <div className="card-body"><BarChart data={weeklySeries} color="#e5604f" formatValue={money} height={220} /></div>
        </section>
      </div>

      <section className="card mt-2">
        <div className="card-head"><h3>{t("losses.recentDeclarations")}</h3></div>
        <div className="table-wrap">
          {!rows ? loadFailed ? (
            <EmptyState icon="losses" title={t("common.error")} action={<button className="btn ghost sm" onClick={() => void load()}>{t("common.refresh")}</button>} />
          ) : <TableSkeleton /> : rows.items.length === 0 ? <EmptyState icon="losses" title={t("common.emptyTitle")} text={t("common.emptyText")} /> : (
            <>
              <table className="data">
                <thead><tr>
                  <th>{t("common.date")}</th><th>{t("losses.product")}</th><th className="num">{t("common.quantity")}</th>
                  <th>{t("losses.type")}</th><th className="num">{t("losses.amount")}</th>
                </tr></thead>
                <tbody>
                  {rows.items.map((r) => (
                    <tr key={r.id}>
                      <td className="tiny nowrap">{formatDate(r.lossDate)}</td>
                      <td>
                        <strong>{r.productName ?? "—"}</strong>
                        <div className="tiny muted">{[r.lossNo, r.reason, r.userName].filter(Boolean).join(" · ") || "—"}</div>
                      </td>
                      <td className="num">{r.quantity !== null ? qtyMilliToString(r.quantity, 0) : "—"}</td>
                      <td><span className={`badge loss-cause loss-cause-${r.lossType}`}>
                        {t(`inventory.lossTypes.${r.lossType}`, { defaultValue: r.lossType })}
                      </span></td>
                      <td className="num"><strong className="text-red">{money(r.totalCost > 0 ? r.totalCost : r.amount)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="table-footer">
                <span>{t("common.page", { page: rows.page, pages })}</span>
                <span className="spacer" />
                <button className="btn ghost sm" disabled={rows.page <= 1} onClick={() => setPageNum((n) => n - 1)}><FontAwesomeIcon icon={Icons.chevronLeft} /></button>
                <button className="btn ghost sm" disabled={rows.page >= pages} onClick={() => setPageNum((n) => n + 1)}><FontAwesomeIcon icon={Icons.chevronRight} /></button>
              </div>
            </>
          )}
        </div>
      </section>
    </>
  );
}

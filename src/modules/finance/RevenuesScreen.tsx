// Revenus calculés à partir des ventes terminées et des remboursements enregistrés.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, TableSkeleton, pagesCount, toastError } from "@/components/ui";
import { api, type RevenueEventsPage } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney } from "@/services/format";
import { usePeriod, PeriodBar } from "@/components/period";

export function RevenuesModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const period = usePeriod("month");
  const [rows, setRows] = useState<RevenueEventsPage | null>(null);
  const [pageNum, setPageNum] = useState(1);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    try {
      setRows(await api.revenuesList({ token: session.token, from: period.from, to: period.to, page: pageNum, pageSize: 25 }));
    } catch (e) {
      toastError((e as Error).message);
    }
  }, [session.token, period.from, period.to, pageNum]);

  useEffect(() => { void load(); }, [load]);

  const pages = rows ? pagesCount(rows.total, rows.pageSize) : 1;

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t("revenues.title")}</h1>
          <div className="subtitle">{t("revenues.note")} — {t("common.total")} : {money(rows?.totalAmount ?? 0)}</div>
        </div>
      </div>
      <PeriodBar value={period} onChange={() => setPageNum(1)} />

      <div className="table-wrap">
        {!rows ? <TableSkeleton /> : rows.items.length === 0 ? <EmptyState icon="revenues" title={t("common.emptyTitle")} text={t("common.emptyText")} /> : (
          <>
            <table className="data">
              <thead><tr><th>{t("common.date")}</th><th>{t("revenues.event")}</th><th>{t("revenues.label")}</th><th>{t("expenses.method")}</th><th className="num">{t("common.amount")}</th></tr></thead>
              <tbody>
                {rows.items.map((r) => (
                  <tr key={r.id}>
                    <td className="tiny nowrap">{formatDate(r.revenueDate)}</td>
                    <td><Badge tone={r.eventType === "sale" ? "green" : r.eventType === "return" ? "amber" : "red"}>{t(`revenues.events.${r.eventType}`)}</Badge></td>
                    <td><strong>{r.label}</strong>{r.description && <div className="tiny muted">{r.description}</div>}</td>
                    <td className="tiny">{r.methodName || "—"}</td>
                    <td className="num"><strong className={r.amount >= 0 ? "text-green" : "text-red"}>{money(r.amount)}</strong></td>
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
    </>
  );
}

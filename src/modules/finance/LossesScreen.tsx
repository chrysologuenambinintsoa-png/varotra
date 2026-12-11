// Pertes — liste traçable des pertes (issues du module Stock : casse, péremption, vol…).
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, EmptyState, TableSkeleton, pagesCount, toastError } from "@/components/ui";
import { api, type LossesPage } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney, qtyMilliToString } from "@/services/format";
import { usePeriod, PeriodBar } from "@/components/period";

export function LossesModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const period = usePeriod("month");
  const [rows, setRows] = useState<LossesPage | null>(null);
  const [pageNum, setPageNum] = useState(1);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const load = useCallback(async () => {
    if (!session.token) return;
    try {
      setRows(await api.lossesList({ token: session.token, from: period.from, to: period.to, page: pageNum, pageSize: 25 }));
    } catch (e) {
      toastError((e as Error).message);
    }
  }, [session.token, period.from, period.to, pageNum]);

  useEffect(() => { void load(); }, [load]);

  const total = rows?.totalAmount ?? 0;
  const pages = rows ? pagesCount(rows.total, rows.pageSize) : 1;

  return (
    <>
      <div className="page-header">
        <div><h1>{t("losses.title")}</h1><div className="subtitle">{t("losses.fromStock")}</div></div>
        <span className="spacer" />
        <Badge tone="red">{t("common.total")} : {money(total)}</Badge>
      </div>
      <PeriodBar value={period} onChange={() => setPageNum(1)} />

      <div className="table-wrap">
        {!rows ? <TableSkeleton /> : rows.items.length === 0 ? <EmptyState icon="losses" title={t("common.emptyTitle")} text={t("common.emptyText")} /> : (
          <>
            <table className="data">
              <thead><tr><th>{t("losses.type")}</th><th>{t("common.name")}</th><th>{t("common.date")}</th><th className="num">{t("common.quantity")}</th><th className="num">{t("losses.amount")}</th><th>{t("pos.reason")}</th><th>{t("employees.auditUser")}</th></tr></thead>
              <tbody>
                {rows.items.map((r) => (
                  <tr key={r.id}>
                    <td><Badge tone={r.lossType === "theft" ? "red" : r.lossType === "expiry" ? "amber" : "gray"}>
                      {t(`inventory.lossTypes.${r.lossType}`, { defaultValue: r.lossType })}
                    </Badge></td>
                    <td>{r.productName ?? "—"}</td>
                    <td className="tiny nowrap">{formatDate(r.lossDate)}</td>
                    <td className="num">{r.quantity !== null ? qtyMilliToString(r.quantity, 0) : "—"}</td>
                    <td className="num"><strong className="text-red">{money(r.totalCost > 0 ? r.totalCost : r.amount)}</strong></td>
                    <td className="tiny muted ellipsis" style={{ maxWidth: 200 }}>{r.reason ?? "—"}</td>
                    <td className="tiny muted">{r.userName ?? "—"}</td>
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

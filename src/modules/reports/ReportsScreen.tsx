// Centre de rapports — ventes, produits, marges, employés ; export PDF réel.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { EmptyState, TableSkeleton, toastError } from "@/components/ui";
import { BarChart, HBarChart } from "@/components/charts";
import { api } from "@/services/api";
import { useSession } from "@/stores/session";
import { useApp } from "@/stores/app";
import { formatDate, formatMoney } from "@/services/format";
import { usePeriod, PeriodBar } from "@/components/period";
import { printPdfWindow, saveText } from "@/services/printing";

type ReportKind = "sales" | "products" | "least" | "margins" | "employees";

export function ReportsModule() {
  const { t } = useTranslation();
  const session = useSession();
  const app = useApp();
  const period = usePeriod("month");
  const [kind, setKind] = useState<ReportKind>("sales");
  const [salesRows, setSalesRows] = useState<Array<{ date: string; count: number; revenue: number; cost: number; margin: number }> | null>(null);
  const [productRows, setProductRows] = useState<Array<{ name: string; qty: number; revenue: number }> | null>(null);
  const [marginRows, setMarginRows] = useState<Array<{ name: string; qty: number; revenue: number; cost: number; margin: number; rate: number }> | null>(null);
  const [employeeRows, setEmployeeRows] = useState<Array<{ name: string; sales: number; revenue: number }> | null>(null);
  const [loading, setLoading] = useState(false);

  const money = useCallback(
    (v: number) => formatMoney(v, { symbol: app.mainCurrency?.symbol ?? "Ar", decimals: app.mainCurrency?.decimals ?? 0 }),
    [app.mainCurrency],
  );

  const run = useCallback(async () => {
    if (!session.token) return;
    setLoading(true);
    try {
      if (kind === "sales") setSalesRows(await api.reportSales(session.token, period.from, period.to));
      else if (kind === "products") setProductRows(await api.reportProducts(session.token, period.from, period.to, false, 20));
      else if (kind === "least") setProductRows(await api.reportProducts(session.token, period.from, period.to, true, 20));
      else if (kind === "margins") setMarginRows(await api.reportMargins(session.token, period.from, period.to, 30));
      else setEmployeeRows(await api.reportEmployees(session.token, period.from, period.to));
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [session.token, kind, period.from, period.to]);

  useEffect(() => {
    void run();
  }, [run]);

  const pdf = async () => {
    if (!session.token) return;
    try {
      const title =
        kind === "sales" ? t("reports.salesReport")
        : kind === "products" ? t("reports.topProducts")
        : kind === "least" ? t("reports.leastProducts")
        : kind === "margins" ? t("reports.margins")
        : t("reports.employeePerformance");
      let columns: string[] = [];
      let rows: string[][] = [];
      if (kind === "sales" && salesRows) {
        columns = [t("common.date"), t("reports.salesCount"), t("reports.revenue"), t("reports.cost"), t("reports.margin")];
        rows = salesRows.map((r) => [r.date, String(r.count), String(r.revenue), String(r.cost), String(r.margin)]);
      } else if ((kind === "products" || kind === "least") && productRows) {
        columns = [t("common.name"), t("reports.qtySold"), t("reports.revenue")];
        rows = productRows.map((r) => [r.name, String(r.qty), String(r.revenue)]);
      } else if (kind === "margins" && marginRows) {
        columns = [t("common.name"), t("reports.qtySold"), t("reports.revenue"), t("reports.cost"), t("reports.margin"), t("reports.marginRate") + " %"];
        rows = marginRows.map((r) => [r.name, String(r.qty), String(r.revenue), String(r.cost), String(r.margin), String(r.rate)]);
      } else if (kind === "employees" && employeeRows) {
        columns = [t("employees.fullName"), t("reports.salesCount"), t("reports.revenue")];
        rows = employeeRows.map((r) => [r.name, String(r.sales), String(r.revenue)]);
      }
      const b64 = await api.reportPdf(session.token, title, `${period.from} → ${period.to}`, columns, rows);
      await printPdfWindow(b64, title);
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  const csvExport = async () => {
    if (!session.token) return;
    let columns: string[] = [];
    let rows: string[][] = [];
    if (kind === "sales" && salesRows) {
      columns = ["date", "ventes", "ca", "cout", "marge"];
      rows = salesRows.map((r) => [r.date, String(r.count), String(r.revenue), String(r.cost), String(r.margin)]);
    } else if ((kind === "products" || kind === "least") && productRows) {
      columns = ["nom", "qte", "ca"];
      rows = productRows.map((r) => [r.name, String(r.qty), String(r.revenue)]);
    } else if (kind === "margins" && marginRows) {
      columns = ["nom", "qte", "ca", "cout", "marge", "taux"];
      rows = marginRows.map((r) => [r.name, String(r.qty), String(r.revenue), String(r.cost), String(r.margin), String(r.rate)]);
    } else if (kind === "employees" && employeeRows) {
      columns = ["employe", "ventes", "ca"];
      rows = employeeRows.map((r) => [r.name, String(r.sales), String(r.revenue)]);
    }
    const csv = [columns.join(";"), ...rows.map((r) => r.join(";"))].join("\n");
    const path = await saveText(csv, "rapport.csv");
    if (path) void path;
  };

  const kinds: Array<[ReportKind, string]> = [
    ["sales", "reports.salesReport"],
    ["products", "reports.topProducts"],
    ["least", "reports.leastProducts"],
    ["margins", "reports.margins"],
    ["employees", "reports.employeePerformance"],
  ];

  return (
    <>
      <div className="page-header">
        <div><h1>{t("reports.title")}</h1><div className="subtitle">{t("reports.pdfNote")}</div></div>
        <span className="spacer" />
        <button className="btn ghost sm" onClick={() => void csvExport()}><FontAwesomeIcon icon={Icons.csv} /> {t("common.exportCsv")}</button>
        <button className="btn accent sm" onClick={() => void pdf()}><FontAwesomeIcon icon={Icons.pdf} /> {t("common.exportPdf")}</button>
      </div>
      <PeriodBar value={period} onChange={() => void run()} />
      <div className="tabs">
        {kinds.map(([key, label]) => (
          <button key={key} className={`tab ${kind === key ? "active" : ""}`} onClick={() => setKind(key)}>{t(label)}</button>
        ))}
      </div>

      {loading ? <TableSkeleton rows={8} /> : (
        <>
          {kind === "sales" && (
            salesRows && salesRows.length > 0 ? (
              <>
                <div className="card chart-card mb-2">
                  <div className="card-head"><h3>{t("reports.revenue")}</h3></div>
                  <div className="card-body">
                    <BarChart data={salesRows.map((r) => ({ label: r.date.slice(8), value: r.revenue }))} formatValue={money} />
                  </div>
                </div>
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>{t("common.date")}</th><th className="num">{t("reports.salesCount")}</th><th className="num">{t("reports.revenue")}</th><th className="num">{t("reports.cost")}</th><th className="num">{t("reports.margin")}</th></tr></thead>
                    <tbody>
                      {salesRows.map((r) => (
                        <tr key={r.date}>
                          <td className="tiny nowrap">{formatDate(r.date)}</td>
                          <td className="num">{r.count}</td>
                          <td className="num"><strong>{money(r.revenue)}</strong></td>
                          <td className="num">{money(r.cost)}</td>
                          <td className="num text-green">{money(r.margin)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : <EmptyState icon="reports" title={t("common.emptyTitle")} text={t("charts.empty")} />
          )}

          {(kind === "products" || kind === "least") && (
            productRows && productRows.length > 0 ? (
              <>
                <div className="card chart-card mb-2">
                  <div className="card-head"><h3>{t("reports.qtySold")}</h3></div>
                  <div className="card-body">
                    <HBarChart data={productRows.map((r) => ({ name: r.name, value: r.qty }))} formatValue={(v) => String(v)} />
                  </div>
                </div>
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>{t("common.name")}</th><th className="num">{t("reports.qtySold")}</th><th className="num">{t("reports.revenue")}</th></tr></thead>
                    <tbody>
                      {productRows.map((r, i) => (
                        <tr key={i}>
                          <td>{r.name}</td>
                          <td className="num">{r.qty}</td>
                          <td className="num"><strong>{money(r.revenue)}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : <EmptyState icon="reports" title={t("common.emptyTitle")} text={t("charts.empty")} />
          )}

          {kind === "margins" && (
            marginRows && marginRows.length > 0 ? (
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>{t("common.name")}</th><th className="num">{t("reports.qtySold")}</th><th className="num">{t("reports.revenue")}</th><th className="num">{t("reports.cost")}</th><th className="num">{t("reports.margin")}</th><th className="num">{t("reports.marginRate")}</th></tr></thead>
                  <tbody>
                    {marginRows.map((r, i) => (
                      <tr key={i}>
                        <td>{r.name}</td>
                        <td className="num">{r.qty}</td>
                        <td className="num">{money(r.revenue)}</td>
                        <td className="num">{money(r.cost)}</td>
                        <td className="num text-green"><strong>{money(r.margin)}</strong></td>
                        <td className="num">{r.rate.toFixed(1)} %</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState icon="reports" title={t("common.emptyTitle")} text={t("charts.empty")} />
          )}

          {kind === "employees" && (
            employeeRows && employeeRows.length > 0 ? (
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>{t("employees.fullName")}</th><th className="num">{t("reports.salesCount")}</th><th className="num">{t("reports.revenue")}</th></tr></thead>
                  <tbody>
                    {employeeRows.map((r, i) => (
                      <tr key={i}>
                        <td>{r.name}</td>
                        <td className="num">{r.sales}</td>
                        <td className="num"><strong>{money(r.revenue)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState icon="reports" title={t("common.emptyTitle")} text={t("charts.empty")} />
          )}
        </>
      )}
    </>
  );
}

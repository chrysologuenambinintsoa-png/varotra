import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Select } from "@/components/Select";
import { Icons, type IconName } from "@/components/icons";
import { BarChart } from "@/components/charts";
import { EmptyState, toastError, toastSuccess } from "@/components/ui";
import { usePeriod } from "@/components/period";
import { api } from "@/services/api";
import { formatDate, formatMoney, qtyMilliToString, type PeriodPreset } from "@/services/format";
import { savePdf, saveText } from "@/services/printing";
import { useApp } from "@/stores/app";
import { useSession } from "@/stores/session";

type ReportKind =
  | "sales"
  | "stock"
  | "margins"
  | "receivables"
  | "payables"
  | "losses"
  | "products"
  | "least"
  | "employees";

type ReportCard = {
  kind: ReportKind;
  title: string;
  description: string;
  icon: IconName;
  color: string;
};

type GeneratedReport = {
  kind: ReportKind;
  title: string;
  range: string;
  note?: string;
  columns: string[];
  rows: string[][];
};

type MonthlyPoint = { label: string; value: number };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function escapeCsv(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export function ReportsModule() {
  const { t, i18n } = useTranslation();
  const session = useSession();
  const app = useApp();
  const period = usePeriod("year");
  const [busy, setBusy] = useState<{ kind: ReportKind; action: "generate" | "export" } | null>(null);
  const [preview, setPreview] = useState<GeneratedReport | null>(null);
  const [monthlySales, setMonthlySales] = useState<MonthlyPoint[]>([]);

  const money = useCallback(
    (value: number) => formatMoney(value, {
      symbol: app.mainCurrency?.symbol ?? "Ar",
      decimals: app.mainCurrency?.decimals ?? 0,
    }),
    [app.mainCurrency],
  );

  const range = `${period.from} → ${period.to}`;
  const snapshot = t("reports.snapshot");

  const cards: ReportCard[] = [
    { kind: "sales", title: t("reports.salesReport"), description: t("reports.salesDescription"), icon: "reportSales", color: "#3289c7" },
    { kind: "stock", title: t("reports.stockReport"), description: t("reports.stockDescription"), icon: "reportStock", color: "#ef8b2c" },
    { kind: "margins", title: t("reports.margins"), description: t("reports.marginsDescription"), icon: "reportMargins", color: "#df6496" },
    { kind: "receivables", title: t("reports.customerDebts"), description: t("reports.customerDebtsDescription"), icon: "customers", color: "#2ca68f" },
    { kind: "payables", title: t("reports.supplierDebts"), description: t("reports.supplierDebtsDescription"), icon: "suppliers", color: "#8065bb" },
    { kind: "losses", title: t("reports.lossReport"), description: t("reports.lossesDescription"), icon: "losses", color: "#a87b4d" },
  ];

  const additionalCards: ReportCard[] = [
    { kind: "products", title: t("reports.topProducts"), description: t("reports.topProductsDescription"), icon: "products", color: "#3289c7" },
    { kind: "least", title: t("reports.leastProducts"), description: t("reports.leastProductsDescription"), icon: "products", color: "#ef8b2c" },
    { kind: "employees", title: t("reports.employeePerformance"), description: t("reports.employeesDescription"), icon: "users", color: "#8065bb" },
  ];

  const chartYear = /^\d{4}$/.test(period.to.slice(0, 4))
    ? Number(period.to.slice(0, 4))
    : new Date().getFullYear();

  useEffect(() => {
    if (!session.token) return;
    let active = true;
    const from = `${chartYear}-01-01`;
    const to = `${chartYear}-12-31`;
    void api.reportSales(session.token, from, to)
      .then((rows) => {
        if (!active) return;
        const totals = new Map<string, number>();
        rows.forEach((row) => {
          const month = row.date.slice(5, 7);
          totals.set(month, (totals.get(month) ?? 0) + row.revenue);
        });
        const language = i18n.resolvedLanguage ?? i18n.language;
        setMonthlySales(Array.from({ length: 12 }, (_, index) => {
          const month = String(index + 1).padStart(2, "0");
          return {
            label: new Intl.DateTimeFormat(language, { month: "short" }).format(new Date(chartYear, index, 1)),
            value: totals.get(month) ?? 0,
          };
        }));
      })
      .catch((error: unknown) => {
        if (active) toastError(errorText(error));
      });
    return () => { active = false; };
  }, [session.token, chartYear, i18n.language, i18n.resolvedLanguage]);

  const buildReport = useCallback(async (kind: ReportKind): Promise<GeneratedReport> => {
    if (!session.token) throw new Error(t("errors.NO_SESSION"));
    const interval = range;
    if (kind === "sales") {
      const [daily, payments] = await Promise.all([
        api.reportSales(session.token, period.from, period.to),
        api.reportPaymentMethods(session.token, period.from, period.to),
      ]);
      const ticketCount = daily.reduce((total, row) => total + row.count, 0);
      const revenue = daily.reduce((total, row) => total + row.revenue, 0);
      const paymentSummary = payments.length
        ? payments.map((payment) => `${payment.method}: ${money(payment.amount)}`).join(" · ")
        : t("charts.empty");
      return {
        kind,
        title: t("reports.salesReport"),
        range: interval,
        note: `${t("reports.averageBasket")}: ${money(ticketCount ? revenue / ticketCount : 0)} · ${t("reports.paymentSummary")}: ${paymentSummary}`,
        columns: [t("common.date"), t("reports.salesCount"), t("reports.revenue"), t("reports.cost"), t("reports.margin")],
        rows: daily.map((row) => [
          formatDate(row.date),
          String(row.count),
          money(row.revenue),
          money(row.cost),
          money(row.profit),
        ]),
      };
    }

    if (kind === "stock") {
      const data = await api.reportStock(session.token);
      const truncated = data.total > data.items.length;
      return {
        kind,
        title: t("reports.stockReport"),
        range: snapshot,
        note: `${t("reports.stockValue")}: ${money(data.valuation.totalValue)} · ${t("reports.stockQuantity")}: ${qtyMilliToString(data.valuation.totalQuantity, 0)} · ${t("products.title")}: ${data.valuation.productCount}${truncated ? ` · ${t("reports.reportTruncated", { shown: data.items.length, total: data.total })}` : ""}`,
        columns: [t("common.name"), t("products.category"), t("reports.stockQuantity"), t("reports.minimumStock"), t("reports.stockValue")],
        rows: data.items.map((row) => [
          row.productName,
          row.categoryName ?? "—",
          qtyMilliToString(row.quantity, 0),
          qtyMilliToString(row.minStock, 0),
          money(row.stockValue),
        ]),
      };
    }

    if (kind === "margins") {
      const rows = await api.reportMargins(session.token, period.from, period.to, 100);
      return {
        kind,
        title: t("reports.margins"),
        range: interval,
        columns: [t("common.name"), t("reports.revenue"), t("reports.cost"), t("reports.margin"), t("reports.marginRate")],
        rows: rows.map((row) => [
          row.product,
          money(row.revenueHt),
          money(row.cost),
          money(row.margin),
          `${row.marginPctScaled} %`,
        ]),
      };
    }

    if (kind === "receivables") {
      const rows = await api.reportCustomerDebts(session.token);
      const total = rows.reduce((sum, row) => sum + row.balance, 0);
      return {
        kind,
        title: t("reports.customerDebts"),
        range: snapshot,
        note: `${rows.length} · ${t("common.total")}: ${money(total)}`,
        columns: [t("common.name"), t("customers.phone"), t("reports.amount"), t("reports.creditLimit")],
        rows: rows.map((row) => [row.name, row.phone ?? "—", money(row.balance), money(row.creditLimit)]),
      };
    }

    if (kind === "payables") {
      const rows = await api.reportSupplierDebts(session.token);
      const total = rows.reduce((sum, row) => sum + row.balance, 0);
      return {
        kind,
        title: t("reports.supplierDebts"),
        range: snapshot,
        note: `${rows.length} · ${t("common.total")}: ${money(total)}`,
        columns: [t("common.name"), t("reports.amount"), t("reports.creditDays")],
        rows: rows.map((row) => [row.name, money(row.balance), String(row.creditDays)]),
      };
    }

    if (kind === "losses") {
      const data = await api.reportLosses(session.token, period.from, period.to);
      return {
        kind,
        title: t("reports.lossReport"),
        range: interval,
        note: `${data.total} · ${money(data.totalAmount)}`,
        columns: [t("reports.lossCause"), t("reports.amount")],
        rows: data.summary.byCause.map(([cause, amount]) => [cause, money(amount)]),
      };
    }

    if (kind === "products" || kind === "least") {
      const products = await api.reportProducts(session.token, period.from, period.to, kind === "least", 30);
      return {
        kind,
        title: t(kind === "products" ? "reports.topProducts" : "reports.leastProducts"),
        range: interval,
        columns: [t("common.name"), t("reports.qtySold"), t("reports.revenue"), t("reports.cost"), t("reports.margin")],
        rows: products.map((row) => [
          row.product,
          qtyMilliToString(row.quantity, 0),
          money(row.revenue),
          money(row.cost),
          money(row.margin),
        ]),
      };
    }

    const employees = await api.reportEmployees(session.token, period.from, period.to);
    return {
      kind,
      title: t("reports.employeePerformance"),
      range: interval,
      columns: [t("employees.fullName"), t("reports.salesCount"), t("reports.revenue"), t("reports.averageBasket")],
      rows: employees.map((row) => [
        row.employee,
        String(row.salesCount),
        money(row.revenue),
        money(row.avgBasket),
      ]),
    };
  }, [session.token, period.from, period.to, range, snapshot, money, t]);

  const generate = async (kind: ReportKind) => {
    setBusy({ kind, action: "generate" });
    try {
      setPreview(await buildReport(kind));
      toastSuccess(t("reports.reportGenerated"));
    } catch (error) {
      toastError(errorText(error));
    } finally {
      setBusy(null);
    }
  };

  const exportPdf = async (kind: ReportKind) => {
    if (!session.token) return;
    setBusy({ kind, action: "export" });
    try {
      const report = await buildReport(kind);
      setPreview(report);
      const pdf = await api.reportPdf(session.token, report.title, `${report.range}${report.note ? ` · ${report.note}` : ""}`, report.columns, report.rows);
      const path = await savePdf(pdf, `rapport-${kind}.pdf`);
      if (path) toastSuccess(t("common.savedOk"));
    } catch (error) {
      toastError(errorText(error));
    } finally {
      setBusy(null);
    }
  };

  const exportCsv = async () => {
    if (!preview) return;
    try {
      const header = `${preview.title} — ${preview.range}${preview.note ? ` — ${preview.note}` : ""}`;
      const content = [
        escapeCsv(header),
        preview.columns.map(escapeCsv).join(";"),
        ...preview.rows.map((row) => row.map(escapeCsv).join(";")),
      ].join("\r\n");
      const path = await saveText(content, `rapport-${preview.kind}.csv`);
      if (path) toastSuccess(t("common.savedOk"));
    } catch (error) {
      toastError(errorText(error));
    }
  };

  const renderCard = (card: ReportCard) => {
    const isBusy = busy?.kind === card.kind;
    return (
      <article className="reports-card" key={card.kind}>
        <div className="reports-card-content">
          <span className="reports-card-icon" style={{ backgroundColor: card.color }}>
            <FontAwesomeIcon icon={Icons[card.icon]} />
          </span>
          <div className="reports-card-copy">
            <h2>{card.title}</h2>
            <p>{card.description}</p>
          </div>
        </div>
        <div className="reports-card-actions">
          <button className="btn accent sm" disabled={busy !== null} onClick={() => void generate(card.kind)}>
            <FontAwesomeIcon icon={Icons.reports} />
            {isBusy && busy?.action === "generate" ? t("reports.generating") : t("reports.generate")}
          </button>
          <button className="btn ghost sm" disabled={busy !== null} onClick={() => void exportPdf(card.kind)}>
            <FontAwesomeIcon icon={Icons.pdf} />
            {isBusy && busy?.action === "export" ? t("reports.exporting") : t("reports.export")}
          </button>
        </div>
      </article>
    );
  };

  const periodOptions: Array<[PeriodPreset, string]> = [
    ["today", t("common.today")],
    ["yesterday", t("common.yesterday")],
    ["week", t("common.thisWeek")],
    ["month", t("common.thisMonth")],
    ["year", t("common.thisYear")],
    ["custom", t("common.customPeriod")],
  ];

  const onPeriodChange = (preset: PeriodPreset) => {
    period.apply(preset);
    setPreview(null);
  };

  return (
    <div className="reports-screen">
      <div className="reports-toolbar">
        <span className="reports-period-label">{t("reports.period")}</span>
        <Select
          className="reports-period-select"
          value={period.preset}
          aria-label={t("reports.period")}
          onChange={(event) => onPeriodChange(event.target.value as PeriodPreset)}
        >
          {periodOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
        {period.preset === "custom" && (
          <div className="reports-date-range">
            <input
              className="input"
              type="date"
              value={period.from}
              aria-label={t("common.from")}
              onChange={(event) => {
                period.apply("custom", event.target.value, period.to);
                setPreview(null);
              }}
            />
            <span className="muted">→</span>
            <input
              className="input"
              type="date"
              value={period.to}
              aria-label={t("common.to")}
              onChange={(event) => {
                period.apply("custom", period.from, event.target.value);
                setPreview(null);
              }}
            />
          </div>
        )}
      </div>

      <div className="reports-grid">
        {cards.map(renderCard)}
      </div>

      <section className="card reports-monthly-chart">
        <div className="card-head">
          <h2>{t("reports.monthlySales")}</h2>
          <span className="muted">{chartYear}</span>
        </div>
        <div className="card-body">
          <BarChart data={monthlySales} formatValue={money} color="#3289c7" />
        </div>
      </section>

      <details className="reports-additional">
        <summary>{t("reports.additionalReports")}</summary>
        <div className="reports-grid reports-grid-additional">
          {additionalCards.map(renderCard)}
        </div>
      </details>

      {preview && (
        <section className="card reports-preview">
          <div className="card-head reports-preview-head">
            <div>
              <h2>{preview.title}</h2>
              <p>{preview.range}{preview.note ? ` · ${preview.note}` : ""}</p>
            </div>
            <button className="btn ghost sm" onClick={() => void exportCsv()}>
              <FontAwesomeIcon icon={Icons.csv} /> {t("common.exportCsv")}
            </button>
          </div>
          {preview.rows.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>{preview.columns.map((column, index) => <th key={`${column}-${index}`}>{column}</th>)}</tr>
                </thead>
                <tbody>
                  {preview.rows.map((row, rowIndex) => (
                    <tr key={`${preview.kind}-${rowIndex}`}>
                      {row.map((cell, cellIndex) => <td key={`${rowIndex}-${cellIndex}`}>{cell}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="reports-empty">
              <EmptyState icon="reports" title={t("common.emptyTitle")} text={t("charts.empty")} />
            </div>
          )}
        </section>
      )}
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type MonthlyPoint = {
  mes: number;
  evaluaciones: number;
  medidaBRS: number | null;
  kpiExamen: number | null;
};

type KpiResponse = {
  years: number[];
  selectedYear: number | null;
  summary: {
    evaluaciones: number;
    medidaBRS: number | null;
    kpiExamen: number | null;
  };
  monthly: MonthlyPoint[];
  formula?: string;
  measure?: string;
  notice?: string;
  error?: string;
};

const MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];

async function fetchKpi(year?: number): Promise<KpiResponse> {
  const query = year ? "?anio=" + encodeURIComponent(String(year)) : "";
  const response = await fetch("/api/reports/kpi-examen" + query, { cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "No se pudo cargar el KPI.");
  return result as KpiResponse;
}

function formatNumber(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("es-PE", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export default function KpiExamenWorkspace() {
  const [data, setData] = useState<KpiResponse | null>(null);
  const [selectedYear, setSelectedYear] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetchKpi()
      .then((result) => {
        if (!active) return;
        setData(result);
        setSelectedYear(result.selectedYear === null ? "" : String(result.selectedYear));
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Error al cargar el indicador.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function changeYear(value: string) {
    setSelectedYear(value);
    if (!value) return;
    setRefreshing(true);
    setError("");
    try {
      const result = await fetchKpi(Number(value));
      setData(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo cambiar el año.");
    } finally {
      setRefreshing(false);
    }
  }

  const chartData = useMemo(() => (data?.monthly ?? []).map((row) => ({
    ...row,
    mesNombre: MONTHS[row.mes - 1] ?? String(row.mes),
    kpiPorcentaje: row.kpiExamen === null ? null : row.kpiExamen * 100,
  })), [data]);

  if (loading) {
    return <p className="text-sm text-muted">Cargando KPI_examen desde Azure SQL...</p>;
  }

  const summary = data?.summary;
  const kpiPercent = summary?.kpiExamen === null || summary?.kpiExamen === undefined
    ? null
    : summary.kpiExamen * 100;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="font-semibold">Filtro de año</h2>
            <p className="mt-1 text-xs text-muted">Selecciona el año de las evaluaciones BRS-6 que deseas analizar.</p>
          </div>
          <div className="w-full sm:w-56">
            <label htmlFor="kpi-examen-year" className="mb-1.5 block text-xs font-medium text-muted">Año</label>
            <select
              id="kpi-examen-year"
              value={selectedYear}
              onChange={(event) => void changeYear(event.target.value)}
              disabled={refreshing || !data?.years.length}
              className="w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm"
            >
              {(data?.years ?? []).map((year) => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
          </div>
        </div>
        {refreshing && <p className="mt-3 text-xs text-muted">Actualizando el año seleccionado...</p>}
        {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {data?.notice && <p className="mt-4 rounded-xl bg-canvas p-3 text-sm text-muted">{data.notice}</p>}
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-brand-100 bg-white p-5 shadow-soft">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Indicador solicitado</p>
          <h2 className="mt-2 text-lg font-semibold">KPI_examen</h2>
          <p className="mt-4 text-4xl font-bold tracking-tight text-brand-700">
            {kpiPercent === null ? "—" : formatNumber(kpiPercent, 1) + "%"}
          </p>
          <p className="mt-2 text-xs text-muted">Fórmula aplicada: Medida / Medida × 1.1</p>
          <p className="mt-1 text-xs text-muted">Año: {data?.selectedYear ?? "Sin datos"}</p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-5 shadow-soft">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Medida base</p>
          <h2 className="mt-2 text-lg font-semibold">Promedio BRS-6</h2>
          <p className="mt-4 text-4xl font-bold tracking-tight text-ink">
            {formatNumber(summary?.medidaBRS ?? null)} <span className="text-base font-medium text-muted">/ 5</span>
          </p>
          <p className="mt-2 text-xs text-muted">{summary?.evaluaciones ?? 0} evaluaciones incluidas en el año.</p>
          <p className="mt-1 text-xs text-muted">Fuente: DataMart de ResiliaUNT · BRS-6.</p>
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Tendencia mensual</p>
            <h2 className="mt-1 text-lg font-semibold">Evolución de KPI_examen</h2>
            <p className="mt-1 text-xs text-muted">Resultado mensual de la fórmula solicitada, filtrado por el año seleccionado.</p>
          </div>
          <span className="rounded-full bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700">
            {data?.selectedYear ?? "—"}
          </span>
        </div>

        <div className="h-72">
          {chartData.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 12, right: 18, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="mesNombre" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 120]} tickFormatter={(value) => value + "%"} tick={{ fontSize: 11 }} />
                <Tooltip
                  formatter={(value) => [formatNumber(Number(value), 1) + "%", "KPI_examen"]}
                  labelFormatter={(label) => String(label)}
                />
                <Line
                  type="monotone"
                  dataKey="kpiPorcentaje"
                  name="KPI_examen"
                  stroke="#397D79"
                  strokeWidth={3}
                  dot={{ r: 4, fill: "#397D79" }}
                  activeDot={{ r: 6 }}
                  connectNulls={false}
                />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center rounded-xl bg-canvas text-sm text-muted">
              No hay evaluaciones BRS-6 para graficar en este año.
            </div>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
        <div className="mb-4">
          <h2 className="font-semibold">Detalle mensual</h2>
          <p className="mt-1 text-xs text-muted">Medida base, cantidad de evaluaciones y resultado del KPI por mes.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th className="px-3 py-3 font-medium">Mes</th>
                <th className="px-3 py-3 text-right font-medium">Evaluaciones</th>
                <th className="px-3 py-3 text-right font-medium">BRS-6 promedio</th>
                <th className="px-3 py-3 text-right font-medium">KPI_examen</th>
              </tr>
            </thead>
            <tbody>
              {chartData.map((row) => (
                <tr key={row.mes} className="border-b border-line/70 last:border-0">
                  <td className="px-3 py-3 font-medium">{row.mesNombre}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{row.evaluaciones}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatNumber(row.medidaBRS)}</td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums">
                    {row.kpiExamen === null ? "—" : formatNumber(row.kpiExamen * 100, 1) + "%"}
                  </td>
                </tr>
              ))}
              {!chartData.length && (
                <tr>
                  <td colSpan={4} className="px-3 py-8 text-center text-muted">No hay datos disponibles para este año.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <aside className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-950">
        <strong>Nota de interpretación:</strong> la fórmula del examen utiliza la misma medida en el numerador y el denominador. Por ello, en cada mes con evaluaciones el resultado es 1.10 (110%) y la línea de tendencia es constante. La medida BRS-6 original se muestra por separado para conservar su escala de 1 a 5.
      </aside>
    </div>
  );
}

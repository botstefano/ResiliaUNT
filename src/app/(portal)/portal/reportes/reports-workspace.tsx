"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import MetricCard from "@/components/metric-card";
import IndicatorStatusBadge from "@/components/indicator-status-badge";
import { indicatorStatus, lowerIsBetterPercentage, scaleToPercentage, targetAttainmentPercentage } from "@/lib/analytics/kpi";

type MonthlyR1 = {
  mes: string;
  brsPromedio: number | null;
  evaluacionesBRS: number;
  intrusivosPromedio: number | null;
  evaluacionesIntrusivos: number;
  sesionesRealizadas: number;
};
type HabitRow = {
  mes: string;
  habito: string;
  intensidad: string;
  diasRegistrados: number;
  estudiantes: number;
};
type Association = {
  habito: string;
  intensidad: string;
  estudiantesEmparejados: number;
  diasRegistradosPromedio: number | null;
  intrusivosPromedio: number | null;
  correlacionPearson: number | null;
  interpretacion: string;
};
type GoalRow = {
  mes: string;
  categoria: string;
  cumplidas: number;
  pendientes: number;
  porcentaje: number | null;
};
type SupportRow = {
  mes: string;
  nivel: string;
  registros: number;
  estudiantes: number;
  interaccionesPromedio: number | null;
};
type GrowthRow = {
  mes: string;
  codigoInstrumento: string;
  version: string;
  evaluaciones: number;
  promedio: number | null;
};
type ReportData = {
  filters: { desde: string; hasta: string; ciclo: number | null; turno: string | null };
  options: { ciclos: number[]; turnos: string[] };
  summary?: {
    evaluacionesBRS: number;
    promedioBRS: number | null;
    promedioIntrusivos7Dias: number | null;
    porcentajeMetas: number | null;
    interaccionesSocialesPromedio: number | null;
    promedioPTGI21: number | null;
  };
  r1: { monthly: MonthlyR1[]; sessions: Array<{ mes: string; sesionesRealizadas: number }>; note: string };
  r2: { habits: HabitRow[]; associations: Association[]; note: string };
  r3: { goals: GoalRow[]; support: SupportRow[] };
  r4: { growth: GrowthRow[]; note: string };
  generatedAt: string;
  notice?: string;
};

async function fetchReports(query: string): Promise<ReportData> {
  const response = await fetch("/api/reports/analytics" + (query ? "?" + query : ""), {
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "No se pudieron cargar los reportes.");
  return result as ReportData;
}

function formatNumber(value: number | null | undefined, digits = 2) {
  return value === null || value === undefined
    ? "—"
    : value.toLocaleString("es-PE", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function formatPercent(value: number | null | undefined) {
  return value === null || value === undefined ? "—" : formatNumber(value, 1) + "%";
}

function monthLabel(value: string) {
  const [year, month] = value.split("-");
  return month + "/" + year.slice(2);
}

function exportCsv(data: ReportData) {
  const rows: string[][] = [
    ["Reporte", "Periodo", "Categoria / Serie", "Valor", "Detalle"],
    ...data.r1.monthly.flatMap((row) => [
      ["R1", row.mes, "BRS promedio", row.brsPromedio === null ? "" : String(row.brsPromedio), "n=" + row.evaluacionesBRS],
      ["R1", row.mes, "Intrusivos promedio diario (7 días)", row.intrusivosPromedio === null ? "" : String(row.intrusivosPromedio), "n=" + row.evaluacionesIntrusivos],
    ]),
    ...data.r1.sessions.map((row) => ["R1", row.mes, "Sesiones realizadas", String(row.sesionesRealizadas), "Hecho de sesiones independiente"]),
    ...data.r2.habits.map((row) => ["R2", row.mes, row.habito + " · " + row.intensidad, String(row.diasRegistrados), "Estudiantes=" + row.estudiantes]),
    ...data.r3.goals.map((row) => ["R3", row.mes, row.categoria, String(row.porcentaje ?? ""), "Cumplidas=" + row.cumplidas + "; pendientes=" + row.pendientes]),
    ...data.r3.support.map((row) => ["R3", row.mes, "Red de apoyo · " + row.nivel, String(row.interaccionesPromedio ?? ""), "Registros=" + row.registros]),
    ...data.r4.growth.map((row) => ["R4", row.mes, row.version, String(row.promedio ?? ""), "Instrumento=" + row.codigoInstrumento + "; n=" + row.evaluaciones]),
  ];
  const csv = rows.map((row) => row.map((cell) => '"' + cell.replace(/"/g, '""') + '"').join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = "ResiliaUNT_Reportes_R1-R4.csv";
  anchor.click();
  URL.revokeObjectURL(href);
}

export default function ReportsWorkspace() {
  const [data, setData] = useState<ReportData | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [cycle, setCycle] = useState("");
  const [shift, setShift] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetchReports("").then((result) => {
      if (!active) return;
      setData(result);
      setFrom(result.filters.desde);
      setTo(result.filters.hasta);
      setCycle(result.filters.ciclo === null ? "" : String(result.filters.ciclo));
      setShift(result.filters.turno ?? "");
    }).catch((err) => {
      if (active) setError(err instanceof Error ? err.message : "Error al cargar reportes.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const habitSummary = useMemo(() => {
    const grouped = new Map<string, { habito: string; dias: number; estudiantes: number; intensidades: Set<string> }>();
    for (const row of data?.r2.habits ?? []) {
      const item = grouped.get(row.habito) ?? {
        habito: row.habito, dias: 0, estudiantes: 0, intensidades: new Set<string>(),
      };
      item.dias += row.diasRegistrados;
      item.estudiantes = Math.max(item.estudiantes, row.estudiantes);
      item.intensidades.add(row.intensidad);
      grouped.set(row.habito, item);
    }
    return [...grouped.values()].sort((a, b) => b.dias - a.dias).map((item) => ({
      ...item,
      intensidad: [...item.intensidades].join(", "),
    }));
  }, [data]);

  const goalsChart = useMemo(() => (data?.r3.goals ?? []).map((row) => ({
    etiqueta: monthLabel(row.mes) + " · " + row.categoria,
    cumplidas: row.cumplidas,
    pendientes: row.pendientes,
    cumplimientoPct: row.porcentaje,
    pendientePct: row.porcentaje === null ? null : 100 - row.porcentaje,
    porcentaje: row.porcentaje,
  })), [data]);

  const brsChart = useMemo(() => (data?.r1.monthly ?? []).map((row) => ({
    ...row,
    porcentaje: scaleToPercentage(row.brsPromedio, 1, 5),
  })), [data]);

  const intrusiveChart = useMemo(() => (data?.r1.monthly ?? []).map((row) => ({
    ...row,
    porcentaje: lowerIsBetterPercentage(row.intrusivosPromedio, 5),
  })), [data]);

  const supportChart = useMemo(() => (data?.r3.support ?? []).map((row) => ({
    etiqueta: monthLabel(row.mes) + " · " + row.nivel,
    registros: row.registros,
    interacciones: row.interaccionesPromedio,
    porcentaje: targetAttainmentPercentage(row.interaccionesPromedio, 5),
  })), [data]);

  const growthChart = useMemo(() => (data?.r4.growth ?? []).map((row) => ({
    etiqueta: monthLabel(row.mes) + " · " + row.version,
    promedio: row.promedio,
    porcentaje: scaleToPercentage(row.promedio, 0, 105),
    evaluaciones: row.evaluaciones,
  })), [data]);

  async function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRefreshing(true);
    setError("");
    try {
      const params = new URLSearchParams({ desde: from, hasta: to });
      if (cycle) params.set("ciclo", cycle);
      if (shift) params.set("turno", shift);
      const result = await fetchReports(params.toString());
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron aplicar los filtros.");
    } finally {
      setRefreshing(false);
    }
  }

  if (loading) return <p className="text-sm text-muted">Cargando reportes dimensionales...</p>;

  const goalDoneTotal = (data?.r3.goals ?? []).reduce((sum, row) => sum + row.cumplidas, 0);
  const goalPendingTotal = (data?.r3.goals ?? []).reduce((sum, row) => sum + row.pendientes, 0);
  const ptgiCount = (data?.r4.growth ?? []).reduce((sum, row) => sum + row.evaluaciones, 0);
  const resiliencePct = scaleToPercentage(data?.summary?.promedioBRS ?? null, 1, 5);
  const intrusivePct = lowerIsBetterPercentage(data?.summary?.promedioIntrusivos7Dias ?? null, 5);
  const goalsPct = data?.summary?.porcentajeMetas ?? null;
  const supportPct = targetAttainmentPercentage(data?.summary?.interaccionesSocialesPromedio ?? null, 5);
  const ptgiPct = scaleToPercentage(data?.summary?.promedioPTGI21 ?? null, 0, 105);

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
        <div className="mb-4">
          <h2 className="font-semibold">Filtros de consulta</h2>
          <p className="mt-1 text-xs text-muted">Los resultados respetan la cartera autorizada del perfil profesional.</p>
        </div>
        <form onSubmit={applyFilters} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <div>
            <label htmlFor="reportFrom" className="mb-1.5 block text-xs font-medium text-muted">Desde</label>
            <input id="reportFrom" type="date" value={from} onChange={(event) => setFrom(event.target.value)}
              required className="w-full rounded-xl border border-line px-3 py-2.5 text-sm" />
          </div>
          <div>
            <label htmlFor="reportTo" className="mb-1.5 block text-xs font-medium text-muted">Hasta</label>
            <input id="reportTo" type="date" value={to} onChange={(event) => setTo(event.target.value)}
              required className="w-full rounded-xl border border-line px-3 py-2.5 text-sm" />
          </div>
          <div>
            <label htmlFor="reportCycle" className="mb-1.5 block text-xs font-medium text-muted">Ciclo</label>
            <select id="reportCycle" value={cycle} onChange={(event) => setCycle(event.target.value)}
              className="w-full rounded-xl border border-line px-3 py-2.5 text-sm">
              <option value="">Todos los ciclos</option>
              {(data?.options.ciclos ?? []).map((item) => <option key={item} value={item}>Ciclo {item}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="reportShift" className="mb-1.5 block text-xs font-medium text-muted">Turno</label>
            <select id="reportShift" value={shift} onChange={(event) => setShift(event.target.value)}
              className="w-full rounded-xl border border-line px-3 py-2.5 text-sm">
              <option value="">Todos los turnos</option>
              {(data?.options.turnos ?? []).map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
          <div className="flex items-end">
            <button type="submit" disabled={refreshing}
              className="w-full rounded-xl bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
              {refreshing ? "Actualizando..." : "Aplicar filtros"}
            </button>
          </div>
        </form>
        {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {data?.notice && <p className="mt-4 rounded-xl bg-canvas p-3 text-sm text-muted">{data.notice}</p>}
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard status={indicatorStatus(resiliencePct, "resilience")} label="Resiliencia · equivalencia porcentual" value={formatPercent(resiliencePct)} note={"BRS original: " + formatNumber(data?.summary?.promedioBRS) + " / 5 · " + (data?.summary?.evaluacionesBRS ?? 0) + " evaluaciones"} />
        <MetricCard status={indicatorStatus(intrusivePct, "operational")} label="Índice favorable · intrusivos" value={formatPercent(intrusivePct)} note={"Valor original: " + formatNumber(data?.summary?.promedioIntrusivos7Dias) + " · referencia de 7 días · umbral operativo superior: 5"} accent="bg-amber-500" />
        <MetricCard status={indicatorStatus(goalsPct, "operational")} label="Cumplimiento de metas" value={formatPercent(goalsPct)} note={"Porcentaje real · " + goalDoneTotal + " cumplidas / " + (goalDoneTotal + goalPendingTotal) + " registradas"} accent="bg-indigo-500" />
        <MetricCard status={indicatorStatus(supportPct, "operational")} label="Red de apoyo · interacciones" value={formatPercent(supportPct)} note={"Promedio original: " + formatNumber(data?.summary?.interaccionesSocialesPromedio) + " interacciones · referencia operativa: 5"} accent="bg-sky-500" />
        <MetricCard status={indicatorStatus(ptgiPct, "resilience")} label="Crecimiento postraumático · PTGI-21" value={formatPercent(ptgiPct)} note={"Puntaje original: " + formatNumber(data?.summary?.promedioPTGI21, 1) + " / 105 · " + ptgiCount + " evaluaciones validadas"} accent="bg-violet-500" />
      </section>

      <p className="text-xs leading-5 text-muted">Los estados siguen los rangos descriptivos del informe. En BRS y PTGI-21 no representan puntos de corte clínicos ni diagnósticos; los porcentajes conservan sus puntajes originales como referencia.</p>

      <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">R1</p>
            <h2 className="mt-1 text-lg font-semibold">Evolución clínica mensual</h2>
            <p className="mt-1 text-xs leading-5 text-muted">{data?.r1.note}</p>
          </div>
          <span className="rounded-full bg-canvas px-3 py-1 text-xs text-muted">BRS y frecuencia de intrusivos por separado</span>
        </div>
        <div className="grid gap-5 xl:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-medium">Resiliencia BRS</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={brsChart}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="mes" tickFormatter={monthLabel} tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tickFormatter={(value) => value + "%"} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(value, _name, item) => {
                    const point = item.payload as (typeof brsChart)[number];
                    return [formatNumber(Number(value), 1) + "% · original: " + formatNumber(point.brsPromedio) + " / 5", "Resiliencia"];
                  }} />
                  <Line type="monotone" dataKey="porcentaje" name="Resiliencia (%)" stroke="#397D79" strokeWidth={2.5} dot={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-medium">Pensamientos intrusivos (referencia de 7 días)</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={intrusiveChart}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="mes" tickFormatter={monthLabel} tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tickFormatter={(value) => value + "%"} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(value, _name, item) => {
                    const point = item.payload as (typeof intrusiveChart)[number];
                    return [formatNumber(Number(value), 1) + "% · original: " + formatNumber(point.intrusivosPromedio) + " (7 días)", "Índice favorable"];
                  }} />
                  <Line type="monotone" dataKey="porcentaje" name="Índice favorable (%)" stroke="#D18A48" strokeWidth={2.5} dot={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="mb-2 text-sm font-medium">Sesiones realizadas · panel independiente</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.r1.sessions ?? []}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="mes" tickFormatter={monthLabel} tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="sesionesRealizadas" name="Sesiones realizadas" fill="#6B8CBF" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
        <div className="mb-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">R2</p>
          <h2 className="mt-1 text-lg font-semibold">Hábitos e indicadores</h2>
          <p className="mt-1 text-xs leading-5 text-muted">{data?.r2.note}</p>
        </div>
        <div className="grid gap-5 xl:grid-cols-[1fr_1.2fr]">
          <div>
            <h3 className="mb-2 text-sm font-medium">Días registrados por hábito</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={habitSummary} layout="vertical" margin={{ left: 10, right: 18 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="habito" width={90} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="dias" name="Días registrados por hábito" fill="#6B8CBF" radius={[0, 5, 5, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs leading-5 text-muted">El mismo día puede incluir más de un hábito; el valor se interpreta por hábito, no como días únicos globales.</p>
          </div>
          <div className="overflow-x-auto">
            <h3 className="mb-2 text-sm font-medium">Asociación descriptiva por estudiante</h3>
            <table className="w-full min-w-[570px] text-left text-xs">
              <thead><tr className="border-b border-line text-muted"><th className="py-2 pr-3">Hábito</th><th className="py-2 pr-3">Intensidad</th><th className="py-2 pr-3">Estudiantes</th><th className="py-2 pr-3">Días promedio</th><th className="py-2">r Pearson</th></tr></thead>
              <tbody>
                {(data?.r2.associations ?? []).map((row, index) => (
                  <tr key={row.habito + row.intensidad + index} className="border-b border-line last:border-0">
                    <td className="py-2.5 pr-3 font-medium">{row.habito}</td>
                    <td className="py-2.5 pr-3">{row.intensidad}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{row.estudiantesEmparejados}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{formatNumber(row.diasRegistradosPromedio, 1)}</td>
                    <td className="py-2.5 tabular-nums">{row.correlacionPearson == null ? "—" : formatNumber(row.correlacionPearson, 3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data?.r2.associations.length && <p className="rounded-lg bg-canvas p-3 text-xs text-muted">No hay observaciones emparejadas suficientes para presentar asociaciones.</p>}
            <p className="mt-3 text-xs leading-5 text-muted">Solo se calcula r Pearson con al menos 10 estudiantes emparejados. Una correlación no demuestra causalidad ni efectividad.</p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
        <div className="mb-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">R3</p>
          <h2 className="mt-1 text-lg font-semibold">Cumplimiento de metas y red de apoyo</h2>
          <p className="mt-1 text-xs leading-5 text-muted">Metas y red de apoyo se consultan desde hechos independientes para conservar su granularidad.</p>
        </div>
        <div className="grid gap-5 xl:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-medium">Metas cumplidas y pendientes por categoría</h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={goalsChart} margin={{ bottom: 44 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="etiqueta" angle={-32} textAnchor="end" interval={0} height={70} tick={{ fontSize: 10 }} />
                  <YAxis domain={[0, 100]} tickFormatter={(value) => value + "%"} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(value, name, item) => {
                    const point = item.payload as (typeof goalsChart)[number];
                    return [formatNumber(Number(value), 1) + "% · " + point.cumplidas + " cumplidas / " + (point.cumplidas + point.pendientes) + " metas", String(name)];
                  }} />
                  <Legend />
                  <Bar dataKey="cumplimientoPct" name="Cumplimiento" stackId="goals" fill="#397D79" />
                  <Bar dataKey="pendientePct" name="Pendiente" stackId="goals" fill="#D6A15C" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-medium">Interacciones por nivel de apoyo percibido</h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={supportChart} margin={{ bottom: 44 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="etiqueta" angle={-32} textAnchor="end" interval={0} height={70} tick={{ fontSize: 10 }} />
                  <YAxis domain={[0, 100]} tickFormatter={(value) => value + "%"} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(value, _name, item) => {
                    const point = item.payload as (typeof supportChart)[number];
                    return [formatNumber(Number(value), 1) + "% · original: " + formatNumber(point.interacciones) + " interacciones", "Red de apoyo"];
                  }} />
                  <Bar dataKey="porcentaje" name="Referencia de interacción (%)" fill="#6B8CBF" radius={[5, 5, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs leading-5 text-muted">El nivel percibido de apoyo se interpreta como variable complementaria descriptiva.</p>
          </div>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[500px] text-left text-xs">
            <thead><tr className="border-b border-line text-muted"><th className="py-2 pr-3">Mes</th><th className="py-2 pr-3">Categoría</th><th className="py-2 pr-3">Cumplidas</th><th className="py-2 pr-3">Pendientes</th><th className="py-2">Cumplimiento</th></tr></thead>
            <tbody>
              {(data?.r3.goals ?? []).map((row, index) => (
                <tr key={row.mes + row.categoria + index} className="border-b border-line last:border-0">
                  <td className="py-2.5 pr-3">{monthLabel(row.mes)}</td>
                  <td className="py-2.5 pr-3">{row.categoria}</td>
                  <td className="py-2.5 pr-3 tabular-nums">{row.cumplidas}</td>
                  <td className="py-2.5 pr-3 tabular-nums">{row.pendientes}</td>
                  <td className="py-2.5 tabular-nums">{row.porcentaje == null ? "—" : formatNumber(row.porcentaje, 1) + "%"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
        <div className="mb-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">R4</p>
          <h2 className="mt-1 text-lg font-semibold">Crecimiento postraumático · PTGI-21</h2>
          <p className="mt-1 text-xs leading-5 text-muted">{data?.r4.note}</p>
        </div>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={growthChart}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="etiqueta" tick={{ fontSize: 10 }} interval={0} angle={-24} textAnchor="end" height={65} />
              <YAxis domain={[0, 100]} tickFormatter={(value) => value + "%"} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(value, _name, item) => {
                const point = item.payload as (typeof growthChart)[number];
                return [formatNumber(Number(value), 1) + "% · original: " + formatNumber(point.promedio, 1) + " / 105", "PTGI-21"];
              }} />
              <Line type="monotone" dataKey="porcentaje" name="PTGI-21 (%)" stroke="#7B67A8" strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[440px] text-left text-xs">
            <thead><tr className="border-b border-line text-muted"><th className="py-2 pr-3">Mes</th><th className="py-2 pr-3">Versión</th><th className="py-2 pr-3">Evaluaciones</th><th className="py-2">Porcentaje · puntaje original</th></tr></thead>
            <tbody>
              {(data?.r4.growth ?? []).map((row, index) => (
                <tr key={row.mes + row.version + index} className="border-b border-line last:border-0">
                  <td className="py-2.5 pr-3">{monthLabel(row.mes)}</td>
                  <td className="py-2.5 pr-3">{row.version}</td>
                  <td className="py-2.5 pr-3 tabular-nums">{row.evaluaciones}</td>
                  <td className="py-2.5 tabular-nums"><span className="font-semibold">{formatPercent(scaleToPercentage(row.promedio, 0, 105))}</span><span className="mt-1 block text-muted">{formatNumber(row.promedio, 1)} / 105</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data?.r4.growth.length && <p className="mt-3 text-xs text-muted">No hay evaluaciones PTGI-21 validadas para los filtros seleccionados.</p>}
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted">Resultados calculados a partir del DataMart Azure · {data?.generatedAt ? new Date(data.generatedAt).toLocaleString("es-PE") : ""}</p>
        <button type="button" disabled={!data} onClick={() => data && exportCsv(data)}
          className="rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-brand-700 hover:bg-canvas disabled:opacity-50">
          Exportar reportes CSV
        </button>
      </div>
    </div>
  );
}

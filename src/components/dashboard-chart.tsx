"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { lowerIsBetterPercentage, scaleToPercentage } from "@/lib/analytics/kpi";

type Point = { month: string; resilience: number | null; intrusive: number | null };

export default function DashboardChart({
  data,
  variant = "legacy",
}: {
  data: Point[];
  variant?: "legacy" | "azure";
}) {
  if (!data.length) return <div className="flex h-72 items-center justify-center rounded-xl bg-canvas text-sm text-muted">Aún no hay evaluaciones registradas para el período.</div>;
  const chartData = data.map((point) => ({
    ...point,
    resiliencePercent: variant === "azure"
      ? scaleToPercentage(point.resilience, 1, 5)
      : scaleToPercentage(point.resilience, 0, 100),
    intrusivePercent: variant === "azure"
      ? lowerIsBetterPercentage(point.intrusive, 5)
      : lowerIsBetterPercentage(point.intrusive, 150),
  }));
  const resilienceName = "Resiliencia (equivalencia %)";
  const intrusiveName = "Índice favorable de intrusivos (%)";

  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData} margin={{ top: 10, right: 16, left: -15, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E4E8EE" />
          <XAxis dataKey="month" tick={{ fontSize: 12, fill: "#667085" }} axisLine={false} tickLine={false} />
          <YAxis domain={[0, 100]} tickFormatter={(value) => value + "%"} tick={{ fontSize: 12, fill: "#667085" }} axisLine={false} tickLine={false} />
          <Tooltip content={({ active, payload, label }) => {
            const point = payload?.[0]?.payload as (Point & { resiliencePercent: number | null; intrusivePercent: number | null }) | undefined;
            if (!active || !point) return null;
            return (
              <div className="rounded-xl border border-line bg-white p-3 text-xs shadow-soft">
                <p className="mb-2 font-semibold">{label}</p>
                <p className="font-medium text-ink">Resiliencia: {point.resiliencePercent === null ? "—" : point.resiliencePercent.toFixed(1) + "%"}</p>
                <p className="text-muted">Original: {point.resilience === null ? "—" : variant === "azure" ? point.resilience.toFixed(2) + " / 5 BRS" : point.resilience.toFixed(1) + " / 100"}</p>
                <p className="mt-2 font-medium text-ink">Índice favorable de intrusivos: {point.intrusivePercent === null ? "—" : point.intrusivePercent.toFixed(1) + "%"}</p>
                <p className="text-muted">Original: {point.intrusive === null ? "—" : point.intrusive.toFixed(2) + (variant === "azure" ? " · referencia de 7 días" : " · por 30 días")}</p>
              </div>
            );
          }} />
          <Legend />
          <Line type="monotone" dataKey="resiliencePercent" name={resilienceName} stroke="#397D79" strokeWidth={3} dot={{ r: 3 }} connectNulls />
          <Line type="monotone" dataKey="intrusivePercent" name={intrusiveName} stroke="#D18A48" strokeWidth={2} dot={{ r: 3 }} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Point = { month: string; resilience: number | null; intrusive: number | null };

export default function DashboardChart({
  data,
  variant = "legacy",
}: {
  data: Point[];
  variant?: "legacy" | "azure";
}) {
  if (!data.length) return <div className="flex h-72 items-center justify-center rounded-xl bg-canvas text-sm text-muted">Aún no hay evaluaciones registradas para el período.</div>;
  const resilienceDomain: [number, number] = variant === "azure" ? [0, 5] : [0, 100];
  const resilienceName = variant === "azure" ? "BRS (promedio 1–5)" : "Resiliencia (promedio)";
  const intrusiveName = variant === "azure" ? "Pensamientos intrusivos / período de 7 días" : "Intrusivos / 30 días";

  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 16, left: -15, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E4E8EE" />
          <XAxis dataKey="month" tick={{ fontSize: 12, fill: "#667085" }} axisLine={false} tickLine={false} />
          <YAxis yAxisId="left" domain={resilienceDomain} tick={{ fontSize: 12, fill: "#667085" }} axisLine={false} tickLine={false} />
          <YAxis yAxisId="right" orientation="right" allowDecimals tick={{ fontSize: 12, fill: "#667085" }} axisLine={false} tickLine={false} />
          <Tooltip /><Legend />
          <Line yAxisId="left" type="monotone" dataKey="resilience" name={resilienceName} stroke="#397D79" strokeWidth={3} dot={{ r: 3 }} connectNulls />
          <Line yAxisId="right" type="monotone" dataKey="intrusive" name={intrusiveName} stroke="#D18A48" strokeWidth={2} dot={{ r: 3 }} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

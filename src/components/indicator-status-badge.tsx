"use client";

import type { IndicatorStatus } from "@/lib/analytics/kpi";

const toneClasses: Record<IndicatorStatus["tone"], string> = {
  excellent: "bg-teal-50 text-teal-700",
  good: "bg-emerald-50 text-emerald-700",
  regular: "bg-amber-50 text-amber-800",
  poor: "bg-slate-100 text-slate-700",
  unavailable: "bg-canvas text-muted",
};

export default function IndicatorStatusBadge({ status }: { status: IndicatorStatus }) {
  return (
    <span
      aria-label={"Estado referencial: " + status.label}
      className={"inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold " + toneClasses[status.tone]}
    >
      {status.label}
    </span>
  );
}

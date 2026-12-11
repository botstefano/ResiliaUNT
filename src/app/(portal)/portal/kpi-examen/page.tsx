import { redirect } from "next/navigation";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import KpiExamenWorkspace from "./kpi-examen-workspace";

export const dynamic = "force-dynamic";

export default async function KpiExamenPage() {
  const { user, profile, backend } = await getApplicationContext();

  if (!user) redirect("/login");
  if (!profile || !["terapeuta", "administrador"].includes(profile.rol)) redirect("/portal");

  return (
    <>
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-brand-700">Indicador académico adicional</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">KPI del examen</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-muted">
            Indicador basado en el promedio BRS-6, con filtro anual y tendencia mensual. Esta página es independiente del tablero oficial de cuatro KPIs.
          </p>
        </div>
      </div>

      {backend === "azure" ? (
        <KpiExamenWorkspace />
      ) : (
        <div className="rounded-2xl border border-line bg-white p-5 text-sm leading-6 text-muted">
          El KPI del examen está conectado al DataMart de Azure SQL. Inicia una sesión del backend Azure para consultar este indicador.
        </div>
      )}
    </>
  );
}

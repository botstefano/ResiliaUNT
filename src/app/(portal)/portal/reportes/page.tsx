import { redirect } from "next/navigation";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import ReportsWorkspace from "./reports-workspace";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  const { user, profile, backend } = await getApplicationContext();
  if (!user) redirect("/login");
  if (!profile || !["terapeuta", "administrador"].includes(profile.rol)) redirect("/portal");

  return (
    <>
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-brand-700">Inteligencia de negocios</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">Reportes analíticos</h1>
          <p className="mt-2 text-sm text-muted">
            Cuatro reportes dimensionales para la evolución clínica, hábitos, metas, red de apoyo y crecimiento postraumático. Los indicadores se muestran en porcentajes de referencia y conservan el valor original en sus notas o gráficas.
          </p>
        </div>
      </div>

      {backend === "azure" ? (
        <ReportsWorkspace />
      ) : (
        <div className="rounded-2xl border border-line bg-white p-5 text-sm leading-6 text-muted">
          Los reportes R1–R4 están conectados al DataMart de Azure SQL. Inicia una sesión del backend Azure para consultar estos informes.
        </div>
      )}
    </>
  );
}

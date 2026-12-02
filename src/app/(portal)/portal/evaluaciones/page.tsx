import { redirect } from "next/navigation";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import AssessmentCenter from "./assessment-center";

export const dynamic = "force-dynamic";

export default async function AssessmentsPage() {
  const { user, profile } = await getApplicationContext();
  if (!user) redirect("/login");
  if (profile?.rol !== "estudiante") redirect("/portal");

  return (
    <>
      <div className="mb-7">
        <p className="text-sm font-medium text-brand-700">Seguimiento personal</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Mis evaluaciones</h1>
        <p className="mt-2 text-sm text-muted">
          Consulta las aplicaciones asignadas y revisa el estado de tus respuestas.
        </p>
      </div>
      <AssessmentCenter />
    </>
  );
}

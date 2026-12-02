import { redirect } from "next/navigation";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import SessionsList from "./sessions-list";
import StudentSessionRequest from "./student-session-request";

export default async function SessionsPage() {
  const { profile, backend } = await getApplicationContext();
  if (!profile || !["estudiante", "terapeuta"].includes(profile.rol)) redirect("/portal");

  return (
    <>
      <div className="mb-7">
        <p className="text-sm font-medium text-brand-700">Atención y agenda</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Mis sesiones</h1>
        <p className="mt-2 text-sm text-muted">Consulta las sesiones que te corresponden según tu perfil y asignación.</p>
      </div>
      {backend === "azure" && profile?.rol === "estudiante" && <StudentSessionRequest />}
      <SessionsList />
    </>
  );
}

import { redirect } from "next/navigation";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import HabitTracker from "./habit-tracker";

export default async function HabitsPage() {
  const { profile } = await getApplicationContext();
  if (profile?.rol !== "estudiante") redirect("/portal");

  return (
    <>
      <div className="mb-7">
        <p className="text-sm font-medium text-brand-700">Seguimiento personal</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Mis hábitos</h1>
        <p className="mt-2 text-sm text-muted">Registra los hábitos que hayas realizado durante el día. Cada hábito se guarda de forma independiente y puedes registrar varios en una misma fecha. Estos datos apoyan el seguimiento y no forman un quinto indicador oficial.</p>
      </div>
      <HabitTracker />
    </>
  );
}

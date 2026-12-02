import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getAuthContext } from "@/lib/auth/context";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import sql from "mssql";
import { refreshDataMart } from "@/lib/supabase/admin";
import { todayInPeru } from "@/lib/dates";

export const dynamic = "force-dynamic";

const createGoalSchema = z.object({
  categoria: z.string().trim().min(2).max(50),
  descripcion: z.string().trim().min(3).max(180),
  fecha_objetivo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
});

export async function GET() {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (app.profile.rol !== "estudiante" || !app.profile.id_estudiante) {
      return NextResponse.json({ error: "Módulo exclusivo para estudiantes." }, { status: 403 });
    }
    try {
      const pool = await getAzureSqlPool();
      const result = await pool.request()
        .input("studentId", sql.Int, app.profile.id_estudiante)
        .query<{
          id_meta: number; categoria: string; descripcion: string;
          fecha_creacion: string; fecha_objetivo: string | null;
          ultimo_estado: "Cumplida" | "Pendiente" | null; fecha_estado: string | null;
        }>(`
          SELECT m.id_meta, m.categoria, m.descripcion, m.fecha_creacion,
                 m.fecha_objetivo, latest.estado AS ultimo_estado,
                 latest.fecha AS fecha_estado
          FROM oltp_resiliencia.meta_personal AS m
          OUTER APPLY (
            SELECT TOP (1) r.estado, r.fecha
            FROM oltp_resiliencia.registro_meta AS r
            WHERE r.id_meta = m.id_meta
            ORDER BY r.fecha DESC, r.id_registro_meta DESC
          ) AS latest
          WHERE m.id_estudiante = @studentId
            AND m.activa = 1
          ORDER BY m.fecha_creacion DESC, m.id_meta DESC;
        `);
      return NextResponse.json({
        goals: result.recordset.map((goal) => ({
          ...goal,
          ultimo_estado: goal.ultimo_estado ?? "Pendiente",
        })),
      }, { headers: { "Cache-Control": "no-store, private" } });
    } catch (error) {
      console.error("Error consultando metas personales en Azure SQL:", error);
      return NextResponse.json({ error: "No se pudieron consultar las metas." }, { status: 503 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "estudiante" || !profile.id_estudiante) return NextResponse.json({ error: "Módulo exclusivo para estudiantes." }, { status: 403 });

  const { data: goals, error } = await supabase.schema("oltp_resiliencia").from("meta_personal")
    .select("id_meta, categoria, descripcion, fecha_creacion, fecha_objetivo, activa")
    .eq("id_estudiante", profile.id_estudiante).eq("activa", true).order("fecha_creacion", { ascending: false });
  if (error) return NextResponse.json({ error: "No se pudieron consultar las metas." }, { status: 500 });

  const ids = (goals ?? []).map((goal) => goal.id_meta);
  let records: Array<{ id_meta: number; fecha: string; estado: string }> = [];
  if (ids.length) {
    const result = await supabase.schema("oltp_resiliencia").from("registro_meta").select("id_meta, fecha, estado")
      .in("id_meta", ids).order("fecha", { ascending: false });
    if (result.error) return NextResponse.json({ error: "No se pudo consultar el estado de las metas." }, { status: 500 });
    records = result.data ?? [];
  }

  const latest = new Map<number, { fecha: string; estado: string }>();
  records.forEach((row) => { if (!latest.has(row.id_meta)) latest.set(row.id_meta, { fecha: row.fecha, estado: row.estado }); });
  return NextResponse.json({
    goals: (goals ?? []).map((goal) => ({ ...goal, ultimo_estado: latest.get(goal.id_meta)?.estado ?? "Pendiente", fecha_estado: latest.get(goal.id_meta)?.fecha ?? null })),
  });
}

export async function POST(request: Request) {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (app.profile.rol !== "estudiante" || !app.profile.id_estudiante) {
      return NextResponse.json({ error: "Módulo exclusivo para estudiantes." }, { status: 403 });
    }
    const parsed = createGoalSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Revisa la categoría, descripción y fecha objetivo." }, { status: 400 });
    const today = todayInPeru();
    const pool = await getAzureSqlPool();
    const transaction = new sql.Transaction(pool);
    try {
      await transaction.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
      const createRequest = new sql.Request(transaction)
        .input("studentId", sql.Int, app.profile.id_estudiante)
        .input("category", sql.NVarChar(50), parsed.data.categoria)
        .input("description", sql.NVarChar(180), parsed.data.descripcion)
        .input("createdDate", sql.Date, new Date(today + "T12:00:00.000Z"))
        .input("targetDate", sql.Date, parsed.data.fecha_objetivo ? new Date(parsed.data.fecha_objetivo + "T12:00:00.000Z") : null);
      const created = await createRequest.query<{ id_meta: number }>(`
        INSERT INTO oltp_resiliencia.meta_personal
          (id_estudiante, categoria, descripcion, fecha_creacion, fecha_objetivo, activa)
        OUTPUT INSERTED.id_meta
        VALUES (@studentId, @category, @description, @createdDate, @targetDate, 1);
      `);
      const goalId = created.recordset[0]?.id_meta;
      if (!goalId) throw new Error("No se pudo recuperar la meta creada.");
      await new sql.Request(transaction)
        .input("goalId", sql.BigInt, goalId)
        .input("createdDate", sql.Date, new Date(today + "T12:00:00.000Z"))
        .query(`
          INSERT INTO oltp_resiliencia.registro_meta (id_meta, fecha, estado)
          VALUES (@goalId, @createdDate, N'Pendiente');
        `);
      await transaction.commit();
      return NextResponse.json({ id_meta: goalId, datamartRefreshed: false }, { status: 201 });
    } catch (error) {
      try { await transaction.rollback(); } catch { /* La transacción pudo finalizar ya. */ }
      console.error("Error creando meta personal en Azure SQL:", error);
      return NextResponse.json({ error: "No se pudo crear la meta en Azure SQL." }, { status: 400 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "estudiante" || !profile.id_estudiante) return NextResponse.json({ error: "Módulo exclusivo para estudiantes." }, { status: 403 });

  const parsed = createGoalSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Revisa la categoría, descripción y fecha objetivo." }, { status: 400 });

  const today = todayInPeru();
  let idMeta: number | null = null;

  if (profile.isDemo) {
    const { data: createdGoal, error: goalError } = await supabase.schema("oltp_resiliencia")
      .from("meta_personal").insert({
        codigo_meta: "DUI-" + randomUUID(),
        id_estudiante: profile.id_estudiante,
        categoria: parsed.data.categoria,
        descripcion: parsed.data.descripcion,
        fecha_creacion: today,
        fecha_objetivo: parsed.data.fecha_objetivo || null,
        activa: true,
      }).select("id_meta").single();
    if (goalError || !createdGoal) return NextResponse.json({ error: "No se pudo crear la meta de demostración." }, { status: 400 });

    const { error: stateError } = await supabase.schema("oltp_resiliencia").from("registro_meta")
      .insert({ id_meta: createdGoal.id_meta, fecha: today, estado: "Pendiente" });
    if (stateError) {
      await supabase.schema("oltp_resiliencia").from("meta_personal")
        .update({ activa: false }).eq("id_meta", createdGoal.id_meta).eq("id_estudiante", profile.id_estudiante);
      return NextResponse.json({ error: "La meta se creó, pero no se pudo guardar su estado inicial." }, { status: 400 });
    }
    idMeta = Number(createdGoal.id_meta);
  } else {
    const { data, error } = await supabase.rpc("crear_meta_personal_resilia", {
      p_categoria: parsed.data.categoria,
      p_descripcion: parsed.data.descripcion,
      p_fecha_objetivo: parsed.data.fecha_objetivo || null,
      p_fecha_estado: today,
    });
    if (error || !data) return NextResponse.json({ error: "No se pudo crear la meta y su estado inicial. Comprueba que aplicaste 008_meta_transaccional.sql." }, { status: 400 });
    idMeta = Number(data);
  }

  const datamartRefreshed = await refreshDataMart();
  return NextResponse.json({ id_meta: idMeta, datamartRefreshed }, { status: 201 });
}

export async function PUT(request: Request) {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (app.profile.rol !== "estudiante" || !app.profile.id_estudiante) {
      return NextResponse.json({ error: "Módulo exclusivo para estudiantes." }, { status: 403 });
    }
    const schema = z.object({ id_meta: z.coerce.number().int().positive(), estado: z.enum(["Cumplida", "Pendiente"]) });
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Datos de estado inválidos." }, { status: 400 });
    try {
      const pool = await getAzureSqlPool();
      await pool.request()
        .input("studentId", sql.Int, app.profile.id_estudiante)
        .input("goalId", sql.BigInt, parsed.data.id_meta)
        .input("date", sql.Date, new Date(todayInPeru() + "T12:00:00.000Z"))
        .input("state", sql.NVarChar(20), parsed.data.estado)
        .query(`
          IF NOT EXISTS (
            SELECT 1
            FROM oltp_resiliencia.meta_personal
            WHERE id_meta = @goalId AND id_estudiante = @studentId AND activa = 1
          )
            THROW 51041, 'La meta no pertenece al perfil autenticado.', 1;

          IF EXISTS (
            SELECT 1 FROM oltp_resiliencia.registro_meta
            WHERE id_meta = @goalId AND fecha = @date
          )
            UPDATE oltp_resiliencia.registro_meta
            SET estado = @state
            WHERE id_meta = @goalId AND fecha = @date;
          ELSE
            INSERT INTO oltp_resiliencia.registro_meta (id_meta, fecha, estado)
            VALUES (@goalId, @date, @state);
        `);
      return NextResponse.json({ ok: true, datamartRefreshed: false });
    } catch (error) {
      const number = typeof error === "object" && error !== null && "number" in error
        ? Number(error.number) : 0;
      if (number === 51041) return NextResponse.json({ error: "La meta no pertenece a tu perfil o ya no está activa." }, { status: 403 });
      console.error("Error actualizando meta personal en Azure SQL:", error);
      return NextResponse.json({ error: "No se pudo actualizar el estado de la meta." }, { status: 400 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "estudiante" || !profile.id_estudiante) return NextResponse.json({ error: "Módulo exclusivo para estudiantes." }, { status: 403 });

  const schema = z.object({ id_meta: z.coerce.number().int().positive(), estado: z.enum(["Cumplida", "Pendiente"]) });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Datos de estado inválidos." }, { status: 400 });

  const { data: ownedGoal, error: ownershipError } = await supabase.schema("oltp_resiliencia").from("meta_personal")
    .select("id_meta").eq("id_meta", parsed.data.id_meta).eq("id_estudiante", profile.id_estudiante).eq("activa", true).maybeSingle();
  if (ownershipError || !ownedGoal) return NextResponse.json({ error: "La meta no pertenece a tu perfil o ya no está activa." }, { status: 403 });

  const today = todayInPeru();
  const { error } = await supabase.schema("oltp_resiliencia").from("registro_meta").upsert(
    { id_meta: parsed.data.id_meta, fecha: today, estado: parsed.data.estado },
    { onConflict: "id_meta,fecha" },
  );
  if (error) return NextResponse.json({ error: "No se pudo actualizar el estado. Verifica que la meta te pertenezca." }, { status: 400 });

  const datamartRefreshed = await refreshDataMart();
  return NextResponse.json({ ok: true, datamartRefreshed });
}

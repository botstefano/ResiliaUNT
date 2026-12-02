import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthContext } from "@/lib/auth/context";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { isAzureStudentAssigned, getAzureVisibleStudentIds, bindIntegerList } from "@/lib/azure-sql/access";
import sql from "mssql";
import { refreshDataMart } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET() {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (!["estudiante", "terapeuta", "administrador"].includes(app.profile.rol)) {
      return NextResponse.json({ error: "Sin permisos." }, { status: 403 });
    }
    try {
      const pool = await getAzureSqlPool();
      const request = pool.request();
      let roleFilter = "";
      if (app.profile.rol === "estudiante") {
        if (!app.profile.id_estudiante) return NextResponse.json({ error: "Perfil de estudiante incompleto." }, { status: 403 });
        request.input("studentId", sql.Int, app.profile.id_estudiante);
        roleFilter = "AND s.id_estudiante = @studentId";
      } else if (app.profile.rol === "terapeuta") {
        if (!app.profile.id_terapeuta) return NextResponse.json({ error: "Perfil profesional incompleto." }, { status: 403 });
        const allowedIds = await getAzureVisibleStudentIds(pool, app.profile);
        if (!allowedIds.length) return NextResponse.json({ sessions: [] });
        const studentList = bindIntegerList(request, "student", allowedIds);
        request.input("therapistId", sql.Int, app.profile.id_terapeuta);
        roleFilter = "AND s.id_terapeuta = @therapistId AND s.id_estudiante IN " + studentList;
      }
      const result = await request.query<{
        id_sesion: number; id_estudiante: number; id_sala: number;
        inicio: Date; fin: Date | null; estado: string;
        modalidad: string; nombre_sala: string; pabellon: string | null;
      }>(`
        SELECT TOP (100)
          s.id_sesion, s.id_estudiante, s.id_sala,
          s.fecha_hora_inicio AS inicio, s.fecha_hora_fin AS fin,
          s.estado,
          CASE WHEN room.modalidad = N'Virtual' THEN N'Virtual' ELSE N'Presencial' END AS modalidad,
          room.nombre_sala, room.pabellon
        FROM oltp_resiliencia.sesion_terapia AS s
        INNER JOIN oltp_resiliencia.sala_terapia AS room
          ON room.id_sala = s.id_sala
        WHERE 1 = 1 ${roleFilter}
        ORDER BY s.fecha_hora_inicio DESC;
      `);
      return NextResponse.json({
        sessions: result.recordset.map((session) => ({
          ...session,
          sala_terapia: { nombre_sala: session.nombre_sala, pabellon: session.pabellon },
        })),
      }, { headers: { "Cache-Control": "no-store, private" } });
    } catch (error) {
      console.error("Error consultando sesiones en Azure SQL:", error);
      return NextResponse.json({ error: "No se pudieron cargar las sesiones." }, { status: 503 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (!profile || !["estudiante", "terapeuta", "administrador"].includes(profile.rol)) return NextResponse.json({ error: "Sin permisos." }, { status: 403 });

  let query = supabase.schema("oltp_resiliencia").from("sesion_terapia")
    .select("id_sesion, id_estudiante, id_sala, inicio, fin, estado, modalidad, sala_terapia(id_sala, nombre_sala, pabellon)")
    .order("inicio", { ascending: false }).limit(100);
  if (profile.rol === "estudiante" && profile.id_estudiante) query = query.eq("id_estudiante", profile.id_estudiante);
  if (profile.rol === "terapeuta" && profile.id_terapeuta) query = query.eq("id_terapeuta", profile.id_terapeuta);
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: "No se pudieron cargar las sesiones." }, { status: 500 });
  return NextResponse.json({ sessions: data ?? [] });
}

export async function POST(request: Request) {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (app.profile.rol !== "terapeuta" || !app.profile.id_terapeuta) {
      return NextResponse.json({ error: "Solo un terapeuta puede programar sesiones." }, { status: 403 });
    }
    const schema = z.object({
      id_estudiante: z.coerce.number().int().positive(),
      inicio: z.string().datetime(),
      modalidad: z.enum(["Presencial", "Virtual"]),
      id_sala: z.number().int().positive().nullable().optional(),
    });
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Datos de sesión inválidos." }, { status: 400 });
    const startAt = new Date(parsed.data.inicio);
    if (startAt.getTime() <= Date.now()) {
      return NextResponse.json({ error: "La sesión debe programarse para una fecha y hora futuras." }, { status: 400 });
    }
    const finishAt = new Date(startAt.getTime() + 50 * 60 * 1000);
    try {
      const pool = await getAzureSqlPool();
      const assigned = await isAzureStudentAssigned(pool, app.profile.id_terapeuta, parsed.data.id_estudiante);
      if (!assigned) return NextResponse.json({ error: "El estudiante no pertenece a tu cartera asignada." }, { status: 403 });

      let roomId = parsed.data.id_sala ?? null;
      if (parsed.data.modalidad === "Virtual" && !roomId) {
        const virtualRoom = await pool.request().query<{ id_sala: number }>(`
          SELECT TOP (1) id_sala FROM oltp_resiliencia.sala_terapia
          WHERE codigo_sala = 'SYN-SAL-003';
        `);
        roomId = virtualRoom.recordset[0]?.id_sala ?? null;
      }
      if (!roomId) return NextResponse.json({ error: "Selecciona una sala para programar la sesión." }, { status: 400 });

      const roomResult = await pool.request()
        .input("roomId", sql.Int, roomId)
        .query<{ id_sala: number; modalidad: string }>(`
          SELECT id_sala, modalidad
          FROM oltp_resiliencia.sala_terapia
          WHERE id_sala = @roomId;
        `);
      const room = roomResult.recordset[0];
      if (!room) return NextResponse.json({ error: "La sala seleccionada no existe." }, { status: 400 });
      const isVirtualRoom = room.modalidad === "Virtual";
      if ((parsed.data.modalidad === "Virtual") !== isVirtualRoom) {
        return NextResponse.json({ error: "La modalidad de la sala no coincide con la modalidad solicitada." }, { status: 400 });
      }

      const conflict = await pool.request()
        .input("studentId", sql.Int, parsed.data.id_estudiante)
        .input("therapistId", sql.Int, app.profile.id_terapeuta)
        .input("roomId", sql.Int, roomId)
        .input("start", sql.DateTime2, startAt)
        .input("finish", sql.DateTime2, finishAt)
        .query<{ id_sesion: number }>(`
          SELECT TOP (1) id_sesion
          FROM oltp_resiliencia.sesion_terapia
          WHERE estado = N'Programada'
            AND fecha_hora_inicio < @finish
            AND ISNULL(fecha_hora_fin, DATEADD(MINUTE, 50, fecha_hora_inicio)) > @start
            AND (
              id_estudiante = @studentId
              OR id_terapeuta = @therapistId
              OR id_sala = @roomId
            );
        `);
      if (conflict.recordset.length) {
        return NextResponse.json({
          error: "El estudiante, terapeuta o sala ya tiene una sesión programada en ese horario.",
        }, { status: 409 });
      }

      const result = await pool.request()
        .input("studentId", sql.Int, parsed.data.id_estudiante)
        .input("therapistId", sql.Int, app.profile.id_terapeuta)
        .input("roomId", sql.Int, roomId)
        .input("start", sql.DateTime2, startAt)
        .input("finish", sql.DateTime2, finishAt)
        .query<{
          id_sesion: number; id_estudiante: number; id_sala: number;
          inicio: Date; fin: Date; estado: string; modalidad: string; nombre_sala: string; pabellon: string | null;
        }>(`
          INSERT INTO oltp_resiliencia.sesion_terapia
            (id_estudiante, id_terapeuta, id_sala, fecha_hora_inicio, fecha_hora_fin, estado)
          VALUES (@studentId, @therapistId, @roomId, @start, @finish, N'Programada');

          SELECT TOP (1)
            s.id_sesion, s.id_estudiante, s.id_sala,
            s.fecha_hora_inicio AS inicio, s.fecha_hora_fin AS fin, s.estado,
            CASE WHEN r.modalidad = N'Virtual' THEN N'Virtual' ELSE N'Presencial' END AS modalidad,
            r.nombre_sala, r.pabellon
          FROM oltp_resiliencia.sesion_terapia AS s
          INNER JOIN oltp_resiliencia.sala_terapia AS r ON r.id_sala = s.id_sala
          WHERE s.id_sesion = SCOPE_IDENTITY();
        `);
      const session = result.recordset[0];
      return NextResponse.json({
        session: session ? {
          ...session,
          sala_terapia: { nombre_sala: session.nombre_sala, pabellon: session.pabellon },
        } : null,
        datamartRefreshed: false,
      }, { status: 201 });
    } catch (error) {
      console.error("Error programando sesión en Azure SQL:", error);
      return NextResponse.json({ error: "No se pudo programar la sesión." }, { status: 400 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "terapeuta" || !profile.id_terapeuta) return NextResponse.json({ error: "Solo un terapeuta puede programar sesiones." }, { status: 403 });

  const schema = z.object({
    id_estudiante: z.coerce.number().int().positive(),
    inicio: z.string().datetime(),
    modalidad: z.enum(["Presencial", "Virtual", "Mixta"]),
    id_sala: z.number().int().positive().nullable().optional(),
  }).superRefine((value, context) => {
    if (value.modalidad !== "Virtual" && !value.id_sala) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["id_sala"], message: "Selecciona una sala para sesiones presenciales o mixtas." });
    }
  });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Datos de sesión inválidos." }, { status: 400 });
  const startAt = new Date(parsed.data.inicio);
  if (startAt.getTime() <= Date.now()) {
    return NextResponse.json({ error: "La sesión debe programarse para una fecha y hora futuras." }, { status: 400 });
  }
  const finishAt = new Date(startAt.getTime() + 50 * 60 * 1000);

  const { data: assignment } = await supabase.schema("oltp_resiliencia").from("terapeuta_estudiante")
    .select("id_asignacion").eq("id_terapeuta", profile.id_terapeuta)
    .eq("id_estudiante", parsed.data.id_estudiante).eq("activo", true).maybeSingle();
  if (!assignment) return NextResponse.json({ error: "El estudiante no pertenece a tu cartera asignada." }, { status: 403 });

  if (parsed.data.id_sala) {
    const { data: room } = await supabase.schema("oltp_resiliencia").from("sala_terapia")
      .select("id_sala, modalidad").eq("id_sala", parsed.data.id_sala).eq("activo", true).maybeSingle();
    if (!room) return NextResponse.json({ error: "La sala seleccionada no existe o está inactiva." }, { status: 400 });
    if (room.modalidad !== parsed.data.modalidad) {
      return NextResponse.json({ error: "La modalidad de la sala no coincide con la modalidad de la sesión." }, { status: 400 });
    }
  }

  const { data: nearbySessions, error: nearbyError } = await supabase.schema("oltp_resiliencia")
    .from("sesion_terapia")
    .select("id_sesion, id_estudiante, id_terapeuta, id_sala, inicio, fin, estado")
    .gte("inicio", new Date(startAt.getTime() - 50 * 60 * 1000).toISOString())
    .lte("inicio", finishAt.toISOString());
  if (nearbyError) return NextResponse.json({ error: "No se pudo comprobar la disponibilidad de la agenda." }, { status: 400 });

  const startMillis = startAt.getTime();
  const finishMillis = finishAt.getTime();
  const hasConflict = (nearbySessions ?? []).some((session) => {
    if (session.estado !== "Programada") return false;
    const existingStart = new Date(session.inicio).getTime();
    const existingEnd = session.fin
      ? new Date(session.fin).getTime()
      : existingStart + 50 * 60 * 1000;
    const overlaps = existingStart < finishMillis && existingEnd > startMillis;
    const sharesResource =
      Number(session.id_estudiante) === parsed.data.id_estudiante ||
      Number(session.id_terapeuta) === profile.id_terapeuta ||
      (parsed.data.id_sala != null && Number(session.id_sala) === parsed.data.id_sala);
    return overlaps && sharesResource;
  });
  if (hasConflict) {
    return NextResponse.json({
      error: "El estudiante, terapeuta o sala ya tiene una sesión programada en ese horario.",
    }, { status: 409 });
  }

  const { data, error } = await supabase.schema("oltp_resiliencia").from("sesion_terapia").insert({
    id_estudiante: parsed.data.id_estudiante,
    id_terapeuta: profile.id_terapeuta,
    id_sala: parsed.data.id_sala ?? null,
    inicio: parsed.data.inicio,
    fin: finishAt.toISOString(),
    modalidad: parsed.data.modalidad,
    estado: "Programada",
  }).select("id_sesion, id_estudiante, id_sala, inicio, fin, estado, modalidad, sala_terapia(id_sala, nombre_sala, pabellon)").single();
  if (error) return NextResponse.json({ error: "No se pudo programar la sesión." }, { status: 400 });

  const datamartRefreshed = await refreshDataMart();
  return NextResponse.json({ session: data, datamartRefreshed }, { status: 201 });
}


export async function PATCH(request: Request) {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (app.profile.rol !== "terapeuta" || !app.profile.id_terapeuta) {
      return NextResponse.json({ error: "Solo un terapeuta puede actualizar el estado de una sesión." }, { status: 403 });
    }
    const schema = z.object({
      id_sesion: z.coerce.number().int().positive(),
      estado: z.enum(["Programada", "Realizada", "Cancelada", "No asistió"]),
    });
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Estado de sesión inválido." }, { status: 400 });
    try {
      const pool = await getAzureSqlPool();
      const result = await pool.request()
        .input("sessionId", sql.BigInt, parsed.data.id_sesion)
        .input("therapistId", sql.Int, app.profile.id_terapeuta)
        .input("state", sql.NVarChar(20), parsed.data.estado)
        .query<{ id_sesion: number; estado: string }>(`
          UPDATE oltp_resiliencia.sesion_terapia
          SET estado = @state
          OUTPUT INSERTED.id_sesion, INSERTED.estado
          WHERE id_sesion = @sessionId
            AND id_terapeuta = @therapistId
            AND EXISTS (
              SELECT 1
              FROM oltp_resiliencia.terapeuta_estudiante AS a
              WHERE a.id_terapeuta = @therapistId
                AND a.id_estudiante = oltp_resiliencia.sesion_terapia.id_estudiante
                AND a.activo = 1
                AND a.fecha_inicio <= CONVERT(DATE, SYSUTCDATETIME())
                AND (a.fecha_fin IS NULL OR a.fecha_fin >= CONVERT(DATE, SYSUTCDATETIME()))
            );
        `);
      if (!result.recordset.length) return NextResponse.json({ error: "No se encontró una sesión de tu cartera." }, { status: 404 });
      return NextResponse.json({ session: result.recordset[0], datamartRefreshed: false });
    } catch (error) {
      console.error("Error actualizando sesión en Azure SQL:", error);
      return NextResponse.json({ error: "No se pudo actualizar el estado de la sesión." }, { status: 400 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "terapeuta" || !profile.id_terapeuta) {
    return NextResponse.json({ error: "Solo un terapeuta puede actualizar el estado de una sesión." }, { status: 403 });
  }

  const schema = z.object({
    id_sesion: z.coerce.number().int().positive(),
    estado: z.enum(["Programada", "Realizada", "Cancelada", "No asistió"]),
  });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Estado de sesión inválido." }, { status: 400 });

  const { data, error } = await supabase.schema("oltp_resiliencia").from("sesion_terapia")
    .update({ estado: parsed.data.estado })
    .eq("id_sesion", parsed.data.id_sesion)
    .eq("id_terapeuta", profile.id_terapeuta)
    .select("id_sesion, estado")
    .maybeSingle();

  if (error || !data) return NextResponse.json({ error: "No se pudo actualizar. Verifica que la sesión esté asignada a tu perfil." }, { status: 400 });
  const datamartRefreshed = await refreshDataMart();
  return NextResponse.json({ session: data, datamartRefreshed });
}

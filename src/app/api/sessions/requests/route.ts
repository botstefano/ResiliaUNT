import { NextResponse } from "next/server";
import { z } from "zod";
import sql from "mssql";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { todayInPeru } from "@/lib/dates";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  id_solicitud: z.coerce.number().int().positive(),
  estado: z.enum(["Atendida", "Rechazada"]),
});

function dateForSql(value: string) {
  return new Date(value + "T12:00:00.000Z");
}

export async function GET() {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend !== "azure" || !app.profile || app.profile.isDemo !== true) {
    return NextResponse.json({ error: "Las solicitudes de sesiones están habilitadas para los perfiles sintéticos actuales de Azure." }, { status: 403 });
  }

  try {
    const pool = await getAzureSqlPool();

    if (app.profile.rol === "estudiante" && app.profile.id_estudiante) {
      const result = await pool.request()
        .input("studentId", sql.Int, app.profile.id_estudiante)
        .query<{
          id_solicitud: number;
          fecha_solicitud: Date | string;
          motivo_breve: string | null;
          estado: string;
          terapeuta: string | null;
        }>([
          "SELECT TOP (20) s.id_solicitud, s.fecha_solicitud, s.motivo_breve,",
          "s.estado, t.nombre AS terapeuta",
          "FROM oltp_resiliencia.solicitud_sesion AS s",
          "LEFT JOIN oltp_resiliencia.terapeuta AS t",
          "ON t.id_terapeuta = s.id_terapeuta_asignado",
          "WHERE s.id_estudiante = @studentId",
          "ORDER BY s.fecha_solicitud DESC, s.id_solicitud DESC;",
        ].join(" "));
      return NextResponse.json({ requests: result.recordset }, {
        headers: { "Cache-Control": "no-store, private" },
      });
    }

    if (app.profile.rol === "terapeuta" && app.profile.id_terapeuta) {
      const result = await pool.request()
        .input("therapistId", sql.Int, app.profile.id_terapeuta)
        .input("today", sql.Date, dateForSql(todayInPeru()))
        .query<{
          id_solicitud: number;
          fecha_solicitud: Date | string;
          motivo_breve: string | null;
          estado: string;
          id_estudiante: number;
          codigo_universitario: string;
          nombre: string;
          ciclo_academico: number | null;
          turno: string | null;
        }>([
          "SELECT TOP (50) s.id_solicitud, s.fecha_solicitud, s.motivo_breve,",
          "s.estado, e.id_estudiante, e.codigo_universitario, e.nombre,",
          "e.ciclo_academico, e.turno",
          "FROM oltp_resiliencia.solicitud_sesion AS s",
          "INNER JOIN oltp_resiliencia.estudiante AS e ON e.id_estudiante = s.id_estudiante",
          "WHERE s.id_terapeuta_asignado = @therapistId",
          "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%'",
          "AND EXISTS (",
          "  SELECT 1 FROM oltp_resiliencia.terapeuta_estudiante AS a",
          "  WHERE a.id_terapeuta = @therapistId AND a.id_estudiante = s.id_estudiante",
          "    AND a.activo = 1 AND a.fecha_inicio <= @today",
          "    AND (a.fecha_fin IS NULL OR a.fecha_fin >= @today)",
          ")",
          "ORDER BY CASE WHEN s.estado = N'Pendiente' THEN 0 ELSE 1 END,",
          "s.fecha_solicitud DESC, s.id_solicitud DESC;",
        ].join(" "));
      return NextResponse.json({ requests: result.recordset }, {
        headers: { "Cache-Control": "no-store, private" },
      });
    }

    return NextResponse.json({ error: "Este perfil no puede consultar solicitudes de sesión." }, { status: 403 });
  } catch (error) {
    console.error("Error consultando solicitudes de sesiones en Azure SQL:", error);
    return NextResponse.json({ error: "No se pudieron cargar las solicitudes de sesión." }, { status: 503 });
  }
}

/** The student can request an additional appointment; no clinical narrative is collected. */
export async function POST() {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend !== "azure" || app.profile?.rol !== "estudiante" || !app.profile.id_estudiante || app.profile.isDemo !== true) {
    return NextResponse.json({ error: "Solo un estudiante con sesión Azure puede solicitar una sesión adicional." }, { status: 403 });
  }

  const pool = await getAzureSqlPool();
  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const pending = await new sql.Request(transaction)
      .input("studentId", sql.Int, app.profile.id_estudiante)
      .query<{ id_solicitud: number; fecha_solicitud: Date | string }>([
        "SELECT TOP (1) id_solicitud, fecha_solicitud",
        "FROM oltp_resiliencia.solicitud_sesion WITH (UPDLOCK, HOLDLOCK)",
        "WHERE id_estudiante = @studentId AND estado = N'Pendiente'",
        "ORDER BY fecha_solicitud DESC, id_solicitud DESC;",
      ].join(" "));
    if (pending.recordset[0]) {
      await transaction.rollback();
      return NextResponse.json({
        error: "Ya tienes una solicitud adicional pendiente de revisión.",
        request: pending.recordset[0],
      }, { status: 409 });
    }

    const assignment = await new sql.Request(transaction)
      .input("studentId", sql.Int, app.profile.id_estudiante)
      .input("today", sql.Date, dateForSql(todayInPeru()))
      .query<{ id_terapeuta: number }>([
        "SELECT TOP (1) a.id_terapeuta",
        "FROM oltp_resiliencia.terapeuta_estudiante AS a",
        "INNER JOIN oltp_resiliencia.terapeuta AS t ON t.id_terapeuta = a.id_terapeuta",
        "WHERE a.id_estudiante = @studentId AND a.activo = 1",
        "AND a.fecha_inicio <= @today AND (a.fecha_fin IS NULL OR a.fecha_fin >= @today)",
        "AND t.activo = 1",
        "ORDER BY a.fecha_inicio DESC, a.id_asignacion DESC;",
      ].join(" "));
    const therapistId = assignment.recordset[0]?.id_terapeuta;
    if (!therapistId) {
      await transaction.rollback();
      return NextResponse.json({
        error: "No tienes un terapeuta asignado actualmente. Comunícate con el servicio de atención para revisar tu asignación.",
      }, { status: 409 });
    }

    const created = await new sql.Request(transaction)
      .input("studentId", sql.Int, app.profile.id_estudiante)
      .input("therapistId", sql.Int, therapistId)
      .input("reason", sql.NVarChar(300), "Solicitud de sesión adicional desde el portal del estudiante.")
      .query<{ id_solicitud: number; fecha_solicitud: Date | string; estado: string }>([
        "INSERT INTO oltp_resiliencia.solicitud_sesion",
        "(id_estudiante, motivo_breve, estado, id_terapeuta_asignado)",
        "OUTPUT INSERTED.id_solicitud, INSERTED.fecha_solicitud, INSERTED.estado",
        "VALUES (@studentId, @reason, N'Pendiente', @therapistId);",
      ].join(" "));
    await transaction.commit();
    return NextResponse.json({
      ok: true,
      request: created.recordset[0],
      message: "Tu solicitud se registró y quedó pendiente de revisión por tu terapeuta asignado.",
    }, { status: 201 });
  } catch (error) {
    try { await transaction.rollback(); } catch { /* La transacción pudo cerrarse. */ }
    console.error("Error creando solicitud adicional en Azure SQL:", error);
    return NextResponse.json({ error: "No se pudo registrar tu solicitud adicional." }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend !== "azure" || app.profile?.rol !== "terapeuta" || !app.profile.id_terapeuta || app.profile.isDemo !== true) {
    return NextResponse.json({ error: "Solo un terapeuta con sesión Azure puede gestionar solicitudes." }, { status: 403 });
  }

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Estado de solicitud inválido." }, { status: 400 });

  try {
    const pool = await getAzureSqlPool();
    const result = await pool.request()
      .input("requestId", sql.BigInt, parsed.data.id_solicitud)
      .input("therapistId", sql.Int, app.profile.id_terapeuta)
      .input("state", sql.NVarChar(20), parsed.data.estado)
      .input("today", sql.Date, dateForSql(todayInPeru()))
      .query<{ id_solicitud: number; estado: string }>([
        "UPDATE s",
        "SET estado = @state",
        "OUTPUT INSERTED.id_solicitud, INSERTED.estado",
        "FROM oltp_resiliencia.solicitud_sesion AS s",
        "WHERE s.id_solicitud = @requestId",
        "AND s.id_terapeuta_asignado = @therapistId",
        "AND s.estado = N'Pendiente'",
        "AND EXISTS (",
        "  SELECT 1 FROM oltp_resiliencia.terapeuta_estudiante AS a",
        "  INNER JOIN oltp_resiliencia.estudiante AS e ON e.id_estudiante = a.id_estudiante",
        "  WHERE a.id_terapeuta = @therapistId AND a.id_estudiante = s.id_estudiante",
        "    AND a.activo = 1 AND a.fecha_inicio <= @today",
        "    AND (a.fecha_fin IS NULL OR a.fecha_fin >= @today)",
        "    AND e.activo = 1",
        ");",
      ].join(" "));
    if (!result.recordset.length) {
      return NextResponse.json({ error: "La solicitud no existe, ya fue gestionada o el estudiante ya no pertenece a tu cartera." }, { status: 404 });
    }
    return NextResponse.json({
      ok: true,
      request: result.recordset[0],
      message: parsed.data.estado === "Atendida"
        ? "Solicitud marcada como atendida. Para confirmar una cita, programa la sesión desde la agenda."
        : "Solicitud rechazada.",
    });
  } catch (error) {
    console.error("Error actualizando solicitud adicional:", error);
    return NextResponse.json({ error: "No se pudo actualizar la solicitud." }, { status: 400 });
  }
}

import { NextResponse } from "next/server";
import { z } from "zod";
import sql from "mssql";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { isAzureStudentAssigned } from "@/lib/azure-sql/access";
import { todayInPeru } from "@/lib/dates";
import type { AssessmentCode } from "@/lib/assessments/instruments";

export const dynamic = "force-dynamic";

const authorizeSchema = z.object({
  studentId: z.coerce.number().int().positive(),
});
const validateSchema = z.object({
  code: z.enum(["BRS-6", "PTGI-21"]),
  evaluationId: z.coerce.number().int().positive(),
});

function requireAzureTherapist(app: Awaited<ReturnType<typeof getApplicationContext>>) {
  if (!app.user) {
    return NextResponse.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  }
  if (app.backend !== "azure" || !app.profile || app.profile.rol !== "terapeuta" || !app.profile.id_terapeuta) {
    return NextResponse.json({ error: "Solo un terapeuta con sesión Azure puede gestionar evaluaciones." }, { status: 403 });
  }
  if (!app.profile.isDemo) {
    return NextResponse.json({ error: "La gestión de instrumentos reales requiere la validación institucional correspondiente." }, { status: 403 });
  }
  return null;
}

async function getInstrumentId(pool: sql.ConnectionPool, code: AssessmentCode): Promise<number | null> {
  const result = await pool.request()
    .input("code", sql.VarChar(30), code)
    .query<{ id_instrumento: number }>([
      "SELECT TOP (1) id_instrumento",
      "FROM oltp_resiliencia.instrumento_evaluacion",
      "WHERE codigo_instrumento = @code",
      "AND version_instrumento = N'SYNTHETIC-TEST-ONLY';",
    ].join(" "));
  return result.recordset[0]?.id_instrumento ?? null;
}

/** Creates an empty PTGI record as an explicit professional authorization. */
export async function POST(request: Request) {
  const app = await getApplicationContext();
  const denied = requireAzureTherapist(app);
  if (denied) return denied;

  const parsed = authorizeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Selecciona un estudiante válido." }, { status: 400 });

  try {
    const pool = await getAzureSqlPool();
    const therapistId = app.profile!.id_terapeuta!;
    const studentId = parsed.data.studentId;
    if (!await isAzureStudentAssigned(pool, therapistId, studentId)) {
      return NextResponse.json({ error: "El estudiante no pertenece a tu cartera asignada." }, { status: 403 });
    }

    const student = await pool.request()
      .input("studentId", sql.Int, studentId)
      .query<{ codigo_universitario: string }>([
        "SELECT codigo_universitario",
        "FROM oltp_resiliencia.estudiante",
        "WHERE id_estudiante = @studentId AND activo = 1;",
      ].join(" "));
    if (!student.recordset[0]?.codigo_universitario.startsWith("SYN-2026-")) {
      return NextResponse.json({ error: "Esta fase solo permite autorizar aplicaciones en perfiles sintéticos." }, { status: 403 });
    }

    const instrumentId = await getInstrumentId(pool, "PTGI-21");
    if (!instrumentId) return NextResponse.json({ error: "No se encontró la versión sintética PTGI-21." }, { status: 409 });

    const existing = await pool.request()
      .input("studentId", sql.Int, studentId)
      .input("therapistId", sql.Int, therapistId)
      .input("instrumentId", sql.Int, instrumentId)
      .query<{ id_evaluacion_cpt: number }>([
        "SELECT TOP (1) c.id_evaluacion_cpt",
        "FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico AS c",
        "WHERE c.id_estudiante = @studentId AND c.id_terapeuta = @therapistId",
        "AND c.id_instrumento = @instrumentId AND c.estado_evaluacion = N'Incompleta'",
        "AND c.consentimiento_registrado = 0",
        "AND NOT EXISTS (SELECT 1 FROM oltp_resiliencia.detalle_respuesta_ptgi AS d",
        "WHERE d.id_evaluacion_cpt = c.id_evaluacion_cpt)",
        "ORDER BY c.fecha DESC, c.id_evaluacion_cpt DESC;",
      ].join(" "));
    if (existing.recordset[0]) {
      return NextResponse.json({
        authorizationId: existing.recordset[0].id_evaluacion_cpt,
        reused: true,
        message: "Ya existe una autorización PTGI-21 pendiente para este estudiante.",
      });
    }

    const date = todayInPeru();
    const created = await pool.request()
      .input("studentId", sql.Int, studentId)
      .input("therapistId", sql.Int, therapistId)
      .input("instrumentId", sql.Int, instrumentId)
      .input("date", sql.Date, new Date(date + "T12:00:00.000Z"))
      .query<{ id_evaluacion_cpt: number }>([
        "INSERT INTO oltp_resiliencia.evaluacion_crecimiento_postraumatico",
        "(id_estudiante, id_terapeuta, id_instrumento, fecha, consentimiento_registrado, puntaje_total_cpt, estado_evaluacion)",
        "OUTPUT INSERTED.id_evaluacion_cpt",
        "VALUES (@studentId, @therapistId, @instrumentId, @date, 0, NULL, N'Incompleta');",
      ].join(" "));
    return NextResponse.json({
      authorizationId: created.recordset[0]?.id_evaluacion_cpt,
      reused: false,
      message: "Autorización PTGI-21 registrada. El estudiante podrá responder voluntariamente desde Mis evaluaciones.",
    }, { status: 201 });
  } catch (error) {
    console.error("Error autorizando PTGI-21:", error);
    return NextResponse.json({ error: "No se pudo registrar la autorización PTGI-21." }, { status: 400 });
  }
}

/** Validates a complete synthetic assessment so the ETL can include it later. */
export async function PATCH(request: Request) {
  const app = await getApplicationContext();
  const denied = requireAzureTherapist(app);
  if (denied) return denied;

  const parsed = validateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Datos de revisión inválidos." }, { status: 400 });

  try {
    const pool = await getAzureSqlPool();
    const therapistId = app.profile!.id_terapeuta!;
    const code = parsed.data.code;
    const expectedItems = code === "BRS-6" ? 6 : 21;

    if (code === "BRS-6") {
      const evaluation = await pool.request()
        .input("evaluationId", sql.BigInt, parsed.data.evaluationId)
        .query<{ id_estudiante: number; estado_evaluacion: string; consentimiento_registrado: boolean; answers: number }>([
          "SELECT b.id_estudiante, b.estado_evaluacion, b.consentimiento_registrado,",
          "(SELECT COUNT_BIG(*) FROM oltp_resiliencia.detalle_respuesta_brs AS d",
          "WHERE d.id_evaluacion_brs = b.id_evaluacion_brs) AS answers",
          "FROM oltp_resiliencia.evaluacion_resiliencia AS b",
          "INNER JOIN oltp_resiliencia.instrumento_evaluacion AS i ON i.id_instrumento = b.id_instrumento",
          "WHERE b.id_evaluacion_brs = @evaluationId AND i.codigo_instrumento = N'BRS-6'",
          "AND i.version_instrumento = N'SYNTHETIC-TEST-ONLY';",
        ].join(" "));
      const row = evaluation.recordset[0];
      if (!row) return NextResponse.json({ error: "No se encontró la evaluación BRS." }, { status: 404 });
      if (!await isAzureStudentAssigned(pool, therapistId, row.id_estudiante)) {
        return NextResponse.json({ error: "El estudiante ya no pertenece a tu cartera asignada." }, { status: 403 });
      }
      if (row.estado_evaluacion !== "Completa" || row.consentimiento_registrado !== true || Number(row.answers) !== expectedItems) {
        return NextResponse.json({ error: "La evaluación BRS debe estar completa y contar con consentimiento antes de revisarla." }, { status: 409 });
      }
      await pool.request()
        .input("evaluationId", sql.BigInt, parsed.data.evaluationId)
        .query([
          "UPDATE oltp_resiliencia.evaluacion_resiliencia",
          "SET estado_evaluacion = N'Validada'",
          "WHERE id_evaluacion_brs = @evaluationId AND estado_evaluacion = N'Completa';",
        ].join(" "));
    } else {
      const evaluation = await pool.request()
        .input("evaluationId", sql.BigInt, parsed.data.evaluationId)
        .query<{ id_estudiante: number; id_terapeuta: number | null; estado_evaluacion: string; consentimiento_registrado: boolean; answers: number }>([
          "SELECT c.id_estudiante, c.id_terapeuta, c.estado_evaluacion, c.consentimiento_registrado,",
          "(SELECT COUNT_BIG(*) FROM oltp_resiliencia.detalle_respuesta_ptgi AS d",
          "WHERE d.id_evaluacion_cpt = c.id_evaluacion_cpt) AS answers",
          "FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico AS c",
          "INNER JOIN oltp_resiliencia.instrumento_evaluacion AS i ON i.id_instrumento = c.id_instrumento",
          "WHERE c.id_evaluacion_cpt = @evaluationId AND i.codigo_instrumento = N'PTGI-21'",
          "AND i.version_instrumento = N'SYNTHETIC-TEST-ONLY';",
        ].join(" "));
      const row = evaluation.recordset[0];
      if (!row) return NextResponse.json({ error: "No se encontró la evaluación PTGI-21." }, { status: 404 });
      if (!await isAzureStudentAssigned(pool, therapistId, row.id_estudiante)) {
        return NextResponse.json({ error: "El estudiante ya no pertenece a tu cartera asignada." }, { status: 403 });
      }
      if (row.id_terapeuta !== therapistId) {
        return NextResponse.json({ error: "Solo el terapeuta que autorizó esta aplicación puede revisarla." }, { status: 403 });
      }
      if (row.estado_evaluacion !== "Completa" || row.consentimiento_registrado !== true || Number(row.answers) !== expectedItems) {
        return NextResponse.json({ error: "La evaluación PTGI-21 debe estar completa y contar con consentimiento antes de revisarla." }, { status: 409 });
      }
      await pool.request()
        .input("evaluationId", sql.BigInt, parsed.data.evaluationId)
        .input("therapistId", sql.Int, therapistId)
        .query([
          "UPDATE oltp_resiliencia.evaluacion_crecimiento_postraumatico",
          "SET estado_evaluacion = N'Validada'",
          "WHERE id_evaluacion_cpt = @evaluationId AND id_terapeuta = @therapistId",
          "AND estado_evaluacion = N'Completa';",
        ].join(" "));
    }

    return NextResponse.json({
      ok: true,
      status: "Validada",
      datamartRefreshed: false,
      message: "Revisión guardada. El resultado podrá entrar al DataMart en la siguiente carga ETL.",
    });
  } catch (error) {
    console.error("Error revisando evaluación del estudiante:", error);
    return NextResponse.json({ error: "No se pudo actualizar el estado de la evaluación." }, { status: 400 });
  }
}

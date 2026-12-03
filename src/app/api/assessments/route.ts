import { NextResponse } from "next/server";
import { z } from "zod";
import sql from "mssql";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { todayInPeru } from "@/lib/dates";
import {
  ASSESSMENT_DEFINITIONS,
  calculateAssessmentScore,
  validateAssessmentAnswers,
  type AssessmentCode,
} from "@/lib/assessments/instruments";

export const dynamic = "force-dynamic";

const submitSchema = z.object({
  code: z.enum(["BRS-6", "PTGI-21"]),
  answers: z.array(z.coerce.number().int()),
  consent: z.literal(true),
  authorizationId: z.coerce.number().int().positive().optional(),
});

function requireAzureStudent(app: Awaited<ReturnType<typeof getApplicationContext>>) {
  if (!app.user) {
    return NextResponse.json({ error: "Inicia sesión para acceder a tus evaluaciones." }, { status: 401 });
  }
  if (app.backend !== "azure" || !app.profile || !app.profile.id_estudiante || app.profile.rol !== "estudiante") {
    return NextResponse.json({ error: "El módulo de evaluaciones está disponible para perfiles de estudiante conectados a Azure SQL." }, { status: 403 });
  }
  if (!app.profile.isDemo) {
    return NextResponse.json({ error: "La aplicación de instrumentos reales requiere una versión autorizada y validada por el equipo responsable." }, { status: 403 });
  }
  return null;
}

async function getSyntheticInstrumentId(
  pool: sql.ConnectionPool,
  code: AssessmentCode,
): Promise<number | null> {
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

export async function GET() {
  const app = await getApplicationContext();
  const denied = requireAzureStudent(app);
  if (denied) return denied;

  try {
    const pool = await getAzureSqlPool();
    const studentId = app.profile!.id_estudiante!;
    const [brsInstrument, ptgiInstrument, brsRows, ptgiRows] = await Promise.all([
      pool.request()
        .input("code", sql.VarChar(30), "BRS-6")
        .query<{ id_instrumento: number; version_instrumento: string; estado_validacion: string }>([
          "SELECT TOP (1) id_instrumento, version_instrumento, estado_validacion",
          "FROM oltp_resiliencia.instrumento_evaluacion",
          "WHERE codigo_instrumento = @code",
          "AND version_instrumento = N'SYNTHETIC-TEST-ONLY';",
        ].join(" ")),
      pool.request()
        .input("code", sql.VarChar(30), "PTGI-21")
        .query<{ id_instrumento: number; version_instrumento: string; estado_validacion: string }>([
          "SELECT TOP (1) id_instrumento, version_instrumento, estado_validacion",
          "FROM oltp_resiliencia.instrumento_evaluacion",
          "WHERE codigo_instrumento = @code",
          "AND version_instrumento = N'SYNTHETIC-TEST-ONLY';",
        ].join(" ")),
      pool.request()
        .input("studentId", sql.Int, studentId)
        .query<{
          id_evaluacion_brs: number;
          fecha: string;
          estado_evaluacion: string;
          puntaje_brs_promedio: number | null;
          version_instrumento: string;
        }>([
          "SELECT TOP (8) b.id_evaluacion_brs, b.fecha, b.estado_evaluacion,",
          "b.puntaje_brs_promedio, i.version_instrumento",
          "FROM oltp_resiliencia.evaluacion_resiliencia AS b",
          "INNER JOIN oltp_resiliencia.instrumento_evaluacion AS i ON i.id_instrumento = b.id_instrumento",
          "WHERE b.id_estudiante = @studentId AND b.consentimiento_registrado = 1",
          "AND b.estado_evaluacion IN (N'Completa', N'Validada')",
          "ORDER BY b.fecha DESC, b.id_evaluacion_brs DESC;",
        ].join(" ")),
      pool.request()
        .input("studentId", sql.Int, studentId)
        .query<{
          id_evaluacion_cpt: number;
          fecha: string;
          estado_evaluacion: string;
          puntaje_total_cpt: number | null;
          id_terapeuta: number | null;
          version_instrumento: string;
          respuestas: number;
        }>([
          "SELECT TOP (12) c.id_evaluacion_cpt, c.fecha, c.estado_evaluacion,",
          "c.puntaje_total_cpt, c.id_terapeuta, i.version_instrumento,",
          "(SELECT COUNT_BIG(*) FROM oltp_resiliencia.detalle_respuesta_ptgi AS d",
          "WHERE d.id_evaluacion_cpt = c.id_evaluacion_cpt) AS respuestas",
          "FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico AS c",
          "INNER JOIN oltp_resiliencia.instrumento_evaluacion AS i ON i.id_instrumento = c.id_instrumento",
          "WHERE c.id_estudiante = @studentId",
          "ORDER BY c.fecha DESC, c.id_evaluacion_cpt DESC;",
        ].join(" ")),
    ]);

    const brsInstrumentRow = brsInstrument.recordset[0] ?? null;
    const ptgiInstrumentRow = ptgiInstrument.recordset[0] ?? null;
    const ptgiPending = ptgiRows.recordset.find((row) =>
      row.estado_evaluacion === "Incompleta"
      && row.id_terapeuta !== null
      && Number(row.respuestas) === 0
    ) ?? null;

    return NextResponse.json({
      instruments: {
        brs: brsInstrumentRow,
        ptgi: ptgiInstrumentRow,
      },
      brsHistory: brsRows.recordset.map((row) => ({
        id: row.id_evaluacion_brs,
        fecha: row.fecha,
        status: row.estado_evaluacion,
        version: row.version_instrumento,
        score: row.estado_evaluacion === "Validada" ? row.puntaje_brs_promedio : null,
      })),
      ptgiHistory: ptgiRows.recordset.map((row) => ({
        id: row.id_evaluacion_cpt,
        fecha: row.fecha,
        status: row.estado_evaluacion,
        version: row.version_instrumento,
        score: row.estado_evaluacion === "Validada" ? row.puntaje_total_cpt : null,
        authorized: row.id_terapeuta !== null,
        hasResponses: Number(row.respuestas) > 0,
      })),
      ptgiPending: ptgiPending ? {
        authorizationId: ptgiPending.id_evaluacion_cpt,
        fecha: ptgiPending.fecha,
        version: ptgiPending.version_instrumento,
      } : null,
      availability: {
        brs: brsInstrumentRow !== null,
        ptgi: ptgiInstrumentRow !== null && ptgiPending !== null,
      },
      notice: "Entorno sintético de prueba. Los enunciados BRS-6 y PTGI-21 de esta pantalla son textos originales de demostración, no reactivos oficiales ni versiones validadas; las respuestas y puntuaciones no tienen interpretación clínica.",
    }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Error consultando evaluaciones del estudiante:", error);
    return NextResponse.json({ error: "No se pudieron cargar las evaluaciones." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const app = await getApplicationContext();
  const denied = requireAzureStudent(app);
  if (denied) return denied;

  const parsed = submitSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Selecciona todas las respuestas y confirma la lectura del aviso de participación." }, { status: 400 });
  }

  const { code, answers } = parsed.data;
  if (!validateAssessmentAnswers(code, answers)) {
    const definition = ASSESSMENT_DEFINITIONS[code];
    return NextResponse.json({
      error: "Debes registrar exactamente " + definition.itemCount + " respuestas dentro de la escala indicada.",
    }, { status: 400 });
  }
  if (code === "PTGI-21" && !parsed.data.authorizationId) {
    return NextResponse.json({ error: "La aplicación PTGI-21 requiere autorización previa del terapeuta asignado." }, { status: 403 });
  }

  const score = calculateAssessmentScore(code, answers);
  const date = todayInPeru();

  try {
    const pool = await getAzureSqlPool();
    const studentId = app.profile!.id_estudiante!;
    const instrumentId = await getSyntheticInstrumentId(pool, code);
    if (!instrumentId) {
      return NextResponse.json({ error: "No está configurada la versión sintética de este instrumento." }, { status: 409 });
    }

    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      if (code === "BRS-6") {
        const existing = await new sql.Request(transaction)
          .input("studentId", sql.Int, studentId)
          .input("instrumentId", sql.Int, instrumentId)
          .input("date", sql.Date, new Date(date + "T12:00:00.000Z"))
          .query<{ id_evaluacion_brs: number }>([
            "SELECT TOP (1) id_evaluacion_brs",
            "FROM oltp_resiliencia.evaluacion_resiliencia WITH (UPDLOCK, HOLDLOCK)",
            "WHERE id_estudiante = @studentId AND id_instrumento = @instrumentId",
            "AND fecha = @date AND estado_evaluacion IN (N'Completa', N'Validada');",
          ].join(" "));
        if (existing.recordset.length) {
          await transaction.rollback();
          return NextResponse.json({ error: "Ya existe una evaluación BRS registrada para hoy." }, { status: 409 });
        }

        const header = await new sql.Request(transaction)
          .input("studentId", sql.Int, studentId)
          .input("instrumentId", sql.Int, instrumentId)
          .input("date", sql.Date, new Date(date + "T12:00:00.000Z"))
          .input("score", sql.Decimal(4, 2), score)
          .query<{ id_evaluacion_brs: number }>([
            "INSERT INTO oltp_resiliencia.evaluacion_resiliencia",
            "(id_estudiante, id_instrumento, fecha, consentimiento_registrado, estado_evaluacion, puntaje_brs_promedio)",
            "OUTPUT INSERTED.id_evaluacion_brs",
            "VALUES (@studentId, @instrumentId, @date, 1, N'Completa', @score);",
          ].join(" "));
        const evaluationId = header.recordset[0]?.id_evaluacion_brs;
        if (!evaluationId) throw new Error("No se pudo crear la evaluación BRS.");

        const details = new sql.Request(transaction)
          .input("evaluationId", sql.BigInt, evaluationId);
        const values = answers.map((answer, index) => {
          details.input("item" + index, sql.TinyInt, index + 1);
          details.input("answer" + index, sql.TinyInt, answer);
          return "(@evaluationId, @item" + index + ", @answer" + index + ")";
        });
        await details.query([
          "INSERT INTO oltp_resiliencia.detalle_respuesta_brs",
          "(id_evaluacion_brs, numero_item, puntaje_original)",
          "VALUES " + values.join(",") + ";",
        ].join(" "));
      } else {
        const authorizationId = parsed.data.authorizationId!;
        const authorization = await new sql.Request(transaction)
          .input("authorizationId", sql.BigInt, authorizationId)
          .input("studentId", sql.Int, studentId)
          .input("instrumentId", sql.Int, instrumentId)
          .query<{ id_evaluacion_cpt: number }>([
            "SELECT id_evaluacion_cpt",
            "FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico WITH (UPDLOCK, HOLDLOCK)",
            "WHERE id_evaluacion_cpt = @authorizationId AND id_estudiante = @studentId",
            "AND id_instrumento = @instrumentId AND id_terapeuta IS NOT NULL",
            "AND consentimiento_registrado = 0 AND estado_evaluacion = N'Incompleta'",
            "AND NOT EXISTS (SELECT 1 FROM oltp_resiliencia.detalle_respuesta_ptgi AS d",
            "WHERE d.id_evaluacion_cpt = @authorizationId);",
          ].join(" "));
        if (!authorization.recordset.length) {
          await transaction.rollback();
          return NextResponse.json({ error: "La autorización PTGI-21 ya no está disponible. Solicita al terapeuta que revise el estado." }, { status: 409 });
        }

        await new sql.Request(transaction)
          .input("authorizationId", sql.BigInt, authorizationId)
          .input("date", sql.Date, new Date(date + "T12:00:00.000Z"))
          .input("score", sql.SmallInt, score)
          .query([
            "UPDATE oltp_resiliencia.evaluacion_crecimiento_postraumatico",
            "SET fecha = @date, consentimiento_registrado = 1,",
            "puntaje_total_cpt = @score, estado_evaluacion = N'Completa'",
            "WHERE id_evaluacion_cpt = @authorizationId;",
          ].join(" "));

        const details = new sql.Request(transaction)
          .input("evaluationId", sql.BigInt, authorizationId);
        const values = answers.map((answer, index) => {
          details.input("item" + index, sql.TinyInt, index + 1);
          details.input("answer" + index, sql.TinyInt, answer);
          return "(@evaluationId, @item" + index + ", @answer" + index + ")";
        });
        await details.query([
          "INSERT INTO oltp_resiliencia.detalle_respuesta_ptgi",
          "(id_evaluacion_cpt, numero_item, puntaje)",
          "VALUES " + values.join(",") + ";",
        ].join(" "));
      }

      await transaction.commit();
      return NextResponse.json({
        ok: true,
        status: "Completa",
        datamartRefreshed: false,
        message: "Respuestas guardadas. El resultado permanecerá pendiente de revisión profesional antes de aparecer en los indicadores.",
      }, { status: 201 });
    } catch (error) {
      try { await transaction.rollback(); } catch { /* La transacción pudo cerrarse. */ }
      throw error;
    }
  } catch (error) {
    console.error("Error guardando evaluación del estudiante:", error);
    return NextResponse.json({ error: "No se pudieron guardar las respuestas. Inténtalo nuevamente." }, { status: 400 });
  }
}
